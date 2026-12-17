import { fromArrayBuffer, fromBlob, fromUrl, type GeoTIFF, type GeoTIFFImage } from 'geotiff';
import type { Coordinates } from '../../types';
import type { GeoBounds } from '../../types/terrain';
import type {
  WorldClimBioCode,
  WorldClimPointResult,
  WorldClimSourceMode,
  WorldClimTileEntry,
  WorldClimTileIndex,
  WorldClimVariableReading,
} from '../../types/worldclim';
import { WORLDCLIM_BIO_CODES, WORLDCLIM_VARIABLE_MAP } from '../../data/worldclimVariables';

const CACHE_API_NAME = 'geointegral-worldclim21-tiles-v1';
const MAX_MEMORY_TILES = 36;

export interface DecodedWorldClimTile {
  entry: WorldClimTileEntry;
  tiff: GeoTIFF;
  image: GeoTIFFImage;
  originX: number;
  originY: number;
  resX: number;
  resY: number;
  width: number;
  height: number;
  /** Bandas ya descomprimidas en memoria (índice 0..18) para consultas y renderizado instantáneos */
  decodedBands: Map<number, Float32Array>;
  fromCache: boolean;
}

export interface CustomWorldClimGeoTiffSource {
  mode: 'local_geotiff' | 'custom_url';
  label: string;
  tiff: GeoTIFF;
  image: GeoTIFFImage;
  width: number;
  height: number;
  bandCount: number;
  originX: number;
  originY: number;
  resX: number;
  resY: number;
  bounds: GeoBounds;
  noDataValue: number | null;
}

let cachedIndexPromise: Promise<WorldClimTileIndex> | null = null;
let cachedIndexValue: WorldClimTileIndex | null = null;
const memoryTileCache = new Map<string, DecodedWorldClimTile>();
const inflightTilePromises = new Map<string, Promise<DecodedWorldClimTile>>();

/**
 * Resuelve rutas relativas respetando despliegues estáticos en subrutas de GitHub Pages (base: './').
 */
export function resolveWorldClimAssetUrl(relPath: string): string {
  const clean = relPath.replace(/^\/+/, '');
  if (typeof window !== 'undefined' && window.location) {
    try {
      return new URL(`./${clean}`, window.location.href).href;
    } catch {
      return `./${clean}`;
    }
  }
  return `./${clean}`;
}

async function loadNodeModule<T = Record<string, unknown>>(moduleName: string): Promise<T> {
  // Evita que Vite/Rollup analice estáticamente módulos de Node.js en el paquete del navegador
  const dynamicImport = new Function('m', 'return import(m)') as (m: string) => Promise<T>;
  return dynamicImport(moduleName);
}

/**
 * Carga y valida el índice JSON oficial de bloques geográficos WorldClim 2.1 (2° × 2°).
 */
export async function loadWorldClimTileIndex(): Promise<WorldClimTileIndex> {
  if (cachedIndexValue) return cachedIndexValue;
  if (!cachedIndexPromise) {
    cachedIndexPromise = (async () => {
      // Entorno Node.js (pruebas unitarias científicas sin servidor HTTP)
      if (typeof window === 'undefined') {
        const fs = await loadNodeModule<typeof import('fs')>('node:fs');
        const path = await loadNodeModule<typeof import('path')>('node:path');
        const idxPath = path.resolve(process.cwd(), 'public/data/worldclim21/index.json');
        const parsed = JSON.parse(fs.readFileSync(idxPath, 'utf8')) as WorldClimTileIndex;
        cachedIndexValue = parsed;
        return parsed;
      }

      const url = resolveWorldClimAssetUrl('data/worldclim21/index.json');
      const res = await fetch(url, { cache: 'default' });
      if (!res.ok) {
        throw new Error(
          `No se pudo cargar el índice de bloques WorldClim 2.1 (HTTP ${res.status}). Verifica que public/data/worldclim21/index.json esté publicado.`
        );
      }
      const parsed = (await res.json()) as WorldClimTileIndex;
      if (!parsed || !Array.isArray(parsed.tiles) || parsed.bandCount !== 19) {
        throw new Error('El índice WorldClim 2.1 tiene un formato inválido o incompleto.');
      }
      cachedIndexValue = parsed;
      return parsed;
    })().catch((err) => {
      cachedIndexPromise = null;
      throw err;
    });
  }
  return cachedIndexPromise;
}

export function getWorldClimMemoryCacheStats(): {
  cachedTiles: number;
  maxTiles: number;
  cachedTileIds: string[];
} {
  return {
    cachedTiles: memoryTileCache.size,
    maxTiles: MAX_MEMORY_TILES,
    cachedTileIds: Array.from(memoryTileCache.keys()),
  };
}

export function clearWorldClimTileCache(): void {
  memoryTileCache.clear();
  inflightTilePromises.clear();
}

export function isCoordinateInsideBounds(coords: Coordinates, bounds: GeoBounds): boolean {
  return (
    coords.lng >= bounds.west &&
    coords.lng <= bounds.east &&
    coords.lat >= bounds.south &&
    coords.lat <= bounds.north
  );
}

export function findTileForCoordinate(
  coords: Coordinates,
  index: WorldClimTileIndex
): WorldClimTileEntry | null {
  for (const tile of index.tiles) {
    const inLng =
      coords.lng >= tile.bounds.west &&
      (coords.lng < tile.bounds.east ||
        (tile.bounds.east === index.bounds.east && coords.lng <= tile.bounds.east));
    const inLat =
      coords.lat <= tile.bounds.north &&
      (coords.lat > tile.bounds.south ||
        (tile.bounds.south === index.bounds.south && coords.lat >= tile.bounds.south));
    if (inLng && inLat) return tile;
  }
  return null;
}

export function findTilesIntersectingBounds(
  bounds: GeoBounds,
  index: WorldClimTileIndex
): WorldClimTileEntry[] {
  return index.tiles.filter(
    (tile) =>
      tile.bounds.west < bounds.east &&
      tile.bounds.east > bounds.west &&
      tile.bounds.south < bounds.north &&
      tile.bounds.north > bounds.south
  );
}

function touchLruTile(id: string, tile: DecodedWorldClimTile): void {
  if (memoryTileCache.has(id)) {
    memoryTileCache.delete(id);
  }
  memoryTileCache.set(id, tile);
  while (memoryTileCache.size > MAX_MEMORY_TILES) {
    const oldestKey = memoryTileCache.keys().next().value;
    if (oldestKey) memoryTileCache.delete(oldestKey);
    else break;
  }
}

async function fetchTileArrayBuffer(
  entry: WorldClimTileEntry,
  signal?: AbortSignal
): Promise<{ buffer: ArrayBuffer; fromCache: boolean }> {
  // Soporte directo en Node.js para pruebas científicas reproducibles
  if (typeof window === 'undefined') {
    const fs = await loadNodeModule<typeof import('fs')>('node:fs');
    const path = await loadNodeModule<typeof import('path')>('node:path');
    const filePath = path.resolve(process.cwd(), 'public', entry.path);
    const nodeBuf = fs.readFileSync(filePath);
    const ab = nodeBuf.buffer.slice(nodeBuf.byteOffset, nodeBuf.byteOffset + nodeBuf.byteLength);
    return { buffer: ab, fromCache: false };
  }

  const url = resolveWorldClimAssetUrl(entry.path);

  // 1. Intentar Cache API persistente del navegador (protegido contra SecurityError en iframes restringidos)
  try {
    if (typeof window.caches !== 'undefined') {
      const cache = await window.caches.open(CACHE_API_NAME);
      const cachedRes = await cache.match(url);
      if (cachedRes && cachedRes.ok) {
        const buffer = await cachedRes.arrayBuffer();
        return { buffer, fromCache: true };
      }
    }
  } catch {
    // Ignorar si el navegador restringe Cache API en iframes/modo privado
  }

  // 2. Descarga bajo demanda del bloque GeoTIFF individual (~0.2 - 1.68 MB)
  const response = await fetch(url, { signal, cache: 'force-cache' });
  if (!response.ok) {
    throw new Error(
      `Error al descargar el bloque WorldClim ${entry.id} (HTTP ${response.status}).`
    );
  }

  try {
    if (typeof window.caches !== 'undefined') {
      const cache = await window.caches.open(CACHE_API_NAME);
      await cache.put(url, response.clone());
    }
  } catch {
    // Ignorar error de cuota o restricción de Cache API en iframes
  }

  const buffer = await response.arrayBuffer();
  return { buffer, fromCache: false };
}

/**
 * Carga y decodifica bajo demanda un bloque GeoTIFF multibanda (2° × 2°) con caché en memoria + Cache API.
 */
export async function loadWorldClimTile(
  entry: WorldClimTileEntry,
  signal?: AbortSignal
): Promise<DecodedWorldClimTile> {
  const existing = memoryTileCache.get(entry.id);
  if (existing) {
    touchLruTile(entry.id, existing);
    return { ...existing, fromCache: true };
  }

  const inflight = inflightTilePromises.get(entry.id);
  if (inflight) {
    return inflight;
  }

  const promise = (async () => {
    const { buffer, fromCache } = await fetchTileArrayBuffer(entry, signal);
    const tiff = await fromArrayBuffer(buffer);
    const image = await tiff.getImage(0);
    const [originX, originY] = image.getOrigin();
    const [resX, resY] = image.getResolution();
    const tile: DecodedWorldClimTile = {
      entry,
      tiff,
      image,
      originX,
      originY,
      resX,
      resY,
      width: image.getWidth(),
      height: image.getHeight(),
      decodedBands: new Map(),
      fromCache,
    };
    touchLruTile(entry.id, tile);
    return tile;
  })();

  inflightTilePromises.set(entry.id, promise);
  try {
    return await promise;
  } finally {
    inflightTilePromises.delete(entry.id);
  }
}

/**
 * Obtiene una banda específica (0..18) completa de un bloque ya cargado, con caché de banda decodificada.
 * Gracias a PlanarConfiguration=2 (INTERLEAVE=BAND), descomprime exclusivamente la banda solicitada.
 */
export async function readTileBand(
  tile: DecodedWorldClimTile,
  bandIndex: number
): Promise<Float32Array> {
  const cached = tile.decodedBands.get(bandIndex);
  if (cached) return cached;

  const rasters = await tile.image.readRasters({ samples: [bandIndex] });
  const raw = rasters[0] as Float32Array | Float64Array | Int16Array | Uint16Array;
  const float32 = raw instanceof Float32Array ? raw : Float32Array.from(raw);
  tile.decodedBands.set(bandIndex, float32);
  return float32;
}

/**
 * Obtiene las 19 bandas de un bloque (aprovechando bandas ya cacheadas).
 */
export async function readTileAllBands(tile: DecodedWorldClimTile): Promise<Float32Array[]> {
  const missing: number[] = [];
  for (let b = 0; b < 19; b++) {
    if (!tile.decodedBands.has(b)) missing.push(b);
  }

  if (missing.length > 0) {
    const rasters = await tile.image.readRasters({ samples: missing });
    for (let i = 0; i < missing.length; i++) {
      const raw = rasters[i] as Float32Array | Float64Array | Int16Array | Uint16Array;
      const f32 = raw instanceof Float32Array ? raw : Float32Array.from(raw);
      tile.decodedBands.set(missing[i], f32);
    }
  }

  return Array.from({ length: 19 }, (_, b) => tile.decodedBands.get(b)!);
}

/**
 * Abre un archivo GeoTIFF local cargado por el usuario o una URL remota compatible con CORS/Range.
 */
export async function openCustomWorldClimSource(
  input: File | string
): Promise<CustomWorldClimGeoTiffSource> {
  const isFile = typeof input !== 'string';
  const tiff = isFile ? await fromBlob(input) : await fromUrl(input);
  const image = await tiff.getImage(0);
  const bandCount = image.getSamplesPerPixel();
  if (bandCount < 19) {
    throw new Error(
      `El GeoTIFF proporcionado contiene ${bandCount} banda(s). Se requieren 19 bandas correspondientes a BIO1–BIO19 de WorldClim 2.1.`
    );
  }
  const [originX, originY] = image.getOrigin();
  const [resX, resY] = image.getResolution();
  const [west, south, east, north] = image.getBoundingBox();
  const noDataRaw = image.getGDALNoData();

  return {
    mode: isFile ? 'local_geotiff' : 'custom_url',
    label: isFile ? `GeoTIFF local: ${input.name}` : `GeoTIFF remoto: ${input}`,
    tiff,
    image,
    width: image.getWidth(),
    height: image.getHeight(),
    bandCount,
    originX,
    originY,
    resX,
    resY,
    bounds: { west, south, east, north },
    noDataValue: typeof noDataRaw === 'number' && !Number.isNaN(noDataRaw) ? noDataRaw : null,
  };
}

function buildEmptyReadings(
  state: 'nodata' | 'outside_coverage' | 'error'
): Record<WorldClimBioCode, WorldClimVariableReading> {
  const out = {} as Record<WorldClimBioCode, WorldClimVariableReading>;
  for (let i = 0; i < WORLDCLIM_BIO_CODES.length; i++) {
    const code = WORLDCLIM_BIO_CODES[i];
    out[code] = {
      code,
      bandNumber: i + 1,
      value: null,
      state,
    };
  }
  return out;
}

function isNoDataSample(value: number, explicitNoData: number | null): boolean {
  if (!Number.isFinite(value)) return true;
  if (explicitNoData !== null && Math.abs(value - explicitNoData) < 1e-6) return true;
  if (value <= -1e30) return true; // Centinela Float32 común (-3.4e38)
  return false;
}

/**
 * Extrae exactamente las 19 variables bioclimáticas WorldClim 2.1 (BIO1–BIO19) para una coordenada
 * en la resolución nativa original de 30" (sin remuestreo ni interpolación).
 */
export async function queryWorldClimPoint(
  coords: Coordinates,
  options: {
    sourceMode?: WorldClimSourceMode;
    customSource?: CustomWorldClimGeoTiffSource | null;
    signal?: AbortSignal;
  } = {}
): Promise<WorldClimPointResult> {
  const queriedAt = new Date().toLocaleString('es-MX', {
    dateStyle: 'medium',
    timeStyle: 'medium',
  });
  const sourceMode: WorldClimSourceMode = options.sourceMode ?? 'tiles_static';

  // ==================== MODO FUENTE PERSONALIZADA (LOCAL O URL CORS) ====================
  if (sourceMode !== 'tiles_static' && options.customSource) {
    const src = options.customSource;
    if (!isCoordinateInsideBounds(coords, src.bounds)) {
      return {
        status: 'outside_coverage',
        coordinates: coords,
        queriedAt,
        sourceMode,
        sourceLabel: src.label,
        tileId: null,
        tilePath: null,
        fromCache: false,
        crs: 'EPSG:4326',
        resolutionArcSec: Math.round(Math.abs(src.resX) * 3600),
        resolutionDeg: Math.abs(src.resX),
        pixelCol: null,
        pixelRow: null,
        pixelBounds: null,
        validBandCount: 0,
        readings: buildEmptyReadings('outside_coverage'),
      };
    }

    const col = Math.min(src.width - 1, Math.max(0, Math.floor((coords.lng - src.originX) / src.resX)));
    const row = Math.min(src.height - 1, Math.max(0, Math.floor((coords.lat - src.originY) / src.resY)));

    try {
      const rasters = await src.image.readRasters({
        window: [col, row, col + 1, row + 1],
        samples: Array.from({ length: 19 }, (_, i) => i),
      });

      const readings = {} as Record<WorldClimBioCode, WorldClimVariableReading>;
      let validCount = 0;
      for (let i = 0; i < 19; i++) {
        const code = WORLDCLIM_BIO_CODES[i];
        const raw = Number((rasters[i] as ArrayLike<number>)[0]);
        if (isNoDataSample(raw, src.noDataValue)) {
          readings[code] = { code, bandNumber: i + 1, value: null, state: 'nodata' };
        } else {
          validCount++;
          const isZero = Math.abs(raw) < 1e-9;
          readings[code] = {
            code,
            bandNumber: i + 1,
            value: isZero ? 0 : raw,
            state: isZero ? 'zero' : 'valid',
          };
        }
      }

      const pixelBounds: GeoBounds = {
        west: src.originX + col * src.resX,
        east: src.originX + (col + 1) * src.resX,
        north: src.originY + row * src.resY,
        south: src.originY + (row + 1) * src.resY,
      };

      return {
        status: validCount > 0 ? 'ok' : 'nodata',
        coordinates: coords,
        queriedAt,
        sourceMode,
        sourceLabel: src.label,
        tileId: 'full-geotiff',
        tilePath: null,
        fromCache: false,
        crs: 'EPSG:4326',
        resolutionArcSec: Math.round(Math.abs(src.resX) * 3600),
        resolutionDeg: Math.abs(src.resX),
        pixelCol: col,
        pixelRow: row,
        pixelBounds,
        validBandCount: validCount,
        readings,
      };
    } catch (err) {
      return {
        status: 'error',
        coordinates: coords,
        queriedAt,
        sourceMode,
        sourceLabel: src.label,
        tileId: null,
        tilePath: null,
        fromCache: false,
        crs: 'EPSG:4326',
        resolutionArcSec: Math.round(Math.abs(src.resX) * 3600),
        resolutionDeg: Math.abs(src.resX),
        pixelCol: col,
        pixelRow: row,
        pixelBounds: null,
        validBandCount: 0,
        readings: buildEmptyReadings('error'),
        errorMessage:
          err instanceof Error
            ? err.message
            : 'Error al leer el píxel del archivo GeoTIFF personalizado.',
      };
    }
  }

  // ==================== MODO BLOQUES ESTÁTICOS 2°×2° (GITHUB PAGES) ====================
  let index: WorldClimTileIndex;
  try {
    index = await loadWorldClimTileIndex();
  } catch (err) {
    return {
      status: 'error',
      coordinates: coords,
      queriedAt,
      sourceMode: 'tiles_static',
      sourceLabel: 'WorldClim 2.1 México (bloques 2° × 2°)',
      tileId: null,
      tilePath: null,
      fromCache: false,
      crs: 'EPSG:4326',
      resolutionArcSec: 30,
      resolutionDeg: 1 / 120,
      pixelCol: null,
      pixelRow: null,
      pixelBounds: null,
      validBandCount: 0,
      readings: buildEmptyReadings('error'),
      errorMessage:
        err instanceof Error ? err.message : 'Error al cargar el índice espacial WorldClim 2.1.',
    };
  }

  if (!isCoordinateInsideBounds(coords, index.bounds)) {
    return {
      status: 'outside_coverage',
      coordinates: coords,
      queriedAt,
      sourceMode: 'tiles_static',
      sourceLabel: 'WorldClim 2.1 México (MEX_wc2.1_30s_bio.tif · bloques 2° × 2°)',
      tileId: null,
      tilePath: null,
      fromCache: false,
      crs: index.crs,
      resolutionArcSec: index.resolutionArcSec,
      resolutionDeg: index.resolutionDeg,
      pixelCol: null,
      pixelRow: null,
      pixelBounds: null,
      validBandCount: 0,
      readings: buildEmptyReadings('outside_coverage'),
    };
  }

  const globalCol = Math.min(
    index.width - 1,
    Math.max(0, Math.floor((coords.lng - index.bounds.west) / index.resolutionDeg))
  );
  const globalRow = Math.min(
    index.height - 1,
    Math.max(0, Math.floor((index.bounds.north - coords.lat) / index.resolutionDeg))
  );
  const pixelBounds: GeoBounds = {
    west: index.bounds.west + globalCol * index.resolutionDeg,
    east: index.bounds.west + (globalCol + 1) * index.resolutionDeg,
    north: index.bounds.north - globalRow * index.resolutionDeg,
    south: index.bounds.north - (globalRow + 1) * index.resolutionDeg,
  };

  const tileEntry = findTileForCoordinate(coords, index);
  if (!tileEntry) {
    // Dentro del recuadro nacional de México pero en bloque 100% océano (sin píxeles terrestres válidos)
    return {
      status: 'nodata',
      coordinates: coords,
      queriedAt,
      sourceMode: 'tiles_static',
      sourceLabel: 'WorldClim 2.1 México (MEX_wc2.1_30s_bio.tif · bloques 2° × 2°)',
      tileId: null,
      tilePath: null,
      fromCache: true,
      crs: index.crs,
      resolutionArcSec: index.resolutionArcSec,
      resolutionDeg: index.resolutionDeg,
      pixelCol: globalCol,
      pixelRow: globalRow,
      pixelBounds,
      validBandCount: 0,
      readings: buildEmptyReadings('nodata'),
    };
  }

  try {
    const tile = await loadWorldClimTile(tileEntry, options.signal);
    const localCol = Math.min(
      tile.width - 1,
      Math.max(0, Math.floor((coords.lng - tile.originX) / tile.resX))
    );
    const localRow = Math.min(
      tile.height - 1,
      Math.max(0, Math.floor((coords.lat - tile.originY) / tile.resY))
    );

    const bands = await readTileAllBands(tile);
    const pxIdx = localRow * tile.width + localCol;
    const readings = {} as Record<WorldClimBioCode, WorldClimVariableReading>;
    let validCount = 0;

    for (let i = 0; i < 19; i++) {
      const code = WORLDCLIM_BIO_CODES[i];
      const raw = bands[i][pxIdx];
      if (isNoDataSample(raw, null)) {
        readings[code] = { code, bandNumber: i + 1, value: null, state: 'nodata' };
      } else {
        validCount++;
        const isZero = Math.abs(raw) < 1e-9;
        readings[code] = {
          code,
          bandNumber: i + 1,
          value: isZero ? 0 : raw,
          state: isZero ? 'zero' : 'valid',
        };
      }
    }

    return {
      status: validCount > 0 ? 'ok' : 'nodata',
      coordinates: coords,
      queriedAt,
      sourceMode: 'tiles_static',
      sourceLabel: 'WorldClim 2.1 México (MEX_wc2.1_30s_bio.tif · bloques 2° × 2°)',
      tileId: tileEntry.id,
      tilePath: tileEntry.path,
      fromCache: tile.fromCache,
      crs: index.crs,
      resolutionArcSec: index.resolutionArcSec,
      resolutionDeg: index.resolutionDeg,
      pixelCol: tileEntry.colOffset + localCol,
      pixelRow: tileEntry.rowOffset + localRow,
      pixelBounds,
      validBandCount: validCount,
      readings,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return {
      status: 'error',
      coordinates: coords,
      queriedAt,
      sourceMode: 'tiles_static',
      sourceLabel: 'WorldClim 2.1 México (MEX_wc2.1_30s_bio.tif · bloques 2° × 2°)',
      tileId: tileEntry.id,
      tilePath: tileEntry.path,
      fromCache: false,
      crs: index.crs,
      resolutionArcSec: index.resolutionArcSec,
      resolutionDeg: index.resolutionDeg,
      pixelCol: globalCol,
      pixelRow: globalRow,
      pixelBounds,
      validBandCount: 0,
      readings: buildEmptyReadings('error'),
      errorMessage:
        err instanceof Error
          ? err.message
          : 'Error de conexión o decodificación al leer el bloque WorldClim 2.1.',
    };
  }
}

export interface StitchedWorldClimBand {
  code: WorldClimBioCode;
  data: Float32Array;
  width: number;
  height: number;
  bounds: GeoBounds;
  resolutionDeg: number;
  minValue: number;
  maxValue: number;
  validPixels: number;
  totalPixels: number;
  tileIds: string[];
}

/**
 * Ensambla una sola banda bioclimática (BIO1..BIO19) a resolución original 30"
 * para una extensión geográfica dada (encuadre del mapa o polígono), cargando únicamente
 * los bloques 2°×2° interceptados y únicamente la banda solicitada (1/19 del peso).
 */
export async function extractWorldClimBandGridForBounds(params: {
  code: WorldClimBioCode;
  requestBounds: GeoBounds;
  sourceMode?: WorldClimSourceMode;
  customSource?: CustomWorldClimGeoTiffSource | null;
  maxStride?: boolean;
  signal?: AbortSignal;
}): Promise<StitchedWorldClimBand | null> {
  const { code, requestBounds, sourceMode = 'tiles_static', customSource, signal } = params;
  const varDef = WORLDCLIM_VARIABLE_MAP[code];
  const bandIdx = varDef.bandIndex;

  if (sourceMode !== 'tiles_static' && customSource) {
    const b = customSource.bounds;
    const interWest = Math.max(b.west, requestBounds.west);
    const interEast = Math.min(b.east, requestBounds.east);
    const interSouth = Math.max(b.south, requestBounds.south);
    const interNorth = Math.min(b.north, requestBounds.north);
    if (interWest >= interEast || interSouth >= interNorth) return null;

    const col0 = Math.max(0, Math.floor((interWest - customSource.originX) / customSource.resX));
    const col1 = Math.min(
      customSource.width,
      Math.ceil((interEast - customSource.originX) / customSource.resX)
    );
    const row0 = Math.max(0, Math.floor((interNorth - customSource.originY) / customSource.resY));
    const row1 = Math.min(
      customSource.height,
      Math.ceil((interSouth - customSource.originY) / customSource.resY)
    );
    const width = col1 - col0;
    const height = row1 - row0;
    if (width <= 0 || height <= 0) return null;

    const rasters = await customSource.image.readRasters({
      window: [col0, row0, col1, row1],
      samples: [bandIdx],
    });
    const raw = rasters[0] as Float32Array | ArrayLike<number>;
    const data = new Float32Array(width * height);
    let minValue = Infinity;
    let maxValue = -Infinity;
    let validPixels = 0;

    for (let i = 0; i < data.length; i++) {
      const v = Number(raw[i]);
      if (isNoDataSample(v, customSource.noDataValue)) {
        data[i] = NaN;
      } else {
        data[i] = v;
        validPixels++;
        if (v < minValue) minValue = v;
        if (v > maxValue) maxValue = v;
      }
    }

    return {
      code,
      data,
      width,
      height,
      bounds: {
        west: customSource.originX + col0 * customSource.resX,
        east: customSource.originX + col1 * customSource.resX,
        north: customSource.originY + row0 * customSource.resY,
        south: customSource.originY + row1 * customSource.resY,
      },
      resolutionDeg: Math.abs(customSource.resX),
      minValue: validPixels > 0 ? minValue : varDef.nationalMin,
      maxValue: validPixels > 0 ? maxValue : varDef.nationalMax,
      validPixels,
      totalPixels: data.length,
      tileIds: ['full-geotiff'],
    };
  }

  const index = await loadWorldClimTileIndex();
  const interWest = Math.max(index.bounds.west, requestBounds.west);
  const interEast = Math.min(index.bounds.east, requestBounds.east);
  const interSouth = Math.max(index.bounds.south, requestBounds.south);
  const interNorth = Math.min(index.bounds.north, requestBounds.north);
  if (interWest >= interEast || interSouth >= interNorth) return null;

  const res = index.resolutionDeg;
  const col0 = Math.max(0, Math.floor((interWest - index.bounds.west) / res));
  const col1 = Math.min(index.width, Math.ceil((interEast - index.bounds.west) / res));
  const row0 = Math.max(0, Math.floor((index.bounds.north - interNorth) / res));
  const row1 = Math.min(index.height, Math.ceil((index.bounds.north - interSouth) / res));

  const fullW = col1 - col0;
  const fullH = row1 - row0;
  if (fullW <= 0 || fullH <= 0) return null;

  // Para visualización cartográfica de áreas muy extensas (todo México), usar paso entero exacto
  // (nearest-neighbor sin interpolación) solo si supera 1200 px; para recortes GeoTIFF maxStride=false siempre 1:1.
  const stride =
    params.maxStride && Math.max(fullW, fullH) > 1200
      ? Math.ceil(Math.max(fullW, fullH) / 1200)
      : 1;
  const outW = Math.ceil(fullW / stride);
  const outH = Math.ceil(fullH / stride);

  const exactBounds: GeoBounds = {
    west: index.bounds.west + col0 * res,
    east: index.bounds.west + (col0 + outW * stride) * res,
    north: index.bounds.north - row0 * res,
    south: index.bounds.north - (row0 + outH * stride) * res,
  };

  const matchingTiles = findTilesIntersectingBounds(exactBounds, index);
  if (matchingTiles.length === 0) return null;

  const data = new Float32Array(outW * outH);
  data.fill(NaN);

  const loadedTileIds: string[] = [];
  let minValue = Infinity;
  let maxValue = -Infinity;
  let validPixels = 0;

  // Cargar bloques en lotes controlados (hasta 6 en paralelo)
  const batchSize = 6;
  for (let i = 0; i < matchingTiles.length; i += batchSize) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const batch = matchingTiles.slice(i, i + batchSize);
    const decodedBatch = await Promise.all(batch.map((entry) => loadWorldClimTile(entry, signal)));

    for (const tile of decodedBatch) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const bandData = await readTileBand(tile, bandIdx);
      loadedTileIds.push(tile.entry.id);

      const tColStart = tile.entry.colOffset;
      const tColEnd = tColStart + tile.width;
      const tRowStart = tile.entry.rowOffset;
      const tRowEnd = tRowStart + tile.height;

      const rMin = Math.max(row0, tRowStart);
      const rMax = Math.min(row0 + outH * stride, tRowEnd);
      const cMin = Math.max(col0, tColStart);
      const cMax = Math.min(col0 + outW * stride, tColEnd);

      const firstOutR = Math.ceil((rMin - row0) / stride);
      const firstOutC = Math.ceil((cMin - col0) / stride);

      for (let outR = firstOutR; outR < outH; outR++) {
        const gRow = row0 + outR * stride;
        if (gRow >= rMax) break;
        const localR = gRow - tRowStart;
        const srcRowOff = localR * tile.width;
        const dstRowOff = outR * outW;

        for (let outC = firstOutC; outC < outW; outC++) {
          const gCol = col0 + outC * stride;
          if (gCol >= cMax) break;
          const v = bandData[srcRowOff + (gCol - tColStart)];
          if (Number.isFinite(v)) {
            data[dstRowOff + outC] = v;
            validPixels++;
            if (v < minValue) minValue = v;
            if (v > maxValue) maxValue = v;
          }
        }
      }
    }
  }

  return {
    code,
    data,
    width: outW,
    height: outH,
    bounds: exactBounds,
    resolutionDeg: res * stride,
    minValue: validPixels > 0 ? minValue : varDef.nationalMin,
    maxValue: validPixels > 0 ? maxValue : varDef.nationalMax,
    validPixels,
    totalPixels: data.length,
    tileIds: loadedTileIds,
  };
}
