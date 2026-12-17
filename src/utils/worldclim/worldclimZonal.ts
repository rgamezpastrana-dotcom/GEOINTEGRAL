import type { Coordinates } from '../../types';
import type { GeoBounds } from '../../types/terrain';
import type { ConaguaBasinMatch } from '../../types/hydrology';
import type {
  WorldClimBioCode,
  WorldClimSourceMode,
  WorldClimUploadedFeatureOption,
  WorldClimZonalPolygon,
  WorldClimZonalStatsResult,
  WorldClimZonalVariableStat,
} from '../../types/worldclim';
import { WORLDCLIM_BIO_CODES } from '../../data/worldclimVariables';
import {
  findTilesIntersectingBounds,
  loadWorldClimTile,
  loadWorldClimTileIndex,
  readTileAllBands,
  type CustomWorldClimGeoTiffSource,
} from './worldclimService';

const EARTH_RADIUS_KM = 6371.0088;

/**
 * Superficie esférica exacta (km²) de un píxel regular (dLon × dLat en grados)
 * centrado en una latitud dada. Considera el estrechamiento meridional cos(lat).
 */
export function computePixelAreaKm2(latDeg: number, resDegX: number, resDegY: number): number {
  const latRad = (latDeg * Math.PI) / 180;
  const dLatRad = (Math.abs(resDegY) * Math.PI) / 180;
  const dLonRad = (Math.abs(resDegX) * Math.PI) / 180;
  // Integración exacta en banda de latitud: R^2 * dLon * |sin(lat + dLat/2) - sin(lat - dLat/2)|
  const sinDiff = Math.abs(Math.sin(latRad + dLatRad / 2) - Math.sin(latRad - dLatRad / 2));
  return EARTH_RADIUS_KM * EARTH_RADIUS_KM * dLonRad * sinDiff;
}

/**
 * Ray-casting estándar para pertenencia de un punto [lng, lat] en un anillo cerrado.
 */
export function isPointInRingLngLat(
  lng: number,
  lat: number,
  ring: [number, number][]
): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Evalúa pertenencia de un punto [lng, lat] en un MultiPolygon con anillos interiores (huecos).
 */
export function isPointInMultiPolygonLngLat(
  lng: number,
  lat: number,
  polygonsLngLat: [number, number][][][]
): boolean {
  for (const poly of polygonsLngLat) {
    if (!poly || poly.length === 0) continue;
    const outer = poly[0];
    if (!isPointInRingLngLat(lng, lat, outer)) continue;
    let inHole = false;
    for (let h = 1; h < poly.length; h++) {
      if (isPointInRingLngLat(lng, lat, poly[h])) {
        inHole = true;
        break;
      }
    }
    if (!inHole) return true;
  }
  return false;
}

export function computePolygonsBounds(polygonsLngLat: [number, number][][][]): GeoBounds {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const poly of polygonsLngLat) {
    for (const ring of poly) {
      for (const [lng, lat] of ring) {
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
        if (lng < west) west = lng;
        if (lng > east) east = lng;
        if (lat < south) south = lat;
        if (lat > north) north = lat;
      }
    }
  }
  return { west, south, east, north };
}

export function createDrawnZonalPolygon(vertices: Coordinates[]): WorldClimZonalPolygon {
  const ring: [number, number][] = vertices.map((v) => [v.lng, v.lat]);
  if (
    ring.length > 0 &&
    (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1])
  ) {
    ring.push([ring[0][0], ring[0][1]]);
  }
  const polygonsLngLat: [number, number][][][] = [[ring]];
  return {
    id: `drawn-${Date.now()}`,
    name: `Polígono dibujado (${vertices.length} vértices)`,
    source: 'drawn',
    sourceDetail: 'Trazo interactivo sobre el mapa',
    polygonsLngLat,
    bounds: computePolygonsBounds(polygonsLngLat),
  };
}

export function createConaguaBasinZonalPolygon(
  basinMatch: ConaguaBasinMatch
): WorldClimZonalPolygon {
  return {
    id: `conagua-basin-${basinMatch.basin.id}`,
    name: `Cuenca CONAGUA [${basinMatch.basin.id}] ${basinMatch.basin.nom}`,
    source: 'conagua_basin',
    sourceDetail: `${basinMatch.region.code} ${basinMatch.region.name} · RHA ${basinMatch.rha.roman}`,
    polygonsLngLat: basinMatch.basin.polys,
    bounds: basinMatch.bounds,
  };
}

function extractNameFromProps(
  props: Record<string, unknown> | null | undefined,
  fallbackIndex: number
): string {
  if (!props) return `Polígono #${fallbackIndex + 1}`;
  const candidateKeys = [
    'NOMGEO',
    'NOM_MUN',
    'NOMBRE',
    'nombre',
    'NAME',
    'name',
    'NOM_CUENCA',
    'CUENCA',
    'ANP',
    'NOMBRE_ANP',
    'CVEGEO',
    'id',
    'ID',
  ];
  for (const key of candidateKeys) {
    const val = props[key];
    if (val !== null && val !== undefined && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
  for (const [, val] of Object.entries(props)) {
    if (typeof val === 'string' && val.trim().length > 0 && val.trim().length <= 80) {
      return val.trim();
    }
  }
  return `Polígono #${fallbackIndex + 1}`;
}

function normalizeGeometryToMultiPolygon(
  geom: GeoJSON.Geometry | null | undefined
): [number, number][][][] {
  if (!geom) return [];
  if (geom.type === 'Polygon') {
    return [
      geom.coordinates.map((ring) => ring.map((c) => [Number(c[0]), Number(c[1])] as [number, number])),
    ];
  }
  if (geom.type === 'MultiPolygon') {
    return geom.coordinates.map((poly) =>
      poly.map((ring) => ring.map((c) => [Number(c[0]), Number(c[1])] as [number, number]))
    );
  }
  return [];
}

/**
 * Parsea un archivo GeoJSON de polígonos (municipios, cuencas, ANP u otros) preservando
 * MultiPolygons y anillos interiores (huecos), devolviendo todas las entidades seleccionables.
 */
export function parseGeoJsonPolygonOptions(rawText: string): WorldClimUploadedFeatureOption[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('El archivo no es un GeoJSON válido (error de sintaxis JSON).');
  }

  const obj = parsed as {
    type?: string;
    features?: GeoJSON.Feature[];
    geometry?: GeoJSON.Geometry;
    properties?: Record<string, unknown>;
  };

  let features: GeoJSON.Feature[] = [];
  if (obj.type === 'FeatureCollection' && Array.isArray(obj.features)) {
    features = obj.features;
  } else if (obj.type === 'Feature' && obj.geometry) {
    features = [obj as GeoJSON.Feature];
  } else if (obj.type === 'Polygon' || obj.type === 'MultiPolygon') {
    features = [{ type: 'Feature', properties: {}, geometry: obj as GeoJSON.Geometry }];
  } else {
    throw new Error('El GeoJSON debe ser un FeatureCollection, Feature, Polygon o MultiPolygon.');
  }

  const options: WorldClimUploadedFeatureOption[] = [];
  features.forEach((f, idx) => {
    const polys = normalizeGeometryToMultiPolygon(f.geometry);
    if (polys.length === 0) return;
    const bounds = computePolygonsBounds(polys);
    if (
      !Number.isFinite(bounds.west) ||
      !Number.isFinite(bounds.east) ||
      !Number.isFinite(bounds.south) ||
      !Number.isFinite(bounds.north)
    ) {
      return;
    }
    options.push({
      index: idx,
      name: extractNameFromProps(f.properties as Record<string, unknown> | null, options.length),
      polygonsLngLat: polys,
      bounds,
    });
  });

  if (options.length === 0) {
    throw new Error(
      'No se encontraron geometrías poligonales válidas (Polygon o MultiPolygon) en el archivo GeoJSON.'
    );
  }

  return options;
}

function computeMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = Float64Array.from(values).sort();
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function buildEmptyZonalStats(): Record<WorldClimBioCode, WorldClimZonalVariableStat> {
  const out = {} as Record<WorldClimBioCode, WorldClimZonalVariableStat>;
  for (const code of WORLDCLIM_BIO_CODES) {
    out[code] = {
      code,
      weightedMean: null,
      unweightedMean: null,
      min: null,
      max: null,
      median: null,
      weightedStdDev: null,
      unweightedStdDev: null,
      validPixels: 0,
      noDataPixels: 0,
      coveragePct: 0,
    };
  }
  return out;
}

/**
 * Calcula estadísticas zonales exactas para las 19 variables WorldClim 2.1 sobre cualquier
 * polígono / MultiPolygon (dibujado, municipio, cuenca CONAGUA o ANP) en resolución nativa 30",
 * incluyendo media y desviación estándar ponderadas por superficie esférica real de cada píxel (km²).
 */
export async function computeWorldClimZonalStats(params: {
  polygon: WorldClimZonalPolygon;
  sourceMode?: WorldClimSourceMode;
  customSource?: CustomWorldClimGeoTiffSource | null;
  onProgress?: (pct: number, message: string) => void;
  signal?: AbortSignal;
}): Promise<WorldClimZonalStatsResult> {
  const { polygon, sourceMode = 'tiles_static', customSource, onProgress, signal } = params;
  const computedAt = new Date().toLocaleString('es-MX', {
    dateStyle: 'medium',
    timeStyle: 'medium',
  });

  // Acumuladores por banda (0..18)
  const bandValues: number[][] = Array.from({ length: 19 }, () => []);
  const bandWeights: number[][] = Array.from({ length: 19 }, () => []);
  const bandSum = new Float64Array(19);
  const bandWeightedSum = new Float64Array(19);
  const bandWeightTotal = new Float64Array(19);
  const bandMin = new Float64Array(19).fill(Infinity);
  const bandMax = new Float64Array(19).fill(-Infinity);
  const bandValidCount = new Uint32Array(19);

  let totalPixelsInPolygon = 0;
  let polygonPixelAreaKm2 = 0;
  let validAreaKm2 = 0;
  const usedTileIds: string[] = [];
  let sourceLabel = 'WorldClim 2.1 México (bloques 2° × 2°, 30")';

  if (sourceMode !== 'tiles_static' && customSource) {
    sourceLabel = customSource.label;
    const b = customSource.bounds;
    const interWest = Math.max(b.west, polygon.bounds.west);
    const interEast = Math.min(b.east, polygon.bounds.east);
    const interSouth = Math.max(b.south, polygon.bounds.south);
    const interNorth = Math.min(b.north, polygon.bounds.north);

    if (interWest >= interEast || interSouth >= interNorth) {
      return {
        status: 'outside_coverage',
        polygon,
        computedAt,
        sourceMode,
        sourceLabel,
        totalPixelsInPolygon: 0,
        validPixelsBio1: 0,
        coveragePct: 0,
        validAreaKm2: 0,
        polygonPixelAreaKm2: 0,
        tileIds: [],
        stats: buildEmptyZonalStats(),
      };
    }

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
    const winW = col1 - col0;
    const winH = row1 - row0;

    onProgress?.(20, 'Leyendo ventana del GeoTIFF personalizado...');
    const rasters = await customSource.image.readRasters({
      window: [col0, row0, col1, row1],
      samples: Array.from({ length: 19 }, (_, i) => i),
    });

    usedTileIds.push('full-geotiff');
    const resX = Math.abs(customSource.resX);
    const resY = Math.abs(customSource.resY);

    for (let r = 0; r < winH; r++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const latCenter = customSource.originY + (row0 + r + 0.5) * customSource.resY;
      const cellAreaKm2 = computePixelAreaKm2(latCenter, resX, resY);
      const rowOff = r * winW;

      for (let c = 0; c < winW; c++) {
        const lngCenter = customSource.originX + (col0 + c + 0.5) * customSource.resX;
        if (!isPointInMultiPolygonLngLat(lngCenter, latCenter, polygon.polygonsLngLat)) continue;

        totalPixelsInPolygon++;
        polygonPixelAreaKm2 += cellAreaKm2;
        const idx = rowOff + c;
        let bio1Valid = false;

        for (let bIdx = 0; bIdx < 19; bIdx++) {
          const raw = Number((rasters[bIdx] as ArrayLike<number>)[idx]);
          const isNoData =
            !Number.isFinite(raw) ||
            (customSource.noDataValue !== null &&
              Math.abs(raw - customSource.noDataValue) < 1e-6) ||
            raw <= -1e30;
          if (isNoData) continue;

          if (bIdx === 0) bio1Valid = true;
          bandValidCount[bIdx]++;
          bandSum[bIdx] += raw;
          bandWeightedSum[bIdx] += raw * cellAreaKm2;
          bandWeightTotal[bIdx] += cellAreaKm2;
          if (raw < bandMin[bIdx]) bandMin[bIdx] = raw;
          if (raw > bandMax[bIdx]) bandMax[bIdx] = raw;
          bandValues[bIdx].push(raw);
          bandWeights[bIdx].push(cellAreaKm2);
        }

        if (bio1Valid) validAreaKm2 += cellAreaKm2;
      }
    }
  } else {
    const index = await loadWorldClimTileIndex();
    const interWest = Math.max(index.bounds.west, polygon.bounds.west);
    const interEast = Math.min(index.bounds.east, polygon.bounds.east);
    const interSouth = Math.max(index.bounds.south, polygon.bounds.south);
    const interNorth = Math.min(index.bounds.north, polygon.bounds.north);

    if (interWest >= interEast || interSouth >= interNorth) {
      return {
        status: 'outside_coverage',
        polygon,
        computedAt,
        sourceMode,
        sourceLabel,
        totalPixelsInPolygon: 0,
        validPixelsBio1: 0,
        coveragePct: 0,
        validAreaKm2: 0,
        polygonPixelAreaKm2: 0,
        tileIds: [],
        stats: buildEmptyZonalStats(),
      };
    }

    const res = index.resolutionDeg;
    const tiles = findTilesIntersectingBounds(polygon.bounds, index);

    // También contar píxeles del polígono que caen en zonas sin bloque (100% océano) para un % cobertura exacto
    const gCol0 = Math.max(0, Math.floor((interWest - index.bounds.west) / res));
    const gCol1 = Math.min(index.width, Math.ceil((interEast - index.bounds.west) / res));
    const gRow0 = Math.max(0, Math.floor((index.bounds.north - interNorth) / res));
    const gRow1 = Math.min(index.height, Math.ceil((index.bounds.north - interSouth) / res));

    // Pre-evaluar bloques cargados por mapa de coordenadas de celda
    const loadedTileMap = new Map<
      string,
      {
        colOffset: number;
        rowOffset: number;
        width: number;
        height: number;
        bands: Float32Array[];
      }
    >();

    for (let i = 0; i < tiles.length; i++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const entry = tiles[i];
      onProgress?.(
        Math.round(((i + 1) / Math.max(1, tiles.length)) * 65),
        `Cargando bloque ${entry.id} (${i + 1}/${tiles.length})...`
      );
      const tile = await loadWorldClimTile(entry, signal);
      const bands = await readTileAllBands(tile);
      usedTileIds.push(entry.id);
      loadedTileMap.set(`${entry.row}_${entry.col}`, {
        colOffset: entry.colOffset,
        rowOffset: entry.rowOffset,
        width: tile.width,
        height: tile.height,
        bands,
      });
    }

    onProgress?.(72, 'Calculando estadísticas ponderadas por superficie de píxel...');

    const tilePx = index.tileSizePx;
    for (let gRow = gRow0; gRow < gRow1; gRow++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const latCenter = index.bounds.north - (gRow + 0.5) * res;
      const cellAreaKm2 = computePixelAreaKm2(latCenter, res, res);
      const tr = Math.floor(gRow / tilePx);

      for (let gCol = gCol0; gCol < gCol1; gCol++) {
        const lngCenter = index.bounds.west + (gCol + 0.5) * res;
        if (!isPointInMultiPolygonLngLat(lngCenter, latCenter, polygon.polygonsLngLat)) continue;

        totalPixelsInPolygon++;
        polygonPixelAreaKm2 += cellAreaKm2;

        const tc = Math.floor(gCol / tilePx);
        const tileData = loadedTileMap.get(`${tr}_${tc}`);
        if (!tileData) continue; // Bloque oceánico (NoData)

        const localR = gRow - tileData.rowOffset;
        const localC = gCol - tileData.colOffset;
        if (localR < 0 || localR >= tileData.height || localC < 0 || localC >= tileData.width) {
          continue;
        }
        const pxIdx = localR * tileData.width + localC;

        let bio1Valid = false;
        for (let bIdx = 0; bIdx < 19; bIdx++) {
          const v = tileData.bands[bIdx][pxIdx];
          if (!Number.isFinite(v)) continue;

          if (bIdx === 0) bio1Valid = true;
          bandValidCount[bIdx]++;
          bandSum[bIdx] += v;
          bandWeightedSum[bIdx] += v * cellAreaKm2;
          bandWeightTotal[bIdx] += cellAreaKm2;
          if (v < bandMin[bIdx]) bandMin[bIdx] = v;
          if (v > bandMax[bIdx]) bandMax[bIdx] = v;
          bandValues[bIdx].push(v);
          bandWeights[bIdx].push(cellAreaKm2);
        }

        if (bio1Valid) validAreaKm2 += cellAreaKm2;
      }
    }
  }

  onProgress?.(92, 'Finalizando medianas y desviaciones estándar...');

  const stats = {} as Record<WorldClimBioCode, WorldClimZonalVariableStat>;
  for (let bIdx = 0; bIdx < 19; bIdx++) {
    const code = WORLDCLIM_BIO_CODES[bIdx];
    const n = bandValidCount[bIdx];
    const noDataPixels = Math.max(0, totalPixelsInPolygon - n);
    const coveragePct =
      totalPixelsInPolygon > 0 ? Number(((n / totalPixelsInPolygon) * 100).toFixed(2)) : 0;

    if (n === 0) {
      stats[code] = {
        code,
        weightedMean: null,
        unweightedMean: null,
        min: null,
        max: null,
        median: null,
        weightedStdDev: null,
        unweightedStdDev: null,
        validPixels: 0,
        noDataPixels,
        coveragePct,
      };
      continue;
    }

    const unweightedMean = bandSum[bIdx] / n;
    const totalW = bandWeightTotal[bIdx];
    const weightedMean = totalW > 0 ? bandWeightedSum[bIdx] / totalW : unweightedMean;

    const vals = bandValues[bIdx];
    const weights = bandWeights[bIdx];
    let sqDiffUnw = 0;
    let sqDiffW = 0;
    for (let k = 0; k < vals.length; k++) {
      const dUnw = vals[k] - unweightedMean;
      sqDiffUnw += dUnw * dUnw;
      const dW = vals[k] - weightedMean;
      sqDiffW += weights[k] * dW * dW;
    }

    const unweightedStdDev = Math.sqrt(sqDiffUnw / n);
    const weightedStdDev = totalW > 0 ? Math.sqrt(sqDiffW / totalW) : unweightedStdDev;
    const median = computeMedian(vals);

    stats[code] = {
      code,
      weightedMean,
      unweightedMean,
      min: bandMin[bIdx],
      max: bandMax[bIdx],
      median,
      weightedStdDev,
      unweightedStdDev,
      validPixels: n,
      noDataPixels,
      coveragePct,
    };
  }

  const validPixelsBio1 = bandValidCount[0];
  const coveragePct =
    totalPixelsInPolygon > 0
      ? Number(((validPixelsBio1 / totalPixelsInPolygon) * 100).toFixed(2))
      : 0;

  onProgress?.(100, 'Cálculo zonal completado.');

  return {
    status: validPixelsBio1 > 0 ? 'success' : 'nodata',
    polygon,
    computedAt,
    sourceMode,
    sourceLabel,
    totalPixelsInPolygon,
    validPixelsBio1,
    coveragePct,
    validAreaKm2: Number(validAreaKm2.toFixed(2)),
    polygonPixelAreaKm2: Number(polygonPixelAreaKm2.toFixed(2)),
    tileIds: usedTileIds,
    stats,
  };
}
