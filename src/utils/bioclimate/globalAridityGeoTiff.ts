import { fromArrayBuffer, fromBlob, fromUrl } from 'geotiff';
import proj4 from 'proj4';
import type { Coordinates } from '../../types';
import type { GlobalAridityLayerKind, GlobalAridityV3Sample } from '../../types/bioclimate';
import { classifyUnepAridityIndex } from './bioclimateAnalysis';

export const GLOBAL_ARIDITY_V3_REFERENCE_URL =
  'https://www.global-ai-pet.org/global-aridity-index-pet-database/';

export const GLOBAL_ARIDITY_V3_PERIOD = '1970–2000 (Global AI & PET v3 / WorldClim 2.1)';

/**
 * Detecta el tipo de capa y el factor de escala estándar de Global Aridity Index & PET Database v3
 * a partir del nombre del archivo o URL (sin inventar URLs ni valores).
 * - Capas de Aridity Index v3 (p. ej. `ai_v3_yr.tif`, `ai_v3_01.tif`): enteros escalados ×10,000 → factor 0.0001.
 * - Capas de ET0 v3 (p. ej. `et0_v3_yr.tif`, `et0_v3_01.tif`): mm/año o mm/mes → factor 1.0.
 */
export function inferGlobalAridityLayerMetadata(nameOrUrl: string): {
  layerKind: GlobalAridityLayerKind;
  defaultScaleFactor: number;
} {
  const lower = nameOrUrl.toLowerCase();
  if (/(?:^|[/\\_-])et0(?:[_.-]|$)|pet[_.-]|evap/.test(lower)) {
    return { layerKind: 'et0_v3', defaultScaleFactor: 1 };
  }
  if (/(?:^|[/\\_-])ai(?:[_.-]|$)|aridity/.test(lower)) {
    return { layerKind: 'ai_v3', defaultScaleFactor: 0.0001 };
  }
  return { layerKind: 'ai_v3', defaultScaleFactor: 0.0001 };
}

export interface SampleGlobalAridityOptions {
  coords: Coordinates;
  layerKind: GlobalAridityLayerKind;
  scaleFactor: number;
  activeNormalPeriod?: string;
}

function projectWgs84ToRasterCrs(
  coords: Coordinates,
  geoKeys: Record<string, unknown>
): { x: number; y: number; crsText: string } {
  const projectedCs = Number(geoKeys.ProjectedCSTypeGeoKey || 0);
  const geographicCs = Number(geoKeys.GeographicTypeGeoKey || 4326);

  if (!projectedCs || projectedCs === 32767) {
    return {
      x: coords.lng,
      y: coords.lat,
      crsText: `EPSG:${geographicCs || 4326} (WGS 84 geográfico)`,
    };
  }

  if (projectedCs === 3857) {
    const [x, y] = proj4('EPSG:4326', 'EPSG:3857', [coords.lng, coords.lat]);
    return { x, y, crsText: 'EPSG:3857 (Web Mercator)' };
  }

  // Zonas UTM Norte (32601–32660) y Sur (32701–32760)
  if ((projectedCs >= 32601 && projectedCs <= 32660) || (projectedCs >= 32701 && projectedCs <= 32760)) {
    const isSouth = projectedCs >= 32701;
    const zone = projectedCs - (isSouth ? 32700 : 32600);
    const projStr = `+proj=utm +zone=${zone} ${isSouth ? '+south ' : ''}+datum=WGS84 +units=m +no_defs`;
    const [x, y] = proj4('EPSG:4326', projStr, [coords.lng, coords.lat]);
    return { x, y, crsText: `EPSG:${projectedCs} (UTM ${zone}${isSouth ? 'S' : 'N'})` };
  }

  throw new Error(
    `El GeoTIFF utiliza un CRS proyectado no soportado automáticamente (EPSG:${projectedCs}). Convierta el archivo a EPSG:4326 (WGS84), formato nativo de Global AI & PET v3.`
  );
}

/**
 * Muestrea exactamente el píxel correspondiente a `coords` en un GeoTIFF local (File/Blob/ArrayBuffer)
 * o en un Cloud Optimized GeoTIFF (COG) alojado por el usuario, leyendo únicamente la ventana 1×1.
 */
export async function sampleGlobalAridityGeoTiff(
  source: File | Blob | ArrayBuffer | string,
  sourceLabel: string,
  options: SampleGlobalAridityOptions
): Promise<GlobalAridityV3Sample> {
  const sourceType: 'local_file' | 'cog_url' =
    typeof source === 'string' ? 'cog_url' : 'local_file';

  if (typeof source === 'string') {
    const trimmed = source.trim();
    if (!/^https?:\/\//i.test(trimmed)) {
      throw new Error('La URL del archivo COG debe iniciar con https:// o http://.');
    }
  }

  if (!Number.isFinite(options.scaleFactor) || options.scaleFactor <= 0) {
    throw new Error('El factor de escala debe ser un número estrictamente positivo.');
  }

  let tiff;
  try {
    if (typeof source === 'string') {
      tiff = await fromUrl(source.trim(), { allowFullFile: true });
    } else if (source instanceof ArrayBuffer) {
      tiff = await fromArrayBuffer(source);
    } else {
      tiff = await fromBlob(source);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Error desconocido al abrir GeoTIFF';
    throw new Error(
      sourceType === 'cog_url'
        ? `No se pudo leer el COG remoto (verifique CORS, permisos HTTP Range y formato GeoTIFF): ${msg}`
        : `No se pudo leer el archivo GeoTIFF local: ${msg}`
    );
  }

  const image = await tiff.getImage();
  const width = image.getWidth();
  const height = image.getHeight();
  const bbox = image.getBoundingBox(); // [minX, minY, maxX, maxY]
  const geoKeys = (image.getGeoKeys() || {}) as Record<string, unknown>;
  const rawNoData = image.getGDALNoData();
  const noDataValue =
    typeof rawNoData === 'number' && Number.isFinite(rawNoData) ? rawNoData : null;

  const { x, y, crsText } = projectWgs84ToRasterCrs(options.coords, geoKeys);
  const [minX, minY, maxX, maxY] = bbox;

  if (x < minX || x > maxX || y < minY || y > maxY) {
    throw new Error(
      `Las coordenadas (${options.coords.lat.toFixed(4)}°, ${options.coords.lng.toFixed(4)}°) quedan fuera de la extensión espacial del GeoTIFF [${minY.toFixed(3)}..${maxY.toFixed(3)}, ${minX.toFixed(3)}..${maxX.toFixed(3)}].`
    );
  }

  const resX = Math.abs((maxX - minX) / width);
  const resY = Math.abs((maxY - minY) / height);

  const col = Math.min(width - 1, Math.max(0, Math.floor(((x - minX) / (maxX - minX)) * width)));
  const row = Math.min(height - 1, Math.max(0, Math.floor(((maxY - y) / (maxY - minY)) * height)));

  const rasters = await image.readRasters({
    window: [col, row, col + 1, row + 1],
    samples: [0],
  });

  const band0 = Array.isArray(rasters) ? (rasters[0] as ArrayLike<number>) : (rasters as unknown as ArrayLike<number>);
  const rawVal = band0 && band0.length > 0 ? Number(band0[0]) : NaN;

  const isNoData =
    !Number.isFinite(rawVal) ||
    (noDataValue !== null && Math.abs(rawVal - noDataValue) <= 1e-6) ||
    rawVal < -1e30 ||
    rawVal === -9999 ||
    rawVal === -32768;

  const scaledValue = isNoData ? null : Math.round(rawVal * options.scaleFactor * 10000) / 10000;

  let unepCategory: string | null = null;
  let unepColorHex: string | null = null;
  if (!isNoData && scaledValue !== null && options.layerKind === 'ai_v3' && scaledValue >= 0) {
    const cls = classifyUnepAridityIndex(scaledValue);
    unepCategory = cls.category;
    unepColorHex = cls.colorHex;
  }

  const isGeographic = crsText.includes('4326') || crsText.includes('geográfico');
  const spatialResolutionArcSec = isGeographic ? Math.round(resX * 3600 * 10) / 10 : null;
  const spatialResolutionText = isGeographic
    ? `${spatialResolutionArcSec}″ (~${Math.round(resX * 111320)} m en ecuador · ${resX.toFixed(5)}° × ${resY.toFixed(5)}°)`
    : `${Math.round(resX)} m × ${Math.round(resY)} m`;

  const activePeriod = options.activeNormalPeriod || '1991–2020';
  const comparisonNote = `Referencia cartográfica Global AI & PET v3 (${GLOBAL_ARIDITY_V3_PERIOD}) — periodo distinto a la normal calculada (${activePeriod}); las diferencias pueden reflejar cambio climático entre periodos, resolución espacial (~1 km vs. ~9–55 km) y método de ET₀.`;

  return {
    layerKind: options.layerKind,
    sourceType,
    fileNameOrUrl: sourceLabel,
    rawValue: Number.isFinite(rawVal) ? rawVal : null,
    scaleFactor: options.scaleFactor,
    scaledValue,
    unepCategory,
    unepColorHex,
    noDataValue,
    isNoData,
    spatialResolutionArcSec,
    spatialResolutionText,
    crsText,
    referencePeriod: GLOBAL_ARIDITY_V3_PERIOD,
    sampledCoords: options.coords,
    pixelCol: col,
    pixelRow: row,
    rasterWidth: width,
    rasterHeight: height,
    comparisonNote,
  };
}
