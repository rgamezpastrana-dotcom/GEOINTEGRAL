import type { Coordinates } from '../../types';
import type {
  AnalysisResolutionZoom,
  GeoBounds,
  NativeGridMetadata,
  ProfileAnalysisMode,
  TpiWindowRadius,
} from '../../types/terrain';
import {
  assertBufferBounds,
  assertPaddedRasterMatrixValid,
  TerrainDiagnosticError,
  validatePngBytes,
} from './terrainDiagnostics';
import {
  decodeTerrariumRgb,
  haversineDistanceMeters,
  isValidElevation,
  WEB_MERCATOR_HALF_WORLD,
  webMercatorMetersPerPixel,
} from './terrainMath';

/**
 * Canal exclusivo para AWS Terrain Tiles (Mapzen Terrarium PNG RGB).
 * Este módulo NO importa ni utiliza GeoTIFF.js bajo ninguna circunstancia.
 * Fórmula oficial de decodificación: Z = R × 256 + G + B / 256 − 32768
 */
export const AWS_TERRARIUM_URL_TEMPLATE =
  'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
export const TERRARIUM_TILE_SIZE = 256;
export const TERRARIUM_MAX_ZOOM = 15;
export const TERRARIUM_MIN_ZOOM = 0;

const SOURCE_LABEL = 'AWS Terrain Tiles (Mapzen Terrarium)' as const;
const FORMAT_LABEL = 'PNG Terrarium (RGB)' as const;
const MAX_CACHE_TILES = 280;
const FETCH_TIMEOUT_MS = 10_000;
const MAX_FETCH_RETRIES = 1;

interface CachedTile {
  key: string;
  data: Float32Array;
}

const tileCache = new Map<string, CachedTile>();
const inFlightTiles = new Map<string, Promise<Float32Array>>();
let lastTerrariumDiagnostic: TerrainDiagnosticError | null = null;

export function getLastTerrariumDiagnostic(): TerrainDiagnosticError | null {
  return lastTerrariumDiagnostic;
}

export function clearTerrariumCache(): void {
  tileCache.clear();
  lastTerrariumDiagnostic = null;
}

export function getTerrariumTileUrl(z: number, x: number, y: number): string {
  return `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
}

export function lngLatToTileFloat(
  lng: number,
  lat: number,
  zoom: number
): { tx: number; ty: number } {
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const n = Math.pow(2, zoom);
  const tx = ((lng + 180) / 360) * n;
  const latRad = (clampedLat * Math.PI) / 180;
  const ty =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { tx, ty };
}

export function tileFloatToLngLat(
  tx: number,
  ty: number,
  zoom: number
): { lng: number; lat: number } {
  const n = Math.pow(2, zoom);
  const lng = (tx / n) * 360 - 180;
  const mercN = Math.PI - (2 * Math.PI * ty) / n;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(mercN) - Math.exp(-mercN)));
  return { lng, lat };
}

export function tileToGeoBounds(z: number, x: number, y: number): GeoBounds {
  const nw = tileFloatToLngLat(x, y, z);
  const se = tileFloatToLngLat(x + 1, y + 1, z);
  return {
    north: nw.lat,
    west: nw.lng,
    south: se.lat,
    east: se.lng,
  };
}

function touchCache(key: string, data: Float32Array) {
  if (tileCache.has(key)) {
    tileCache.delete(key);
  } else if (tileCache.size >= MAX_CACHE_TILES) {
    const oldestKey = tileCache.keys().next().value;
    if (oldestKey) tileCache.delete(oldestKey);
  }
  tileCache.set(key, { key, data });
}

/**
 * Decodifica una matriz RGBA (ImageData.data) de una tesela PNG Terrarium 256×256
 * aplicando estrictamente Z = R × 256 + G + B / 256 − 32768.
 * Los píxeles transparentes (alpha === 0) o valores fuera de rango físico se marcan como NaN (nunca 0).
 */
export function decodeTerrariumRgbaBuffer(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  url: string
): Float32Array {
  if (width !== TERRARIUM_TILE_SIZE || height !== TERRARIUM_TILE_SIZE) {
    throw new TerrainDiagnosticError({
      url,
      source: SOURCE_LABEL,
      format: FORMAT_LABEL,
      stage: 'png_decode',
      reason: `Dimensiones inesperadas en tesela PNG Terrarium (${width}×${height}; esperado ${TERRARIUM_TILE_SIZE}×${TERRARIUM_TILE_SIZE}).`,
    });
  }

  const expectedBytes = width * height * 4;
  assertBufferBounds(rgba.buffer, rgba.byteOffset, expectedBytes, {
    url,
    source: SOURCE_LABEL,
    format: FORMAT_LABEL,
    stage: 'png_decode',
  });

  if (rgba.length < expectedBytes) {
    throw new TerrainDiagnosticError({
      url,
      source: SOURCE_LABEL,
      format: FORMAT_LABEL,
      stage: 'png_decode',
      byteLength: rgba.byteLength,
      reason: `ImageData incompleto (${rgba.length} bytes; esperados ${expectedBytes}).`,
    });
  }

  const out = new Float32Array(width * height);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    const alpha = rgba[p + 3];
    if (alpha === 0) {
      out[i] = Number.NaN;
      continue;
    }
    const z = decodeTerrariumRgb(rgba[p], rgba[p + 1], rgba[p + 2]);
    out[i] = isValidElevation(z) ? z : Number.NaN;
  }

  return out;
}

function decodeImageBitmapToElevations(
  bitmap: ImageBitmap | HTMLImageElement,
  url: string
): Float32Array {
  const actualW = 'naturalWidth' in bitmap ? bitmap.naturalWidth : bitmap.width;
  const actualH = 'naturalHeight' in bitmap ? bitmap.naturalHeight : bitmap.height;

  if (actualW !== TERRARIUM_TILE_SIZE || actualH !== TERRARIUM_TILE_SIZE) {
    throw new TerrainDiagnosticError({
      url,
      source: SOURCE_LABEL,
      format: FORMAT_LABEL,
      stage: 'png_decode',
      reason: `La imagen PNG decodificada mide ${actualW}×${actualH} px (se esperaba ${TERRARIUM_TILE_SIZE}×${TERRARIUM_TILE_SIZE} px).`,
    });
  }

  const size = TERRARIUM_TILE_SIZE;
  let canvas: HTMLCanvasElement | OffscreenCanvas;
  let ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;

  if (typeof OffscreenCanvas !== 'undefined') {
    canvas = new OffscreenCanvas(size, size);
    ctx = canvas.getContext('2d', { willReadFrequently: true });
  } else {
    canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    ctx = canvas.getContext('2d', { willReadFrequently: true });
  }

  if (!ctx) {
    throw new TerrainDiagnosticError({
      url,
      source: SOURCE_LABEL,
      format: FORMAT_LABEL,
      stage: 'png_decode',
      reason: 'No se pudo inicializar el contexto Canvas 2D para decodificar la tesela PNG Terrarium.',
    });
  }

  ctx.clearRect(0, 0, size, size);
  ctx.drawImage(bitmap, 0, 0, size, size);
  const imgData = ctx.getImageData(0, 0, size, size);
  return decodeTerrariumRgbaBuffer(imgData.data, imgData.width, imgData.height, url);
}

async function fetchWithTimeout(
  url: string,
  externalSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      throw new DOMException('Operación cancelada por el usuario.', 'AbortError');
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    return await fetch(url, {
      mode: 'cors',
      credentials: 'omit',
      signal: controller.signal,
    });
  } catch (err) {
    if (externalSignal?.aborted) {
      throw new DOMException('Operación cancelada por el usuario.', 'AbortError');
    }
    const isTimeout = err instanceof DOMException && err.name === 'AbortError';
    throw new TerrainDiagnosticError({
      url,
      source: SOURCE_LABEL,
      format: FORMAT_LABEL,
      stage: 'network_fetch',
      reason: isTimeout
        ? `Tiempo de espera agotado (${FETCH_TIMEOUT_MS / 1000} s) al descargar la tesela Terrarium.`
        : 'Error de red o restricción CORS al solicitar la tesela PNG Terrarium en AWS S3.',
      technicalDetail: err instanceof Error ? err.message : String(err),
    });
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

async function downloadAndDecodeTerrariumPng(
  url: string,
  signal?: AbortSignal
): Promise<Float32Array> {
  let lastError: unknown;

  for (let attempt = 0; attempt <= MAX_FETCH_RETRIES; attempt++) {
    if (signal?.aborted) {
      throw new DOMException('Operación cancelada por el usuario.', 'AbortError');
    }

    try {
      const response = await fetchWithTimeout(url, signal);
      const contentType = response.headers.get('content-type') || '';

      if (!response.ok) {
        // Reintentar solo errores transitorios 5xx / 429
        const isTransient = response.status >= 500 || response.status === 429;
        const diagErr = new TerrainDiagnosticError({
          url,
          source: SOURCE_LABEL,
          format: FORMAT_LABEL,
          stage: 'http_validation',
          httpStatus: response.status,
          contentType,
          reason: `El servidor AWS Terrain Tiles respondió con estado HTTP ${response.status}.`,
        });
        if (isTransient && attempt < MAX_FETCH_RETRIES) {
          lastError = diagErr;
          await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
          continue;
        }
        throw diagErr;
      }

      // Rechazar explícitamente respuestas HTML, XML o JSON antes de leer como imagen
      const ctLower = contentType.toLowerCase();
      if (
        ctLower.includes('text/html') ||
        ctLower.includes('application/xml') ||
        ctLower.includes('text/xml') ||
        ctLower.includes('application/json') ||
        ctLower.includes('text/plain')
      ) {
        throw new TerrainDiagnosticError({
          url,
          source: SOURCE_LABEL,
          format: FORMAT_LABEL,
          stage: 'http_validation',
          httpStatus: response.status,
          contentType,
          reason: `Tipo MIME inesperado (${contentType}); se esperaba image/png para teselas Terrarium.`,
        });
      }

      const arrayBuffer = await response.arrayBuffer();
      if (signal?.aborted) {
        throw new DOMException('Operación cancelada por el usuario.', 'AbortError');
      }

      assertBufferBounds(arrayBuffer, 0, arrayBuffer.byteLength, {
        url,
        source: SOURCE_LABEL,
        format: FORMAT_LABEL,
        stage: 'signature_validation',
      });

      const bytes = new Uint8Array(arrayBuffer);
      const { width: ihdrW, height: ihdrH } = validatePngBytes(
        bytes,
        url,
        SOURCE_LABEL,
        response.status,
        contentType
      );

      if (ihdrW !== TERRARIUM_TILE_SIZE || ihdrH !== TERRARIUM_TILE_SIZE) {
        throw new TerrainDiagnosticError({
          url,
          source: SOURCE_LABEL,
          format: FORMAT_LABEL,
          stage: 'signature_validation',
          httpStatus: response.status,
          contentType,
          byteLength: bytes.byteLength,
          reason: `Dimensiones IHDR inválidas (${ihdrW}×${ihdrH}; esperado ${TERRARIUM_TILE_SIZE}×${TERRARIUM_TILE_SIZE}).`,
        });
      }

      // Decodificar estrictamente vía ImageBitmap o Canvas 2D (nunca GeoTIFF.js)
      const blob = new Blob([bytes], { type: 'image/png' });
      let elevations: Float32Array;

      if (typeof createImageBitmap === 'function') {
        let bitmap: ImageBitmap;
        try {
          bitmap = await createImageBitmap(blob);
        } catch (decodeErr) {
          throw new TerrainDiagnosticError({
            url,
            source: SOURCE_LABEL,
            format: FORMAT_LABEL,
            stage: 'png_decode',
            httpStatus: response.status,
            contentType,
            byteLength: bytes.byteLength,
            reason: 'No fue posible decodificar los bytes PNG con createImageBitmap (archivo incompleto o corrupto).',
            technicalDetail: decodeErr instanceof Error ? decodeErr.message : String(decodeErr),
          });
        }
        try {
          elevations = decodeImageBitmapToElevations(bitmap, url);
        } finally {
          bitmap.close();
        }
      } else if (typeof Image !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const objectUrl = URL.createObjectURL(blob);
        try {
          const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.crossOrigin = 'anonymous';
            el.onload = () => resolve(el);
            el.onerror = () =>
              reject(
                new TerrainDiagnosticError({
                  url,
                  source: SOURCE_LABEL,
                  format: FORMAT_LABEL,
                  stage: 'png_decode',
                  httpStatus: response.status,
                  contentType,
                  byteLength: bytes.byteLength,
                  reason: 'El navegador no pudo decodificar la imagen PNG Terrarium mediante HTMLImageElement.',
                })
              );
            el.src = objectUrl;
          });
          elevations = decodeImageBitmapToElevations(img, url);
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      } else {
        throw new TerrainDiagnosticError({
          url,
          source: SOURCE_LABEL,
          format: FORMAT_LABEL,
          stage: 'png_decode',
          reason: 'El entorno de ejecución no dispone de ImageBitmap ni Canvas 2D para decodificar PNG.',
        });
      }

      return elevations;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      lastError = err;
      const isRetryableNetwork =
        err instanceof TerrainDiagnosticError && err.diagnostic.stage === 'network_fetch';
      if (isRetryableNetwork && attempt < MAX_FETCH_RETRIES) {
        await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
        continue;
      }
      break;
    }
  }

  const finalErr =
    lastError instanceof TerrainDiagnosticError
      ? lastError
      : new TerrainDiagnosticError({
          url,
          source: SOURCE_LABEL,
          format: FORMAT_LABEL,
          stage: 'png_decode',
          reason:
            lastError instanceof Error
              ? lastError.message
              : 'Error inesperado al descargar o decodificar la tesela PNG Terrarium.',
        });

  lastTerrariumDiagnostic = finalErr;
  throw finalErr;
}

/**
 * Descarga y decodifica una tesela AWS Terrarium 256×256 en Float32Array (metros).
 * Usa caché LRU, deduplicación de peticiones simultáneas, validación binaria PNG y diagnóstico estructurado.
 */
export async function fetchTerrariumTile(
  z: number,
  x: number,
  y: number,
  signal?: AbortSignal,
  options: { throwOnError?: boolean } = {}
): Promise<Float32Array | null> {
  const clampedZ = Math.max(TERRARIUM_MIN_ZOOM, Math.min(TERRARIUM_MAX_ZOOM, Math.round(z)));
  const n = Math.pow(2, clampedZ);
  if (y < 0 || y >= n) return null;
  const wrappedX = ((x % n) + n) % n;
  const key = `${clampedZ}/${wrappedX}/${y}`;

  const cached = tileCache.get(key);
  if (cached && cached.data.length === TERRARIUM_TILE_SIZE * TERRARIUM_TILE_SIZE) {
    touchCache(key, cached.data);
    return cached.data;
  }

  let promise = inFlightTiles.get(key);
  if (!promise) {
    const url = getTerrariumTileUrl(clampedZ, wrappedX, y);
    promise = downloadAndDecodeTerrariumPng(url, signal)
      .then((elevations) => {
        touchCache(key, elevations);
        return elevations;
      })
      .finally(() => {
        inFlightTiles.delete(key);
      });
    inFlightTiles.set(key, promise);
  }

  try {
    return await promise;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      if (options.throwOnError) throw err;
      return null;
    }
    if (options.throwOnError) {
      throw err;
    }
    return null;
  }
}

export interface PaddedTileResult {
  padded: Float32Array; // 258 × 258
  dxPerRowM: Float32Array; // 256
  dyPerRowM: Float32Array; // 256
  bounds: GeoBounds;
  incompleteNeighbors: number;
}

/**
 * Construye una matriz de elevación 258×258 incorporando el halo de 1 píxel de las 8 teselas adyacentes
 * para eliminar discontinuidades en bordes. Si una tesela vecina falla o excede el polo, sus píxeles de halo
 * se marcan estrictamente como NaN (nunca 0 ni valores clonados ficticios).
 */
export async function fetchPaddedTerrariumTile(
  z: number,
  x: number,
  y: number,
  signal?: AbortSignal,
  options: { throwOnCenterError?: boolean } = {}
): Promise<PaddedTileResult | null> {
  const clampedZ = Math.max(TERRARIUM_MIN_ZOOM, Math.min(TERRARIUM_MAX_ZOOM, Math.round(z)));
  const S = TERRARIUM_TILE_SIZE;
  const expectedTileLen = S * S;

  const center = await fetchTerrariumTile(clampedZ, x, y, signal, {
    throwOnError: options.throwOnCenterError,
  });
  if (!center || center.length !== expectedTileLen || signal?.aborted) return null;

  const neighbors = await Promise.all([
    fetchTerrariumTile(clampedZ, x - 1, y - 1, signal),
    fetchTerrariumTile(clampedZ, x, y - 1, signal),
    fetchTerrariumTile(clampedZ, x + 1, y - 1, signal),
    fetchTerrariumTile(clampedZ, x - 1, y, signal),
    fetchTerrariumTile(clampedZ, x + 1, y, signal),
    fetchTerrariumTile(clampedZ, x - 1, y + 1, signal),
    fetchTerrariumTile(clampedZ, x, y + 1, signal),
    fetchTerrariumTile(clampedZ, x + 1, y + 1, signal),
  ]);

  if (signal?.aborted) return null;

  const [tl, tc, tr, ml, mr, bl, bc, br] = neighbors.map((t) =>
    t && t.length === expectedTileLen ? t : null
  );
  const incompleteNeighbors = [tl, tc, tr, ml, mr, bl, bc, br].filter((t) => t === null).length;

  const PW = S + 2;
  const padded = new Float32Array(PW * PW);
  padded.fill(Number.NaN);

  // Centro (256 × 256)
  for (let row = 0; row < S; row++) {
    const srcOffset = row * S;
    const dstOffset = (row + 1) * PW + 1;
    padded.set(center.subarray(srcOffset, srcOffset + S), dstOffset);
  }

  // Borde superior e inferior (solo datos reales de teselas vecinas; NaN si faltan)
  for (let col = 0; col < S; col++) {
    if (tc) padded[col + 1] = tc[(S - 1) * S + col];
    if (bc) padded[(S + 1) * PW + (col + 1)] = bc[col];
  }

  // Borde izquierdo y derecho
  for (let row = 0; row < S; row++) {
    if (ml) padded[(row + 1) * PW] = ml[row * S + (S - 1)];
    if (mr) padded[(row + 1) * PW + (S + 1)] = mr[row * S];
  }

  // 4 esquinas
  if (tl) padded[0] = tl[S * S - 1];
  if (tr) padded[PW - 1] = tr[(S - 1) * S];
  if (bl) padded[(S + 1) * PW] = bl[S - 1];
  if (br) padded[(S + 1) * PW + (S + 1)] = br[0];

  // Resolución horizontal en metros por cada fila (variación real con la latitud)
  const dxPerRowM = new Float32Array(S);
  const dyPerRowM = new Float32Array(S);
  for (let row = 0; row < S; row++) {
    const { lat } = tileFloatToLngLat(x + 0.5, y + (row + 0.5) / S, clampedZ);
    const mpp = webMercatorMetersPerPixel(lat, clampedZ);
    dxPerRowM[row] = mpp;
    dyPerRowM[row] = mpp;
  }

  assertPaddedRasterMatrixValid(
    padded,
    S,
    S,
    dxPerRowM,
    dyPerRowM,
    SOURCE_LABEL,
    getTerrariumTileUrl(clampedZ, ((x % Math.pow(2, clampedZ)) + Math.pow(2, clampedZ)) % Math.pow(2, clampedZ), y)
  );

  return {
    padded,
    dxPerRowM,
    dyPerRowM,
    bounds: tileToGeoBounds(clampedZ, x, y),
    incompleteNeighbors,
  };
}

export interface Point3x3Sample {
  z: [number, number, number, number, number, number, number, number, number];
  dxM: number;
  dyM: number;
  resolutionM: number;
  zoomUsed: number;
  tpiMultiscale?: number | null;
  tpiRadiusCells?: TpiWindowRadius;
}

/**
 * Extrae una vecindad exacta 3×3 en torno a (lat, lng) respetando teselas adyacentes
 * y devolviendo el espaciado horizontal real en metros a la latitud consultada.
 * Si tpiRadiusCells > 1, evalúa el TPI multiescala en la ventana (2r+1)×(2r+1) en píxeles reales.
 */
export async function sampleTerrariumPoint3x3(
  lat: number,
  lng: number,
  preferredZoom = 13,
  signal?: AbortSignal,
  tpiRadiusCells: TpiWindowRadius = 1
): Promise<Point3x3Sample | null> {
  const z = Math.max(TERRARIUM_MIN_ZOOM, Math.min(TERRARIUM_MAX_ZOOM, Math.round(preferredZoom)));
  const { tx, ty } = lngLatToTileFloat(lng, lat, z);
  const tileX = Math.floor(tx);
  const tileY = Math.floor(ty);
  const px = Math.max(0, Math.min(255, Math.floor((tx - tileX) * TERRARIUM_TILE_SIZE)));
  const py = Math.max(0, Math.min(255, Math.floor((ty - tileY) * TERRARIUM_TILE_SIZE)));

  const tile = await fetchPaddedTerrariumTile(z, tileX, tileY, signal, {
    throwOnCenterError: true,
  });
  if (!tile) return null;

  const PW = TERRARIUM_TILE_SIZE + 2;
  const cx = px + 1;
  const cy = py + 1;
  const p = tile.padded;
  const z5 = p[cy * PW + cx];

  const mpp = webMercatorMetersPerPixel(lat, z);

  let tpiMultiscale: number | null | undefined = undefined;
  if (tpiRadiusCells > 1 && Number.isFinite(z5)) {
    const r = tpiRadiusCells;
    const gx0 = tileX * TERRARIUM_TILE_SIZE + px;
    const gy0 = tileY * TERRARIUM_TILE_SIZE + py;

    // Identificar teselas requeridas para el radio r
    const neededTiles = new Map<string, { tx: number; ty: number }>();
    for (let dy = -r; dy <= r; dy++) {
      const gy = gy0 + dy;
      const nty = Math.floor(gy / TERRARIUM_TILE_SIZE);
      for (let dx = -r; dx <= r; dx++) {
        const gx = gx0 + dx;
        const ntx = Math.floor(gx / TERRARIUM_TILE_SIZE);
        neededTiles.set(`${ntx},${nty}`, { tx: ntx, ty: nty });
      }
    }

    const tileMap = new Map<string, Float32Array | null>();
    await Promise.all(
      Array.from(neededTiles.values()).map(async ({ tx: ntx, ty: nty }) => {
        const data = await fetchTerrariumTile(z, ntx, nty, signal);
        tileMap.set(`${ntx},${nty}`, data);
      })
    );

    let sum = 0;
    let count = 0;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx === 0 && dy === 0) continue;
        const gx = gx0 + dx;
        const gy = gy0 + dy;
        const ntx = Math.floor(gx / TERRARIUM_TILE_SIZE);
        const nty = Math.floor(gy / TERRARIUM_TILE_SIZE);
        const tData = tileMap.get(`${ntx},${nty}`);
        if (!tData) continue;
        const lx = gx - ntx * TERRARIUM_TILE_SIZE;
        const ly = gy - nty * TERRARIUM_TILE_SIZE;
        const v = tData[ly * TERRARIUM_TILE_SIZE + lx];
        if (Number.isFinite(v)) {
          sum += v;
          count += 1;
        }
      }
    }
    const minRequired = Math.max(4, Math.floor(((2 * r + 1) * (2 * r + 1) - 1) * 0.25));
    tpiMultiscale = count >= minRequired ? z5 - sum / count : null;
  }

  return {
    z: [
      p[(cy - 1) * PW + (cx - 1)],
      p[(cy - 1) * PW + cx],
      p[(cy - 1) * PW + (cx + 1)],
      p[cy * PW + (cx - 1)],
      z5,
      p[cy * PW + (cx + 1)],
      p[(cy + 1) * PW + (cx - 1)],
      p[(cy + 1) * PW + cx],
      p[(cy + 1) * PW + (cx + 1)],
    ],
    dxM: mpp,
    dyM: mpp,
    resolutionM: mpp,
    zoomUsed: z,
    tpiMultiscale,
    tpiRadiusCells,
  };
}

export interface PaddedRegionResult {
  paddedElevations: Float32Array;
  width: number;
  height: number;
  bounds: GeoBounds;
  nativeGrid?: NativeGridMetadata;
  dxPerRowM: Float32Array;
  dyPerRowM: Float32Array;
  zoomUsed: number;
  approxResolutionM: number;
  failedTilesCount?: number;
}

/**
 * Extrae una matriz continua y cosida con halo de 1 píxel para una región geográfica arbitraria.
 * Selecciona un nivel de zoom piramidal de AWS Terrarium acorde a la extensión solicitada y valida
 * todas las dimensiones antes de devolver la matriz.
 */
export async function extractTerrariumRegionPadded(
  bounds: GeoBounds,
  maxPixels = 320_000,
  preferredMaxZoom = 14,
  onProgress?: (pct: number) => void,
  signal?: AbortSignal
): Promise<PaddedRegionResult> {
  const safeNorth = Math.min(85, Math.max(-85, bounds.north));
  const safeSouth = Math.min(85, Math.max(-85, bounds.south));
  const safeWest = Math.max(-180, Math.min(180, bounds.west));
  const safeEast = Math.max(-180, Math.min(180, bounds.east));

  if (safeNorth <= safeSouth || safeEast <= safeWest) {
    throw new TerrainDiagnosticError({
      url: AWS_TERRARIUM_URL_TEMPLATE,
      source: SOURCE_LABEL,
      format: FORMAT_LABEL,
      stage: 'matrix_validation',
      reason: 'La extensión geográfica solicitada es inválida o tiene área nula.',
    });
  }

  let chosenZoom = Math.min(TERRARIUM_MAX_ZOOM, Math.max(4, preferredMaxZoom));
  let xMinPx = 0;
  let xMaxPx = 0;
  let yMinPx = 0;
  let yMaxPx = 0;

  while (chosenZoom >= 4) {
    const nw = lngLatToTileFloat(safeWest, safeNorth, chosenZoom);
    const se = lngLatToTileFloat(safeEast, safeSouth, chosenZoom);
    xMinPx = Math.floor(nw.tx * TERRARIUM_TILE_SIZE);
    xMaxPx = Math.ceil(se.tx * TERRARIUM_TILE_SIZE);
    yMinPx = Math.floor(nw.ty * TERRARIUM_TILE_SIZE);
    yMaxPx = Math.ceil(se.ty * TERRARIUM_TILE_SIZE);

    const w = Math.max(2, xMaxPx - xMinPx);
    const h = Math.max(2, yMaxPx - yMinPx);
    const tilesX =
      Math.floor((xMaxPx + 1) / TERRARIUM_TILE_SIZE) -
      Math.floor((xMinPx - 1) / TERRARIUM_TILE_SIZE) +
      1;
    const tilesY =
      Math.floor((yMaxPx + 1) / TERRARIUM_TILE_SIZE) -
      Math.floor((yMinPx - 1) / TERRARIUM_TILE_SIZE) +
      1;

    if (w * h <= maxPixels && tilesX * tilesY <= 64) {
      break;
    }
    chosenZoom -= 1;
  }

  const width = Math.max(2, xMaxPx - xMinPx);
  const height = Math.max(2, yMaxPx - yMinPx);

  const pxStart = xMinPx - 1;
  const pxEnd = xMaxPx;
  const pyStart = yMinPx - 1;
  const pyEnd = yMaxPx;

  const tileXStart = Math.floor(pxStart / TERRARIUM_TILE_SIZE);
  const tileXEnd = Math.floor(pxEnd / TERRARIUM_TILE_SIZE);
  const tileYStart = Math.floor(pyStart / TERRARIUM_TILE_SIZE);
  const tileYEnd = Math.floor(pyEnd / TERRARIUM_TILE_SIZE);

  const tileCoords: Array<{ tx: number; ty: number }> = [];
  for (let ty = tileYStart; ty <= tileYEnd; ty++) {
    for (let tx = tileXStart; tx <= tileXEnd; tx++) {
      tileCoords.push({ tx, ty });
    }
  }

  const fetched = new Map<string, Float32Array | null>();
  const batchSize = 6;
  let completed = 0;
  let succeededCount = 0;
  let failedTilesCount = 0;
  let firstError: TerrainDiagnosticError | null = null;

  for (let i = 0; i < tileCoords.length; i += batchSize) {
    if (signal?.aborted) {
      throw new DOMException('Operación cancelada por el usuario.', 'AbortError');
    }
    const batch = tileCoords.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async ({ tx, ty }) => {
        try {
          const data = await fetchTerrariumTile(chosenZoom, tx, ty, signal, {
            throwOnError: true,
          });
          fetched.set(`${tx},${ty}`, data);
          if (data) succeededCount += 1;
          else failedTilesCount += 1;
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') throw err;
          fetched.set(`${tx},${ty}`, null);
          failedTilesCount += 1;
          if (!firstError && err instanceof TerrainDiagnosticError) {
            firstError = err;
          }
        } finally {
          completed += 1;
          onProgress?.(Math.min(45, Math.round((completed / tileCoords.length) * 45)));
        }
      })
    );
  }

  if (signal?.aborted) {
    throw new DOMException('Operación cancelada por el usuario.', 'AbortError');
  }

  if (succeededCount === 0) {
    if (firstError) throw firstError;
    throw new TerrainDiagnosticError({
      url: AWS_TERRARIUM_URL_TEMPLATE,
      source: SOURCE_LABEL,
      format: FORMAT_LABEL,
      stage: 'network_fetch',
      reason: `No se pudo descargar ninguna tesela Terrarium válida (${failedTilesCount} fallidas en z=${chosenZoom}).`,
    });
  }

  const pw = width + 2;
  const ph = height + 2;
  const paddedElevations = new Float32Array(pw * ph);
  paddedElevations.fill(Number.NaN);

  for (let py = 0; py < ph; py++) {
    const globalY = pyStart + py;
    const ty = Math.floor(globalY / TERRARIUM_TILE_SIZE);
    const localY = globalY - ty * TERRARIUM_TILE_SIZE;

    for (let px = 0; px < pw; px++) {
      const globalX = pxStart + px;
      const tx = Math.floor(globalX / TERRARIUM_TILE_SIZE);
      const localX = globalX - tx * TERRARIUM_TILE_SIZE;
      const tile = fetched.get(`${tx},${ty}`);
      if (
        tile &&
        tile.length === TERRARIUM_TILE_SIZE * TERRARIUM_TILE_SIZE &&
        localX >= 0 &&
        localX < TERRARIUM_TILE_SIZE &&
        localY >= 0 &&
        localY < TERRARIUM_TILE_SIZE
      ) {
        paddedElevations[py * pw + px] = tile[localY * TERRARIUM_TILE_SIZE + localX];
      }
    }
  }

  const actualNW = tileFloatToLngLat(
    xMinPx / TERRARIUM_TILE_SIZE,
    yMinPx / TERRARIUM_TILE_SIZE,
    chosenZoom
  );
  const actualSE = tileFloatToLngLat(
    xMaxPx / TERRARIUM_TILE_SIZE,
    yMaxPx / TERRARIUM_TILE_SIZE,
    chosenZoom
  );

  const dxPerRowM = new Float32Array(height);
  const dyPerRowM = new Float32Array(height);
  let resAccum = 0;

  for (let row = 0; row < height; row++) {
    const { lat } = tileFloatToLngLat(
      (xMinPx + width * 0.5) / TERRARIUM_TILE_SIZE,
      (yMinPx + row + 0.5) / TERRARIUM_TILE_SIZE,
      chosenZoom
    );
    const mpp = webMercatorMetersPerPixel(lat, chosenZoom);
    dxPerRowM[row] = mpp;
    dyPerRowM[row] = mpp;
    resAccum += mpp;
  }

  assertPaddedRasterMatrixValid(
    paddedElevations,
    width,
    height,
    dxPerRowM,
    dyPerRowM,
    SOURCE_LABEL,
    `aws-terrarium-z${chosenZoom}`
  );

  const worldPixels = Math.pow(2, chosenZoom) * TERRARIUM_TILE_SIZE;
  const mercMinX = (xMinPx / worldPixels) * (2 * WEB_MERCATOR_HALF_WORLD) - WEB_MERCATOR_HALF_WORLD;
  const mercMaxX = (xMaxPx / worldPixels) * (2 * WEB_MERCATOR_HALF_WORLD) - WEB_MERCATOR_HALF_WORLD;
  const mercMaxY = WEB_MERCATOR_HALF_WORLD - (yMinPx / worldPixels) * (2 * WEB_MERCATOR_HALF_WORLD);
  const mercMinY = WEB_MERCATOR_HALF_WORLD - (yMaxPx / worldPixels) * (2 * WEB_MERCATOR_HALF_WORLD);

  return {
    paddedElevations,
    width,
    height,
    bounds: {
      north: actualNW.lat,
      west: actualNW.lng,
      south: actualSE.lat,
      east: actualSE.lng,
    },
    nativeGrid: {
      crsCode: 'EPSG:3857',
      epsgCode: 3857,
      isProjected: true,
      bounds: {
        minX: mercMinX,
        minY: mercMinY,
        maxX: mercMaxX,
        maxY: mercMaxY,
      },
      linearUnitToMeters: 1,
    },
    dxPerRowM,
    dyPerRowM,
    zoomUsed: chosenZoom,
    approxResolutionM: resAccum / height,
    failedTilesCount,
  };
}

export interface ProfileSamplingOptions {
  mode?: ProfileAnalysisMode;
  intervalMeters?: number | null;
  analysisZoom?: AnalysisResolutionZoom;
  maxSamples?: number;
}

/**
 * Genera muestras equidistantes a lo largo de una polilínea y muestrea su altitud
 * por interpolación bilineal sobre AWS Terrain Tiles sin fabricar valores cuando hay NoData.
 */
export async function sampleTerrariumProfile(
  vertices: Coordinates[],
  maxSamplesOrOptions: number | ProfileSamplingOptions = 220,
  onProgress?: (pct: number) => void,
  signal?: AbortSignal
): Promise<{
  sampleCoords: Coordinates[];
  sampleElevations: Float32Array;
  cellSizeMeters: number;
  zoomUsed: number;
}> {
  if (vertices.length < 2) {
    throw new Error('Se requieren al menos dos vértices para generar un perfil topográfico.');
  }

  const opts: ProfileSamplingOptions =
    typeof maxSamplesOrOptions === 'number'
      ? { maxSamples: maxSamplesOrOptions, mode: 'detailed' }
      : maxSamplesOrOptions;
  const mode: ProfileAnalysisMode = opts.mode ?? 'detailed';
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

  if (totalDistM < 1) {
    throw new Error('La longitud de la trayectoria es demasiado corta (< 1 m).');
  }

  // Elegir zoom de análisis independiente del zoom visual del mapa
  let zoom: number;
  if (typeof opts.analysisZoom === 'number') {
    zoom = Math.max(10, Math.min(TERRARIUM_MAX_ZOOM, opts.analysisZoom));
  } else {
    zoom = mode === 'detailed' ? 14 : 13;
    if (totalDistM > 300_000) zoom = mode === 'detailed' ? 10 : 9;
    else if (totalDistM > 120_000) zoom = mode === 'detailed' ? 11 : 10;
    else if (totalDistM > 45_000) zoom = mode === 'detailed' ? 12 : 11;
    else if (totalDistM > 18_000) zoom = mode === 'detailed' ? 13 : 12;
    else if (totalDistM > 5_000) zoom = mode === 'detailed' ? 14 : 13;
  }

  // Limitar explosión de teselas en trayectorias muy largas
  const midLat = vertices[Math.floor(vertices.length / 2)].lat;
  while (zoom > 9) {
    const mpp = webMercatorMetersPerPixel(midLat, zoom);
    const approxTiles = Math.ceil(totalDistM / (mpp * TERRARIUM_TILE_SIZE));
    const tileCap = mode === 'fast' ? 24 : 72;
    if (approxTiles <= tileCap) break;
    zoom -= 1;
  }

  const mppAtZoom = webMercatorMetersPerPixel(midLat, zoom);
  let targetSamples: number;
  if (opts.intervalMeters && Number.isFinite(opts.intervalMeters) && opts.intervalMeters > 0) {
    targetSamples = Math.max(2, Math.round(totalDistM / opts.intervalMeters) + 1);
  } else {
    const autoStep = mode === 'fast' ? Math.max(30, mppAtZoom * 2) : Math.max(10, mppAtZoom);
    targetSamples = Math.max(24, Math.round(totalDistM / autoStep) + 1);
  }

  const sampleCount = Math.max(2, Math.min(maxAllowed, targetSamples));
  const stepM = totalDistM / (sampleCount - 1);

  const sampleCoords: Coordinates[] = [];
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
  }

  // Identificar teselas únicas necesarias usando exactamente el mismo desplazamiento (-0.5)
  // que la interpolación bilineal para evitar faltantes en costuras de teselas.
  const neededKeys = new Map<string, { tx: number; ty: number }>();
  for (const pt of sampleCoords) {
    const { tx, ty } = lngLatToTileFloat(pt.lng, pt.lat, zoom);
    const gx = tx * TERRARIUM_TILE_SIZE - 0.5;
    const gy = ty * TERRARIUM_TILE_SIZE - 0.5;
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    for (let dy = 0; dy <= 1; dy++) {
      for (let dx = 0; dx <= 1; dx++) {
        const tileX = Math.floor((x0 + dx) / TERRARIUM_TILE_SIZE);
        const tileY = Math.floor((y0 + dy) / TERRARIUM_TILE_SIZE);
        neededKeys.set(`${tileX},${tileY}`, { tx: tileX, ty: tileY });
      }
    }
  }

  const tileList = Array.from(neededKeys.values());
  const tilesMap = new Map<string, Float32Array | null>();
  let loaded = 0;
  let succeededCount = 0;
  let firstError: TerrainDiagnosticError | null = null;

  for (let i = 0; i < tileList.length; i += 6) {
    if (signal?.aborted) {
      throw new DOMException('Cálculo del perfil cancelado.', 'AbortError');
    }
    const batch = tileList.slice(i, i + 6);
    await Promise.all(
      batch.map(async ({ tx, ty }) => {
        try {
          const data = await fetchTerrariumTile(zoom, tx, ty, signal, {
            throwOnError: true,
          });
          tilesMap.set(`${tx},${ty}`, data);
          if (data) succeededCount += 1;
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') throw err;
          tilesMap.set(`${tx},${ty}`, null);
          if (!firstError && err instanceof TerrainDiagnosticError) {
            firstError = err;
          }
        } finally {
          loaded += 1;
          onProgress?.(Math.min(70, Math.round((loaded / tileList.length) * 70)));
        }
      })
    );
  }

  if (succeededCount === 0 && firstError) {
    throw firstError;
  }

  const readGlobalPx = (gx: number, gy: number): number => {
    const tileX = Math.floor(gx / TERRARIUM_TILE_SIZE);
    const tileY = Math.floor(gy / TERRARIUM_TILE_SIZE);
    const tile = tilesMap.get(`${tileX},${tileY}`);
    if (!tile || tile.length !== TERRARIUM_TILE_SIZE * TERRARIUM_TILE_SIZE) return Number.NaN;
    const lx = gx - tileX * TERRARIUM_TILE_SIZE;
    const ly = gy - tileY * TERRARIUM_TILE_SIZE;
    if (lx < 0 || lx >= TERRARIUM_TILE_SIZE || ly < 0 || ly >= TERRARIUM_TILE_SIZE) {
      return Number.NaN;
    }
    return tile[ly * TERRARIUM_TILE_SIZE + lx];
  };

  const sampleElevations = new Float32Array(sampleCoords.length);
  for (let i = 0; i < sampleCoords.length; i++) {
    const pt = sampleCoords[i];
    const { tx, ty } = lngLatToTileFloat(pt.lng, pt.lat, zoom);
    const gx = tx * TERRARIUM_TILE_SIZE - 0.5;
    const gy = ty * TERRARIUM_TILE_SIZE - 0.5;
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const fx = gx - x0;
    const fy = gy - y0;

    const z00 = readGlobalPx(x0, y0);
    const z10 = readGlobalPx(x0 + 1, y0);
    const z01 = readGlobalPx(x0, y0 + 1);
    const z11 = readGlobalPx(x0 + 1, y0 + 1);

    if (
      Number.isFinite(z00) &&
      Number.isFinite(z10) &&
      Number.isFinite(z01) &&
      Number.isFinite(z11)
    ) {
      const top = z00 * (1 - fx) + z10 * fx;
      const bot = z01 * (1 - fx) + z11 * fx;
      sampleElevations[i] = top * (1 - fy) + bot * fy;
    } else {
      // Sin interpolación parcial inventada; usar el píxel más cercano solo si es válido, o NaN
      const nearestX = Math.round(gx);
      const nearestY = Math.round(gy);
      const zn = readGlobalPx(nearestX, nearestY);
      sampleElevations[i] = Number.isFinite(zn) ? zn : Number.NaN;
    }
  }

  const midPt = sampleCoords[Math.floor(sampleCoords.length / 2)];
  return {
    sampleCoords,
    sampleElevations,
    cellSizeMeters: webMercatorMetersPerPixel(midPt.lat, zoom),
    zoomUsed: zoom,
  };
}
