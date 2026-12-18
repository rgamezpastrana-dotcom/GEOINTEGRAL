import type { Coordinates } from '../../types';
import type { GeoBounds } from '../../types/terrain';
import type {
  ConaguaAvailabilityEdition,
  ConaguaBasinMatch,
  ConaguaBasinRecord,
  ConaguaBasinsDataset,
  ConaguaReferenceYear,
  GlofasDischargeData,
  HydroBasinAltMatch,
  HydroCategoryProvenance,
  HydroCategoryStatus,
  HydroConcreteSourceId,
  HydrologyQueryDiagnostics,
  HydroPolygonPart,
  HydroSourceOptionId,
  HydroStaticManifestEntry,
  HydroWaterBodyFeature,
  HydroWaterwayFeature,
  LocalHydroNetworkSummary,
  OverpassErrorCategory,
  OverpassSubqueryDiagnostic,
  RiverDischargePoint,
  UserHydroLayerCategory,
  UserHydroVectorLayersMap,
  UserImportedHydroLayer,
  WaterBodyGeometryKind,
  WaterBodyKind,
  WaterwayKind,
} from '../../types/hydrology';
import { getConaguaRhaInfo, getHydrologicRegionInfo } from '../../data/conaguaRegions';
import { calculateBearing, calculateDistanceKm, getCompassDirection } from '../geo';
import {
  buildSearchCircleBbox,
  clipPolylineToCircle,
  computePolygonPartAreaHa,
  computePolylineLengthKm,
  computeRingAreaHa,
  distanceToWaterBodyPerimeterKm,
  getWgs84MetersPerDeg,
  isPointInLatLngRing,
  isPointInRing,
  pointToPolylineDistanceKm,
  pointToSegmentDistanceAndNearestLatLng,
} from './hydroGeometry';
import { HYDRO_SOURCE_CATALOG } from './hydroSourcesRegistry';
import {
  parseHydroVectorFile,
  queryAlternativeHydroSource,
} from './hydroAlternativeSources';

export {
  clipPolylineToCircle,
  computePolygonPartAreaHa,
  computePolylineLengthKm,
  computeRingAreaHa,
  getWgs84MetersPerDeg,
  isPointInLatLngRing,
  isPointInRing,
  pointToPolylineDistanceKm,
  pointToSegmentDistanceAndNearestLatLng,
};

// ============================================================================
// Configuración de caché independiente por categoría, presupuesto y Overpass
// ============================================================================

/** Límites únicamente para renderizado visual en mapa (las estadísticas y exportaciones usan el 100%) */
export const MAX_MAP_DISPLAY_WATERWAYS = 500;
export const MAX_MAP_DISPLAY_WATER_BODIES = 250;
export const OVERPASS_SERVER_TIMEOUT_SEC = 45;
export const OVERPASS_CLIENT_TIMEOUT_MS = 60_000;
/** Presupuesto máximo total de tiempo para toda la consulta Overpass (ambas categorías) */
export const OVERPASS_TOTAL_BUDGET_MS = 50_000;
/** Límite estricto: máximo 1 intento por servidor en cada consulta (sin reintentos inmediatos ante 429/5xx) */
export const OVERPASS_MAX_ATTEMPTS_PER_ENDPOINT = 1;
/** Ventana de enfriamiento por servidor ante HTTP 429 / 5xx o error interno OSM3S */
export const OVERPASS_ENDPOINT_COOLDOWN_MS = 60_000;
const BORDER_PROXIMITY_MAX_KM = 2.0;

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutos
const MAX_CACHE_ENTRIES = 48;
const OVERPASS_MIN_INTERVAL_MS = 450;

let cachedBasinsDataset: ConaguaBasinsDataset | null = null;
let pendingDatasetPromise: Promise<ConaguaBasinsDataset> | null = null;

interface CachedWaterwaysEntry {
  ts: number;
  features: HydroWaterwayFeature[];
  rawElementsCount: number;
  endpointUsed: string;
  sourceId: HydroConcreteSourceId;
  sourceLabel: string;
  provenance: HydroCategoryProvenance;
}

interface CachedWaterBodiesEntry {
  ts: number;
  features: HydroWaterBodyFeature[];
  rawElementsCount: number;
  endpointUsed: string;
  sourceId: HydroConcreteSourceId;
  sourceLabel: string;
  provenance: HydroCategoryProvenance;
}

const waterwaysCategoryCache = new Map<string, CachedWaterwaysEntry>();
const waterBodiesCategoryCache = new Map<string, CachedWaterBodiesEntry>();
const endpointCooldownUntil = new Map<string, number>();
const glofasCache = new Map<string, { ts: number; data: GlofasDischargeData }>();
let lastOverpassRequestAt = 0;

function trimCache<T>(cache: Map<string, T>) {
  if (cache.size <= MAX_CACHE_ENTRIES) return;
  const firstKey = cache.keys().next().value;
  if (firstKey !== undefined) cache.delete(firstKey);
}

export function resetOverpassCooldowns(): void {
  endpointCooldownUntil.clear();
}

export function getOverpassEndpointCooldownMs(
  endpoint: string,
  scope?: 'waterways' | 'waterBodies'
): number {
  const now = Date.now();
  if (scope) {
    const until = endpointCooldownUntil.get(`${endpoint}::${scope}`) ?? 0;
    return Math.max(0, until - now);
  }
  const ww = endpointCooldownUntil.get(`${endpoint}::waterways`) ?? 0;
  const wb = endpointCooldownUntil.get(`${endpoint}::waterBodies`) ?? 0;
  return Math.max(0, ww - now, wb - now);
}

export function clearHydrologyCaches(): void {
  waterwaysCategoryCache.clear();
  waterBodiesCategoryCache.clear();
  endpointCooldownUntil.clear();
  glofasCache.clear();
}

// ============================================================================
// 1. Carga y validación topológica del catálogo oficial CONAGUA (DOF 2020 y 2023)
// ============================================================================

export async function loadConaguaBasinsDataset(): Promise<ConaguaBasinsDataset> {
  if (cachedBasinsDataset) return cachedBasinsDataset;
  if (pendingDatasetPromise) return pendingDatasetPromise;

  const baseUrl = import.meta.env.BASE_URL || '/';
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const url = `${normalizedBase}data/conagua_cuencas_2020.json`;

  pendingDatasetPromise = fetch(url)
    .then(async (res) => {
      if (!res.ok) {
        throw new Error(`No se pudo cargar el catálogo de cuencas CONAGUA (HTTP ${res.status}).`);
      }
      const data = (await res.json()) as ConaguaBasinsDataset;
      if (!data || !Array.isArray(data.basins)) {
        throw new Error('Formato inválido en la base de datos de cuencas CONAGUA.');
      }
      cachedBasinsDataset = data;
      return data;
    })
    .finally(() => {
      pendingDatasetPromise = null;
    });

  return pendingDatasetPromise;
}

function segmentsIntersectStrict(
  a: [number, number],
  b: [number, number],
  c: [number, number],
  d: [number, number]
): boolean {
  if (
    Math.max(a[0], b[0]) < Math.min(c[0], d[0]) ||
    Math.max(c[0], d[0]) < Math.min(a[0], b[0]) ||
    Math.max(a[1], b[1]) < Math.min(c[1], d[1]) ||
    Math.max(c[1], d[1]) < Math.min(a[1], b[1])
  ) {
    return false;
  }
  const ccw = (p1: [number, number], p2: [number, number], p3: [number, number]) =>
    (p3[1] - p1[1]) * (p2[0] - p1[0]) - (p2[1] - p1[1]) * (p3[0] - p1[0]);
  const d1 = ccw(a, b, c);
  const d2 = ccw(a, b, d);
  const d3 = ccw(c, d, a);
  const d4 = ccw(c, d, b);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }
  const onSeg = (p: [number, number], q: [number, number], r: [number, number]) =>
    Math.min(p[0], r[0]) <= q[0] &&
    q[0] <= Math.max(p[0], r[0]) &&
    Math.min(p[1], r[1]) <= q[1] &&
    q[1] <= Math.max(p[1], r[1]);
  if (d1 === 0 && onSeg(a, c, b)) return true;
  if (d2 === 0 && onSeg(a, d, b)) return true;
  if (d3 === 0 && onSeg(c, a, d)) return true;
  if (d4 === 0 && onSeg(c, b, d)) return true;
  return false;
}

function signedAreaRingLngLat(ring: [number, number][]): number {
  let a = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  }
  return a / 2;
}

/**
 * Validador topológico estricto de anillos y multipolígonos (cierre, vértices mínimos,
 * duplicados consecutivos, autointersecciones, orientación RFC 7946 y huecos válidos).
 */
export function validateBasinTopology(basin: ConaguaBasinRecord): string[] {
  const issues: string[] = [];
  if (!basin.polys || basin.polys.length === 0) {
    issues.push('sin_poligonos');
    return issues;
  }

  for (const poly of basin.polys) {
    if (!poly.length) {
      issues.push('poligono_vacio');
      continue;
    }
    for (let rIdx = 0; rIdx < poly.length; rIdx += 1) {
      const ring = poly[rIdx];
      const isOuter = rIdx === 0;
      if (ring.length < 4) {
        issues.push('anillo_menos_4_vertices');
        continue;
      }
      if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) {
        issues.push('anillo_no_cerrado');
      }
      for (let i = 0; i < ring.length - 1; i += 1) {
        if (ring[i][0] === ring[i + 1][0] && ring[i][1] === ring[i + 1][1]) {
          issues.push('vertice_duplicado_consecutivo');
          break;
        }
      }
      const sa = signedAreaRingLngLat(ring);
      if (Math.abs(sa) < 1e-12) {
        issues.push('area_nula');
      } else if (isOuter && sa < 0) {
        issues.push('outer_no_ccw');
      } else if (!isOuter && sa > 0) {
        issues.push('inner_no_cw');
      }

      const n = ring.length - 1;
      let selfInter = false;
      for (let i = 0; i < n && !selfInter; i += 1) {
        for (let j = i + 2; j < n; j += 1) {
          if (i === 0 && j === n - 1) continue;
          if (segmentsIntersectStrict(ring[i], ring[i + 1], ring[j], ring[j + 1])) {
            selfInter = true;
            break;
          }
        }
      }
      if (selfInter) issues.push('autointerseccion');
    }
  }
  return issues;
}

/**
 * Evalúa si un punto WGS84 cae estrictamente dentro de un MultiPolygon (respetando huecos).
 */
export function isPointInBasin(lat: number, lng: number, basin: ConaguaBasinRecord): boolean {
  const [west, south, east, north] = basin.bbox;
  if (lng < west || lng > east || lat < south || lat > north) {
    return false;
  }
  for (const poly of basin.polys) {
    if (!poly.length) continue;
    if (isPointInRing(lng, lat, poly[0])) {
      let insideHole = false;
      for (let h = 1; h < poly.length; h += 1) {
        if (isPointInRing(lng, lat, poly[h])) {
          insideHole = true;
          break;
        }
      }
      if (!insideHole) return true;
    }
  }
  return false;
}

function minDistanceToBasinBoundaryKm(coords: Coordinates, basin: ConaguaBasinRecord): number {
  let minD = Infinity;
  for (const poly of basin.polys) {
    for (const ring of poly) {
      for (let i = 1; i < ring.length; i += 1) {
        const a: [number, number] = [ring[i - 1][1], ring[i - 1][0]];
        const b: [number, number] = [ring[i][1], ring[i][0]];
        const d = pointToSegmentDistanceAndNearestLatLng(coords, a, b).distanceKm;
        if (d < minD) minD = d;
      }
    }
  }
  return minD;
}

function computeBasinCentroid(basin: ConaguaBasinRecord): Coordinates {
  const [west, south, east, north] = basin.bbox;
  let bestRing: [number, number][] | null = null;
  for (const poly of basin.polys) {
    if (poly[0] && (!bestRing || poly[0].length > bestRing.length)) {
      bestRing = poly[0];
    }
  }
  if (bestRing && bestRing.length >= 3) {
    let sumLng = 0;
    let sumLat = 0;
    const count = bestRing.length - 1;
    for (let i = 0; i < count; i += 1) {
      sumLng += bestRing[i][0];
      sumLat += bestRing[i][1];
    }
    const cLat = sumLat / count;
    const cLng = sumLng / count;
    if (isPointInBasin(cLat, cLng, basin)) {
      return { lat: Number(cLat.toFixed(5)), lng: Number(cLng.toFixed(5)) };
    }
  }
  return {
    lat: Number(((south + north) / 2).toFixed(5)),
    lng: Number(((west + east) / 2).toFixed(5)),
  };
}

function getEditionForBasin(
  basin: ConaguaBasinRecord,
  year: ConaguaReferenceYear
): ConaguaAvailabilityEdition | null {
  const byYear = basin.availabilityByYear;
  if (byYear) {
    const key = String(year) as '2020' | '2023';
    if (byYear[key]) return byYear[key]!;
  }
  if (year === 2020 || basin.ano === year) {
    return {
      volDisp: basin.volDisp,
      clasif: basin.clasif,
      fechaDof: basin.fechaDof,
      ano: basin.ano,
      nota: basin.nota || '',
      grouped: false,
    };
  }
  return null;
}

/**
 * Identifica la Región Hidrológica (RH), RHA y Cuenca Hidrológica CONAGUA para un punto,
 * distinguiendo explícitamente pertenencia espacial efectiva vs. aproximación limítrofe.
 */
export function findConaguaBasinAtPoint(
  coords: Coordinates,
  dataset: ConaguaBasinsDataset,
  preferredYear: ConaguaReferenceYear = 2023
): ConaguaBasinMatch | null {
  let matched: ConaguaBasinRecord | null = null;
  let identificationQuality: 'exact_containment' | 'border_proximity_approx' = 'exact_containment';
  let distanceToBoundaryKm = 0;

  // 1. Pertenencia espacial efectiva (estrictamente dentro del polígono y fuera de huecos)
  for (const basin of dataset.basins) {
    if (isPointInBasin(coords.lat, coords.lng, basin)) {
      matched = basin;
      identificationQuality = 'exact_containment';
      distanceToBoundaryKm = 0;
      break;
    }
  }

  // 2. Si está fuera del polígono generalizado, evaluar proximidad limítrofe explícita (<= 2 km)
  if (!matched) {
    const degPad = 0.03; // ~3.3 km prefiltro bbox
    let bestKm = BORDER_PROXIMITY_MAX_KM;
    for (const basin of dataset.basins) {
      const [west, south, east, north] = basin.bbox;
      if (
        coords.lng < west - degPad ||
        coords.lng > east + degPad ||
        coords.lat < south - degPad ||
        coords.lat > north + degPad
      ) {
        continue;
      }
      const dKm = minDistanceToBasinBoundaryKm(coords, basin);
      if (dKm < bestKm) {
        bestKm = dKm;
        matched = basin;
      }
    }
    if (matched) {
      identificationQuality = 'border_proximity_approx';
      distanceToBoundaryKm = Number(bestKm.toFixed(3));
    }
  }

  if (!matched) return null;

  const region = getHydrologicRegionInfo(matched.rh);
  const rha = getConaguaRhaInfo(matched.rhaId, matched.rhaNom);
  const [west, south, east, north] = matched.bbox;

  const avail2020 = getEditionForBasin(matched, 2020);
  const avail2023 = getEditionForBasin(matched, 2023);
  const availableYears: ConaguaReferenceYear[] = [];
  if (avail2023) availableYears.push(2023);
  if (avail2020) availableYears.push(2020);

  const effectiveYear: ConaguaReferenceYear =
    preferredYear === 2023 && avail2023
      ? 2023
      : preferredYear === 2020 && avail2020
        ? 2020
        : availableYears[0] ?? 2020;

  const activeAvailability: ConaguaAvailabilityEdition =
    (effectiveYear === 2023 ? avail2023 : avail2020) ?? {
      volDisp: matched.volDisp,
      clasif: matched.clasif,
      fechaDof: matched.fechaDof,
      ano: matched.ano,
      nota: matched.nota,
      grouped: false,
    };

  const deltaVolDisp2023vs2020 =
    avail2023?.volDisp !== null &&
    avail2023?.volDisp !== undefined &&
    avail2020?.volDisp !== null &&
    avail2020?.volDisp !== undefined
      ? Number((avail2023.volDisp - avail2020.volDisp).toFixed(3))
      : null;

  const sameRh = dataset.basins
    .filter((b) => b.rh === matched!.rh)
    .sort((a, b) => a.id - b.id);

  const normNom = (matched.nom || '').trim().toLowerCase();
  const normSub = (matched.subNom || '').trim().toLowerCase();
  const hasDistinctSubbasinUnit = Boolean(
    matched.subNom && (matched.subId !== matched.id || normSub !== normNom)
  );

  const isApproximateAssignment = identificationQuality === 'border_proximity_approx';
  const identificationQualityLabel = isApproximateAssignment
    ? `Asignación aproximada por proximidad limítrofe (${distanceToBoundaryKm.toFixed(2)} km fuera del polígono generalizado)`
    : 'Pertenencia espacial efectiva (dentro del polígono oficial)';

  return {
    basin: matched,
    region,
    rha,
    bounds: { west, south, east, north },
    centroid: computeBasinCentroid(matched),
    hasDistinctSubbasinUnit,
    identificationQuality,
    identificationQualityLabel,
    isApproximateAssignment,
    distanceToBoundaryKm,
    selectedYear: effectiveYear,
    availableYears,
    activeAvailability,
    availability2020: avail2020,
    availability2023: avail2023,
    deltaVolDisp2023vs2020,
    sameRhBasinsCount: sameRh.length,
    sameRhBasins: sameRh.map((b) => {
      const ed = getEditionForBasin(b, effectiveYear);
      return {
        id: b.id,
        nom: b.nom,
        clasif: ed?.clasif ?? b.clasif,
        volDisp: ed?.volDisp ?? b.volDisp,
        areaKm2: b.areaKm2,
        centroid: computeBasinCentroid(b),
      };
    }),
    datasetSource: dataset.source,
    datasetDofDate: activeAvailability.fechaDof,
    topologyAudit: dataset.topologyAudit ?? null,
  };
}

// ============================================================================
// 2. Reconstrucción de multipolígonos OSM (outer/inner)
//    (Las funciones de recorte y áreas están en ./hydroGeometry y se re-exportan arriba)
// ============================================================================

/**
 * Ensambla múltiples tramos abiertos [lat, lng][] (miembros de una relación multipolygon OSM)
 * en anillos cerrados continuos emparejando sus extremos.
 */
export function assembleWaysIntoRings(ways: [number, number][][]): [number, number][][] {
  const EPS = 1e-5;
  const samePt = (a: [number, number], b: [number, number]) =>
    Math.abs(a[0] - b[0]) < EPS && Math.abs(a[1] - b[1]) < EPS;

  const remaining = ways
    .filter((w) => w.length >= 2)
    .map((w) => w.map((p) => [p[0], p[1]] as [number, number]));
  const closedRings: [number, number][][] = [];

  while (remaining.length > 0) {
    const chain = remaining.shift()!;
    if (chain.length >= 4 && samePt(chain[0], chain[chain.length - 1])) {
      closedRings.push(chain);
      continue;
    }

    let extended = true;
    while (extended) {
      extended = false;
      const start = chain[0];
      const end = chain[chain.length - 1];
      if (chain.length >= 4 && samePt(start, end)) {
        break;
      }

      for (let i = 0; i < remaining.length; i += 1) {
        const cand = remaining[i];
        const cStart = cand[0];
        const cEnd = cand[cand.length - 1];
        if (samePt(end, cStart)) {
          chain.push(...cand.slice(1));
          remaining.splice(i, 1);
          extended = true;
          break;
        }
        if (samePt(end, cEnd)) {
          chain.push(...cand.slice(0, -1).reverse());
          remaining.splice(i, 1);
          extended = true;
          break;
        }
        if (samePt(start, cEnd)) {
          chain.unshift(...cand.slice(0, -1));
          remaining.splice(i, 1);
          extended = true;
          break;
        }
        if (samePt(start, cStart)) {
          chain.unshift(...cand.slice(1).reverse());
          remaining.splice(i, 1);
          extended = true;
          break;
        }
      }
    }

    if (chain.length >= 4 && samePt(chain[0], chain[chain.length - 1])) {
      // Asegurar cierre exacto
      chain[chain.length - 1] = [chain[0][0], chain[0][1]];
      closedRings.push(chain);
    }
  }

  return closedRings;
}

/**
 * Reconstruye un multipolígono OSM asignando cada anillo `inner` (isla/hueco)
 * al anillo `outer` que lo contiene.
 */
export function reconstructOsmMultipolygon(
  outerWays: [number, number][][],
  innerWays: [number, number][][]
): HydroPolygonPart[] {
  const outerRings = assembleWaysIntoRings(outerWays);
  const innerRings = assembleWaysIntoRings(innerWays);

  const parts: HydroPolygonPart[] = outerRings.map((outer) => ({
    outer,
    holes: [],
  }));

  for (const hole of innerRings) {
    if (hole.length < 4) continue;
    const sample = hole[0];
    // Asignar al anillo outer más pequeño que contenga el hueco (soporte de islas anidadas)
    let targetIdx = -1;
    let smallestOuterArea = Infinity;
    for (let i = 0; i < parts.length; i += 1) {
      if (isPointInLatLngRing(sample[0], sample[1], parts[i].outer)) {
        const area = computeRingAreaHa(parts[i].outer);
        if (area < smallestOuterArea) {
          smallestOuterArea = area;
          targetIdx = i;
        }
      }
    }
    if (targetIdx >= 0) {
      parts[targetIdx].holes.push(hole);
    }
  }

  return parts;
}

function isWayClosed(ring: [number, number][]): boolean {
  if (ring.length < 4) return false;
  const first = ring[0];
  const last = ring[ring.length - 1];
  return Math.abs(first[0] - last[0]) < 1e-5 && Math.abs(first[1] - last[1]) < 1e-5;
}

// ============================================================================
// 3. Consulta en vivo OpenStreetMap Overpass API
//    - Servidores con respaldo automático: overpass-api.de y overpass.private.coffee
//    - Subconsultas independientes: red hidrográfica y cuerpos de agua
//    - `out body geom qt;`, timeout servidor 45 s, timeout navegador 60 s
//    - Validación estricta (elements[], remark, HTML/XML OSM3S, HTTP, CORS, timeout)
//    - Nunca convierte errores en ceros ni trunca estadísticas
// ============================================================================

export const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
] as const;

export class OverpassFetchError extends Error {
  public readonly status: 'connection_error' | 'service_unavailable';
  public readonly diagnostics: HydrologyQueryDiagnostics;

  constructor(
    message: string,
    status: 'connection_error' | 'service_unavailable',
    diagnostics: HydrologyQueryDiagnostics
  ) {
    super(message);
    this.name = 'OverpassFetchError';
    this.status = status;
    this.diagnostics = diagnostics;
  }
}

export function buildOverpassBbox(
  coords: Coordinates,
  radiusKm: number
): { south: number; west: number; north: number; east: number } {
  return buildSearchCircleBbox(coords, radiusKm, 1.02);
}

export function buildWaterwaysOverpassQuery(coords: Coordinates, radiusKm: number): string {
  const b = buildOverpassBbox(coords, radiusKm);
  const bbox = `${b.south},${b.west},${b.north},${b.east}`;
  return `[out:json][timeout:${OVERPASS_SERVER_TIMEOUT_SEC}];
(
  way["waterway"~"^(river|stream|canal|drain|ditch)$"](${bbox});
);
out body geom qt;`;
}

export function buildWaterBodiesOverpassQuery(coords: Coordinates, radiusKm: number): string {
  const b = buildOverpassBbox(coords, radiusKm);
  const bbox = `${b.south},${b.west},${b.north},${b.east}`;
  return `[out:json][timeout:${OVERPASS_SERVER_TIMEOUT_SEC}];
(
  way["natural"~"^(water|wetland)$"](${bbox});
  relation["natural"~"^(water|wetland)$"](${bbox});
  way["water"~"^(lake|lagoon|reservoir|pond|basin|oxbow|wetland)$"](${bbox});
  relation["water"~"^(lake|lagoon|reservoir|pond|basin|oxbow|wetland)$"](${bbox});
  way["landuse"="reservoir"](${bbox});
  relation["landuse"="reservoir"](${bbox});
  way["waterway"="dam"](${bbox});
  node["waterway"="dam"](${bbox});
  relation["waterway"="dam"](${bbox});
);
out body geom qt;`;
}

function extractHtmlErrorSnippet(text: string): string {
  const strongMatch = text.match(/<strong[^>]*>\s*Error\s*<\/strong>\s*:?\s*([^<]+)/i);
  if (strongMatch?.[1]) {
    return strongMatch[1].replace(/\s+/g, ' ').trim();
  }
  const titleMatch = text.match(/<title[^>]*>([^<]+)<\/title>/i);
  const pMatch = text.match(/<p[^>]*>([^<]+)<\/p>/i);
  const combined = [titleMatch?.[1], pMatch?.[1]]
    .filter(Boolean)
    .map((s) => String(s).replace(/\s+/g, ' ').trim())
    .join(' — ');
  if (combined) return combined.slice(0, 220);
  return text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 220);
}

export type OverpassPayloadValidationResult =
  | {
      ok: true;
      elements: OverpassElement[];
    }
  | {
      ok: false;
      errorCategory: OverpassErrorCategory;
      errorMessage: string;
      retryable: boolean;
      /** Si true, el servidor devolvió 429/5xx/error interno: NO reintentar inmediatamente en el mismo endpoint */
      cooldownRecommended?: boolean;
    };

/**
 * Valida estrictamente la respuesta cruda de Overpass API:
 * - Detecta HTTP 429/5xx (servicio no disponible; activa enfriamiento sin reintento inmediato).
 * - Detecta respuestas HTML/XML de error OSM3S incluso con HTTP 200.
 * - Verifica que el JSON contenga `elements` de tipo Array.
 * - Detecta avisos/errores de ejecución en `remark` (timeout, memoria, respuesta incompleta).
 */
export function validateOverpassPayload(
  rawText: string,
  httpStatus: number,
  contentType = ''
): OverpassPayloadValidationResult {
  const trimmed = rawText.trim();

  if (httpStatus === 429 || httpStatus === 500 || httpStatus === 502 || httpStatus === 503 || httpStatus === 504) {
    const snippet = trimmed.startsWith('<') ? extractHtmlErrorSnippet(trimmed) : trimmed.slice(0, 160);
    return {
      ok: false,
      errorCategory: 'service_unavailable',
      errorMessage: `Servicio Overpass ocupado o error interno (HTTP ${httpStatus}${snippet ? `: ${snippet}` : ''}).`,
      retryable: true,
      cooldownRecommended: true,
    };
  }

  if (httpStatus < 200 || httpStatus >= 300) {
    const snippet = trimmed.startsWith('<') ? extractHtmlErrorSnippet(trimmed) : trimmed.slice(0, 160);
    return {
      ok: false,
      errorCategory: httpStatus >= 500 ? 'service_unavailable' : 'http_error',
      errorMessage: `Overpass respondió HTTP ${httpStatus}${snippet ? `: ${snippet}` : ''}.`,
      retryable: httpStatus >= 500 || httpStatus === 408,
      cooldownRecommended: httpStatus >= 500,
    };
  }

  const looksLikeMarkup =
    trimmed.startsWith('<') ||
    /text\/html|application\/xml|text\/xml/i.test(contentType);

  if (looksLikeMarkup) {
    const snippet = extractHtmlErrorSnippet(trimmed);
    return {
      ok: false,
      errorCategory: 'service_unavailable',
      errorMessage: `El servidor Overpass devolvió una página de error en lugar de JSON${snippet ? `: ${snippet}` : ''}.`,
      retryable: true,
      cooldownRecommended: true,
    };
  }

  if (!trimmed) {
    return {
      ok: false,
      errorCategory: 'invalid_json',
      errorMessage: 'El servidor Overpass devolvió una respuesta vacía.',
      retryable: true,
      cooldownRecommended: false,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return {
      ok: false,
      errorCategory: 'invalid_json',
      errorMessage: 'Respuesta JSON inválida o truncada recibida desde Overpass API.',
      retryable: true,
      cooldownRecommended: false,
    };
  }

  if (!parsed || typeof parsed !== 'object') {
    return {
      ok: false,
      errorCategory: 'invalid_json',
      errorMessage: 'La respuesta JSON de Overpass no es un objeto válido.',
      retryable: true,
      cooldownRecommended: false,
    };
  }

  const parsedRecord = parsed as { elements?: unknown; remark?: unknown; error?: unknown };
  if (typeof parsedRecord.error === 'string' && parsedRecord.error.trim().length > 0) {
    return {
      ok: false,
      errorCategory: 'service_unavailable',
      errorMessage: `Error devuelto por el servidor Overpass: ${parsedRecord.error.trim()}`,
      retryable: true,
      cooldownRecommended: true,
    };
  }

  if (!Array.isArray(parsedRecord.elements)) {
    return {
      ok: false,
      errorCategory: 'invalid_json',
      errorMessage: 'La respuesta JSON de Overpass no contiene un arreglo válido en la propiedad "elements".',
      retryable: true,
      cooldownRecommended: false,
    };
  }

  const obj = parsedRecord as { elements: OverpassElement[]; remark?: unknown };
  if (typeof obj.remark === 'string' && obj.remark.trim().length > 0) {
    return {
      ok: false,
      errorCategory: 'overpass_remark',
      errorMessage: `Error o respuesta incompleta de Overpass (remark): ${obj.remark.trim()}`,
      retryable: true,
      cooldownRecommended: /rate|too many|timed out|memory/i.test(obj.remark),
    };
  }

  return {
    ok: true,
    elements: obj.elements,
  };
}

function classifyWaterway(tag?: string): { kind: WaterwayKind; label: string } {
  switch (tag) {
    case 'river':
      return { kind: 'river', label: 'Río' };
    case 'stream':
      return { kind: 'stream', label: 'Arroyo / Corriente' };
    case 'canal':
      return { kind: 'canal', label: 'Canal' };
    case 'drain':
      return { kind: 'drain', label: 'Dren' };
    case 'ditch':
      return { kind: 'ditch', label: 'Zanja' };
    default:
      return { kind: 'other', label: 'Cauce' };
  }
}

function classifyWaterBody(tags: Record<string, string | undefined>): {
  kind: WaterBodyKind;
  label: string;
} {
  if (tags.waterway === 'dam') return { kind: 'dam', label: 'Presa / Cortina' };
  const w = tags.water;
  if (w === 'reservoir' || tags.landuse === 'reservoir') {
    return { kind: 'reservoir', label: 'Presa / Embalse' };
  }
  if (w === 'lake') return { kind: 'lake', label: 'Lago' };
  if (w === 'lagoon' || w === 'oxbow') return { kind: 'lagoon', label: w === 'oxbow' ? 'Laguna / Meandro' : 'Laguna' };
  if (w === 'pond' || w === 'basin') return { kind: 'pond', label: 'Estanque / Bordo' };
  if (tags.natural === 'wetland' || w === 'wetland') return { kind: 'wetland', label: 'Humedal' };
  return { kind: 'water', label: 'Cuerpo de agua' };
}

function normalizeStreamNameKey(name: string, kind: WaterwayKind): string {
  const clean = name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return `${kind}::${clean}`;
}

export interface OverpassGeomNode {
  lat: number;
  lon: number;
}

export interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
  geometry?: OverpassGeomNode[];
  members?: Array<{
    type: string;
    role: string;
    geometry?: OverpassGeomNode[];
  }>;
}

export interface ParseOverpassOptions {
  waterwaysAvailable?: boolean;
  waterBodiesAvailable?: boolean;
  diagnostics?: HydrologyQueryDiagnostics;
}

const WATERWAY_TAGS_SET = new Set(['river', 'stream', 'canal', 'drain', 'ditch']);

export function parseOverpassHydroResponse(
  elements: OverpassElement[],
  origin: Coordinates,
  radiusKm: number,
  endpointUsed: string,
  fromCache = false,
  options?: ParseOverpassOptions
): LocalHydroNetworkSummary {
  const waterwaysAvailable = options?.waterwaysAvailable ?? true;
  const waterBodiesAvailable = options?.waterBodiesAvailable ?? true;

  const allWaterways: HydroWaterwayFeature[] = [];
  const allWaterBodies: HydroWaterBodyFeature[] = [];
  const seenKeys = new Set<string>();

  for (const el of elements) {
    const dedupKey = `${el.type}-${el.id}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    const tags = el.tags || {};

    // 1. Corrientes y cauces (red hidrográfica)
    if (
      waterwaysAvailable &&
      el.type === 'way' &&
      tags.waterway &&
      WATERWAY_TAGS_SET.has(tags.waterway) &&
      Array.isArray(el.geometry) &&
      el.geometry.length >= 2
    ) {
      const geom: [number, number][] = el.geometry
        .filter((g) => Number.isFinite(g.lat) && Number.isFinite(g.lon))
        .map((g) => [g.lat, g.lon]);
      if (geom.length < 2) continue;

      const clipped = clipPolylineToCircle(geom, origin, radiusKm);
      // Excluir corrientes cuyo tramo no intersecta el círculo de estudio
      if (clipped.clippedLengthKm <= 0) continue;

      const distRes = pointToPolylineDistanceKm(origin, geom);
      const bearingDeg =
        distRes.distanceKm === 0
          ? 0
          : calculateBearing(origin.lat, origin.lng, distRes.nearestLatLng[0], distRes.nearestLatLng[1]);
      const { kind, label } = classifyWaterway(tags.waterway);
      const rawName = (tags.name || tags['name:es'] || tags.official_name || '').trim();

      let intermittent: 'perennial' | 'intermittent' | 'unknown' = 'unknown';
      if (tags.intermittent === 'yes' || tags.seasonal === 'yes') {
        intermittent = 'intermittent';
      } else if (tags.intermittent === 'no') {
        intermittent = 'perennial';
      }

      const clippedLenRounded = Number(clipped.clippedLengthKm.toFixed(3));
      const fullLenRounded = Number(clipped.fullLengthKm.toFixed(3));

      allWaterways.push({
        id: `way-${el.id}`,
        name: rawName || `${label} sin nombre (OSM #${el.id})`,
        hasOfficialName: Boolean(rawName),
        kind,
        kindLabel: label,
        intermittent,
        lengthInsideCircleKm: clippedLenRounded,
        totalOsmWayLengthKm: fullLenRounded,
        lengthKm: clippedLenRounded,
        distanceKm: distRes.distanceKm === 0 ? 0 : Number(distRes.distanceKm.toFixed(3)),
        bearingDeg: Number(bearingDeg.toFixed(1)),
        bearingCompass: distRes.distanceKm === 0 ? 'Cruza sitio' : getCompassDirection(bearingDeg),
        geometry: geom,
        clippedSegments: clipped.clippedSegments,
        source: 'OpenStreetMap (Overpass API)',
        sourceId: 'overpass',
      });
      continue;
    }

    if (!waterBodiesAvailable) continue;

    // 2. Cuerpos de agua, humedales, embalses y presas
    const isWaterBody =
      tags.natural === 'water' ||
      tags.natural === 'wetland' ||
      tags.waterway === 'dam' ||
      tags.landuse === 'reservoir' ||
      Boolean(tags.water);

    if (!isWaterBody) continue;
    // Evitar duplicar espejos poligonales sin nombre que corresponden a cauces de río ya contabilizados en la red lineal
    if (tags.water === 'river' && !tags.name) continue;

    const { kind, label } = classifyWaterBody(tags);
    const rawName = (tags.name || tags['name:es'] || tags.official_name || '').trim();

    let polygons: HydroPolygonPart[] = [];
    let lineGeometry: [number, number][] | undefined;
    let geometryKind: WaterBodyGeometryKind = 'Point';
    let centerLat: number | null = el.center?.lat ?? el.lat ?? null;
    let centerLng: number | null = el.center?.lon ?? el.lon ?? null;

    if (el.type === 'way' && Array.isArray(el.geometry) && el.geometry.length >= 2) {
      const coordsLatLng: [number, number][] = el.geometry
        .filter((g) => Number.isFinite(g.lat) && Number.isFinite(g.lon))
        .map((g) => [g.lat, g.lon]);
      if (coordsLatLng.length < 2) continue;

      const closed = isWayClosed(coordsLatLng);
      const isOpenDamLine = tags.waterway === 'dam' && !closed;

      if (isOpenDamLine || !closed) {
        // Cortinas de presa abiertas u otras obras lineales: JAMÁS convertirlas en polígonos
        geometryKind = 'LineString';
        lineGeometry = coordsLatLng;
        if (centerLat === null || centerLng === null) {
          const mid = coordsLatLng[Math.floor(coordsLatLng.length / 2)];
          centerLat = mid[0];
          centerLng = mid[1];
        }
      } else {
        geometryKind = 'Polygon';
        polygons = [{ outer: coordsLatLng, holes: [] }];
        if (centerLat === null || centerLng === null) {
          const n = coordsLatLng.length - 1;
          centerLat = coordsLatLng.slice(0, n).reduce((acc, p) => acc + p[0], 0) / n;
          centerLng = coordsLatLng.slice(0, n).reduce((acc, p) => acc + p[1], 0) / n;
        }
      }
    } else if (el.type === 'relation' && Array.isArray(el.members)) {
      const outerWays: [number, number][][] = [];
      const innerWays: [number, number][][] = [];
      for (const m of el.members) {
        if (!Array.isArray(m.geometry) || m.geometry.length < 2) continue;
        const pts: [number, number][] = m.geometry
          .filter((g) => Number.isFinite(g.lat) && Number.isFinite(g.lon))
          .map((g) => [g.lat, g.lon]);
        if (pts.length < 2) continue;
        if (m.role === 'inner') {
          innerWays.push(pts);
        } else if (m.role === 'outer' || m.role === '') {
          outerWays.push(pts);
        }
      }
      polygons = reconstructOsmMultipolygon(outerWays, innerWays);
      if (polygons.length > 0) {
        geometryKind = polygons.length > 1 ? 'MultiPolygon' : 'Polygon';
        if (centerLat === null || centerLng === null) {
          const outer = polygons[0].outer;
          const n = Math.max(1, outer.length - 1);
          centerLat = outer.slice(0, n).reduce((acc, p) => acc + p[0], 0) / n;
          centerLng = outer.slice(0, n).reduce((acc, p) => acc + p[1], 0) / n;
        }
      } else if (outerWays.length > 0 && tags.waterway === 'dam') {
        geometryKind = 'LineString';
        lineGeometry = outerWays[0];
        if (centerLat === null || centerLng === null) {
          const mid = lineGeometry[Math.floor(lineGeometry.length / 2)];
          centerLat = mid[0];
          centerLng = mid[1];
        }
      }
    } else if (el.type === 'node' && centerLat !== null && centerLng !== null) {
      geometryKind = 'Point';
    }

    if (centerLat === null || centerLng === null) continue;

    let grossAreaHa: number | null = null;
    let holesAreaHa = 0;
    let areaHa: number | null = null;
    let islandCount = 0;

    if (polygons.length > 0) {
      let grossSum = 0;
      let holesSum = 0;
      let netSum = 0;
      for (const part of polygons) {
        const a = computePolygonPartAreaHa(part);
        grossSum += a.grossHa;
        holesSum += a.holesHa;
        netSum += a.netHa;
        islandCount += part.holes.length;
      }
      if (grossSum > 0.0001) {
        grossAreaHa = Number(grossSum.toFixed(2));
        holesAreaHa = Number(holesSum.toFixed(2));
        areaHa = Number(netSum.toFixed(2));
      }
    }

    const centerCoords: Coordinates = { lat: centerLat, lng: centerLng };
    const distanceToCenterKm = Number(
      calculateDistanceKm(origin.lat, origin.lng, centerLat, centerLng).toFixed(3)
    );
    const perimRes = distanceToWaterBodyPerimeterKm(origin, polygons, lineGeometry, centerCoords);
    // Excluir cuerpos de agua que quedaron en las esquinas del bbox pero fuera del círculo de análisis
    if (!Number.isFinite(perimRes.distanceKm) || perimRes.distanceKm > radiusKm) {
      continue;
    }

    const distanceToPerimeterKm =
      perimRes.distanceKm === 0 ? 0 : Number(perimRes.distanceKm.toFixed(3));
    const bearingDeg =
      distanceToPerimeterKm === 0
        ? 0
        : calculateBearing(origin.lat, origin.lng, perimRes.nearestLatLng[0], perimRes.nearestLatLng[1]);

    allWaterBodies.push({
      id: `${el.type}-${el.id}`,
      name: rawName || `${label} sin nombre (OSM #${el.id})`,
      hasOfficialName: Boolean(rawName),
      kind,
      kindLabel: label,
      geometryKind,
      areaHa,
      grossAreaHa,
      holesAreaHa,
      islandCount,
      distanceToPerimeterKm,
      distanceToCenterKm,
      distanceKm: distanceToPerimeterKm,
      bearingDeg: Number(bearingDeg.toFixed(1)),
      bearingCompass:
        distanceToPerimeterKm === 0 ? 'Dentro de espejo' : getCompassDirection(bearingDeg),
      center: centerCoords,
      polygons,
      lineGeometry,
      rings: polygons.map((p) => p.outer),
      source: 'OpenStreetMap (Overpass API)',
      sourceId: 'overpass',
    });
  }

  return assembleHydroNetworkSummary({
    origin,
    radiusKm,
    selectedSourceMode: 'overpass',
    waterways: allWaterways,
    waterBodies: allWaterBodies,
    waterwaysStatus: waterwaysAvailable
      ? allWaterways.length > 0
        ? 'success_with_results'
        : 'success_empty'
      : 'failed',
    waterBodiesStatus: waterBodiesAvailable
      ? allWaterBodies.length > 0
        ? 'success_with_results'
        : 'success_empty'
      : 'failed',
    waterwaysSource: {
      category: 'waterways',
      status: waterwaysAvailable
        ? allWaterways.length > 0
          ? 'success_with_results'
          : 'success_empty'
        : 'failed',
      sourceId: waterwaysAvailable ? 'overpass' : null,
      sourceLabel: waterwaysAvailable ? 'OpenStreetMap / Overpass' : 'No disponible',
      scaleOrResolution: HYDRO_SOURCE_CATALOG.overpass.scaleOrResolution,
      coverage: HYDRO_SOURCE_CATALOG.overpass.coverageDescription,
      limitations: HYDRO_SOURCE_CATALOG.overpass.limitations,
      dateOrVersion: HYDRO_SOURCE_CATALOG.overpass.defaultDateOrVersion,
      fromCache,
      fallbackUsed: false,
      detailMessage: waterwaysAvailable ? endpointUsed : 'Subconsulta de red hidrográfica con error.',
    },
    waterBodiesSource: {
      category: 'waterBodies',
      status: waterBodiesAvailable
        ? allWaterBodies.length > 0
          ? 'success_with_results'
          : 'success_empty'
        : 'failed',
      sourceId: waterBodiesAvailable ? 'overpass' : null,
      sourceLabel: waterBodiesAvailable ? 'OpenStreetMap / Overpass' : 'No disponible',
      scaleOrResolution: HYDRO_SOURCE_CATALOG.overpass.scaleOrResolution,
      coverage: HYDRO_SOURCE_CATALOG.overpass.coverageDescription,
      limitations: HYDRO_SOURCE_CATALOG.overpass.limitations,
      dateOrVersion: HYDRO_SOURCE_CATALOG.overpass.defaultDateOrVersion,
      fromCache,
      fallbackUsed: false,
      detailMessage: waterBodiesAvailable ? endpointUsed : 'Subconsulta de cuerpos de agua con error.',
    },
    endpointUsed,
    rawElementsCount: elements.length,
    fromCache,
    diagnosticsOverride: options?.diagnostics,
  });
}

// ============================================================================
// Ensamblador único de estadísticas hidrológicas (coherente para Overpass y
// fuentes alternativas, sin mezclar redes de fuentes distintas ni emitir ceros
// cuando una categoría falló, se canceló, no está configurada o fuera de cobertura)
// ============================================================================

export interface AssembleHydroNetworkParams {
  origin: Coordinates;
  radiusKm: number;
  selectedSourceMode: HydroSourceOptionId;
  waterways: HydroWaterwayFeature[];
  waterBodies: HydroWaterBodyFeature[];
  waterwaysStatus: HydroCategoryStatus;
  waterBodiesStatus: HydroCategoryStatus;
  waterwaysSource: HydroCategoryProvenance;
  waterBodiesSource: HydroCategoryProvenance;
  hydroBasinsStatus?: HydroCategoryStatus;
  hydroBasinsMatch?: HydroBasinAltMatch | null;
  endpointUsed: string;
  rawElementsCount: number;
  fromCache: boolean;
  diagnosticsOverride?: HydrologyQueryDiagnostics;
}

function isCategoryAvailable(status: HydroCategoryStatus): boolean {
  return status === 'success_with_results' || status === 'success_empty';
}

export function assembleHydroNetworkSummary(
  params: AssembleHydroNetworkParams
): LocalHydroNetworkSummary {
  const {
    origin,
    radiusKm,
    selectedSourceMode,
    waterwaysStatus,
    waterBodiesStatus,
    waterwaysSource,
    waterBodiesSource,
    hydroBasinsStatus,
    hydroBasinsMatch,
    endpointUsed,
    rawElementsCount,
    fromCache,
    diagnosticsOverride,
  } = params;

  const waterwaysAvailable = isCategoryAvailable(waterwaysStatus);
  const waterBodiesAvailable = isCategoryAvailable(waterBodiesStatus);

  const allWaterways = waterwaysAvailable ? [...params.waterways] : [];
  const allWaterBodies = waterBodiesAvailable ? [...params.waterBodies] : [];

  allWaterways.sort((a, b) => {
    if (a.hasOfficialName !== b.hasOfficialName) return a.hasOfficialName ? -1 : 1;
    if (a.kind === 'river' && b.kind !== 'river') return -1;
    if (b.kind === 'river' && a.kind !== 'river') return 1;
    return a.distanceKm - b.distanceKm;
  });

  allWaterBodies.sort((a, b) => {
    if (a.hasOfficialName !== b.hasOfficialName) return a.hasOfficialName ? -1 : 1;
    return a.distanceToPerimeterKm - b.distanceToPerimeterKm;
  });

  const retrievedWaterwaysCount = allWaterways.length;
  const retrievedWaterBodiesCount = allWaterBodies.length;
  const displayedWaterwaysCount = Math.min(retrievedWaterwaysCount, MAX_MAP_DISPLAY_WATERWAYS);
  const displayedWaterBodiesCount = Math.min(retrievedWaterBodiesCount, MAX_MAP_DISPLAY_WATER_BODIES);

  const namedStreamKeys = new Set<string>();
  let unnamedWaterwaySegmentsCount = 0;
  for (const w of allWaterways) {
    if (w.hasOfficialName) {
      namedStreamKeys.add(normalizeStreamNameKey(w.name, w.kind));
    } else {
      unnamedWaterwaySegmentsCount += 1;
    }
  }
  const distinctNamedStreamsCount = namedStreamKeys.size;
  const identifiedWaterwaysCount = distinctNamedStreamsCount + unnamedWaterwaySegmentsCount;

  const searchAreaKm2 = Number((Math.PI * radiusKm * radiusKm).toFixed(3));

  const totalWaterwayLengthKm = waterwaysAvailable
    ? Number(allWaterways.reduce((acc, w) => acc + w.lengthInsideCircleKm, 0).toFixed(3))
    : null;
  const totalUnclippedWayLengthKm = waterwaysAvailable
    ? Number(allWaterways.reduce((acc, w) => acc + w.totalOsmWayLengthKm, 0).toFixed(3))
    : null;
  const estimatedDrainageDensityKmPerKm2 =
    waterwaysAvailable && totalWaterwayLengthKm !== null && searchAreaKm2 > 0
      ? Number((totalWaterwayLengthKm / searchAreaKm2).toFixed(3))
      : null;

  const nearestWaterway =
    waterwaysAvailable && allWaterways.length > 0
      ? [...allWaterways].sort((a, b) => a.distanceKm - b.distanceKm)[0]
      : null;
  const nearestWaterBody =
    waterBodiesAvailable && allWaterBodies.length > 0
      ? [...allWaterBodies].sort((a, b) => a.distanceToPerimeterKm - b.distanceToPerimeterKm)[0]
      : null;

  let queryStatus: LocalHydroNetworkSummary['queryStatus'];
  const hasBasinsSuccess = hydroBasinsStatus === 'success_with_results';
  const hasAnySuccessWithResults =
    waterwaysStatus === 'success_with_results' ||
    waterBodiesStatus === 'success_with_results' ||
    hasBasinsSuccess;

  if (waterwaysStatus === 'cancelled' && waterBodiesStatus === 'cancelled') {
    queryStatus = 'cancelled';
  } else if (
    waterwaysStatus === 'not_configured' &&
    waterBodiesStatus === 'not_configured' &&
    (!hydroBasinsStatus || hydroBasinsStatus === 'not_configured')
  ) {
    queryStatus = 'not_configured';
  } else if (
    waterwaysStatus === 'out_of_coverage' &&
    waterBodiesStatus === 'out_of_coverage' &&
    (!hydroBasinsStatus || hydroBasinsStatus === 'out_of_coverage')
  ) {
    queryStatus = 'out_of_coverage';
  } else if (waterwaysStatus === 'failed' || waterBodiesStatus === 'failed' || waterwaysStatus === 'cancelled' || waterBodiesStatus === 'cancelled') {
    queryStatus = 'partial';
  } else if (hasAnySuccessWithResults) {
    queryStatus = 'success_with_results';
  } else {
    queryStatus = 'success_empty';
  }

  const updatedAt = new Date().toLocaleString('es-MX', {
    dateStyle: 'medium',
    timeStyle: 'medium',
  });

  const mapCategoryToDiagStatus = (
    st: HydroCategoryStatus
  ): OverpassSubqueryDiagnostic['status'] => {
    if (st === 'success_with_results' || st === 'success_empty') return 'success';
    if (st === 'cancelled') return 'cancelled';
    if (st === 'out_of_coverage') return 'out_of_coverage';
    if (st === 'not_configured') return 'not_configured';
    return 'error';
  };

  const diagnostics: HydrologyQueryDiagnostics = diagnosticsOverride
    ? {
        ...diagnosticsOverride,
        status: queryStatus,
        selectedSourceMode,
        processedGeometriesCount: retrievedWaterwaysCount + retrievedWaterBodiesCount,
        waterwaysQuery: {
          ...diagnosticsOverride.waterwaysQuery,
          status: mapCategoryToDiagStatus(waterwaysStatus),
          categoryStatus: waterwaysStatus,
          sourceId: waterwaysSource.sourceId,
          sourceLabel: waterwaysSource.sourceLabel,
          processedGeometries: retrievedWaterwaysCount,
          fromCache: waterwaysSource.fromCache,
          fallbackUsed: waterwaysSource.fallbackUsed,
        },
        waterBodiesQuery: {
          ...diagnosticsOverride.waterBodiesQuery,
          status: mapCategoryToDiagStatus(waterBodiesStatus),
          categoryStatus: waterBodiesStatus,
          sourceId: waterBodiesSource.sourceId,
          sourceLabel: waterBodiesSource.sourceLabel,
          processedGeometries: retrievedWaterBodiesCount,
          fromCache: waterBodiesSource.fromCache,
          fallbackUsed: waterBodiesSource.fallbackUsed,
        },
        updatedAt,
        fromCache,
      }
    : {
        status: queryStatus,
        selectedSourceMode,
        serverUsed: endpointUsed,
        serversTried: endpointUsed ? [endpointUsed] : [],
        queryCoordinates: origin,
        searchRadiusKm: radiusKm,
        totalResponseTimeMs: 0,
        rawElementsReceived: rawElementsCount,
        processedGeometriesCount: retrievedWaterwaysCount + retrievedWaterBodiesCount,
        waterwaysQuery: {
          scope: 'waterways',
          status: mapCategoryToDiagStatus(waterwaysStatus),
          categoryStatus: waterwaysStatus,
          sourceId: waterwaysSource.sourceId,
          sourceLabel: waterwaysSource.sourceLabel,
          endpointUsed: waterwaysAvailable ? endpointUsed : null,
          responseTimeMs: 0,
          elementsReceived: waterwaysAvailable ? rawElementsCount : 0,
          processedGeometries: retrievedWaterwaysCount,
          attempts: 1,
          fromCache: waterwaysSource.fromCache,
          fallbackUsed: waterwaysSource.fallbackUsed,
        },
        waterBodiesQuery: {
          scope: 'waterBodies',
          status: mapCategoryToDiagStatus(waterBodiesStatus),
          categoryStatus: waterBodiesStatus,
          sourceId: waterBodiesSource.sourceId,
          sourceLabel: waterBodiesSource.sourceLabel,
          endpointUsed: waterBodiesAvailable ? endpointUsed : null,
          responseTimeMs: 0,
          elementsReceived: waterBodiesAvailable ? rawElementsCount : 0,
          processedGeometries: retrievedWaterBodiesCount,
          attempts: 1,
          fromCache: waterBodiesSource.fromCache,
          fallbackUsed: waterBodiesSource.fallbackUsed,
        },
        errors: [],
        updatedAt,
        fromCache,
        fallbackTriggered: waterwaysSource.fallbackUsed || waterBodiesSource.fallbackUsed,
      };

  return {
    origin,
    radiusKm,
    searchAreaKm2,
    selectedSourceMode,
    queryStatus,
    waterwaysStatus,
    waterBodiesStatus,
    waterwaysSource,
    waterBodiesSource,
    hydroBasinsStatus,
    hydroBasinsMatch: hydroBasinsMatch ?? null,
    waterwaysAvailable,
    waterBodiesAvailable,
    waterways: allWaterways,
    waterBodies: allWaterBodies,
    mapDisplayLimitWaterways: MAX_MAP_DISPLAY_WATERWAYS,
    mapDisplayLimitWaterBodies: MAX_MAP_DISPLAY_WATER_BODIES,
    retrievedWaterwaysCount,
    displayedWaterwaysCount,
    exportedWaterwaysCount: retrievedWaterwaysCount,
    retrievedWaterBodiesCount,
    displayedWaterBodiesCount,
    exportedWaterBodiesCount: retrievedWaterBodiesCount,
    truncatedWaterwaysByCap: retrievedWaterwaysCount > MAX_MAP_DISPLAY_WATERWAYS,
    truncatedWaterBodiesByCap: retrievedWaterBodiesCount > MAX_MAP_DISPLAY_WATER_BODIES,
    overpassRawElementsCount: rawElementsCount,
    overpassElementCapHit: false,
    waterwaySegmentsCount: retrievedWaterwaysCount,
    distinctNamedStreamsCount,
    unnamedWaterwaySegmentsCount,
    identifiedWaterwaysCount,
    totalWaterwayLengthKm,
    totalUnclippedWayLengthKm,
    riverCount: allWaterways.filter((w) => w.kind === 'river').length,
    streamCount: allWaterways.filter((w) => w.kind === 'stream').length,
    canalCount: allWaterways.filter((w) => w.kind === 'canal').length,
    drainCount: allWaterways.filter((w) => w.kind === 'drain').length,
    ditchCount: allWaterways.filter((w) => w.kind === 'ditch').length,
    waterBodyCount: waterBodiesAvailable ? retrievedWaterBodiesCount : null,
    damOrReservoirCount: waterBodiesAvailable
      ? allWaterBodies.filter((wb) => wb.kind === 'dam' || wb.kind === 'reservoir').length
      : null,
    estimatedDrainageDensityKmPerKm2,
    nearestWaterway,
    nearestWaterBody,
    endpointUsed,
    queriedAt: updatedAt,
    fromCache,
    diagnostics,
  };
}

async function waitWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  await new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = globalThis.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

interface SubqueryExecutionResult {
  ok: boolean;
  elements: OverpassElement[];
  diagnostic: OverpassSubqueryDiagnostic;
  serversTried: string[];
  errors: string[];
}

function parseRetryAfterMs(headerVal: string | null, defaultCooldownMs: number): number {
  if (!headerVal) return defaultCooldownMs;
  const sec = Number(headerVal.trim());
  if (Number.isFinite(sec) && sec > 0) {
    return Math.max(15_000, Math.min(120_000, Math.round(sec * 1000)));
  }
  return defaultCooldownMs;
}

async function executeOverpassSubquery(
  scope: 'waterways' | 'waterBodies',
  query: string,
  options: {
    signal?: AbortSignal;
    preferredEndpointIndex?: number;
    deadlineMs: number;
    cooldownMs: number;
    fetchFn: typeof fetch;
  }
): Promise<SubqueryExecutionResult> {
  const { signal, preferredEndpointIndex = 0, deadlineMs, cooldownMs, fetchFn } = options;
  const scopeLabel = scope === 'waterways' ? 'Red hidrográfica' : 'Cuerpos de agua';
  const orderedEndpoints =
    preferredEndpointIndex === 1
      ? [OVERPASS_ENDPOINTS[1], OVERPASS_ENDPOINTS[0]]
      : [OVERPASS_ENDPOINTS[0], OVERPASS_ENDPOINTS[1]];

  const startedAt = Date.now();
  const serversTried: string[] = [];
  const errors: string[] = [];
  let attempts = 0;
  let lastCategory: OverpassErrorCategory = 'cors_or_network';
  let lastMessage = 'No se pudo completar la consulta en Overpass API.';

  // Máximo OVERPASS_MAX_ATTEMPTS_PER_ENDPOINT (1) intento por servidor; sin reintentos inmediatos ante 429/5xx
  for (const endpoint of orderedEndpoints) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const remainingBudgetMs = deadlineMs - Date.now();
    if (remainingBudgetMs <= 250) {
      lastCategory = 'budget_exceeded';
      lastMessage = `Presupuesto máximo de tiempo agotado antes de consultar ${new URL(endpoint).hostname}.`;
      errors.push(`[${scopeLabel}] ${lastMessage}`);
      break;
    }

    const activeCooldownMs = getOverpassEndpointCooldownMs(endpoint, scope);
    if (activeCooldownMs > 0) {
      lastCategory = 'cooldown_active';
      const secs = Math.ceil(activeCooldownMs / 1000);
      lastMessage = `${new URL(endpoint).hostname} en enfriamiento temporal (${secs} s restantes tras HTTP 429/5xx; no se repite de inmediato).`;
      errors.push(`[${scopeLabel} · ${new URL(endpoint).hostname}] ${lastMessage}`);
      continue;
    }

    attempts += 1;
    if (!serversTried.includes(endpoint)) {
      serversTried.push(endpoint);
    }

    const requestTimeoutMs = Math.min(OVERPASS_CLIENT_TIMEOUT_MS, Math.max(500, remainingBudgetMs));
    const controller = new AbortController();
    let timedOut = false;
    const timer = globalThis.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, requestTimeoutMs);

    const onExternalAbort = () => controller.abort();
    signal?.addEventListener('abort', onExternalAbort, { once: true });

    const attemptStart = Date.now();

    try {
      // IMPORTANTE: No enviar encabezado `Accept: application/json` porque overpass-api.de responde HTTP 406.
      const res = await fetchFn(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });

      const rawText = await res.text();
      globalThis.clearTimeout(timer);
      signal?.removeEventListener('abort', onExternalAbort);

      const contentType = res.headers?.get?.('content-type') || '';
      const validation = validateOverpassPayload(rawText, res.status, contentType);

      if (validation.ok === true) {
        return {
          ok: true,
          elements: validation.elements,
          diagnostic: {
            scope,
            status: 'success',
            categoryStatus:
              validation.elements.length > 0 ? 'success_with_results' : 'success_empty',
            sourceId: 'overpass',
            sourceLabel: 'OpenStreetMap / Overpass',
            endpointUsed: endpoint,
            responseTimeMs: Date.now() - attemptStart,
            elementsReceived: validation.elements.length,
            processedGeometries: 0,
            attempts,
            fromCache: false,
            fallbackUsed: false,
          },
          serversTried,
          errors,
        };
      } else {
        lastCategory = validation.errorCategory;
        lastMessage = validation.errorMessage;
        errors.push(`[${scopeLabel} · ${new URL(endpoint).hostname}] ${validation.errorMessage}`);
        if (validation.cooldownRecommended && cooldownMs > 0) {
          const retryAfterHeader = res.headers?.get?.('retry-after') ?? null;
          const appliedCooldown = parseRetryAfterMs(retryAfterHeader, cooldownMs);
          endpointCooldownUntil.set(`${endpoint}::${scope}`, Date.now() + appliedCooldown);
        }
      }
    } catch (err) {
      globalThis.clearTimeout(timer);
      signal?.removeEventListener('abort', onExternalAbort);
      if (signal?.aborted) throw err;

      if (timedOut) {
        lastCategory = remainingBudgetMs <= OVERPASS_CLIENT_TIMEOUT_MS ? 'budget_exceeded' : 'timeout';
        lastMessage =
          lastCategory === 'budget_exceeded'
            ? `Presupuesto máximo de tiempo agotado esperando respuesta de ${new URL(endpoint).hostname}.`
            : `Tiempo de espera agotado (${Math.round(requestTimeoutMs / 1000)} s) esperando respuesta de ${new URL(endpoint).hostname}.`;
      } else {
        lastCategory = 'cors_or_network';
        const detail = err instanceof Error ? err.message : 'Fallo de red o CORS';
        lastMessage = `Error de conexión/CORS con ${new URL(endpoint).hostname}: ${detail}`;
      }
      errors.push(`[${scopeLabel} · ${new URL(endpoint).hostname}] ${lastMessage}`);
    }
  }

  return {
    ok: false,
    elements: [],
    diagnostic: {
      scope,
      status: 'error',
      categoryStatus: 'failed',
      sourceId: null,
      sourceLabel: 'No disponible',
      endpointUsed: null,
      responseTimeMs: Date.now() - startedAt,
      elementsReceived: 0,
      processedGeometries: 0,
      attempts,
      fromCache: false,
      fallbackUsed: false,
      errorCategory: lastCategory,
      errorMessage: lastMessage,
    },
    serversTried,
    errors,
  };
}

export interface FetchHydroNetworkOptions {
  sourceMode?: HydroSourceOptionId;
  retryScope?: 'both' | 'waterways' | 'waterBodies';
  existingSummary?: LocalHydroNetworkSummary | null;
  sourceDatasets?: Partial<Record<HydroConcreteSourceId, UserImportedHydroLayer>>;
  manifestEntries?: HydroStaticManifestEntry[];
  bypassCache?: boolean;
  signal?: AbortSignal;
  totalBudgetMs?: number;
  cooldownMs?: number;
  fetchFn?: typeof fetch;
}

function buildCategoryCacheKey(
  coords: Coordinates,
  radiusKm: number,
  sourceId: HydroConcreteSourceId
): string {
  return `${coords.lat.toFixed(4)},${coords.lng.toFixed(4)}|r=${radiusKm}|src=${sourceId}`;
}

function makeOverpassProvenance(
  category: 'waterways' | 'waterBodies',
  status: HydroCategoryStatus,
  endpointUsed: string | null,
  fromCache: boolean,
  detailMessage: string
): HydroCategoryProvenance {
  const meta = HYDRO_SOURCE_CATALOG.overpass;
  const available = isCategoryAvailable(status);
  return {
    category,
    status,
    sourceId: available ? 'overpass' : null,
    sourceLabel: available ? meta.label : 'No disponible (Overpass)',
    scaleOrResolution: meta.scaleOrResolution,
    coverage: meta.coverageDescription,
    limitations: meta.limitations,
    dateOrVersion: meta.defaultDateOrVersion,
    fromCache,
    fallbackUsed: false,
    detailMessage: endpointUsed && available ? `${detailMessage} (${endpointUsed})` : detailMessage,
  };
}

/**
 * Orquestador principal del módulo Hidrología:
 * - Soporta las 7 opciones del selector («Automática», «OpenStreetMap / Overpass»,
 *   «HydroRIVERS», «HydroLAKES», «HydroBASINS», «Cartografía oficial INEGI»,
 *   «Archivos vectoriales del usuario»).
 * - Caché independiente por categoría (red hidrográfica vs cuerpos de agua).
 * - Reintento selectivo exclusivo de la categoría fallida sin repetir la exitosa.
 * - Presupuesto máximo de tiempo y enfriamiento ante HTTP 429/5xx.
 * - Respaldo automático en modo Automática sin mezclar ni sumar redes de fuentes distintas.
 */
export async function fetchHydroNetworkBySource(
  coords: Coordinates,
  radiusKm: number,
  options: FetchHydroNetworkOptions = {}
): Promise<LocalHydroNetworkSummary> {
  const sourceMode: HydroSourceOptionId = options.sourceMode ?? 'auto';
  const retryScope = options.retryScope ?? 'both';
  const existing = options.existingSummary ?? null;
  const sourceDatasets = options.sourceDatasets ?? {};
  const manifestEntries = options.manifestEntries ?? [];
  const bypassCache = options.bypassCache ?? false;
  const signal = options.signal;
  const totalBudgetMs = options.totalBudgetMs ?? OVERPASS_TOTAL_BUDGET_MS;
  const cooldownMs = options.cooldownMs ?? OVERPASS_ENDPOINT_COOLDOWN_MS;
  const fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis);

  const manifestById = new Map<HydroConcreteSourceId, HydroStaticManifestEntry>();
  for (const entry of manifestEntries) {
    manifestById.set(entry.sourceId, entry);
  }

  // --------------------------------------------------------------------------
  // RAMA A: Fuentes alternativas directas (0 llamadas a Overpass API)
  // --------------------------------------------------------------------------
  if (sourceMode !== 'auto' && sourceMode !== 'overpass') {
    const alt = await queryAlternativeHydroSource(sourceMode, coords, radiusKm, {
      localDataset: sourceDatasets[sourceMode] ?? null,
      manifestEntry: manifestById.get(sourceMode) ?? null,
      signal,
    });

    const wwProv: HydroCategoryProvenance = {
      category: 'waterways',
      status: alt.waterwaysStatus,
      sourceId: isCategoryAvailable(alt.waterwaysStatus) ? alt.sourceId : null,
      sourceLabel: alt.sourceLabel,
      scaleOrResolution: alt.scaleOrResolution,
      coverage: alt.coverage,
      limitations: alt.limitations,
      dateOrVersion: alt.dateOrVersion,
      fromCache: false,
      fallbackUsed: false,
      detailMessage: alt.detailMessage,
    };

    const wbProv: HydroCategoryProvenance = {
      category: 'waterBodies',
      status: alt.waterBodiesStatus,
      sourceId: isCategoryAvailable(alt.waterBodiesStatus) ? alt.sourceId : null,
      sourceLabel: alt.sourceLabel,
      scaleOrResolution: alt.scaleOrResolution,
      coverage: alt.coverage,
      limitations: alt.limitations,
      dateOrVersion: alt.dateOrVersion,
      fromCache: false,
      fallbackUsed: false,
      detailMessage: alt.detailMessage,
    };

    const updatedAt = new Date().toLocaleString('es-MX', {
      dateStyle: 'medium',
      timeStyle: 'medium',
    });

    const baseDiagnostics: HydrologyQueryDiagnostics = {
      status:
        alt.waterwaysStatus === 'not_configured' &&
        alt.waterBodiesStatus === 'not_configured' &&
        alt.basinsStatus === 'not_configured'
          ? 'not_configured'
          : alt.waterwaysStatus === 'out_of_coverage' &&
              alt.waterBodiesStatus === 'out_of_coverage' &&
              alt.basinsStatus === 'out_of_coverage'
            ? 'out_of_coverage'
            : alt.waterways.length > 0 || alt.waterBodies.length > 0 || alt.basinMatch
              ? 'success_with_results'
              : 'success_empty',
      selectedSourceMode: sourceMode,
      serverUsed: alt.endpointOrFileUsed,
      serversTried: [alt.endpointOrFileUsed],
      queryCoordinates: coords,
      searchRadiusKm: radiusKm,
      totalResponseTimeMs: alt.responseTimeMs,
      timeBudgetMs: totalBudgetMs,
      rawElementsReceived: alt.rawElementsCount,
      processedGeometriesCount: alt.waterways.length + alt.waterBodies.length,
      waterwaysQuery: {
        scope: 'waterways',
        status: isCategoryAvailable(alt.waterwaysStatus)
          ? 'success'
          : alt.waterwaysStatus === 'not_configured'
            ? 'not_configured'
            : 'out_of_coverage',
        categoryStatus: alt.waterwaysStatus,
        sourceId: alt.sourceId,
        sourceLabel: alt.sourceLabel,
        endpointUsed: alt.endpointOrFileUsed,
        responseTimeMs: alt.responseTimeMs,
        elementsReceived: alt.rawElementsCount,
        processedGeometries: alt.waterways.length,
        attempts: 1,
        fromCache: false,
        fallbackUsed: false,
        errorMessage: isCategoryAvailable(alt.waterwaysStatus) ? undefined : alt.detailMessage,
      },
      waterBodiesQuery: {
        scope: 'waterBodies',
        status: isCategoryAvailable(alt.waterBodiesStatus)
          ? 'success'
          : alt.waterBodiesStatus === 'not_configured'
            ? 'not_configured'
            : 'out_of_coverage',
        categoryStatus: alt.waterBodiesStatus,
        sourceId: alt.sourceId,
        sourceLabel: alt.sourceLabel,
        endpointUsed: alt.endpointOrFileUsed,
        responseTimeMs: alt.responseTimeMs,
        elementsReceived: alt.rawElementsCount,
        processedGeometries: alt.waterBodies.length,
        attempts: 1,
        fromCache: false,
        fallbackUsed: false,
        errorMessage: isCategoryAvailable(alt.waterBodiesStatus) ? undefined : alt.detailMessage,
      },
      errors: [],
      updatedAt,
      fromCache: false,
      fallbackTriggered: false,
      fallbackReason: null,
    };

    return assembleHydroNetworkSummary({
      origin: coords,
      radiusKm,
      selectedSourceMode: sourceMode,
      waterways: alt.waterways,
      waterBodies: alt.waterBodies,
      waterwaysStatus: alt.waterwaysStatus,
      waterBodiesStatus: alt.waterBodiesStatus,
      waterwaysSource: wwProv,
      waterBodiesSource: wbProv,
      hydroBasinsStatus: sourceMode === 'hydrobasins' || alt.basinMatch ? alt.basinsStatus : undefined,
      hydroBasinsMatch: alt.basinMatch,
      endpointUsed: alt.endpointOrFileUsed,
      rawElementsCount: alt.rawElementsCount,
      fromCache: false,
      diagnosticsOverride: baseDiagnostics,
    });
  }

  // --------------------------------------------------------------------------
  // RAMA B: Overpass API (modo 'overpass' o 'auto' con respaldo automático)
  //         + Caché independiente por categoría + Reintento selectivo
  // --------------------------------------------------------------------------
  const totalStart = Date.now();
  const deadlineMs = totalStart + totalBudgetMs;

  const wwCacheKey = buildCategoryCacheKey(coords, radiusKm, 'overpass');
  const wbCacheKey = buildCategoryCacheKey(coords, radiusKm, 'overpass');

  const queryWaterwaysNow = retryScope === 'both' || retryScope === 'waterways';
  const queryWaterBodiesNow = retryScope === 'both' || retryScope === 'waterBodies';

  let wwFeatures: HydroWaterwayFeature[] = [];
  let wwStatus: HydroCategoryStatus = 'failed';
  let wwProvenance: HydroCategoryProvenance = makeOverpassProvenance(
    'waterways',
    'failed',
    null,
    false,
    'Sin ejecutar'
  );
  let wwDiag: OverpassSubqueryDiagnostic = {
    scope: 'waterways',
    status: 'error',
    categoryStatus: 'failed',
    sourceId: null,
    sourceLabel: 'No disponible',
    endpointUsed: null,
    responseTimeMs: 0,
    elementsReceived: 0,
    processedGeometries: 0,
    attempts: 0,
  };
  let wwRawCount = 0;

  let wbFeatures: HydroWaterBodyFeature[] = [];
  let wbStatus: HydroCategoryStatus = 'failed';
  let wbProvenance: HydroCategoryProvenance = makeOverpassProvenance(
    'waterBodies',
    'failed',
    null,
    false,
    'Sin ejecutar'
  );
  let wbDiag: OverpassSubqueryDiagnostic = {
    scope: 'waterBodies',
    status: 'error',
    categoryStatus: 'failed',
    sourceId: null,
    sourceLabel: 'No disponible',
    endpointUsed: null,
    responseTimeMs: 0,
    elementsReceived: 0,
    processedGeometries: 0,
    attempts: 0,
  };
  let wbRawCount = 0;

  const serversTried = new Set<string>();
  const allErrors: string[] = [];
  let fallbackTriggered = false;
  const fallbackReasons: string[] = [];

  // Reutilizar categoría preservada cuando el usuario reintenta exclusivamente la otra
  if (!queryWaterwaysNow && existing) {
    wwFeatures = existing.waterways;
    wwStatus =
      existing.waterwaysStatus ??
      (existing.waterwaysAvailable
        ? existing.waterways.length > 0
          ? 'success_with_results'
          : 'success_empty'
        : 'failed');
    wwProvenance =
      existing.waterwaysSource ??
      makeOverpassProvenance('waterways', wwStatus, existing.endpointUsed, true, 'Conservado de consulta previa');
    wwDiag = {
      ...existing.diagnostics.waterwaysQuery,
      fromCache: true,
    };
    wwRawCount = existing.diagnostics.waterwaysQuery.elementsReceived;
  }

  if (!queryWaterBodiesNow && existing) {
    wbFeatures = existing.waterBodies;
    wbStatus =
      existing.waterBodiesStatus ??
      (existing.waterBodiesAvailable
        ? existing.waterBodies.length > 0
          ? 'success_with_results'
          : 'success_empty'
        : 'failed');
    wbProvenance =
      existing.waterBodiesSource ??
      makeOverpassProvenance('waterBodies', wbStatus, existing.endpointUsed, true, 'Conservado de consulta previa');
    wbDiag = {
      ...existing.diagnostics.waterBodiesQuery,
      fromCache: true,
    };
    wbRawCount = existing.diagnostics.waterBodiesQuery.elementsReceived;
  }

  // Verificar cachés independientes por categoría (solo cuando corresponde consultar)
  let wwResolved = !queryWaterwaysNow;
  let wbResolved = !queryWaterBodiesNow;

  if (!wwResolved && !bypassCache) {
    const cachedWw = waterwaysCategoryCache.get(wwCacheKey);
    if (cachedWw && Date.now() - cachedWw.ts < CACHE_TTL_MS) {
      wwFeatures = cachedWw.features;
      wwStatus = cachedWw.features.length > 0 ? 'success_with_results' : 'success_empty';
      wwProvenance = { ...cachedWw.provenance, fromCache: true };
      wwRawCount = cachedWw.rawElementsCount;
      wwDiag = {
        scope: 'waterways',
        status: 'success',
        categoryStatus: wwStatus,
        sourceId: cachedWw.sourceId,
        sourceLabel: cachedWw.sourceLabel,
        endpointUsed: cachedWw.endpointUsed,
        responseTimeMs: 0,
        elementsReceived: cachedWw.rawElementsCount,
        processedGeometries: cachedWw.features.length,
        attempts: 0,
        fromCache: true,
        fallbackUsed: cachedWw.provenance.fallbackUsed,
      };
      serversTried.add(cachedWw.endpointUsed);
      wwResolved = true;
    }
  }

  if (!wbResolved && !bypassCache) {
    const cachedWb = waterBodiesCategoryCache.get(wbCacheKey);
    if (cachedWb && Date.now() - cachedWb.ts < CACHE_TTL_MS) {
      wbFeatures = cachedWb.features;
      wbStatus = cachedWb.features.length > 0 ? 'success_with_results' : 'success_empty';
      wbProvenance = { ...cachedWb.provenance, fromCache: true };
      wbRawCount = cachedWb.rawElementsCount;
      wbDiag = {
        scope: 'waterBodies',
        status: 'success',
        categoryStatus: wbStatus,
        sourceId: cachedWb.sourceId,
        sourceLabel: cachedWb.sourceLabel,
        endpointUsed: cachedWb.endpointUsed,
        responseTimeMs: 0,
        elementsReceived: cachedWb.rawElementsCount,
        processedGeometries: cachedWb.features.length,
        attempts: 0,
        fromCache: true,
        fallbackUsed: cachedWb.provenance.fallbackUsed,
      };
      serversTried.add(cachedWb.endpointUsed);
      wbResolved = true;
    }
  }

  // Aplicar pausa mínima solo si realmente haremos peticiones HTTP a Overpass
  if (!wwResolved || !wbResolved) {
    const elapsed = Date.now() - lastOverpassRequestAt;
    if (elapsed < OVERPASS_MIN_INTERVAL_MS && lastOverpassRequestAt > 0) {
      const waitMs = Math.min(OVERPASS_MIN_INTERVAL_MS - elapsed, Math.max(0, deadlineMs - Date.now() - 300));
      if (waitMs > 0) await waitWithAbort(waitMs, signal);
    }
    lastOverpassRequestAt = Date.now();
  }

  let preferredEndpointIdx = 0;

  // Subconsulta 1: Red hidrográfica (Overpass)
  if (!wwResolved) {
    const wwQueryStr = buildWaterwaysOverpassQuery(coords, radiusKm);
    const wwRes = await executeOverpassSubquery('waterways', wwQueryStr, {
      signal,
      preferredEndpointIndex: preferredEndpointIdx,
      deadlineMs,
      cooldownMs,
      fetchFn,
    });
    wwRes.serversTried.forEach((s) => serversTried.add(s));
    allErrors.push(...wwRes.errors);
    wwDiag = wwRes.diagnostic;

    if (wwRes.ok) {
      const parsedSingle = parseOverpassHydroResponse(
        wwRes.elements,
        coords,
        radiusKm,
        wwRes.diagnostic.endpointUsed || OVERPASS_ENDPOINTS[0],
        false,
        { waterwaysAvailable: true, waterBodiesAvailable: false }
      );
      wwFeatures = parsedSingle.waterways;
      wwStatus = wwFeatures.length > 0 ? 'success_with_results' : 'success_empty';
      wwRawCount = wwRes.elements.length;
      wwProvenance = makeOverpassProvenance(
        'waterways',
        wwStatus,
        wwRes.diagnostic.endpointUsed,
        false,
        'Consulta en vivo Overpass API'
      );
      wwDiag.processedGeometries = wwFeatures.length;
      wwDiag.categoryStatus = wwStatus;
      preferredEndpointIdx = wwRes.diagnostic.endpointUsed === OVERPASS_ENDPOINTS[1] ? 1 : 0;

      // Guardar en caché independiente de red hidrográfica inmediatamente
      waterwaysCategoryCache.set(wwCacheKey, {
        ts: Date.now(),
        features: wwFeatures,
        rawElementsCount: wwRawCount,
        endpointUsed: wwRes.diagnostic.endpointUsed || OVERPASS_ENDPOINTS[0],
        sourceId: 'overpass',
        sourceLabel: HYDRO_SOURCE_CATALOG.overpass.label,
        provenance: wwProvenance,
      });
      trimCache(waterwaysCategoryCache);
    } else if (sourceMode === 'auto') {
      // Respaldo automático SOLO hacia fuentes alternativas realmente disponibles (sin mezclar fuentes)
      const candidates: HydroConcreteSourceId[] = ['inegi', 'hydrorivers', 'user_vectors'];
      for (const candId of candidates) {
        const hasLocal = Boolean(sourceDatasets[candId]);
        const m = manifestById.get(candId);
        const hasHosted = Boolean(m?.configured && m.files.length > 0);
        if (!hasLocal && !hasHosted) continue;

        const alt = await queryAlternativeHydroSource(candId, coords, radiusKm, {
          localDataset: sourceDatasets[candId] ?? null,
          manifestEntry: m ?? null,
          signal,
        });
        if (isCategoryAvailable(alt.waterwaysStatus)) {
          wwFeatures = alt.waterways;
          wwStatus = alt.waterwaysStatus;
          wwRawCount = alt.rawElementsCount;
          wwProvenance = {
            category: 'waterways',
            status: wwStatus,
            sourceId: alt.sourceId,
            sourceLabel: alt.sourceLabel,
            scaleOrResolution: alt.scaleOrResolution,
            coverage: alt.coverage,
            limitations: alt.limitations,
            dateOrVersion: alt.dateOrVersion,
            fromCache: false,
            fallbackUsed: true,
            detailMessage: `Respaldo automático tras fallo de Overpass: ${alt.detailMessage}`,
          };
          wwDiag = {
            scope: 'waterways',
            status: 'success',
            categoryStatus: wwStatus,
            sourceId: alt.sourceId,
            sourceLabel: alt.sourceLabel,
            endpointUsed: alt.endpointOrFileUsed,
            responseTimeMs: wwRes.diagnostic.responseTimeMs + alt.responseTimeMs,
            elementsReceived: alt.rawElementsCount,
            processedGeometries: wwFeatures.length,
            attempts: wwRes.diagnostic.attempts + 1,
            fromCache: false,
            fallbackUsed: true,
          };
          serversTried.add(alt.endpointOrFileUsed);
          fallbackTriggered = true;
          fallbackReasons.push(`Red hidrográfica respaldada con ${alt.sourceLabel}`);
          break;
        }
      }
    }
  }

  // Subconsulta 2: Cuerpos de agua (Overpass)
  if (!wbResolved) {
    if (!wwResolved && deadlineMs - Date.now() > 600) {
      await waitWithAbort(250, signal);
    }
    const wbQueryStr = buildWaterBodiesOverpassQuery(coords, radiusKm);
    const wbRes = await executeOverpassSubquery('waterBodies', wbQueryStr, {
      signal,
      preferredEndpointIndex: preferredEndpointIdx,
      deadlineMs,
      cooldownMs,
      fetchFn,
    });
    wbRes.serversTried.forEach((s) => serversTried.add(s));
    allErrors.push(...wbRes.errors);
    wbDiag = wbRes.diagnostic;

    if (wbRes.ok) {
      const parsedSingle = parseOverpassHydroResponse(
        wbRes.elements,
        coords,
        radiusKm,
        wbRes.diagnostic.endpointUsed || OVERPASS_ENDPOINTS[0],
        false,
        { waterwaysAvailable: false, waterBodiesAvailable: true }
      );
      wbFeatures = parsedSingle.waterBodies;
      wbStatus = wbFeatures.length > 0 ? 'success_with_results' : 'success_empty';
      wbRawCount = wbRes.elements.length;
      wbProvenance = makeOverpassProvenance(
        'waterBodies',
        wbStatus,
        wbRes.diagnostic.endpointUsed,
        false,
        'Consulta en vivo Overpass API'
      );
      wbDiag.processedGeometries = wbFeatures.length;
      wbDiag.categoryStatus = wbStatus;

      // Guardar en caché independiente de cuerpos de agua inmediatamente
      waterBodiesCategoryCache.set(wbCacheKey, {
        ts: Date.now(),
        features: wbFeatures,
        rawElementsCount: wbRawCount,
        endpointUsed: wbRes.diagnostic.endpointUsed || OVERPASS_ENDPOINTS[0],
        sourceId: 'overpass',
        sourceLabel: HYDRO_SOURCE_CATALOG.overpass.label,
        provenance: wbProvenance,
      });
      trimCache(waterBodiesCategoryCache);
    } else if (sourceMode === 'auto') {
      const candidates: HydroConcreteSourceId[] = ['inegi', 'hydrolakes', 'user_vectors'];
      for (const candId of candidates) {
        const hasLocal = Boolean(sourceDatasets[candId]);
        const m = manifestById.get(candId);
        const hasHosted = Boolean(m?.configured && m.files.length > 0);
        if (!hasLocal && !hasHosted) continue;

        const alt = await queryAlternativeHydroSource(candId, coords, radiusKm, {
          localDataset: sourceDatasets[candId] ?? null,
          manifestEntry: m ?? null,
          signal,
        });
        if (isCategoryAvailable(alt.waterBodiesStatus)) {
          wbFeatures = alt.waterBodies;
          wbStatus = alt.waterBodiesStatus;
          wbRawCount = alt.rawElementsCount;
          wbProvenance = {
            category: 'waterBodies',
            status: wbStatus,
            sourceId: alt.sourceId,
            sourceLabel: alt.sourceLabel,
            scaleOrResolution: alt.scaleOrResolution,
            coverage: alt.coverage,
            limitations: alt.limitations,
            dateOrVersion: alt.dateOrVersion,
            fromCache: false,
            fallbackUsed: true,
            detailMessage: `Respaldo automático tras fallo de Overpass: ${alt.detailMessage}`,
          };
          wbDiag = {
            scope: 'waterBodies',
            status: 'success',
            categoryStatus: wbStatus,
            sourceId: alt.sourceId,
            sourceLabel: alt.sourceLabel,
            endpointUsed: alt.endpointOrFileUsed,
            responseTimeMs: wbRes.diagnostic.responseTimeMs + alt.responseTimeMs,
            elementsReceived: alt.rawElementsCount,
            processedGeometries: wbFeatures.length,
            attempts: wbRes.diagnostic.attempts + 1,
            fromCache: false,
            fallbackUsed: true,
          };
          serversTried.add(alt.endpointOrFileUsed);
          fallbackTriggered = true;
          fallbackReasons.push(`Cuerpos de agua respaldados con ${alt.sourceLabel}`);
          break;
        }
      }
    }
  }

  const totalResponseTimeMs = Date.now() - totalStart;
  const updatedAt = new Date().toLocaleString('es-MX', {
    dateStyle: 'medium',
    timeStyle: 'medium',
  });

  const wwOk = isCategoryAvailable(wwStatus);
  const wbOk = isCategoryAvailable(wbStatus);

  // Si AMBAS categorías fallaron: JAMÁS devolver ceros; propagar error clasificado con diagnóstico completo
  if (!wwOk && !wbOk) {
    const categories = [wwDiag.errorCategory, wbDiag.errorCategory];
    const isServiceUnavailable = categories.some(
      (c) =>
        c === 'service_unavailable' ||
        c === 'cooldown_active' ||
        c === 'overpass_remark' ||
        c === 'http_error' ||
        c === 'invalid_json'
    );
    const failureStatus: 'connection_error' | 'service_unavailable' = isServiceUnavailable
      ? 'service_unavailable'
      : 'connection_error';

    const diagnostics: HydrologyQueryDiagnostics = {
      status: failureStatus,
      selectedSourceMode: sourceMode,
      serverUsed: 'Ninguno (servidores Overpass fallaron o en enfriamiento)',
      serversTried: Array.from(serversTried),
      queryCoordinates: coords,
      searchRadiusKm: radiusKm,
      totalResponseTimeMs,
      timeBudgetMs: totalBudgetMs,
      rawElementsReceived: 0,
      processedGeometriesCount: 0,
      waterwaysQuery: wwDiag,
      waterBodiesQuery: wbDiag,
      errors: allErrors,
      updatedAt,
      fromCache: false,
      fallbackTriggered: false,
      fallbackReason:
        sourceMode === 'auto'
          ? 'No hay fuentes alternativas alojadas o cargadas localmente para respaldo automático.'
          : null,
    };

    const userMessage =
      failureStatus === 'service_unavailable'
        ? 'Los servidores públicos de Overpass API están saturados, en enfriamiento temporal o devolvieron un error interno. Puedes esperar unos momentos, reintentar o seleccionar una fuente alternativa / importar un archivo vectorial local (.fgb, .geojson, .kml).'
        : 'No se pudo completar la consulta en Overpass API dentro del presupuesto de tiempo establecido (red, CORS o tiempo agotado).';

    throw new OverpassFetchError(userMessage, failureStatus, diagnostics);
  }

  const activeEndpoints = Array.from(
    new Set(
      [wwDiag.endpointUsed, wbDiag.endpointUsed].filter((s): s is string => Boolean(s))
    )
  );
  const serverUsedLabel = activeEndpoints.join(' + ') || 'Fuente local / caché';
  const bothFromCache = Boolean(wwDiag.fromCache && wbDiag.fromCache);

  const baseDiagnostics: HydrologyQueryDiagnostics = {
    status:
      !wwOk || !wbOk
        ? 'partial'
        : wwFeatures.length === 0 && wbFeatures.length === 0
          ? 'success_empty'
          : 'success_with_results',
    selectedSourceMode: sourceMode,
    serverUsed: serverUsedLabel,
    serversTried: Array.from(serversTried),
    queryCoordinates: coords,
    searchRadiusKm: radiusKm,
    totalResponseTimeMs,
    timeBudgetMs: totalBudgetMs,
    rawElementsReceived: wwRawCount + wbRawCount,
    processedGeometriesCount: wwFeatures.length + wbFeatures.length,
    waterwaysQuery: wwDiag,
    waterBodiesQuery: wbDiag,
    errors: allErrors,
    updatedAt,
    fromCache: bothFromCache,
    fallbackTriggered,
    fallbackReason: fallbackReasons.length > 0 ? fallbackReasons.join(' · ') : null,
  };

  return assembleHydroNetworkSummary({
    origin: coords,
    radiusKm,
    selectedSourceMode: sourceMode,
    waterways: wwFeatures,
    waterBodies: wbFeatures,
    waterwaysStatus: wwStatus,
    waterBodiesStatus: wbStatus,
    waterwaysSource: wwProvenance,
    waterBodiesSource: wbProvenance,
    endpointUsed: serverUsedLabel,
    rawElementsCount: wwRawCount + wbRawCount,
    fromCache: bothFromCache,
    diagnosticsOverride: baseDiagnostics,
  });
}

export async function fetchLocalHydroNetwork(
  coords: Coordinates,
  radiusKm: number,
  signal?: AbortSignal,
  bypassCache = false
): Promise<LocalHydroNetworkSummary> {
  return fetchHydroNetworkBySource(coords, radiusKm, {
    sourceMode: 'overpass',
    signal,
    bypassCache,
  });
}

// ============================================================================
// 4. Caudales Fluviales Modelados — Copernicus EMS GloFAS v4 (Open-Meteo Flood API)
// ============================================================================

const GLOFAS_HALF_CELL_DEG = 0.025; // Malla ~0.05° (~5.5 km)

export function parseGlofasApiResponse(
  data: {
    latitude?: number;
    longitude?: number;
    daily?: {
      time?: string[];
      river_discharge?: Array<number | null>;
      river_discharge_mean?: Array<number | null>;
      river_discharge_median?: Array<number | null>;
      river_discharge_min?: Array<number | null>;
      river_discharge_max?: Array<number | null>;
      river_discharge_p25?: Array<number | null>;
      river_discharge_p75?: Array<number | null>;
    };
  },
  queryCoords: Coordinates,
  fromCache = false
): GlofasDischargeData {
  const times = data.daily?.time || [];
  const dis = data.daily?.river_discharge || [];
  const means = data.daily?.river_discharge_mean || [];
  const medians = data.daily?.river_discharge_median || [];
  const mins = data.daily?.river_discharge_min || [];
  const maxs = data.daily?.river_discharge_max || [];
  const p25s = data.daily?.river_discharge_p25 || [];
  const p75s = data.daily?.river_discharge_p75 || [];

  const toFiniteOrNull = (v: number | null | undefined) =>
    typeof v === 'number' && Number.isFinite(v) ? Number(v.toFixed(3)) : null;

  const todayIso = new Date().toISOString().slice(0, 10);
  const series: RiverDischargePoint[] = times.map((date, idx) => ({
    date,
    dischargeM3s: toFiniteOrNull(dis[idx]),
    meanM3s: toFiniteOrNull(means[idx]),
    medianM3s: toFiniteOrNull(medians[idx]),
    minM3s: toFiniteOrNull(mins[idx]),
    maxM3s: toFiniteOrNull(maxs[idx]),
    p25M3s: toFiniteOrNull(p25s[idx]),
    p75M3s: toFiniteOrNull(p75s[idx]),
    isForecast: date > todayIso,
  }));

  const pastSeries = series.filter((p) => !p.isForecast);
  const forecastSeries = series.filter((p) => p.isForecast);
  const validPastPoints = pastSeries.filter((p) => p.dischargeM3s !== null);
  const validForecastPoints = forecastSeries.filter((p) => p.dischargeM3s !== null);

  const gridLat = typeof data.latitude === 'number' && Number.isFinite(data.latitude) ? data.latitude : null;
  const gridLng = typeof data.longitude === 'number' && Number.isFinite(data.longitude) ? data.longitude : null;

  const cellBounds: GeoBounds | null =
    gridLat !== null && gridLng !== null
      ? {
          south: Number((gridLat - GLOFAS_HALF_CELL_DEG).toFixed(5)),
          north: Number((gridLat + GLOFAS_HALF_CELL_DEG).toFixed(5)),
          west: Number((gridLng - GLOFAS_HALF_CELL_DEG).toFixed(5)),
          east: Number((gridLng + GLOFAS_HALF_CELL_DEG).toFixed(5)),
        }
      : null;

  const distanceToGridKm =
    gridLat !== null && gridLng !== null
      ? Number(calculateDistanceKm(queryCoords.lat, queryCoords.lng, gridLat, gridLng).toFixed(2))
      : null;

  const bearingToGridCompass =
    gridLat !== null && gridLng !== null
      ? getCompassDirection(calculateBearing(queryCoords.lat, queryCoords.lng, gridLat, gridLng))
      : null;

  const totalValid = validPastPoints.length + validForecastPoints.length;
  const baseDisclaimer =
    'Caudales modelados (Copernicus EMS GloFAS v4, malla ~0.05° / ~5 km). No constituyen observaciones hidrométricas directas de estaciones CONAGUA (BANDAS) y la celda efectiva puede representar un cauce distinto al arroyo inmediato del sitio.';
  const floodRiskDisclaimer =
    'Advertencia hidrológica: el caudal fluvial modelado de GloFAS NO permite clasificar por sí solo un sitio como zona inundable o exenta de inundación; el peligro por inundación requiere modelación hidráulica 2D, topografía de detalle (MDE) e historial hidrométrico oficial.';

  if (totalValid === 0) {
    return {
      status: 'no_data',
      queryCoordinates: queryCoords,
      gridLatitude: gridLat,
      gridLongitude: gridLng,
      cellBounds,
      distanceToGridKm,
      bearingToGridCompass,
      latestDischargeM3s: null,
      latestMedianM3s: null,
      latestP25M3s: null,
      latestP75M3s: null,
      latestMinM3s: null,
      latestMaxM3s: null,
      mean30dM3s: null,
      max30dM3s: null,
      forecastMeanM3s: null,
      forecastMaxM3s: null,
      validPastDays: 0,
      totalPastDays: pastSeries.length,
      validForecastDays: 0,
      totalForecastDays: forecastSeries.length,
      series,
      sourceLabel: 'Copernicus EMS GloFAS v4 (vía Open-Meteo Flood API, malla ~0.05°)',
      disclaimer: baseDisclaimer,
      floodRiskDisclaimer,
      fromCache,
      errorMessage: 'Sin días válidos de caudal modelado GloFAS en la celda consultada.',
    };
  }

  const latestPt = validPastPoints[validPastPoints.length - 1] ?? validForecastPoints[0];
  const pastVals = validPastPoints.map((p) => p.dischargeM3s as number);
  const fcVals = validForecastPoints.map((p) => p.dischargeM3s as number);

  return {
    status: 'success',
    queryCoordinates: queryCoords,
    gridLatitude: gridLat,
    gridLongitude: gridLng,
    cellBounds,
    distanceToGridKm,
    bearingToGridCompass,
    latestDischargeM3s: latestPt.dischargeM3s !== null ? Number(latestPt.dischargeM3s.toFixed(2)) : null,
    latestMedianM3s: latestPt.medianM3s !== null ? Number(latestPt.medianM3s.toFixed(2)) : null,
    latestP25M3s: latestPt.p25M3s !== null ? Number(latestPt.p25M3s.toFixed(2)) : null,
    latestP75M3s: latestPt.p75M3s !== null ? Number(latestPt.p75M3s.toFixed(2)) : null,
    latestMinM3s: latestPt.minM3s !== null ? Number(latestPt.minM3s.toFixed(2)) : null,
    latestMaxM3s: latestPt.maxM3s !== null ? Number(latestPt.maxM3s.toFixed(2)) : null,
    mean30dM3s:
      pastVals.length > 0
        ? Number((pastVals.reduce((a, b) => a + b, 0) / pastVals.length).toFixed(2))
        : null,
    max30dM3s: pastVals.length > 0 ? Number(Math.max(...pastVals).toFixed(2)) : null,
    forecastMeanM3s:
      fcVals.length > 0
        ? Number((fcVals.reduce((a, b) => a + b, 0) / fcVals.length).toFixed(2))
        : null,
    forecastMaxM3s: fcVals.length > 0 ? Number(Math.max(...fcVals).toFixed(2)) : null,
    validPastDays: validPastPoints.length,
    totalPastDays: pastSeries.length,
    validForecastDays: validForecastPoints.length,
    totalForecastDays: forecastSeries.length,
    series,
    sourceLabel: 'Copernicus EMS GloFAS v4 (vía Open-Meteo Flood API, malla ~0.05°)',
    disclaimer: baseDisclaimer,
    floodRiskDisclaimer,
    fromCache,
  };
}

export async function fetchGlofasRiverDischarge(
  coords: Coordinates,
  signal?: AbortSignal,
  bypassCache = false
): Promise<GlofasDischargeData> {
  const cacheKey = `${coords.lat.toFixed(3)},${coords.lng.toFixed(3)}`;
  if (!bypassCache) {
    const cached = glofasCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      return { ...cached.data, fromCache: true };
    }
  }

  const url = `https://flood-api.open-meteo.com/v1/flood?latitude=${coords.lat.toFixed(5)}&longitude=${coords.lng.toFixed(5)}&daily=river_discharge,river_discharge_mean,river_discharge_median,river_discharge_max,river_discharge_min,river_discharge_p25,river_discharge_p75&past_days=30&forecast_days=7`;

  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), 10000);
  const onExternalAbort = () => controller.abort();
  signal?.addEventListener('abort', onExternalAbort);

  try {
    const res = await fetch(url, { signal: controller.signal });
    globalThis.clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);

    if (!res.ok) {
      throw new Error(`Open-Meteo Flood API respondió HTTP ${res.status}`);
    }

    const data = await res.json();
    const parsed = parseGlofasApiResponse(data, coords, false);
    glofasCache.set(cacheKey, { ts: Date.now(), data: parsed });
    trimCache(glofasCache);
    return parsed;
  } catch (err) {
    globalThis.clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
    if (signal?.aborted) throw err;
    return {
      status: 'error',
      queryCoordinates: coords,
      gridLatitude: null,
      gridLongitude: null,
      cellBounds: null,
      distanceToGridKm: null,
      bearingToGridCompass: null,
      latestDischargeM3s: null,
      latestMedianM3s: null,
      latestP25M3s: null,
      latestP75M3s: null,
      latestMinM3s: null,
      latestMaxM3s: null,
      mean30dM3s: null,
      max30dM3s: null,
      forecastMeanM3s: null,
      forecastMaxM3s: null,
      validPastDays: 0,
      totalPastDays: 0,
      validForecastDays: 0,
      totalForecastDays: 0,
      series: [],
      sourceLabel: 'Copernicus EMS GloFAS v4 (vía Open-Meteo Flood API)',
      disclaimer:
        'Caudales modelados (Copernicus EMS GloFAS v4, malla ~0.05°). No constituyen observaciones hidrométricas directas.',
      floodRiskDisclaimer:
        'El caudal GloFAS no permite clasificar por sí solo una zona como inundable.',
      errorMessage:
        err instanceof Error ? err.message : 'No se pudo consultar el caudal modelado GloFAS.',
    };
  }
}

// ============================================================================
// 5. Importación local FlatGeobuf (.fgb) / GeoJSON / KML
// ============================================================================

export async function parseUserHydroVectorFile(
  file: File,
  targetSource: HydroConcreteSourceId = 'user_vectors'
): Promise<UserImportedHydroLayer> {
  return parseHydroVectorFile(file, targetSource);
}

// ============================================================================
// 6. Exportaciones coherentes (GeoJSON RFC 7946 + CSV)
// ============================================================================

export function buildHydrologyGeoJson(
  coords: Coordinates,
  basinMatch: ConaguaBasinMatch | null,
  network: LocalHydroNetworkSummary | null,
  discharge?: GlofasDischargeData | null,
  userVectorLayers?: UserHydroVectorLayersMap | null
): GeoJSON.FeatureCollection {
  const exportedAt = new Date().toISOString();
  const wwSource = network?.waterwaysSource;
  const wbSource = network?.waterBodiesSource;

  const features: GeoJSON.Feature[] = [
    {
      type: 'Feature',
      properties: {
        layer: 'sitio_analisis',
        latitude: coords.lat,
        longitude: coords.lng,
        fecha_exportacion: exportedAt,
        fuente_seleccionada: network?.selectedSourceMode ?? 'auto',
        estado_consulta_global: network?.queryStatus ?? 'sin_datos',
        red_hidrografica_estado: network?.waterwaysStatus ?? 'sin_datos',
        red_hidrografica_fuente: wwSource?.sourceLabel ?? 'No disponible',
        red_hidrografica_escala: wwSource?.scaleOrResolution ?? 'N/D',
        red_hidrografica_cobertura: wwSource?.coverage ?? 'N/D',
        red_hidrografica_limitaciones: wwSource?.limitations ?? 'N/D',
        red_hidrografica_fecha: network?.queriedAt ?? exportedAt,
        cuerpos_agua_estado: network?.waterBodiesStatus ?? 'sin_datos',
        cuerpos_agua_fuente: wbSource?.sourceLabel ?? 'No disponible',
        cuerpos_agua_escala: wbSource?.scaleOrResolution ?? 'N/D',
        cuerpos_agua_cobertura: wbSource?.coverage ?? 'N/D',
        cuerpos_agua_limitaciones: wbSource?.limitations ?? 'N/D',
        cuerpos_agua_fecha: network?.queriedAt ?? exportedAt,
        radio_analisis_km: network?.radiusKm ?? null,
        area_circulo_km2: network?.searchAreaKm2 ?? null,
        longitud_recortada_km: network?.totalWaterwayLengthKm ?? null,
        densidad_red_km_km2: network?.estimatedDrainageDensityKmPerKm2 ?? null,
        cuerpos_agua_total: network?.waterBodyCount ?? null,
      },
      geometry: {
        type: 'Point',
        coordinates: [coords.lng, coords.lat],
      },
    },
  ];

  if (basinMatch) {
    features.push({
      type: 'Feature',
      properties: {
        layer: 'cuenca_conagua',
        id_cuenca: basinMatch.basin.id,
        nom_cuenca: basinMatch.basin.nom,
        rh_codigo: basinMatch.region.code,
        rh_nombre: basinMatch.region.name,
        vertiente: basinMatch.region.vertiente,
        rha_romano: basinMatch.rha.roman,
        rha_nombre: basinMatch.rha.name,
        unidad_dof_2020: basinMatch.basin.subNom,
        calidad_identificacion: basinMatch.identificationQuality,
        distancia_borde_km: basinMatch.distanceToBoundaryKm,
        ano_referencia: basinMatch.selectedYear,
        fecha_dof: basinMatch.activeAvailability.fechaDof,
        clasif_disponibilidad: basinMatch.activeAvailability.clasif,
        vol_disp_hm3_ano: basinMatch.activeAvailability.volDisp,
        vol_disp_2020_hm3_ano: basinMatch.availability2020?.volDisp ?? null,
        vol_disp_2023_hm3_ano: basinMatch.availability2023?.volDisp ?? null,
        area_km2: basinMatch.basin.areaKm2,
        fuente: basinMatch.datasetSource,
        escala_o_tolerancia: `Cartografía generalizada ~${basinMatch.topologyAudit?.approxToleranceMeters ?? 610} m`,
      },
      geometry: {
        type: 'MultiPolygon',
        coordinates: basinMatch.basin.polys,
      },
    });
  }

  if (network?.hydroBasinsMatch) {
    const hb = network.hydroBasinsMatch;
    features.push({
      type: 'Feature',
      properties: {
        layer: 'cuenca_fuente_alternativa',
        id_cuenca: hb.basinId,
        nombre: hb.name,
        pfaf_id: hb.pfafId,
        sub_area_km2: hb.subAreaKm2,
        up_area_km2: hb.upAreaKm2,
        main_bas: hb.mainBasId,
        fuente: hb.sourceLabel,
      },
      geometry: {
        type: 'MultiPolygon',
        coordinates: hb.polygons,
      },
    });
  }

  if (discharge?.cellBounds && discharge.gridLatitude !== null && discharge.gridLongitude !== null) {
    const b = discharge.cellBounds;
    features.push({
      type: 'Feature',
      properties: {
        layer: 'celda_glofas_v4',
        grid_lat: discharge.gridLatitude,
        grid_lng: discharge.gridLongitude,
        distancia_sitio_km: discharge.distanceToGridKm,
        ultimo_caudal_modelado_m3s: discharge.latestDischargeM3s,
        dias_pasados_validos: discharge.validPastDays,
        dias_pronostico_validos: discharge.validForecastDays,
        nota: discharge.disclaimer,
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [b.west, b.south],
            [b.east, b.south],
            [b.east, b.north],
            [b.west, b.north],
            [b.west, b.south],
          ],
        ],
      },
    });
  }

  if (network) {
    for (const w of network.waterways) {
      const clippedCoords = w.clippedSegments.map((seg) =>
        seg.map(([lat, lng]) => [lng, lat])
      );
      const geometry: GeoJSON.Geometry =
        clippedCoords.length === 1
          ? { type: 'LineString', coordinates: clippedCoords[0] }
          : clippedCoords.length > 1
            ? { type: 'MultiLineString', coordinates: clippedCoords }
            : { type: 'LineString', coordinates: w.geometry.map(([lat, lng]) => [lng, lat]) };

      const effectiveSourceId = w.sourceId ?? wwSource?.sourceId ?? 'overpass';
      features.push({
        type: 'Feature',
        properties: {
          layer:
            effectiveSourceId === 'overpass'
              ? 'red_hidrografica_osm_recortada'
              : 'red_hidrografica_recortada',
          id: w.id,
          nombre: w.name,
          tipo: w.kindLabel,
          regimen: w.intermittent,
          longitud_en_circulo_km: w.lengthInsideCircleKm,
          longitud_tramo_total_km: w.totalOsmWayLengthKm,
          distancia_minima_km: w.distanceKm,
          rumbo: w.bearingCompass,
          orden_strahler: w.strahlerOrder ?? null,
          caudal_medio_m3s: w.avgDischargeM3s ?? null,
          fuente: w.source,
          fuente_id: w.sourceId ?? wwSource?.sourceId ?? 'overpass',
          escala_o_resolucion: wwSource?.scaleOrResolution ?? 'N/D',
          limitaciones: wwSource?.limitations ?? 'N/D',
          fecha_consulta: network.queriedAt,
        },
        geometry,
      });
    }

    for (const wb of network.waterBodies) {
      let geometry: GeoJSON.Geometry;
      if (wb.geometryKind === 'MultiPolygon' && wb.polygons.length > 1) {
        geometry = {
          type: 'MultiPolygon',
          coordinates: wb.polygons.map((part) => [
            part.outer.map(([lat, lng]) => [lng, lat]),
            ...part.holes.map((hole) => hole.map(([lat, lng]) => [lng, lat])),
          ]),
        };
      } else if (wb.polygons.length >= 1) {
        const part = wb.polygons[0];
        geometry = {
          type: 'Polygon',
          coordinates: [
            part.outer.map(([lat, lng]) => [lng, lat]),
            ...part.holes.map((hole) => hole.map(([lat, lng]) => [lng, lat])),
          ],
        };
      } else if (wb.geometryKind === 'LineString' && wb.lineGeometry && wb.lineGeometry.length >= 2) {
        geometry = {
          type: 'LineString',
          coordinates: wb.lineGeometry.map(([lat, lng]) => [lng, lat]),
        };
      } else {
        geometry = {
          type: 'Point',
          coordinates: [wb.center.lng, wb.center.lat],
        };
      }

      features.push({
        type: 'Feature',
        properties: {
          layer: 'cuerpo_agua',
          id: wb.id,
          nombre: wb.name,
          tipo: wb.kindLabel,
          tipo_geometria: wb.geometryKind,
          superficie_neta_ha: wb.areaHa,
          superficie_bruta_ha: wb.grossAreaHa,
          superficie_islas_restadas_ha: wb.holesAreaHa,
          islas_huecos: wb.islandCount,
          distancia_perimetro_km: wb.distanceToPerimeterKm,
          distancia_centro_km: wb.distanceToCenterKm,
          rumbo: wb.bearingCompass,
          volumen_hm3: wb.volumeMcm ?? null,
          profundidad_media_m: wb.avgDepthM ?? null,
          fuente: wb.source,
          fuente_id: wb.sourceId ?? wbSource?.sourceId ?? 'overpass',
          escala_o_resolucion: wbSource?.scaleOrResolution ?? 'N/D',
          limitaciones: wbSource?.limitations ?? 'N/D',
          fecha_consulta: network.queriedAt,
        },
        geometry,
      });
    }
  }

  if (userVectorLayers) {
    const categoryLayerNames: Record<UserHydroLayerCategory, { layer: string; label: string }> = {
      basins: { layer: 'usuario_cuencas', label: 'Cuencas (usuario)' },
      subbasins: { layer: 'usuario_subcuencas', label: 'Subcuencas (usuario)' },
      waterways: { layer: 'usuario_red_hidrica', label: 'Red hídrica (usuario)' },
      waterBodies: { layer: 'usuario_cuerpos_agua', label: 'Cuerpos de agua (usuario)' },
    };

    for (const [catKey, meta] of Object.entries(categoryLayerNames) as Array<
      [UserHydroLayerCategory, { layer: string; label: string }]
    >) {
      const userLayer = userVectorLayers[catKey];
      if (!userLayer) continue;
      for (const feat of userLayer.geojson.features) {
        if (!feat.geometry) continue;
        features.push({
          type: 'Feature',
          properties: {
            ...(feat.properties ?? {}),
            layer: meta.layer,
            categoria_usuario: meta.label,
            archivo_origen: userLayer.fileName,
            formato_origen: userLayer.format.toUpperCase(),
          },
          geometry: feat.geometry,
        });
      }
    }
  }

  return {
    type: 'FeatureCollection',
    features,
  };
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportHydrologyGeoJson(
  coords: Coordinates,
  localityName: string,
  basinMatch: ConaguaBasinMatch | null,
  network: LocalHydroNetworkSummary | null,
  discharge?: GlofasDischargeData | null,
  userVectorLayers?: UserHydroVectorLayersMap | null
): void {
  const fc = buildHydrologyGeoJson(coords, basinMatch, network, discharge, userVectorLayers);
  const safeName = (localityName || 'sitio').toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const blob = new Blob([JSON.stringify(fc, null, 2)], { type: 'application/geo+json;charset=utf-8' });
  triggerDownload(blob, `hidrologia_${safeName}.geojson`);
}

export function buildHydrologyCsvText(
  coords: Coordinates,
  localityName: string,
  basinMatch: ConaguaBasinMatch | null,
  network: LocalHydroNetworkSummary | null,
  discharge: GlofasDischargeData,
  userVectorLayers?: UserHydroVectorLayersMap | null
): string {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows: string[] = [];
  const exportDate = new Date().toLocaleString('es-MX', {
    dateStyle: 'medium',
    timeStyle: 'medium',
  });

  rows.push(['Seccion', 'Parametro', 'Valor', 'Unidad_o_Fuente'].map(esc).join(','));
  rows.push(['Sitio', 'Localidad', localityName, 'Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)'].map(esc).join(','));
  rows.push(['Sitio', 'Latitud', coords.lat.toFixed(6), 'WGS84'].map(esc).join(','));
  rows.push(['Sitio', 'Longitud', coords.lng.toFixed(6), 'WGS84'].map(esc).join(','));
  rows.push(['Sitio', 'Fecha de exportacion', exportDate, 'Hora local navegador'].map(esc).join(','));

  if (basinMatch) {
    rows.push(['CONAGUA', 'Calidad de identificacion espacial', basinMatch.identificationQualityLabel, basinMatch.isApproximateAssignment ? `Dist. borde: ${basinMatch.distanceToBoundaryKm} km` : 'Contencion efectiva'].map(esc).join(','));
    rows.push(['CONAGUA', 'Region Hidrologica', `${basinMatch.region.code} - ${basinMatch.region.name}`, basinMatch.region.vertiente].map(esc).join(','));
    rows.push(['CONAGUA', 'Region Hidrologico-Administrativa (RHA)', `${basinMatch.rha.roman} - ${basinMatch.rha.name}`, 'CONAGUA'].map(esc).join(','));
    rows.push(['CONAGUA', 'Cuenca Hidrologica', `[${basinMatch.basin.id}] ${basinMatch.basin.nom}`, basinMatch.datasetSource].map(esc).join(','));
    rows.push(['CONAGUA', 'Unidad de Disponibilidad DOF 2020 (no SIATL 1:50k)', `[${basinMatch.basin.subId}] ${basinMatch.basin.subNom}`, 'Atributo catalogo DOF 2020'].map(esc).join(','));
    rows.push(['CONAGUA', 'Ano de referencia seleccionado', basinMatch.selectedYear, `DOF ${basinMatch.activeAvailability.fechaDof}`].map(esc).join(','));
    rows.push(['CONAGUA', 'Clasificacion Disponibilidad Superficial', basinMatch.activeAvailability.clasif, `DOF ${basinMatch.activeAvailability.fechaDof}`].map(esc).join(','));
    rows.push(['CONAGUA', 'Volumen Disponible Medio Anual (seleccionado)', basinMatch.activeAvailability.volDisp ?? 'N/D', 'hm3/ano'].map(esc).join(','));
    rows.push(['CONAGUA', 'Volumen Disponible DOF 28 dic 2023', basinMatch.availability2023?.volDisp ?? 'N/D', 'hm3/ano'].map(esc).join(','));
    rows.push(['CONAGUA', 'Volumen Disponible DOF 21 sep 2020 (historico)', basinMatch.availability2020?.volDisp ?? 'N/D', 'hm3/ano'].map(esc).join(','));
    rows.push(['CONAGUA', 'Superficie Oficial Cuenca', basinMatch.basin.areaKm2 ?? 'N/D', 'km2'].map(esc).join(','));
    rows.push(['CONAGUA', 'Escala / Generalizacion', `Cartografia generalizada ~${basinMatch.topologyAudit?.approxToleranceMeters ?? 610} m`, 'Solo encuadre regional; no sustituye cartografia de detalle'].map(esc).join(','));
  } else {
    rows.push(['CONAGUA', 'Cobertura', 'Fuera de cobertura de las 757 cuencas oficiales CONAGUA (Mexico)', 'CONAGUA DOF 2020/2023'].map(esc).join(','));
  }

  if (network) {
    const wwSrc = network.waterwaysSource;
    const wbSrc = network.waterBodiesSource;
    const wwStatus = network.waterwaysStatus ?? (network.waterwaysAvailable ? 'success_with_results' : 'failed');
    const wbStatus = network.waterBodiesStatus ?? (network.waterBodiesAvailable ? 'success_with_results' : 'failed');

    rows.push(['Red Hidrografica y Cuerpos', 'Fuente seleccionada en modulo', network.selectedSourceMode ?? 'overpass', `Fecha consulta: ${network.queriedAt}`].map(esc).join(','));
    rows.push(['Red Hidrografica y Cuerpos', 'Estado global de consulta', network.queryStatus, network.endpointUsed].map(esc).join(','));
    rows.push(['Red Hidrografica y Cuerpos', 'Radio y area de analisis', network.radiusKm, `km (area del circulo: ${network.searchAreaKm2} km2)`].map(esc).join(','));

    // Procedencia y alcance explícitos por categoría (sin mezclar fuentes)
    rows.push(['Categoria: Red Hidrografica', 'Estado y alcance', wwStatus, wwSrc?.detailMessage ?? ''].map(esc).join(','));
    rows.push(['Categoria: Red Hidrografica', 'Fuente efectiva', wwSrc?.sourceLabel ?? 'No disponible', wwSrc?.dateOrVersion ?? 'N/D'].map(esc).join(','));
    rows.push(['Categoria: Red Hidrografica', 'Cobertura y escala/resolucion', wwSrc?.scaleOrResolution ?? 'N/D', wwSrc?.coverage ?? 'N/D'].map(esc).join(','));
    rows.push(['Categoria: Red Hidrografica', 'Limitaciones metodologicas', wwSrc?.limitations ?? 'N/D', 'Sin mezcla entre fuentes'].map(esc).join(','));
    rows.push([
      'Categoria: Red Hidrografica',
      'Segmentos cartograficos / Corrientes identificadas',
      network.waterwaysAvailable
        ? `${network.waterwaySegmentsCount} segmentos / ${network.identifiedWaterwaysCount} corrientes (${network.distinctNamedStreamsCount} con nombre + ${network.unnamedWaterwaySegmentsCount} sin nombre)`
        : `N/D (${wwStatus})`,
      network.waterwaysAvailable
        ? `Tabla/exportacion: ${network.exportedWaterwaysCount}; mapa: ${network.displayedWaterwaysCount}`
        : 'Sin datos disponibles (no se reporta cero)',
    ].map(esc).join(','));
    rows.push([
      'Categoria: Red Hidrografica',
      'Longitud recortada dentro del circulo',
      network.totalWaterwayLengthKm !== null ? network.totalWaterwayLengthKm : `N/D (${wwStatus})`,
      'km (interseccion exacta)',
    ].map(esc).join(','));
    rows.push([
      'Categoria: Red Hidrografica',
      'Longitud total sin recortar (referencia)',
      network.totalUnclippedWayLengthKm !== null ? network.totalUnclippedWayLengthKm : `N/D (${wwStatus})`,
      'km',
    ].map(esc).join(','));
    rows.push([
      'Categoria: Red Hidrografica',
      'Densidad de red cartografiada',
      network.estimatedDrainageDensityKmPerKm2 !== null
        ? network.estimatedDrainageDensityKmPerKm2
        : `N/D (${wwStatus})`,
      `km/km2 (${wwSrc?.sourceLabel ?? 'N/D'})`,
    ].map(esc).join(','));

    rows.push(['Categoria: Cuerpos de Agua', 'Estado y alcance', wbStatus, wbSrc?.detailMessage ?? ''].map(esc).join(','));
    rows.push(['Categoria: Cuerpos de Agua', 'Fuente efectiva', wbSrc?.sourceLabel ?? 'No disponible', wbSrc?.dateOrVersion ?? 'N/D'].map(esc).join(','));
    rows.push(['Categoria: Cuerpos de Agua', 'Cobertura y escala/resolucion', wbSrc?.scaleOrResolution ?? 'N/D', wbSrc?.coverage ?? 'N/D'].map(esc).join(','));
    rows.push(['Categoria: Cuerpos de Agua', 'Limitaciones metodologicas', wbSrc?.limitations ?? 'N/D', 'Sin mezcla entre fuentes'].map(esc).join(','));
    rows.push([
      'Categoria: Cuerpos de Agua',
      'Cuerpos de agua (recuperados / mostrados en mapa / exportados)',
      network.waterBodiesAvailable
        ? `${network.retrievedWaterBodiesCount} / ${network.displayedWaterBodiesCount} / ${network.exportedWaterBodiesCount}`
        : `N/D (${wbStatus})`,
      wbSrc?.sourceLabel ?? 'Sin datos disponibles',
    ].map(esc).join(','));

    if (network.hydroBasinsMatch) {
      const hb = network.hydroBasinsMatch;
      rows.push(['Categoria: Cuencas Alternativas', 'Cuenca identificada', `${hb.name} (ID: ${hb.basinId})`, hb.sourceLabel].map(esc).join(','));
      rows.push(['Categoria: Cuencas Alternativas', 'PFAF_ID / SUB_AREA / UP_AREA', `${hb.pfafId ?? 'N/D'} / ${hb.subAreaKm2 ?? 'N/D'} km2 / ${hb.upAreaKm2 ?? 'N/D'} km2`, hb.sourceLabel].map(esc).join(','));
    }
  } else if (userVectorLayers && Object.values(userVectorLayers).some(Boolean)) {
    const catLabels: Array<[UserHydroLayerCategory, string]> = [
      ['basins', 'Cuencas (usuario)'],
      ['subbasins', 'Subcuencas (usuario)'],
      ['waterways', 'Red hidrica (usuario)'],
      ['waterBodies', 'Cuerpos de agua (usuario)'],
    ];
    for (const [key, label] of catLabels) {
      const layer = userVectorLayers[key];
      if (!layer) continue;
      rows.push([
        'Capas Vectoriales del Usuario',
        label,
        `${layer.fileName} (${layer.featureCount} elementos)`,
        `${layer.format.toUpperCase()} WGS84`,
      ].map(esc).join(','));
    }
  } else {
    rows.push(['Capas Vectoriales del Usuario', 'Estado', 'Sin archivos vectoriales cargados por el usuario', 'GeoJSON / KML / FGB'].map(esc).join(','));
  }

  if (discharge.status === 'success') {
    rows.push(['Caudal Modelado GloFAS', 'Ultimo caudal modelado', discharge.latestDischargeM3s ?? 'N/D', 'm3/s (modelado, no BANDAS)'].map(esc).join(','));
    rows.push(['Caudal Modelado GloFAS', 'Rango intercuartil P25 - P75', `${discharge.latestP25M3s ?? 'N/D'} - ${discharge.latestP75M3s ?? 'N/D'}`, 'm3/s (incertidumbre ensamble)'].map(esc).join(','));
    rows.push(['Caudal Modelado GloFAS', 'Media / Maximo historico modelado (30d)', `${discharge.mean30dM3s ?? 'N/D'} / ${discharge.max30dM3s ?? 'N/D'}`, `m3/s (${discharge.validPastDays}/${discharge.totalPastDays} dias validos)`].map(esc).join(','));
    rows.push(['Caudal Modelado GloFAS', 'Media / Maximo pronostico modelado (7d)', `${discharge.forecastMeanM3s ?? 'N/D'} / ${discharge.forecastMaxM3s ?? 'N/D'}`, `m3/s (${discharge.validForecastDays}/${discharge.totalForecastDays} dias validos)`].map(esc).join(','));
    rows.push(['Caudal Modelado GloFAS', 'Distancia del sitio a celda GloFAS (~5 km)', discharge.distanceToGridKm ?? 'N/D', `km (${discharge.bearingToGridCompass ?? ''})`].map(esc).join(','));
  }

  if (network && network.waterways.length > 0) {
    rows.push('');
    rows.push(['Red Hidrografica Recortada', 'Tipo', 'Regimen', 'Long_En_Circulo_km', 'Long_Tramo_Total_km', 'Dist_Min_Segmento_km', 'Rumbo', 'Fuente'].map(esc).join(','));
    for (const w of network.waterways) {
      rows.push([
        w.name,
        w.kindLabel,
        w.intermittent,
        w.lengthInsideCircleKm,
        w.totalOsmWayLengthKm,
        w.distanceKm,
        w.bearingCompass,
        w.source,
      ].map(esc).join(','));
    }
  }

  if (network && network.waterBodies.length > 0) {
    rows.push('');
    rows.push(['Cuerpos de Agua y Presas', 'Tipo', 'Geometria', 'Area_Neta_ha', 'Islas_Restadas_ha', 'Dist_Perimetro_km', 'Dist_Centro_km', 'Rumbo', 'Fuente'].map(esc).join(','));
    for (const wb of network.waterBodies) {
      rows.push([
        wb.name,
        wb.kindLabel,
        wb.geometryKind,
        wb.areaHa ?? 'N/D',
        wb.holesAreaHa,
        wb.distanceToPerimeterKm,
        wb.distanceToCenterKm,
        wb.bearingCompass,
        wb.source,
      ].map(esc).join(','));
    }
  }

  return rows.join('\n');
}

export function exportHydrologyCsv(
  coords: Coordinates,
  localityName: string,
  basinMatch: ConaguaBasinMatch | null,
  network: LocalHydroNetworkSummary | null,
  discharge: GlofasDischargeData,
  userVectorLayers?: UserHydroVectorLayersMap | null
): void {
  const safeName = (localityName || 'sitio').toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const bom = '\uFEFF';
  const csvText = buildHydrologyCsvText(
    coords,
    localityName,
    basinMatch,
    network,
    discharge,
    userVectorLayers
  );
  const blob = new Blob([bom + csvText], { type: 'text/csv;charset=utf-8' });
  triggerDownload(blob, `hidrologia_${safeName}.csv`);
}
