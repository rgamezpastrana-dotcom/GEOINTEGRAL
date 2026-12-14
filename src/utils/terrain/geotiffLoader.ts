import {
  fromArrayBuffer,
  fromBlob,
  fromUrl,
  getDecoder,
  type GeoTIFF,
  type GeoTIFFImage,
} from 'geotiff';
import proj4 from 'proj4';
import type { Coordinates } from '../../types';
import type {
  GeoBounds,
  NativeGridMetadata,
  TerrainSourceMetadata,
  TpiWindowRadius,
} from '../../types/terrain';
import {
  assertBufferBounds,
  assertPaddedRasterMatrixValid,
  isDataViewRangeError,
  TerrainDiagnosticError,
  validateTiffHeaderBytes,
} from './terrainDiagnostics';
import { haversineDistanceMeters, isValidElevation } from './terrainMath';
import type {
  PaddedRegionResult,
  Point3x3Sample,
  ProfileSamplingOptions,
} from './terrariumTileStore';

/**
 * Canal exclusivo para archivos GeoTIFF y Cloud Optimized GeoTIFF (COG) mediante GeoTIFF.js.
 * NUNCA procesa teselas PNG Terrarium.
 * NUNCA reduce la resolución espacial de forma silenciosa: conserva el tamaño de píxel nativo,
 * utilizando lectura en memoria completa o lectura por ventanas nativas bajo demanda para archivos grandes.
 */

const SOURCE_LABEL = 'GeoTIFF / COG Local' as const;
const FORMAT_LABEL = 'GeoTIFF / COG' as const;
const MAX_FULL_IN_MEMORY_PIXELS = 8_000_000; // ~32 MB Float32 en memoria a resolución 100% nativa
const MAX_FULL_URL_DOWNLOAD_BYTES = 64 * 1024 * 1024; // 64 MB si un servidor COG no soporta Range
const REMOTE_TIMEOUT_MS = 15_000;

let proj4Initialized = false;

function ensureProj4Defs() {
  if (proj4Initialized) return;
  proj4Initialized = true;

  // Sistemas de referencia mexicanos (INEGI ITRF2008 / ITRF92 / CCL) y WGS84/NAD83
  proj4.defs('EPSG:4326', '+proj=longlat +datum=WGS84 +no_defs +type=crs');
  proj4.defs(
    'EPSG:3857',
    '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs +type=crs'
  );
  proj4.defs('EPSG:4269', '+proj=longlat +datum=NAD83 +no_defs +type=crs');
  proj4.defs('EPSG:6365', '+proj=longlat +ellps=GRS80 +no_defs +type=crs'); // Mexico ITRF2008 geográfico
  proj4.defs('EPSG:4483', '+proj=longlat +ellps=GRS80 +no_defs +type=crs'); // Mexico ITRF92 geográfico
  proj4.defs(
    'EPSG:6372',
    '+proj=lcc +lat_0=12 +lon_0=-102 +lat_1=17.5 +lat_2=29.5 +x_0=2500000 +y_0=0 +ellps=GRS80 +units=m +no_defs +type=crs'
  ); // Mexico ITRF2008 / Lambert Conformal Conic (CCL INEGI)

  // ITRF2008 / UTM zonas 11N a 16N (México INEGI EPSG:6366–6371)
  for (let zone = 11; zone <= 16; zone++) {
    const code = 6355 + zone; // 6366..6371
    proj4.defs(
      `EPSG:${code}`,
      `+proj=utm +zone=${zone} +ellps=GRS80 +units=m +no_defs +type=crs`
    );
  }

  // WGS84 / UTM Norte (32601..32660) y Sur (32701..32760)
  for (let zone = 1; zone <= 60; zone++) {
    proj4.defs(
      `EPSG:${32600 + zone}`,
      `+proj=utm +zone=${zone} +datum=WGS84 +units=m +no_defs +type=crs`
    );
    proj4.defs(
      `EPSG:${32700 + zone}`,
      `+proj=utm +zone=${zone} +south +datum=WGS84 +units=m +no_defs +type=crs`
    );
  }

  // NAD83 / UTM zonas 1N..23N
  for (let zone = 1; zone <= 23; zone++) {
    proj4.defs(
      `EPSG:${26900 + zone}`,
      `+proj=utm +zone=${zone} +datum=NAD83 +units=m +no_defs +type=crs`
    );
  }
}

function getCrsFriendlyName(code: string, isProjected: boolean): string {
  const known: Record<string, string> = {
    'EPSG:4326': 'WGS 84 (Geográficas)',
    'EPSG:3857': 'WGS 84 / Pseudo-Mercator',
    'EPSG:6365': 'México ITRF2008 (Geográficas — INEGI)',
    'EPSG:4483': 'México ITRF92 (Geográficas — INEGI)',
    'EPSG:6372': 'México ITRF2008 / Cónica Conforme de Lambert (INEGI)',
    'EPSG:4269': 'NAD83 (Geográficas)',
  };
  if (known[code]) return known[code];
  const m = code.match(/^EPSG:(\d+)$/);
  if (m) {
    const num = Number(m[1]);
    if (num >= 32601 && num <= 32660) return `WGS 84 / UTM Zona ${num - 32600}N`;
    if (num >= 32701 && num <= 32760) return `WGS 84 / UTM Zona ${num - 32700}S`;
    if (num >= 6366 && num <= 6371) return `México ITRF2008 / UTM Zona ${num - 6355}N (INEGI)`;
    if (num >= 26901 && num <= 26923) return `NAD83 / UTM Zona ${num - 26900}N`;
  }
  return isProjected ? `${code} (Proyectado)` : `${code} (Geográfico)`;
}

function detectVerticalDatum(geoKeys: Record<string, unknown>): string {
  const citation =
    typeof geoKeys.VerticalCitationGeoKey === 'string'
      ? geoKeys.VerticalCitationGeoKey.trim()
      : '';
  if (citation) return citation;

  const vertCs = Number(geoKeys.VerticalCSTypeGeoKey || 0);
  const vertDatum = Number(geoKeys.VerticalDatumGeoKey || 0);
  const map: Record<number, string> = {
    5703: 'NAVD88 (ortométrica)',
    5773: 'EGM96 (geoide global)',
    3855: 'EGM2008 (geoide global)',
    5714: 'Nivel medio del mar (MSL)',
    5103: 'NAVD88',
    5171: 'EGM96',
  };
  if (map[vertCs]) return map[vertCs];
  if (map[vertDatum]) return map[vertDatum];
  if (vertCs > 0) return `EPSG:${vertCs}`;
  return 'No especificado en metadatos GeoTIFF (asumir altitud ortométrica / elipsoidal de origen)';
}

function wrapGeoTiffException(
  err: unknown,
  resourceLabel: string,
  stage: 'geotiff_parse' | 'raster_read'
): TerrainDiagnosticError {
  if (err instanceof TerrainDiagnosticError) return err;
  const detail = err instanceof Error ? err.message : String(err);
  if (isDataViewRangeError(err)) {
    return new TerrainDiagnosticError({
      url: resourceLabel,
      source: SOURCE_LABEL,
      format: FORMAT_LABEL,
      stage,
      reason:
        'Lectura fuera de los límites del buffer binario (DataView RangeError). El archivo GeoTIFF/COG está incompleto, truncado o el servidor remoto devolvió un rango de bytes inconsistente.',
      technicalDetail: detail,
    });
  }
  return new TerrainDiagnosticError({
    url: resourceLabel,
    source: SOURCE_LABEL,
    format: FORMAT_LABEL,
    stage,
    reason: `No fue posible procesar el archivo GeoTIFF/COG: ${detail}`,
    technicalDetail: detail,
  });
}

async function buildDecoderForImage(targetImage: GeoTIFFImage) {
  const fd = targetImage.fileDirectory as unknown as {
    hasTag: (tag: string) => boolean;
    getValue: (tag: string) => unknown;
    loadValue: (tag: string) => Promise<unknown>;
  };
  const compression = Number(fd.getValue('Compression') || 1);
  const isTiled = !fd.hasTag('StripOffsets');
  const params: Record<string, unknown> = {
    tileWidth: isTiled ? await fd.loadValue('TileWidth') : await fd.loadValue('ImageWidth'),
    tileHeight: isTiled
      ? await fd.loadValue('TileLength')
      : (await fd.loadValue('RowsPerStrip')) || (await fd.loadValue('ImageLength')),
    planarConfiguration: await fd.loadValue('PlanarConfiguration'),
    bitsPerSample: await fd.loadValue('BitsPerSample'),
    predictor: (await fd.loadValue('Predictor')) || 1,
  };
  if (compression === 7) {
    params.JPEGTables = await fd.loadValue('JPEGTables');
  } else if (compression === 34887) {
    params.LercParameters = await fd.loadValue('LercParameters');
  } else if (compression === 50001) {
    params.samplesPerPixel = Number(await fd.loadValue('SamplesPerPixel')) || 4;
  }
  return getDecoder(compression, params as never);
}

/**
 * Lee una ventana nativa [c0, r0, c1, r1) tesela por tesela / tira por tira
 * comprobando estrictamente los límites de DataView en cada píxel.
 * Recupera el 100% de los píxeles válidos incluso si un GeoTIFF real de GDAL/GeoServer/INEGI
 * contiene tiras/teselas dispersas, vacías o parcialmente truncadas en los bordes (marcándolas como NaN).
 */
async function readWindowTileByTileSafe(
  targetImage: GeoTIFFImage,
  windowRect: [number, number, number, number],
  noDataValue: number | null,
  verticalUnitToMeters: number,
  resourceLabel: string
): Promise<Float32Array> {
  const [c0, r0, c1, r1] = windowRect;
  const winW = c1 - c0;
  const winH = r1 - r0;
  const out = new Float32Array(winW * winH);
  out.fill(Number.NaN);

  const imgW = targetImage.getWidth();
  const imgH = targetImage.getHeight();
  const tileW = targetImage.getTileWidth();
  const tileH = targetImage.getTileHeight();
  if (tileW <= 0 || tileH <= 0) {
    throw new TerrainDiagnosticError({
      url: resourceLabel,
      source: SOURCE_LABEL,
      format: FORMAT_LABEL,
      stage: 'raster_read',
      reason: `Dimensiones de bloque/tira GeoTIFF inválidas (${tileW}×${tileH}).`,
    });
  }

  const bytesPerPixel = targetImage.getBytesPerPixel();
  const sampleByteSize = targetImage.getSampleByteSize(0);
  const reader = targetImage.getReaderForSample(0);
  const littleEndian = Boolean((targetImage as unknown as { littleEndian?: boolean }).littleEndian);
  const decoder = await buildDecoderForImage(targetImage);

  const minXTile = Math.max(0, Math.floor(c0 / tileW));
  const maxXTile = Math.min(Math.ceil(imgW / tileW), Math.ceil(c1 / tileW));
  const minYTile = Math.max(0, Math.floor(r0 / tileH));
  const maxYTile = Math.min(Math.ceil(imgH / tileH), Math.ceil(r1 / tileH));

  const tileCoords: Array<{ tx: number; ty: number }> = [];
  for (let ty = minYTile; ty < maxYTile; ty++) {
    for (let tx = minXTile; tx < maxXTile; tx++) {
      tileCoords.push({ tx, ty });
    }
  }

  let anyTileSucceeded = false;
  let lastTileError: unknown = null;
  const BATCH_SIZE = 8;

  for (let i = 0; i < tileCoords.length; i += BATCH_SIZE) {
    const batch = tileCoords.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async ({ tx, ty }) => {
        try {
          const tile = await targetImage.getTileOrStrip(tx, ty, 0, decoder);
          const buffer = tile?.data;
          if (!buffer || buffer.byteLength < sampleByteSize) return;

          const dataView = new DataView(buffer);
          const blockH = targetImage.getBlockHeight(ty);
          const firstLine = ty * tileH;
          const firstCol = tx * tileW;
          const lastLine = firstLine + blockH;
          const lastCol = firstCol + tileW;

          const yStart = Math.max(0, r0 - firstLine);
          const yEnd = Math.min(blockH, blockH - (lastLine - r1), imgH - firstLine);
          const xStart = Math.max(0, c0 - firstCol);
          const xEnd = Math.min(tileW, tileW - (lastCol - c1), imgW - firstCol);

          anyTileSucceeded = true;
          for (let y = yStart; y < yEnd; y++) {
            const dstRowBase = (y + firstLine - r0) * winW;
            const srcRowBase = y * tileW;
            for (let x = xStart; x < xEnd; x++) {
              const byteOffset = (srcRowBase + x) * bytesPerPixel;
              if (byteOffset < 0 || byteOffset + sampleByteSize > dataView.byteLength) {
                continue; // Dejar como NaN en lugar de lanzar DataView RangeError
              }
              const raw = Number(reader.call(dataView, byteOffset, littleEndian));
              if (!Number.isFinite(raw)) continue;
              if (noDataValue !== null && Math.abs(raw - noDataValue) < 1e-4) continue;
              const zMeters = raw * verticalUnitToMeters;
              if (isValidElevation(zMeters, null)) {
                out[dstRowBase + (x + firstCol - c0)] = zMeters;
              }
            }
          }
        } catch (err) {
          lastTileError = err;
        }
      })
    );
  }

  if (!anyTileSucceeded && lastTileError) {
    throw wrapGeoTiffException(lastTileError, resourceLabel, 'raster_read');
  }

  return out;
}

/**
 * Lee una vista previa escalada (outW × outH) sobre una ventana [c0, r0, c1, r1)
 * decodificando únicamente las teselas/tiras tocadas por las muestras solicitadas,
 * en lotes controlados y con verificación estricta de límites DataView.
 * Evita reservar cientos de MB en GeoTIFFs grandes sin overviews internos.
 */
async function readScaledPreviewViaTilesSafe(
  targetImage: GeoTIFFImage,
  windowRect: [number, number, number, number],
  outW: number,
  outH: number,
  noDataValue: number | null,
  verticalUnitToMeters: number,
  resourceLabel: string
): Promise<Float32Array> {
  const [c0, r0, c1, r1] = windowRect;
  const srcW = c1 - c0;
  const srcH = r1 - r0;
  const out = new Float32Array(outW * outH);
  out.fill(Number.NaN);

  const imgW = targetImage.getWidth();
  const imgH = targetImage.getHeight();
  const tileW = targetImage.getTileWidth();
  const tileH = targetImage.getTileHeight();
  if (tileW <= 0 || tileH <= 0) {
    throw new TerrainDiagnosticError({
      url: resourceLabel,
      source: SOURCE_LABEL,
      format: FORMAT_LABEL,
      stage: 'raster_read',
      reason: `Dimensiones de bloque/tira GeoTIFF inválidas (${tileW}×${tileH}).`,
    });
  }

  const bytesPerPixel = targetImage.getBytesPerPixel();
  const sampleByteSize = targetImage.getSampleByteSize(0);
  const reader = targetImage.getReaderForSample(0);
  const littleEndian = Boolean((targetImage as unknown as { littleEndian?: boolean }).littleEndian);
  const decoder = await buildDecoderForImage(targetImage);

  // Agrupar cada píxel de salida (oy, ox) por el índice de tesela/tira (tx, ty) que necesita
  const tileBuckets = new Map<
    string,
    { tx: number; ty: number; samples: Array<{ outIdx: number; lx: number; ly: number }> }
  >();

  for (let oy = 0; oy < outH; oy++) {
    const sy = Math.min(imgH - 1, Math.max(0, Math.floor(r0 + ((oy + 0.5) / outH) * srcH)));
    const ty = Math.floor(sy / tileH);
    const ly = sy - ty * tileH;
    for (let ox = 0; ox < outW; ox++) {
      const sx = Math.min(imgW - 1, Math.max(0, Math.floor(c0 + ((ox + 0.5) / outW) * srcW)));
      const tx = Math.floor(sx / tileW);
      const lx = sx - tx * tileW;
      const key = `${tx},${ty}`;
      let bucket = tileBuckets.get(key);
      if (!bucket) {
        bucket = { tx, ty, samples: [] };
        tileBuckets.set(key, bucket);
      }
      bucket.samples.push({ outIdx: oy * outW + ox, lx, ly });
    }
  }

  const buckets = Array.from(tileBuckets.values());
  let anyTileSucceeded = false;
  let lastTileError: unknown = null;
  const BATCH_SIZE = 8;

  for (let i = 0; i < buckets.length; i += BATCH_SIZE) {
    const batch = buckets.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (bucket) => {
        try {
          const tile = await targetImage.getTileOrStrip(bucket.tx, bucket.ty, 0, decoder);
          const buffer = tile?.data;
          if (!buffer || buffer.byteLength < sampleByteSize) return;
          const dataView = new DataView(buffer);
          anyTileSucceeded = true;

          for (let s = 0; s < bucket.samples.length; s++) {
            const { outIdx, lx, ly } = bucket.samples[s];
            const byteOffset = (ly * tileW + lx) * bytesPerPixel;
            if (byteOffset < 0 || byteOffset + sampleByteSize > dataView.byteLength) {
              continue;
            }
            const raw = Number(reader.call(dataView, byteOffset, littleEndian));
            if (!Number.isFinite(raw)) continue;
            if (noDataValue !== null && Math.abs(raw - noDataValue) < 1e-4) continue;
            const zMeters = raw * verticalUnitToMeters;
            if (isValidElevation(zMeters, null)) {
              out[outIdx] = zMeters;
            }
          }
        } catch (err) {
          lastTileError = err;
        }
      })
    );
  }

  if (!anyTileSucceeded && lastTileError) {
    throw wrapGeoTiffException(lastTileError, resourceLabel, 'raster_read');
  }

  return out;
}

async function openValidatedGeoTiff(
  source: File | Blob | ArrayBuffer | string,
  resourceLabel: string
): Promise<GeoTIFF> {
  // Caso 1: ArrayBuffer directo (p. ej. pruebas unitarias o buffers en memoria)
  if (source instanceof ArrayBuffer) {
    assertBufferBounds(source, 0, source.byteLength, {
      url: resourceLabel,
      source: SOURCE_LABEL,
      format: FORMAT_LABEL,
      stage: 'signature_validation',
    });
    const headLen = Math.min(64, source.byteLength);
    validateTiffHeaderBytes(new Uint8Array(source, 0, headLen), resourceLabel, SOURCE_LABEL);
    try {
      return await fromArrayBuffer(source);
    } catch (err) {
      throw wrapGeoTiffException(err, resourceLabel, 'geotiff_parse');
    }
  }

  // Caso 2: Archivo local (File / Blob)
  if (typeof source !== 'string') {
    if (!source || source.size < 8) {
      throw new TerrainDiagnosticError({
        url: resourceLabel,
        source: SOURCE_LABEL,
        format: FORMAT_LABEL,
        stage: 'signature_validation',
        byteLength: source?.size ?? 0,
        reason: `El archivo "${resourceLabel}" está vacío o truncado (${source?.size ?? 0} bytes).`,
      });
    }

    const headBuffer = await source.slice(0, Math.min(64, source.size)).arrayBuffer();
    validateTiffHeaderBytes(
      new Uint8Array(headBuffer),
      resourceLabel,
      SOURCE_LABEL,
      undefined,
      source.type || undefined
    );

    try {
      return await fromBlob(source);
    } catch (err) {
      throw wrapGeoTiffException(err, resourceLabel, 'geotiff_parse');
    }
  }

  // Caso 3: URL remota de COG (validación previa HTTP + Content-Type + firma binaria TIFF)
  const trimmedUrl = source.trim();
  if (!/^https?:\/\//i.test(trimmedUrl)) {
    throw new TerrainDiagnosticError({
      url: trimmedUrl || '(vacía)',
      source: SOURCE_LABEL,
      format: FORMAT_LABEL,
      stage: 'http_validation',
      reason: 'La URL del COG debe comenzar con https:// o http://.',
    });
  }

  // Rechazar preventivamente URLs conocidas de teselas PNG Terrarium
  if (/elevation-tiles-prod\/terrarium/i.test(trimmedUrl) || /\.png(\?|$)/i.test(trimmedUrl)) {
    throw new TerrainDiagnosticError({
      url: trimmedUrl,
      source: SOURCE_LABEL,
      format: 'PNG Terrarium (RGB)',
      stage: 'signature_validation',
      reason:
        'La URL ingresada apunta a una imagen PNG (p. ej. AWS Terrain Tiles Terrarium) y no a un archivo GeoTIFF/COG. Seleccione la fuente "AWS Terrain Tiles" para teselas PNG.',
    });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REMOTE_TIMEOUT_MS);

  let preflightResp: Response;
  try {
    preflightResp = await fetch(trimmedUrl, {
      method: 'GET',
      headers: { Range: 'bytes=0-63' },
      mode: 'cors',
      credentials: 'omit',
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    const isTimeout = err instanceof DOMException && err.name === 'AbortError';
    throw new TerrainDiagnosticError({
      url: trimmedUrl,
      source: SOURCE_LABEL,
      format: FORMAT_LABEL,
      stage: 'network_fetch',
      reason: isTimeout
        ? `Tiempo de espera agotado (${REMOTE_TIMEOUT_MS / 1000} s) al consultar el COG remoto.`
        : 'Error de red o restricción CORS al acceder a la URL del COG remoto.',
      technicalDetail: err instanceof Error ? err.message : String(err),
    });
  } finally {
    clearTimeout(timer);
  }

  const contentType = preflightResp.headers.get('content-type') || '';
  if (!preflightResp.ok && preflightResp.status !== 206) {
    throw new TerrainDiagnosticError({
      url: trimmedUrl,
      source: SOURCE_LABEL,
      format: FORMAT_LABEL,
      stage: 'http_validation',
      httpStatus: preflightResp.status,
      contentType,
      reason: `El servidor remoto del COG respondió con HTTP ${preflightResp.status}.`,
    });
  }

  const ctLower = contentType.toLowerCase();
  if (
    ctLower.includes('text/html') ||
    ctLower.includes('application/xml') ||
    ctLower.includes('text/xml') ||
    ctLower.includes('application/json') ||
    ctLower.includes('image/png') ||
    ctLower.includes('image/jpeg')
  ) {
    throw new TerrainDiagnosticError({
      url: trimmedUrl,
      source: SOURCE_LABEL,
      format: FORMAT_LABEL,
      stage: 'http_validation',
      httpStatus: preflightResp.status,
      contentType,
      reason: `El servidor devolvió Content-Type "${contentType}" en lugar de un archivo GeoTIFF/COG.`,
    });
  }

  // Si el servidor soportó HTTP 206 Range, validar cabecera y abrir con fromUrl (COG real por rangos)
  if (preflightResp.status === 206) {
    const headBuf = await preflightResp.arrayBuffer();
    validateTiffHeaderBytes(
      new Uint8Array(headBuf),
      trimmedUrl,
      SOURCE_LABEL,
      preflightResp.status,
      contentType
    );
    try {
      return await fromUrl(trimmedUrl, { allowFullFile: false });
    } catch (err) {
      throw wrapGeoTiffException(err, trimmedUrl, 'geotiff_parse');
    }
  }

  // Si el servidor ignoró Range y devolvió HTTP 200 (archivo completo), verificar tamaño y abrir desde ArrayBuffer
  const contentLengthHeader = Number(preflightResp.headers.get('content-length') || 0);
  if (contentLengthHeader > MAX_FULL_URL_DOWNLOAD_BYTES) {
    throw new TerrainDiagnosticError({
      url: trimmedUrl,
      source: SOURCE_LABEL,
      format: FORMAT_LABEL,
      stage: 'http_validation',
      httpStatus: preflightResp.status,
      contentType,
      byteLength: contentLengthHeader,
      reason: `El servidor no admite peticiones parciales HTTP Range y el archivo supera ${(MAX_FULL_URL_DOWNLOAD_BYTES / (1024 * 1024)).toFixed(0)} MB. Descárguelo localmente e impórtelo desde disco.`,
    });
  }

  const fullBuffer = await preflightResp.arrayBuffer();
  assertBufferBounds(fullBuffer, 0, fullBuffer.byteLength, {
    url: trimmedUrl,
    source: SOURCE_LABEL,
    format: FORMAT_LABEL,
    stage: 'signature_validation',
  });
  validateTiffHeaderBytes(
    new Uint8Array(fullBuffer, 0, Math.min(64, fullBuffer.byteLength)),
    trimmedUrl,
    SOURCE_LABEL,
    preflightResp.status,
    contentType
  );

  try {
    return await fromArrayBuffer(fullBuffer);
  } catch (err) {
    throw wrapGeoTiffException(err, trimmedUrl, 'geotiff_parse');
  }
}

export interface LocalDemDataset {
  metadata: TerrainSourceMetadata;
  width: number;
  height: number;
  nativeBounds: [number, number, number, number]; // [minX, minY, maxX, maxY] en CRS nativo
  wgs84Bounds: GeoBounds;
  crsCode: string;
  epsgCode: number | null;
  isProjected: boolean;
  linearUnitToMeters: number;
  /** En modo en memoria completa contiene el ráster nativo; en modo ventana bajo demanda es null */
  elevations: Float32Array | null;
  isWindowedOnDemand: boolean;
  projectWgs84ToNative: (lng: number, lat: number) => [number, number];
  samplePoint3x3: (
    lat: number,
    lng: number,
    tpiRadiusCells?: TpiWindowRadius
  ) => Promise<Point3x3Sample | null>;
  extractRegionPadded: (
    bounds: GeoBounds,
    maxPixels?: number,
    options?: {
      allowVisualPreviewScale?: boolean;
      preserveNativeProjectedGrid?: boolean;
    }
  ) => Promise<PaddedRegionResult | null>;
  sampleProfile: (
    vertices: Coordinates[],
    maxSamplesOrOptions?: number | ProfileSamplingOptions
  ) => Promise<{
    sampleCoords: Coordinates[];
    sampleElevations: Float32Array;
    cellSizeMeters: number;
  }>;
}

export async function loadLocalGeoTiff(
  source: File | Blob | ArrayBuffer | string,
  onProgress?: (pct: number) => void,
  explicitFileName?: string
): Promise<LocalDemDataset> {
  ensureProj4Defs();
  onProgress?.(10);

  const fileName =
    explicitFileName ||
    (typeof source === 'string'
      ? source.split('/').pop()?.split('?')[0] || 'COG remoto'
      : source instanceof File
        ? source.name
        : 'geotiff_local.tif');

  const resourceLabel = typeof source === 'string' ? source.trim() : fileName;

  const tiff = await openValidatedGeoTiff(source, resourceLabel);
  onProgress?.(25);

  let image: GeoTIFFImage;
  try {
    image = await tiff.getImage();
  } catch (err) {
    throw wrapGeoTiffException(err, resourceLabel, 'geotiff_parse');
  }

  const nativeWidth = image.getWidth();
  const nativeHeight = image.getHeight();
  if (!Number.isInteger(nativeWidth) || !Number.isInteger(nativeHeight) || nativeWidth < 2 || nativeHeight < 2) {
    throw new TerrainDiagnosticError({
      url: resourceLabel,
      source: SOURCE_LABEL,
      format: FORMAT_LABEL,
      stage: 'matrix_validation',
      reason: `El archivo GeoTIFF tiene dimensiones inválidas (${nativeWidth}×${nativeHeight}; mínimo 2×2 píxeles).`,
    });
  }

  const geoKeys = (image.getGeoKeys() ?? {}) as Record<string, unknown>;
  const projectedCode = Number(geoKeys.ProjectedCSTypeGeoKey || 0);
  const geographicCode = Number(geoKeys.GeographicTypeGeoKey || 0);

  let crsCode = 'EPSG:4326';
  let isProjected = false;

  if (projectedCode > 0 && projectedCode !== 32767) {
    crsCode = `EPSG:${projectedCode}`;
    isProjected = true;
  } else if (geographicCode > 0 && geographicCode !== 32767) {
    crsCode = `EPSG:${geographicCode}`;
    isProjected = false;
  }

  let hasProjDef = false;
  try {
    proj4(crsCode, 'EPSG:4326');
    hasProjDef = true;
  } catch {
    hasProjDef = false;
  }

  if (!hasProjDef) {
    throw new TerrainDiagnosticError({
      url: resourceLabel,
      source: SOURCE_LABEL,
      format: FORMAT_LABEL,
      stage: 'geotiff_parse',
      reason: `El sistema de referencia espacial ${crsCode} no está soportado directamente. Reproyecte el GeoTIFF a WGS84 (EPSG:4326), UTM (EPSG:326xx/6366–6371) o CCL México (EPSG:6372).`,
    });
  }

  let bbox: number[];
  try {
    bbox = image.getBoundingBox();
  } catch (err) {
    throw wrapGeoTiffException(err, resourceLabel, 'geotiff_parse');
  }

  if (!bbox || bbox.length < 4 || bbox.some((v) => !Number.isFinite(v))) {
    throw new TerrainDiagnosticError({
      url: resourceLabel,
      source: SOURCE_LABEL,
      format: FORMAT_LABEL,
      stage: 'geotiff_parse',
      reason:
        'El archivo TIFF no contiene información georreferenciada válida (ModelTiepoint / ModelPixelScale).',
    });
  }

  const [minX, minY, maxX, maxY] = bbox as [number, number, number, number];
  if (maxX <= minX || maxY <= minY) {
    throw new TerrainDiagnosticError({
      url: resourceLabel,
      source: SOURCE_LABEL,
      format: FORMAT_LABEL,
      stage: 'geotiff_parse',
      reason: `Extensión geográfica invertida o nula en GeoTIFF ([${minX}, ${minY}, ${maxX}, ${maxY}]).`,
    });
  }

  const projUnitsCode = Number(geoKeys.ProjLinearUnitsGeoKey || 9001);
  const linearUnitToMeters = projUnitsCode === 9002 || projUnitsCode === 9003 ? 0.3048 : 1;

  const vertUnitsCode = Number(geoKeys.VerticalUnitsGeoKey || 9001);
  const verticalUnitToMeters = vertUnitsCode === 9002 || vertUnitsCode === 9003 ? 0.3048 : 1;
  const elevationUnits =
    verticalUnitToMeters === 1 ? 'metros (m)' : 'pies → convertidos a metros (m)';

  const toWgs84 = (x: number, y: number): [number, number] => {
    if (crsCode === 'EPSG:4326' || crsCode === 'EPSG:6365' || crsCode === 'EPSG:4483') {
      return [x, y];
    }
    const [lng, lat] = proj4(crsCode, 'EPSG:4326', [x, y]);
    return [lng, lat];
  };

  const fromWgs84 = (lng: number, lat: number): [number, number] => {
    if (crsCode === 'EPSG:4326' || crsCode === 'EPSG:6365' || crsCode === 'EPSG:4483') {
      return [lng, lat];
    }
    const [x, y] = proj4('EPSG:4326', crsCode, [lng, lat]);
    return [x, y];
  };

  const perimeterPts: Array<[number, number]> = [
    [minX, minY],
    [maxX, minY],
    [maxX, maxY],
    [minX, maxY],
    [(minX + maxX) / 2, minY],
    [(minX + maxX) / 2, maxY],
    [minX, (minY + maxY) / 2],
    [maxX, (minY + maxY) / 2],
  ];

  let wgsWest = Infinity;
  let wgsEast = -Infinity;
  let wgsSouth = Infinity;
  let wgsNorth = -Infinity;

  for (const [px, py] of perimeterPts) {
    const [lng, lat] = toWgs84(px, py);
    if (lng < wgsWest) wgsWest = lng;
    if (lng > wgsEast) wgsEast = lng;
    if (lat < wgsSouth) wgsSouth = lat;
    if (lat > wgsNorth) wgsNorth = lat;
  }

  const wgs84Bounds: GeoBounds = {
    west: wgsWest,
    east: wgsEast,
    south: wgsSouth,
    north: wgsNorth,
  };

  const noDataValue = image.getGDALNoData();

  const normalizeBandToMeters = (
    rawBand: ArrayLike<number>,
    expectedLen: number
  ): Float32Array => {
    if (!rawBand || rawBand.length < expectedLen) {
      throw new TerrainDiagnosticError({
        url: resourceLabel,
        source: SOURCE_LABEL,
        format: FORMAT_LABEL,
        stage: 'raster_read',
        reason: `La banda ráster leída contiene ${rawBand?.length ?? 0} píxeles (se esperaban ${expectedLen}).`,
      });
    }
    const out = new Float32Array(expectedLen);
    for (let i = 0; i < expectedLen; i++) {
      const raw = Number(rawBand[i]);
      if (!Number.isFinite(raw)) {
        out[i] = Number.NaN;
        continue;
      }
      if (noDataValue !== null && Math.abs(raw - noDataValue) < 1e-4) {
        out[i] = Number.NaN;
        continue;
      }
      const zMeters = raw * verticalUnitToMeters;
      out[i] = isValidElevation(zMeters, null) ? zMeters : Number.NaN;
    }
    return out;
  };

  // CONSERVACIÓN ESTRICTA DE RESOLUCIÓN NATIVA (cero remuestreo silencioso):
  // - Si el GeoTIFF cabe en memoria (<= 8 MP), leemos el ráster completo a 100% resolución nativa.
  // - Si supera 8 MP, mantenemos el GeoTIFFImage abierto y leemos ventanas a 100% resolución nativa bajo demanda.
  const totalNativePixels = nativeWidth * nativeHeight;
  const isWindowedOnDemand = totalNativePixels > MAX_FULL_IN_MEMORY_PIXELS;
  let fullElevations: Float32Array | null = null;

  onProgress?.(45);
  if (!isWindowedOnDemand) {
    try {
      const rasters = await image.readRasters({
        samples: [0],
        interleave: false,
      });
      onProgress?.(80);
      fullElevations = normalizeBandToMeters(
        rasters[0] as ArrayLike<number>,
        totalNativePixels
      );
    } catch (err) {
      if (isDataViewRangeError(err)) {
        fullElevations = await readWindowTileByTileSafe(
          image,
          [0, 0, nativeWidth, nativeHeight],
          noDataValue,
          verticalUnitToMeters,
          resourceLabel
        );
        onProgress?.(80);
      } else {
        throw wrapGeoTiffException(err, resourceLabel, 'raster_read');
      }
    }
  } else {
    onProgress?.(80);
  }

  // Detectar overviews internos del GeoTIFF (IFD > 0) para vistas previas y curvas rápidas sin saturar memoria
  const overviewImages: Array<{ img: GeoTIFFImage; width: number; height: number }> = [];
  try {
    const imgCount = await tiff.getImageCount();
    for (let idx = 1; idx < Math.min(imgCount, 8); idx++) {
      const ov = await tiff.getImage(idx);
      const ovW = ov.getWidth();
      const ovH = ov.getHeight();
      if (ovW >= 16 && ovH >= 16 && ovW < nativeWidth && ovH < nativeHeight) {
        overviewImages.push({ img: ov, width: ovW, height: ovH });
      }
    }
    overviewImages.sort((a, b) => a.width * a.height - b.width * b.height);
  } catch {
    // Si no existen overviews o el IFD secundario no aplica, continuar con el nivel nativo
  }

  const nativeCellX = (maxX - minX) / nativeWidth;
  const nativeCellY = (maxY - minY) / nativeHeight;

  const centerLat = (wgsNorth + wgsSouth) / 2;
  const nativeCellMetersX = isProjected
    ? Math.abs(nativeCellX) * linearUnitToMeters
    : Math.abs(nativeCellX) * 111320 * Math.max(0.05, Math.cos((centerLat * Math.PI) / 180));
  const nativeCellMetersY = isProjected
    ? Math.abs(nativeCellY) * linearUnitToMeters
    : Math.abs(nativeCellY) * 111320;
  const approxResolutionMeters = (nativeCellMetersX + nativeCellMetersY) / 2;

  const crsName = getCrsFriendlyName(crsCode, isProjected);
  const verticalDatum = detectVerticalDatum(geoKeys);

  const cellSpacingMetersAtLat = (latDeg: number): { dxM: number; dyM: number } => {
    if (isProjected) {
      return {
        dxM: Math.abs(nativeCellX) * linearUnitToMeters,
        dyM: Math.abs(nativeCellY) * linearUnitToMeters,
      };
    }
    return {
      dxM: Math.abs(nativeCellX) * 111320 * Math.max(0.05, Math.cos((latDeg * Math.PI) / 180)),
      dyM: Math.abs(nativeCellY) * 111320,
    };
  };

  /**
   * Lee una ventana exacta [c0, r0, c1, r1) (exclusivo en c1, r1) a 100% resolución nativa.
   */
  const readNativeWindow = async (
    c0: number,
    r0: number,
    c1: number,
    r1: number
  ): Promise<{ data: Float32Array; winW: number; winH: number }> => {
    const sc0 = Math.max(0, Math.min(nativeWidth, c0));
    const sr0 = Math.max(0, Math.min(nativeHeight, r0));
    const sc1 = Math.max(sc0, Math.min(nativeWidth, c1));
    const sr1 = Math.max(sr0, Math.min(nativeHeight, r1));
    const winW = sc1 - sc0;
    const winH = sr1 - sr0;

    if (winW <= 0 || winH <= 0) {
      return { data: new Float32Array(0), winW: 0, winH: 0 };
    }

    if (fullElevations) {
      const out = new Float32Array(winW * winH);
      for (let r = 0; r < winH; r++) {
        const srcStart = (sr0 + r) * nativeWidth + sc0;
        out.set(fullElevations.subarray(srcStart, srcStart + winW), r * winW);
      }
      return { data: out, winW, winH };
    }

    try {
      const rasters = await image.readRasters({
        window: [sc0, sr0, sc1, sr1],
        samples: [0],
        interleave: false,
      });
      const data = normalizeBandToMeters(rasters[0] as ArrayLike<number>, winW * winH);
      return { data, winW, winH };
    } catch (err) {
      if (isDataViewRangeError(err)) {
        const data = await readWindowTileByTileSafe(
          image,
          [sc0, sr0, sc1, sr1],
          noDataValue,
          verticalUnitToMeters,
          resourceLabel
        );
        return { data, winW, winH };
      }
      throw wrapGeoTiffException(err, resourceLabel, 'raster_read');
    }
  };

  const sampleBilinearFromWindow = (
    lat: number,
    lng: number,
    winData: Float32Array,
    winC0: number,
    winR0: number,
    winW: number,
    winH: number
  ): number => {
    const [nx, ny] = fromWgs84(lng, lat);
    const colF = (nx - minX) / nativeCellX - 0.5;
    const rowF = (maxY - ny) / nativeCellY - 0.5;
    if (colF < -0.5 || colF > nativeWidth - 0.5 || rowF < -0.5 || rowF > nativeHeight - 0.5) {
      return Number.NaN;
    }

    const readLocal = (gc: number, gr: number): number => {
      const lc = gc - winC0;
      const lr = gr - winR0;
      if (lc < 0 || lc >= winW || lr < 0 || lr >= winH) return Number.NaN;
      return winData[lr * winW + lc];
    };

    const c0 = Math.max(0, Math.min(nativeWidth - 1, Math.floor(colF)));
    const r0 = Math.max(0, Math.min(nativeHeight - 1, Math.floor(rowF)));
    const c1 = Math.min(nativeWidth - 1, c0 + 1);
    const r1 = Math.min(nativeHeight - 1, r0 + 1);
    const fx = Math.max(0, Math.min(1, colF - c0));
    const fy = Math.max(0, Math.min(1, rowF - r0));

    const z00 = readLocal(c0, r0);
    const z10 = readLocal(c1, r0);
    const z01 = readLocal(c0, r1);
    const z11 = readLocal(c1, r1);

    if (
      Number.isFinite(z00) &&
      Number.isFinite(z10) &&
      Number.isFinite(z01) &&
      Number.isFinite(z11)
    ) {
      return (z00 * (1 - fx) + z10 * fx) * (1 - fy) + (z01 * (1 - fx) + z11 * fx) * fy;
    }
    const nearest = readLocal(Math.round(colF), Math.round(rowF));
    return Number.isFinite(nearest) ? nearest : Number.NaN;
  };

  const epsgMatch = crsCode.match(/^EPSG:(\d+)$/);
  const epsgCode = epsgMatch ? Number(epsgMatch[1]) : null;

  const samplePoint3x3 = async (
    lat: number,
    lng: number,
    tpiRadiusCells: TpiWindowRadius = 1
  ): Promise<Point3x3Sample | null> => {
    const [nx, ny] = fromWgs84(lng, lat);
    const col = Math.floor((nx - minX) / nativeCellX);
    const row = Math.floor((maxY - ny) / nativeCellY);
    if (col < 0 || col >= nativeWidth || row < 0 || row >= nativeHeight) {
      return null;
    }

    const r = Math.max(1, tpiRadiusCells);
    const c0 = Math.max(0, col - r);
    const r0 = Math.max(0, row - r);
    const c1 = Math.min(nativeWidth, col + r + 1);
    const r1 = Math.min(nativeHeight, row + r + 1);
    const { data, winW, winH } = await readNativeWindow(c0, r0, c1, r1);

    const readAt = (gc: number, gr: number): number => {
      if (gc < c0 || gc >= c1 || gr < r0 || gr >= r1) return Number.NaN;
      const idx = (gr - r0) * winW + (gc - c0);
      return idx >= 0 && idx < winW * winH ? data[idx] : Number.NaN;
    };

    const z5 = readAt(col, row);
    let tpiMultiscale: number | null | undefined = undefined;
    if (tpiRadiusCells > 1 && Number.isFinite(z5)) {
      let sum = 0;
      let count = 0;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (dx === 0 && dy === 0) continue;
          const v = readAt(col + dx, row + dy);
          if (Number.isFinite(v)) {
            sum += v;
            count += 1;
          }
        }
      }
      const minRequired = Math.max(4, Math.floor(((2 * r + 1) * (2 * r + 1) - 1) * 0.25));
      tpiMultiscale = count >= minRequired ? z5 - sum / count : null;
    }

    const { dxM, dyM } = cellSpacingMetersAtLat(lat);
    return {
      z: [
        readAt(col - 1, row - 1),
        readAt(col, row - 1),
        readAt(col + 1, row - 1),
        readAt(col - 1, row),
        z5,
        readAt(col + 1, row),
        readAt(col - 1, row + 1),
        readAt(col, row + 1),
        readAt(col + 1, row + 1),
      ],
      dxM,
      dyM,
      resolutionM: (dxM + dyM) * 0.5,
      zoomUsed: 15,
      tpiMultiscale,
      tpiRadiusCells,
    };
  };

  const extractRegionPadded = async (
    reqBounds: GeoBounds,
    maxPixels = 320_000,
    options: { allowVisualPreviewScale?: boolean; preserveNativeProjectedGrid?: boolean } = {}
  ): Promise<PaddedRegionResult | null> => {
    const north = Math.min(reqBounds.north, wgs84Bounds.north);
    const south = Math.max(reqBounds.south, wgs84Bounds.south);
    const west = Math.max(reqBounds.west, wgs84Bounds.west);
    const east = Math.min(reqBounds.east, wgs84Bounds.east);

    if (north <= south || east <= west) return null;

    // Determinar rango de columnas y filas nativas cubiertas por el área solicitada
    const cornersNative = [
      fromWgs84(west, north),
      fromWgs84(east, north),
      fromWgs84(east, south),
      fromWgs84(west, south),
    ];
    let nMinX = Infinity,
      nMaxX = -Infinity,
      nMinY = Infinity,
      nMaxY = -Infinity;
    for (const [cx, cy] of cornersNative) {
      if (cx < nMinX) nMinX = cx;
      if (cx > nMaxX) nMaxX = cx;
      if (cy < nMinY) nMinY = cy;
      if (cy > nMaxY) nMaxY = cy;
    }

    const colStart = Math.max(0, Math.floor((nMinX - minX) / nativeCellX));
    const colEnd = Math.min(nativeWidth, Math.ceil((nMaxX - minX) / nativeCellX));
    const rowStart = Math.max(0, Math.floor((maxY - nMaxY) / nativeCellY));
    const rowEnd = Math.min(nativeHeight, Math.ceil((maxY - nMinY) / nativeCellY));

    const nativeRegionW = colEnd - colStart;
    const nativeRegionH = rowEnd - rowStart;
    if (nativeRegionW < 2 || nativeRegionH < 2) return null;

    const nativePixelCount = nativeRegionW * nativeRegionH;

    // Para análisis científicos (superficies, curvas de nivel), NUNCA reducir resolución silenciosamente
    if (nativePixelCount > maxPixels && !options.allowVisualPreviewScale) {
      throw new TerrainDiagnosticError({
        url: resourceLabel,
        source: SOURCE_LABEL,
        format: FORMAT_LABEL,
        stage: 'matrix_validation',
        reason: `El área seleccionada contiene ${nativeRegionW}×${nativeRegionH} = ${nativePixelCount.toLocaleString('es-MX')} píxeles a resolución nativa (~${approxResolutionMeters.toFixed(1)} m/píxel), superando el límite operativo de ${maxPixels.toLocaleString('es-MX')} píxeles en navegador. Reduzca el área de estudio para conservar la resolución espacial original sin remuestreo silencioso.`,
      });
    }

    // Ventana nativa con halo de 1 píxel
    const haloC0 = Math.max(0, colStart - 1);
    const haloR0 = Math.max(0, rowStart - 1);
    const haloC1 = Math.min(nativeWidth, colEnd + 1);
    const haloR1 = Math.min(nativeHeight, rowEnd + 1);

    // En modo vista previa visual / curvas sobre un área extensa, usar memoria si existe,
    // overview interno del GeoTIFF o lectura segura tesela por tesela (nunca fallar por DataView)
    if (nativePixelCount > maxPixels && options.allowVisualPreviewScale) {
      const scale = Math.sqrt(maxPixels / nativePixelCount);
      const outW = Math.max(8, Math.floor(nativeRegionW * scale));
      const outH = Math.max(8, Math.floor(nativeRegionH * scale));
      const pw = outW + 2;
      const ph = outH + 2;
      const paddedElevations = new Float32Array(pw * ph);
      paddedElevations.fill(Number.NaN);

      const dLat = (north - south) / outH;
      const dLng = (east - west) / outW;

      if (fullElevations) {
        // Muestreo directo desde el ráster nativo ya decodificado en memoria (instantáneo y exacto en cualquier CRS)
        for (let py = 0; py < ph; py++) {
          const lat = north - (py - 0.5) * dLat;
          for (let px = 0; px < pw; px++) {
            const lng = west + (px - 0.5) * dLng;
            paddedElevations[py * pw + px] = sampleBilinearFromWindow(
              lat,
              lng,
              fullElevations,
              0,
              0,
              nativeWidth,
              nativeHeight
            );
          }
        }
      } else {
        // Archivo grande en modo ventana bajo demanda: buscar overview interno adecuado o leer teselas seguras
        const chosenOverview = overviewImages.find((ov) => {
          const ovRegionW = Math.max(1, Math.round((nativeRegionW / nativeWidth) * ov.width));
          const ovRegionH = Math.max(1, Math.round((nativeRegionH / nativeHeight) * ov.height));
          return ovRegionW >= outW && ovRegionH >= outH;
        });

        let previewBand: Float32Array;
        if (chosenOverview) {
          const ovC0 = Math.max(0, Math.floor((colStart / nativeWidth) * chosenOverview.width));
          const ovR0 = Math.max(0, Math.floor((rowStart / nativeHeight) * chosenOverview.height));
          const ovC1 = Math.min(
            chosenOverview.width,
            Math.max(ovC0 + 1, Math.ceil((colEnd / nativeWidth) * chosenOverview.width))
          );
          const ovR1 = Math.min(
            chosenOverview.height,
            Math.max(ovR0 + 1, Math.ceil((rowEnd / nativeHeight) * chosenOverview.height))
          );
          previewBand = await readScaledPreviewViaTilesSafe(
            chosenOverview.img,
            [ovC0, ovR0, ovC1, ovR1],
            outW,
            outH,
            noDataValue,
            verticalUnitToMeters,
            resourceLabel
          );
        } else {
          previewBand = await readScaledPreviewViaTilesSafe(
            image,
            [colStart, rowStart, colEnd, rowEnd],
            outW,
            outH,
            noDataValue,
            verticalUnitToMeters,
            resourceLabel
          );
        }

        for (let y = 0; y < outH; y++) {
          paddedElevations.set(previewBand.subarray(y * outW, (y + 1) * outW), (y + 1) * pw + 1);
        }
      }

      const dxPerRowM = new Float32Array(outH);
      const dyPerRowM = new Float32Array(outH);
      let resAccum = 0;
      const dyConstM = Math.max(0.01, dLat * 111320);
      for (let row = 0; row < outH; row++) {
        const lat = north - (row + 0.5) * dLat;
        const dxM = Math.max(0.01, dLng * 111320 * Math.max(0.05, Math.cos((lat * Math.PI) / 180)));
        dxPerRowM[row] = dxM;
        dyPerRowM[row] = dyConstM;
        resAccum += (dxM + dyConstM) * 0.5;
      }

      assertPaddedRasterMatrixValid(paddedElevations, outW, outH, dxPerRowM, dyPerRowM, SOURCE_LABEL, resourceLabel);

      return {
        paddedElevations,
        width: outW,
        height: outH,
        bounds: { north, south, east, west },
        dxPerRowM,
        dyPerRowM,
        zoomUsed: 15,
        approxResolutionM: resAccum / outH,
      };
    }

    // Lectura 100% resolución nativa con halo de 1 píxel
    const { data: winData, winW, winH } = await readNativeWindow(haloC0, haloR0, haloC1, haloR1);
    const outW = nativeRegionW;
    const outH = nativeRegionH;
    const pw = outW + 2;
    const ph = outH + 2;
    const paddedElevations = new Float32Array(pw * ph);
    paddedElevations.fill(Number.NaN);

    const dLng = (east - west) / outW;
    const dLat = (north - south) / outH;

    // Conservación estricta del CRS nativo proyectado para cálculos morfométricos y exportación GeoTIFF:
    // si es geográfico o se solicita preserveNativeProjectedGrid, copiar píxeles nativos exactos sin remuestreo.
    const keepNativeGrid = !isProjected || Boolean(options.preserveNativeProjectedGrid);

    if (keepNativeGrid) {
      for (let py = 0; py < ph; py++) {
        const gr = rowStart + py - 1;
        if (gr < haloR0 || gr >= haloR1) continue;
        for (let px = 0; px < pw; px++) {
          const gc = colStart + px - 1;
          if (gc < haloC0 || gc >= haloC1) continue;
          paddedElevations[py * pw + px] = winData[(gr - haloR0) * winW + (gc - haloC0)];
        }
      }
    } else {
      for (let py = 0; py < ph; py++) {
        const lat = north - (py - 0.5) * dLat;
        for (let px = 0; px < pw; px++) {
          const lng = west + (px - 0.5) * dLng;
          paddedElevations[py * pw + px] = sampleBilinearFromWindow(
            lat,
            lng,
            winData,
            haloC0,
            haloR0,
            winW,
            winH
          );
        }
      }
    }

    const regNativeMinX = minX + colStart * nativeCellX;
    const regNativeMaxX = minX + colEnd * nativeCellX;
    const regNativeMaxY = maxY - rowStart * nativeCellY;
    const regNativeMinY = maxY - rowEnd * nativeCellY;

    let actualBounds: GeoBounds;
    let nativeGrid: NativeGridMetadata;

    if (!isProjected) {
      actualBounds = {
        north: regNativeMaxY,
        south: regNativeMinY,
        west: regNativeMinX,
        east: regNativeMaxX,
      };
      nativeGrid = {
        crsCode,
        epsgCode,
        isProjected: false,
        bounds: {
          minX: regNativeMinX,
          minY: regNativeMinY,
          maxX: regNativeMaxX,
          maxY: regNativeMaxY,
        },
        linearUnitToMeters: 1,
      };
    } else if (keepNativeGrid) {
      const cNW = toWgs84(regNativeMinX, regNativeMaxY);
      const cNE = toWgs84(regNativeMaxX, regNativeMaxY);
      const cSE = toWgs84(regNativeMaxX, regNativeMinY);
      const cSW = toWgs84(regNativeMinX, regNativeMinY);
      actualBounds = {
        west: Math.min(cNW[0], cSW[0], cNE[0], cSE[0]),
        east: Math.max(cNW[0], cSW[0], cNE[0], cSE[0]),
        south: Math.min(cNW[1], cSW[1], cNE[1], cSE[1]),
        north: Math.max(cNW[1], cSW[1], cNE[1], cSE[1]),
      };
      nativeGrid = {
        crsCode,
        epsgCode,
        isProjected: true,
        bounds: {
          minX: regNativeMinX,
          minY: regNativeMinY,
          maxX: regNativeMaxX,
          maxY: regNativeMaxY,
        },
        linearUnitToMeters,
      };
    } else {
      actualBounds = { north, south, east, west };
      nativeGrid = {
        crsCode: 'EPSG:4326',
        epsgCode: 4326,
        isProjected: false,
        bounds: {
          minX: west,
          minY: south,
          maxX: east,
          maxY: north,
        },
        linearUnitToMeters: 1,
      };
    }

    const dxPerRowM = new Float32Array(outH);
    const dyPerRowM = new Float32Array(outH);
    let resAccum = 0;

    if (isProjected && keepNativeGrid) {
      const dxConst = Math.max(0.01, Math.abs(nativeCellX) * linearUnitToMeters);
      const dyConst = Math.max(0.01, Math.abs(nativeCellY) * linearUnitToMeters);
      dxPerRowM.fill(dxConst);
      dyPerRowM.fill(dyConst);
      resAccum = ((dxConst + dyConst) * 0.5) * outH;
    } else {
      const effDLat = (actualBounds.north - actualBounds.south) / outH;
      const effDLng = (actualBounds.east - actualBounds.west) / outW;
      const dyConstM = Math.max(0.01, effDLat * 111320);

      for (let row = 0; row < outH; row++) {
        const lat = actualBounds.north - (row + 0.5) * effDLat;
        const dxM = Math.max(0.01, effDLng * 111320 * Math.max(0.05, Math.cos((lat * Math.PI) / 180)));
        dxPerRowM[row] = dxM;
        dyPerRowM[row] = dyConstM;
        resAccum += (dxM + dyConstM) * 0.5;
      }
    }

    assertPaddedRasterMatrixValid(
      paddedElevations,
      outW,
      outH,
      dxPerRowM,
      dyPerRowM,
      SOURCE_LABEL,
      resourceLabel
    );

    return {
      paddedElevations,
      width: outW,
      height: outH,
      bounds: actualBounds,
      nativeGrid,
      dxPerRowM,
      dyPerRowM,
      zoomUsed: 15,
      approxResolutionM: resAccum / outH,
    };
  };

  const sampleProfile = async (
    vertices: Coordinates[],
    maxSamplesOrOptions: number | ProfileSamplingOptions = 220
  ) => {
    const opts: ProfileSamplingOptions =
      typeof maxSamplesOrOptions === 'number'
        ? { maxSamples: maxSamplesOrOptions, mode: 'detailed' }
        : maxSamplesOrOptions;
    const mode = opts.mode ?? 'detailed';
    const maxAllowed = opts.maxSamples ?? (mode === 'fast' ? 220 : 1200);

    const segLengths: number[] = [];
    let totalDistM = 0;
    for (let i = 0; i < vertices.length - 1; i++) {
      const d = haversineDistanceMeters(
        vertices[i].lat,
        vertices[i].lng,
        vertices[i + 1].lat,
        vertices[i + 1].lng
      );
      segLengths.push(d);
      totalDistM += d;
    }

    let targetSamples: number;
    if (opts.intervalMeters && Number.isFinite(opts.intervalMeters) && opts.intervalMeters > 0) {
      targetSamples = Math.max(2, Math.round(totalDistM / opts.intervalMeters) + 1);
    } else {
      const autoStep =
        mode === 'fast'
          ? Math.max(5, approxResolutionMeters * 2)
          : Math.max(1, approxResolutionMeters);
      targetSamples = Math.max(24, Math.round(totalDistM / autoStep) + 1);
    }

    const sampleCount = Math.max(2, Math.min(maxAllowed, targetSamples));
    const stepM = totalDistM / (sampleCount - 1);
    const sampleCoords: Coordinates[] = [];

    let minCol = nativeWidth,
      maxCol = 0,
      minRow = nativeHeight,
      maxRow = 0;

    for (let i = 0; i < sampleCount; i++) {
      const targetDist = i === sampleCount - 1 ? totalDistM : i * stepM;
      let accum = 0;
      let chosen: Coordinates = vertices[vertices.length - 1];
      for (let s = 0; s < segLengths.length; s++) {
        const len = segLengths[s];
        if (accum + len >= targetDist || s === segLengths.length - 1) {
          const t = len > 0 ? Math.max(0, Math.min(1, (targetDist - accum) / len)) : 0;
          chosen = {
            lat: vertices[s].lat + (vertices[s + 1].lat - vertices[s].lat) * t,
            lng: vertices[s].lng + (vertices[s + 1].lng - vertices[s].lng) * t,
          };
          break;
        }
        accum += len;
      }
      sampleCoords.push(chosen);
      const [nx, ny] = fromWgs84(chosen.lng, chosen.lat);
      const c = Math.floor((nx - minX) / nativeCellX);
      const r = Math.floor((maxY - ny) / nativeCellY);
      if (c >= -1 && c <= nativeWidth && r >= -1 && r <= nativeHeight) {
        minCol = Math.min(minCol, Math.max(0, c - 1));
        maxCol = Math.max(maxCol, Math.min(nativeWidth, c + 2));
        minRow = Math.min(minRow, Math.max(0, r - 1));
        maxRow = Math.max(maxRow, Math.min(nativeHeight, r + 2));
      }
    }

    const sampleElevations = new Float32Array(sampleCount);
    sampleElevations.fill(Number.NaN);

    if (fullElevations) {
      for (let i = 0; i < sampleCount; i++) {
        sampleElevations[i] = sampleBilinearFromWindow(
          sampleCoords[i].lat,
          sampleCoords[i].lng,
          fullElevations,
          0,
          0,
          nativeWidth,
          nativeHeight
        );
      }
    } else if (maxCol > minCol && maxRow > minRow) {
      const spanPixels = (maxCol - minCol) * (maxRow - minRow);
      if (spanPixels <= MAX_FULL_IN_MEMORY_PIXELS) {
        const { data, winW, winH } = await readNativeWindow(minCol, minRow, maxCol, maxRow);
        for (let i = 0; i < sampleCount; i++) {
          sampleElevations[i] = sampleBilinearFromWindow(
            sampleCoords[i].lat,
            sampleCoords[i].lng,
            data,
            minCol,
            minRow,
            winW,
            winH
          );
        }
      } else {
        // Muestreo por micro-ventanas 2×2 nativas para trayectorias largas en GeoTIFFs masivos
        for (let i = 0; i < sampleCount; i++) {
          const [nx, ny] = fromWgs84(sampleCoords[i].lng, sampleCoords[i].lat);
          const col = Math.floor((nx - minX) / nativeCellX);
          const row = Math.floor((maxY - ny) / nativeCellY);
          if (col < 0 || col >= nativeWidth || row < 0 || row >= nativeHeight) continue;
          const c0 = Math.max(0, col - 1);
          const r0 = Math.max(0, row - 1);
          const c1 = Math.min(nativeWidth, col + 2);
          const r1 = Math.min(nativeHeight, row + 2);
          const { data, winW, winH } = await readNativeWindow(c0, r0, c1, r1);
          sampleElevations[i] = sampleBilinearFromWindow(
            sampleCoords[i].lat,
            sampleCoords[i].lng,
            data,
            c0,
            r0,
            winW,
            winH
          );
        }
      }
    }

    return {
      sampleCoords,
      sampleElevations,
      cellSizeMeters: approxResolutionMeters,
    };
  };

  const metadata: TerrainSourceMetadata = {
    id: 'local-geotiff',
    name: `GeoTIFF / MDE local: ${fileName}`,
    provider: 'Archivo local / COG (GeoTIFF.js)',
    crsCode,
    crsName,
    isProjected,
    nativeResolutionText: isWindowedOnDemand
      ? `${approxResolutionMeters.toFixed(2)} m/píxel (nativo · lectura por ventanas bajo demanda)`
      : `${approxResolutionMeters.toFixed(2)} m/píxel (resolución nativa íntegra)`,
    nativeResolutionMeters: approxResolutionMeters,
    effectiveResolutionMeters: approxResolutionMeters,
    approxResolutionMeters,
    bounds: wgs84Bounds,
    elevationUnits,
    noDataValue,
    verticalDatum,
    width: nativeWidth,
    height: nativeHeight,
    fileName,
    attribution: `MDE local (${fileName})`,
    verticalAccuracyNote:
      'La resolución espacial (tamaño de píxel) no equivale a exactitud vertical. Consulte la ficha técnica del productor (p. ej. INEGI CEM 3.0 / LiDAR) para conocer el error medio cuadrático vertical (RMSEz).',
    isAvailable: true,
  };

  onProgress?.(100);

  return {
    metadata,
    width: nativeWidth,
    height: nativeHeight,
    nativeBounds: [minX, minY, maxX, maxY],
    wgs84Bounds,
    crsCode,
    epsgCode,
    isProjected,
    linearUnitToMeters,
    elevations: fullElevations,
    isWindowedOnDemand,
    projectWgs84ToNative: fromWgs84,
    samplePoint3x3,
    extractRegionPadded,
    sampleProfile,
  };
}
