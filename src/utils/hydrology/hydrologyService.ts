import type { Coordinates } from '../../types';
import type { GeoBounds } from '../../types/terrain';
import type {
  ConaguaAvailabilityEdition,
  ConaguaBasinMatch,
  ConaguaBasinRecord,
  ConaguaBasinsDataset,
  ConaguaReferenceYear,
  GlofasDischargeData,
  HydrologyQueryDiagnostics,
  HydroPolygonPart,
  HydroWaterBodyFeature,
  HydroWaterwayFeature,
  LocalHydroNetworkSummary,
  OverpassErrorCategory,
  OverpassSubqueryDiagnostic,
  RiverDischargePoint,
  UserImportedHydroLayer,
  WaterBodyGeometryKind,
  WaterBodyKind,
  WaterwayKind,
} from '../../types/hydrology';
import { getConaguaRhaInfo, getHydrologicRegionInfo } from '../../data/conaguaRegions';
import { calculateBearing, calculateDistanceKm, getCompassDirection } from '../geo';

// ============================================================================
// Constantes geodésicas WGS84 y configuración de caché / rate-limit / Overpass
// ============================================================================
const WGS84_A = 6378137.0;
const WGS84_E2 = 0.006694379990141316;
const DEG2RAD = Math.PI / 180;

/** Límites únicamente para renderizado visual en mapa (las estadísticas y exportaciones usan el 100%) */
export const MAX_MAP_DISPLAY_WATERWAYS = 500;
export const MAX_MAP_DISPLAY_WATER_BODIES = 250;
export const OVERPASS_SERVER_TIMEOUT_SEC = 45;
export const OVERPASS_CLIENT_TIMEOUT_MS = 60_000;
const BORDER_PROXIMITY_MAX_KM = 2.0;

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutos
const MAX_CACHE_ENTRIES = 32;
const OVERPASS_MIN_INTERVAL_MS = 450;

let cachedBasinsDataset: ConaguaBasinsDataset | null = null;
let pendingDatasetPromise: Promise<ConaguaBasinsDataset> | null = null;

const overpassCache = new Map<string, { ts: number; data: LocalHydroNetworkSummary }>();
const glofasCache = new Map<string, { ts: number; data: GlofasDischargeData }>();
let lastOverpassRequestAt = 0;

function trimCache<T>(cache: Map<string, T>) {
  if (cache.size <= MAX_CACHE_ENTRIES) return;
  const firstKey = cache.keys().next().value;
  if (firstKey !== undefined) cache.delete(firstKey);
}

export function clearHydrologyCaches(): void {
  overpassCache.clear();
  glofasCache.clear();
}

/**
 * Factores métricos exactos (m/grado) sobre el elipsoide WGS84 a una latitud dada.
 */
export function getWgs84MetersPerDeg(latDeg: number): { mPerDegLat: number; mPerDegLng: number } {
  const phi = latDeg * DEG2RAD;
  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const denom = Math.sqrt(1 - WGS84_E2 * sinPhi * sinPhi);
  const N = WGS84_A / denom; // Radio de curvatura en el primer vertical
  const M = (WGS84_A * (1 - WGS84_E2)) / (denom * denom * denom); // Radio meridional
  return {
    mPerDegLat: M * DEG2RAD,
    mPerDegLng: N * cosPhi * DEG2RAD,
  };
}

function toLocalMeters(
  lat: number,
  lng: number,
  origin: Coordinates,
  scale: { mPerDegLat: number; mPerDegLng: number }
): [number, number] {
  return [(lng - origin.lng) * scale.mPerDegLng, (lat - origin.lat) * scale.mPerDegLat];
}

function fromLocalMeters(
  x: number,
  y: number,
  origin: Coordinates,
  scale: { mPerDegLat: number; mPerDegLng: number }
): [number, number] {
  const lat = origin.lat + y / scale.mPerDegLat;
  const lng = origin.lng + x / (scale.mPerDegLng || 1e-9);
  return [lat, lng];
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
 * Algoritmo ray-casting punto-en-anillo (coordenadas [lng, lat]).
 */
export function isPointInRing(lng: number, lat: number, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersects =
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi || 1e-12) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

/**
 * Algoritmo punto-en-anillo para coordenadas [lat, lng] (usado en polígonos OSM).
 */
export function isPointInLatLngRing(lat: number, lng: number, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const yi = ring[i][0];
    const xi = ring[i][1];
    const yj = ring[j][0];
    const xj = ring[j][1];
    const intersects =
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi || 1e-12) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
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

/**
 * Distancia mínima exacta punto-segmento en kilómetros usando proyección métrica local WGS84.
 * Retorna exactamente 0 si el punto cae sobre el segmento.
 */
export function pointToSegmentDistanceAndNearestLatLng(
  point: Coordinates,
  aLatLng: [number, number],
  bLatLng: [number, number]
): { distanceKm: number; nearestLatLng: [number, number] } {
  const scale = getWgs84MetersPerDeg(point.lat);
  const [ax, ay] = toLocalMeters(aLatLng[0], aLatLng[1], point, scale);
  const [bx, by] = toLocalMeters(bLatLng[0], bLatLng[1], point, scale);
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;

  let t = 0;
  if (len2 > 1e-12) {
    // Proyección del origen (0,0) sobre el segmento A->B
    t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
  }
  const px = ax + t * dx;
  const py = ay + t * dy;
  const distM = Math.hypot(px, py);
  const nearestLatLng = fromLocalMeters(px, py, point, scale);
  // Tolerancia numérica de 1 mm -> 0 exacto cuando el segmento atraviesa el punto
  return {
    distanceKm: distM < 0.001 ? 0 : distM / 1000,
    nearestLatLng,
  };
}

/**
 * Distancia mínima exacta de un punto a una polilínea [lat, lng][] (segmento más cercano).
 */
export function pointToPolylineDistanceKm(
  point: Coordinates,
  polyline: [number, number][]
): { distanceKm: number; nearestLatLng: [number, number] } {
  if (polyline.length === 0) {
    return { distanceKm: Infinity, nearestLatLng: [point.lat, point.lng] };
  }
  if (polyline.length === 1) {
    return {
      distanceKm: calculateDistanceKm(point.lat, point.lng, polyline[0][0], polyline[0][1]),
      nearestLatLng: polyline[0],
    };
  }
  let minD = Infinity;
  let nearest: [number, number] = polyline[0];
  for (let i = 1; i < polyline.length; i += 1) {
    const res = pointToSegmentDistanceAndNearestLatLng(point, polyline[i - 1], polyline[i]);
    if (res.distanceKm < minD) {
      minD = res.distanceKm;
      nearest = res.nearestLatLng;
      if (minD === 0) break;
    }
  }
  return { distanceKm: minD, nearestLatLng: nearest };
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
// 2. Recorte geométrico analítico de corrientes al círculo de análisis y áreas
// ============================================================================

/**
 * Calcula longitud geodésica acumulada de una polilínea [lat, lng][] en kilómetros.
 */
export function computePolylineLengthKm(points: [number, number][]): number {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    total += calculateDistanceKm(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1]);
  }
  return total;
}

/**
 * Recorta exactamente una polilínea [lat, lng][] contra el círculo métrico de radio `radiusKm`
 * centrado en `center`, resolviendo la intersección analítica segmento-círculo en coordenadas
 * métricas locales WGS84.
 */
export function clipPolylineToCircle(
  points: [number, number][],
  center: Coordinates,
  radiusKm: number
): {
  clippedSegments: [number, number][][];
  clippedLengthKm: number;
  fullLengthKm: number;
} {
  if (points.length < 2 || radiusKm <= 0) {
    return { clippedSegments: [], clippedLengthKm: 0, fullLengthKm: 0 };
  }

  const scale = getWgs84MetersPerDeg(center.lat);
  const R = radiusKm * 1000;
  const R2 = R * R;

  const clippedSegments: [number, number][][] = [];
  let currentSeg: [number, number][] | null = null;
  let clippedMeters = 0;
  let fullMeters = 0;

  for (let i = 1; i < points.length; i += 1) {
    const [x1, y1] = toLocalMeters(points[i - 1][0], points[i - 1][1], center, scale);
    const [x2, y2] = toLocalMeters(points[i][0], points[i][1], center, scale);
    const dx = x2 - x1;
    const dy = y2 - y1;
    const segLen = Math.hypot(dx, dy);
    fullMeters += segLen;

    if (segLen < 1e-9) continue;

    // Resolver |P(t)|^2 <= R^2 donde P(t) = (x1 + t*dx, y1 + t*dy), t in [0, 1]
    const a = dx * dx + dy * dy;
    const b = 2 * (x1 * dx + y1 * dy);
    const c = x1 * x1 + y1 * y1 - R2;
    const disc = b * b - 4 * a * c;

    if (disc < 0) {
      // Todo el segmento queda estrictamente fuera del círculo
      if (currentSeg && currentSeg.length >= 2) {
        clippedSegments.push(currentSeg);
      }
      currentSeg = null;
      continue;
    }

    const sqrtDisc = Math.sqrt(Math.max(0, disc));
    const tEnter = (-b - sqrtDisc) / (2 * a);
    const tExit = (-b + sqrtDisc) / (2 * a);

    const t0 = Math.max(0, tEnter);
    const t1 = Math.min(1, tExit);

    if (t1 <= t0) {
      if (currentSeg && currentSeg.length >= 2) {
        clippedSegments.push(currentSeg);
      }
      currentSeg = null;
      continue;
    }

    const sx = x1 + t0 * dx;
    const sy = y1 + t0 * dy;
    const ex = x1 + t1 * dx;
    const ey = y1 + t1 * dy;
    clippedMeters += Math.hypot(ex - sx, ey - sy);

    const pStart = fromLocalMeters(sx, sy, center, scale);
    const pEnd = fromLocalMeters(ex, ey, center, scale);

    if (t0 === 0 && currentSeg) {
      currentSeg.push(pEnd);
    } else {
      if (currentSeg && currentSeg.length >= 2) {
        clippedSegments.push(currentSeg);
      }
      currentSeg = [pStart, pEnd];
    }

    if (t1 < 1 && currentSeg && currentSeg.length >= 2) {
      clippedSegments.push(currentSeg);
      currentSeg = null;
    }
  }

  if (currentSeg && currentSeg.length >= 2) {
    clippedSegments.push(currentSeg);
  }

  return {
    clippedSegments,
    clippedLengthKm: clippedMeters / 1000,
    fullLengthKm: fullMeters / 1000,
  };
}

/**
 * Calcula área aproximada en hectáreas de un anillo [lat, lng][] usando escala métrica WGS84 local.
 */
export function computeRingAreaHa(ring: [number, number][]): number {
  if (ring.length < 3) return 0;
  let meanLat = 0;
  for (const p of ring) meanLat += p[0];
  meanLat /= ring.length;
  const { mPerDegLat, mPerDegLng } = getWgs84MetersPerDeg(meanLat);

  let area2 = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xj = ring[j][1] * mPerDegLng;
    const yj = ring[j][0] * mPerDegLat;
    const xi = ring[i][1] * mPerDegLng;
    const yi = ring[i][0] * mPerDegLat;
    area2 += xj * yi - xi * yj;
  }
  return Math.abs(area2) / 2 / 10000;
}

/**
 * Calcula el área neta en hectáreas de un polígono con huecos/islas (outer - sum(holes)).
 */
export function computePolygonPartAreaHa(part: HydroPolygonPart): {
  grossHa: number;
  holesHa: number;
  netHa: number;
} {
  const grossHa = computeRingAreaHa(part.outer);
  const holesHa = part.holes.reduce((acc, h) => acc + computeRingAreaHa(h), 0);
  return {
    grossHa,
    holesHa,
    netHa: Math.max(0, grossHa - holesHa),
  };
}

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

function distanceToWaterBodyPerimeterKm(
  origin: Coordinates,
  polygons: HydroPolygonPart[],
  lineGeometry?: [number, number][],
  center?: Coordinates
): { distanceKm: number; nearestLatLng: [number, number] } {
  if (polygons.length > 0) {
    // Si el punto cae estrictamente dentro del espejo de agua (dentro de outer y fuera de islas), distancia = 0
    for (const part of polygons) {
      if (isPointInLatLngRing(origin.lat, origin.lng, part.outer)) {
        const insideIsland = part.holes.some((h) =>
          isPointInLatLngRing(origin.lat, origin.lng, h)
        );
        if (!insideIsland) {
          return { distanceKm: 0, nearestLatLng: [origin.lat, origin.lng] };
        }
      }
    }

    let minD = Infinity;
    let nearest: [number, number] = [origin.lat, origin.lng];
    for (const part of polygons) {
      for (const ring of [part.outer, ...part.holes]) {
        const res = pointToPolylineDistanceKm(origin, ring);
        if (res.distanceKm < minD) {
          minD = res.distanceKm;
          nearest = res.nearestLatLng;
        }
      }
    }
    return { distanceKm: minD, nearestLatLng: nearest };
  }

  if (lineGeometry && lineGeometry.length >= 2) {
    return pointToPolylineDistanceKm(origin, lineGeometry);
  }

  if (center) {
    return {
      distanceKm: calculateDistanceKm(origin.lat, origin.lng, center.lat, center.lng),
      nearestLatLng: [center.lat, center.lng],
    };
  }

  return { distanceKm: Infinity, nearestLatLng: [origin.lat, origin.lng] };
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
  const safeRadiusKm = Math.max(0.5, Math.min(25, radiusKm));
  // Margen del 2% para garantizar que ningún segmento limítrofe quede fuera antes del recorte exacto
  const radiusM = safeRadiusKm * 1000 * 1.02;
  const scale = getWgs84MetersPerDeg(coords.lat);
  const dLat = radiusM / scale.mPerDegLat;
  const dLng = radiusM / (scale.mPerDegLng || 1e-6);
  return {
    south: Number(Math.max(-89.9, coords.lat - dLat).toFixed(6)),
    north: Number(Math.min(89.9, coords.lat + dLat).toFixed(6)),
    west: Number(Math.max(-180, coords.lng - dLng).toFixed(6)),
    east: Number(Math.min(180, coords.lng + dLng).toFixed(6)),
  };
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
    };

/**
 * Valida estrictamente la respuesta cruda de Overpass API:
 * - Detecta HTTP 429/5xx (servicio no disponible) y otros códigos HTTP.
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

  if (httpStatus === 429 || httpStatus === 502 || httpStatus === 503 || httpStatus === 504) {
    const snippet = trimmed.startsWith('<') ? extractHtmlErrorSnippet(trimmed) : trimmed.slice(0, 160);
    return {
      ok: false,
      errorCategory: 'service_unavailable',
      errorMessage: `Servicio Overpass ocupado o no disponible (HTTP ${httpStatus}${snippet ? `: ${snippet}` : ''}).`,
      retryable: true,
    };
  }

  if (httpStatus < 200 || httpStatus >= 300) {
    const snippet = trimmed.startsWith('<') ? extractHtmlErrorSnippet(trimmed) : trimmed.slice(0, 160);
    return {
      ok: false,
      errorCategory: httpStatus >= 500 ? 'service_unavailable' : 'http_error',
      errorMessage: `Overpass respondió HTTP ${httpStatus}${snippet ? `: ${snippet}` : ''}.`,
      retryable: httpStatus >= 500 || httpStatus === 408,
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
    };
  }

  if (!trimmed) {
    return {
      ok: false,
      errorCategory: 'invalid_json',
      errorMessage: 'El servidor Overpass devolvió una respuesta vacía.',
      retryable: true,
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
    };
  }

  if (!parsed || typeof parsed !== 'object') {
    return {
      ok: false,
      errorCategory: 'invalid_json',
      errorMessage: 'La respuesta JSON de Overpass no es un objeto válido.',
      retryable: true,
    };
  }

  const parsedRecord = parsed as { elements?: unknown; remark?: unknown; error?: unknown };
  if (typeof parsedRecord.error === 'string' && parsedRecord.error.trim().length > 0) {
    return {
      ok: false,
      errorCategory: 'service_unavailable',
      errorMessage: `Error devuelto por el servidor Overpass: ${parsedRecord.error.trim()}`,
      retryable: true,
    };
  }

  if (!Array.isArray(parsedRecord.elements)) {
    return {
      ok: false,
      errorCategory: 'invalid_json',
      errorMessage: 'La respuesta JSON de Overpass no contiene un arreglo válido en la propiedad "elements".',
      retryable: true,
    };
  }

  const obj = parsedRecord as { elements: OverpassElement[]; remark?: unknown };
  if (typeof obj.remark === 'string' && obj.remark.trim().length > 0) {
    return {
      ok: false,
      errorCategory: 'overpass_remark',
      errorMessage: `Error o respuesta incompleta de Overpass (remark): ${obj.remark.trim()}`,
      retryable: true,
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
    });
  }

  // Ordenar: primero corrientes/cuerpos con nombre oficial y ríos principales, luego por cercanía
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

  // SIN recortes arbitrarios en estadísticas ni exportaciones: el 100% de las geometrías procesadas se contabilizan.
  const retrievedWaterwaysCount = allWaterways.length;
  const retrievedWaterBodiesCount = allWaterBodies.length;
  const displayedWaterwaysCount = Math.min(retrievedWaterwaysCount, MAX_MAP_DISPLAY_WATERWAYS);
  const displayedWaterBodiesCount = Math.min(retrievedWaterBodiesCount, MAX_MAP_DISPLAY_WATER_BODIES);

  // Distinguir segmentos cartográficos (ways) vs corrientes identificadas (agrupadas por nombre normalizado + tipo)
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
    allWaterways.length > 0
      ? [...allWaterways].sort((a, b) => a.distanceKm - b.distanceKm)[0]
      : null;
  const nearestWaterBody =
    allWaterBodies.length > 0
      ? [...allWaterBodies].sort((a, b) => a.distanceToPerimeterKm - b.distanceToPerimeterKm)[0]
      : null;

  const queryStatus: 'success_with_results' | 'success_empty' | 'partial' =
    !waterwaysAvailable || !waterBodiesAvailable
      ? 'partial'
      : retrievedWaterwaysCount === 0 && retrievedWaterBodiesCount === 0
        ? 'success_empty'
        : 'success_with_results';

  const updatedAt = new Date().toLocaleString('es-MX', {
    dateStyle: 'medium',
    timeStyle: 'medium',
  });

  const diagnostics: HydrologyQueryDiagnostics = options?.diagnostics
    ? {
        ...options.diagnostics,
        status: queryStatus,
        processedGeometriesCount: retrievedWaterwaysCount + retrievedWaterBodiesCount,
        waterwaysQuery: {
          ...options.diagnostics.waterwaysQuery,
          processedGeometries: retrievedWaterwaysCount,
        },
        waterBodiesQuery: {
          ...options.diagnostics.waterBodiesQuery,
          processedGeometries: retrievedWaterBodiesCount,
        },
        updatedAt,
        fromCache,
      }
    : {
        status: queryStatus,
        serverUsed: endpointUsed,
        serversTried: endpointUsed ? [endpointUsed] : [],
        queryCoordinates: origin,
        searchRadiusKm: radiusKm,
        totalResponseTimeMs: 0,
        rawElementsReceived: elements.length,
        processedGeometriesCount: retrievedWaterwaysCount + retrievedWaterBodiesCount,
        waterwaysQuery: {
          scope: 'waterways',
          status: waterwaysAvailable ? 'success' : 'error',
          endpointUsed: waterwaysAvailable ? endpointUsed : null,
          responseTimeMs: 0,
          elementsReceived: waterwaysAvailable ? elements.length : 0,
          processedGeometries: retrievedWaterwaysCount,
          attempts: 1,
        },
        waterBodiesQuery: {
          scope: 'waterBodies',
          status: waterBodiesAvailable ? 'success' : 'error',
          endpointUsed: waterBodiesAvailable ? endpointUsed : null,
          responseTimeMs: 0,
          elementsReceived: waterBodiesAvailable ? elements.length : 0,
          processedGeometries: retrievedWaterBodiesCount,
          attempts: 1,
        },
        errors: [],
        updatedAt,
        fromCache,
      };

  return {
    origin,
    radiusKm,
    searchAreaKm2,
    queryStatus,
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
    overpassRawElementsCount: elements.length,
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

async function executeOverpassSubquery(
  scope: 'waterways' | 'waterBodies',
  query: string,
  signal?: AbortSignal,
  preferredEndpointIndex = 0
): Promise<SubqueryExecutionResult> {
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

  // 3 rondas controladas con cambio automático de servidor y backoff exponencial (recomendado ante HTTP 429/502)
  const maxPasses = 3;

  for (let pass = 0; pass < maxPasses; pass += 1) {
    if (pass > 0) {
      await waitWithAbort(1500 * Math.pow(2, pass - 1), signal);
    }

    for (const endpoint of orderedEndpoints) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      attempts += 1;
      if (!serversTried.includes(endpoint)) {
        serversTried.push(endpoint);
      }

      const controller = new AbortController();
      let timedOut = false;
      const timer = globalThis.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, OVERPASS_CLIENT_TIMEOUT_MS);

      const onExternalAbort = () => controller.abort();
      signal?.addEventListener('abort', onExternalAbort, { once: true });

      const attemptStart = Date.now();

      try {
        // IMPORTANTE: No enviar encabezado `Accept: application/json` porque overpass-api.de responde HTTP 406.
        const res = await fetch(endpoint, {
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

        const contentType = res.headers.get('content-type') || '';
        const validation = validateOverpassPayload(rawText, res.status, contentType);

        if (validation.ok === true) {
          return {
            ok: true,
            elements: validation.elements,
            diagnostic: {
              scope,
              status: 'success',
              endpointUsed: endpoint,
              responseTimeMs: Date.now() - attemptStart,
              elementsReceived: validation.elements.length,
              processedGeometries: 0,
              attempts,
            },
            serversTried,
            errors,
          };
        } else if (validation.ok === false) {
          lastCategory = validation.errorCategory;
          lastMessage = validation.errorMessage;
          errors.push(`[${scopeLabel} · ${new URL(endpoint).hostname}] ${validation.errorMessage}`);
        }
      } catch (err) {
        globalThis.clearTimeout(timer);
        signal?.removeEventListener('abort', onExternalAbort);
        if (signal?.aborted) throw err;

        if (timedOut) {
          lastCategory = 'timeout';
          lastMessage = `Tiempo de espera agotado (${Math.round(OVERPASS_CLIENT_TIMEOUT_MS / 1000)} s) esperando respuesta de ${new URL(endpoint).hostname}.`;
        } else {
          lastCategory = 'cors_or_network';
          const detail = err instanceof Error ? err.message : 'Fallo de red o CORS';
          lastMessage = `Error de conexión/CORS con ${new URL(endpoint).hostname}: ${detail}`;
        }
        errors.push(`[${scopeLabel} · ${new URL(endpoint).hostname}] ${lastMessage}`);
      }
    }
  }

  return {
    ok: false,
    elements: [],
    diagnostic: {
      scope,
      status: 'error',
      endpointUsed: null,
      responseTimeMs: Date.now() - startedAt,
      elementsReceived: 0,
      processedGeometries: 0,
      attempts,
      errorCategory: lastCategory,
      errorMessage: lastMessage,
    },
    serversTried,
    errors,
  };
}

export async function fetchLocalHydroNetwork(
  coords: Coordinates,
  radiusKm: number,
  signal?: AbortSignal,
  bypassCache = false
): Promise<LocalHydroNetworkSummary> {
  const cacheKey = `${coords.lat.toFixed(4)},${coords.lng.toFixed(4)}|r=${radiusKm}`;
  if (!bypassCache) {
    const cached = overpassCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      return {
        ...cached.data,
        fromCache: true,
        diagnostics: {
          ...cached.data.diagnostics,
          fromCache: true,
        },
      };
    }
  }

  // Limitación de frecuencia (rate-limit) respetando cancelación
  const elapsed = Date.now() - lastOverpassRequestAt;
  if (elapsed < OVERPASS_MIN_INTERVAL_MS) {
    await waitWithAbort(OVERPASS_MIN_INTERVAL_MS - elapsed, signal);
  }
  lastOverpassRequestAt = Date.now();

  const totalStart = Date.now();
  const waterwaysQueryStr = buildWaterwaysOverpassQuery(coords, radiusKm);
  const waterBodiesQueryStr = buildWaterBodiesOverpassQuery(coords, radiusKm);

  // Ejecutar subconsultas independientes secuencialmente (evita saturar 2 slots simultáneos y HTTP 429 en overpass-api.de)
  const waterwaysRes = await executeOverpassSubquery('waterways', waterwaysQueryStr, signal, 0);

  // Pequeña pausa cortés entre subconsultas; priorizar el servidor que acaba de responder bien
  await waitWithAbort(300, signal);
  const preferredIdx =
    waterwaysRes.diagnostic.endpointUsed === OVERPASS_ENDPOINTS[1] ? 1 : 0;
  const waterBodiesRes = await executeOverpassSubquery(
    'waterBodies',
    waterBodiesQueryStr,
    signal,
    preferredIdx
  );

  const totalResponseTimeMs = Date.now() - totalStart;
  const serversTried = Array.from(
    new Set([...waterwaysRes.serversTried, ...waterBodiesRes.serversTried])
  );
  const allErrors = [...waterwaysRes.errors, ...waterBodiesRes.errors];
  const updatedAt = new Date().toLocaleString('es-MX', {
    dateStyle: 'medium',
    timeStyle: 'medium',
  });

  // Si AMBAS subconsultas fallaron: JAMÁS devolver ceros; propagar error clasificado con diagnóstico completo
  if (!waterwaysRes.ok && !waterBodiesRes.ok) {
    const categories = [
      waterwaysRes.diagnostic.errorCategory,
      waterBodiesRes.diagnostic.errorCategory,
    ];
    const isServiceUnavailable = categories.some(
      (c) =>
        c === 'service_unavailable' ||
        c === 'overpass_remark' ||
        c === 'http_error' ||
        c === 'invalid_json'
    );
    const failureStatus: 'connection_error' | 'service_unavailable' = isServiceUnavailable
      ? 'service_unavailable'
      : 'connection_error';

    const diagnostics: HydrologyQueryDiagnostics = {
      status: failureStatus,
      serverUsed: 'Ninguno (todos los servidores fallaron)',
      serversTried,
      queryCoordinates: coords,
      searchRadiusKm: radiusKm,
      totalResponseTimeMs,
      rawElementsReceived: 0,
      processedGeometriesCount: 0,
      waterwaysQuery: waterwaysRes.diagnostic,
      waterBodiesQuery: waterBodiesRes.diagnostic,
      errors: allErrors,
      updatedAt,
      fromCache: false,
    };

    const userMessage =
      failureStatus === 'service_unavailable'
        ? 'Los servidores de Overpass API están saturados o devolvieron un error interno. Intenta nuevamente en unos momentos.'
        : 'No se pudo establecer conexión con los servidores de Overpass API (red, CORS o tiempo de espera agotado).';

    throw new OverpassFetchError(userMessage, failureStatus, diagnostics);
  }

  const combinedElements: OverpassElement[] = [
    ...(waterwaysRes.ok ? waterwaysRes.elements : []),
    ...(waterBodiesRes.ok ? waterBodiesRes.elements : []),
  ];

  const activeServers = Array.from(
    new Set(
      [waterwaysRes.diagnostic.endpointUsed, waterBodiesRes.diagnostic.endpointUsed].filter(
        (s): s is string => Boolean(s)
      )
    )
  );
  const serverUsedLabel = activeServers.join(' + ');

  const baseDiagnostics: HydrologyQueryDiagnostics = {
    status:
      !waterwaysRes.ok || !waterBodiesRes.ok
        ? 'partial'
        : combinedElements.length === 0
          ? 'success_empty'
          : 'success_with_results',
    serverUsed: serverUsedLabel,
    serversTried,
    queryCoordinates: coords,
    searchRadiusKm: radiusKm,
    totalResponseTimeMs,
    rawElementsReceived: combinedElements.length,
    processedGeometriesCount: 0,
    waterwaysQuery: waterwaysRes.diagnostic,
    waterBodiesQuery: waterBodiesRes.diagnostic,
    errors: allErrors,
    updatedAt,
    fromCache: false,
  };

  const parsed = parseOverpassHydroResponse(
    combinedElements,
    coords,
    radiusKm,
    serverUsedLabel,
    false,
    {
      waterwaysAvailable: waterwaysRes.ok,
      waterBodiesAvailable: waterBodiesRes.ok,
      diagnostics: baseDiagnostics,
    }
  );

  // Solo almacenar en caché consultas completas exitosas (nunca resultados parciales ni errores)
  if (parsed.queryStatus !== 'partial') {
    overpassCache.set(cacheKey, { ts: Date.now(), data: parsed });
    trimCache(overpassCache);
  }

  return parsed;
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
// 5. Importación local GeoJSON/KML (preservando anillos interiores en KML)
// ============================================================================

export async function parseUserHydroVectorFile(file: File): Promise<UserImportedHydroLayer> {
  const lower = file.name.toLowerCase();
  const text = await file.text();
  let collection: GeoJSON.FeatureCollection;
  let format: 'geojson' | 'kml' = 'geojson';

  if (lower.endsWith('.kml')) {
    format = 'kml';
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    const placemarks = Array.from(doc.getElementsByTagName('Placemark'));
    const features: GeoJSON.Feature[] = [];

    const parseCoordsStr = (raw: string): [number, number][] =>
      raw
        .trim()
        .split(/\s+/)
        .map((pair) => {
          const [lngStr, latStr] = pair.split(',');
          const lng = Number(lngStr);
          const lat = Number(latStr);
          return Number.isFinite(lng) && Number.isFinite(lat) ? ([lng, lat] as [number, number]) : null;
        })
        .filter((p): p is [number, number] => p !== null);

    for (const pm of placemarks) {
      const name = pm.getElementsByTagName('name')[0]?.textContent?.trim() || 'Elemento KML';
      const desc = pm.getElementsByTagName('description')[0]?.textContent?.trim() || '';

      const polyEl = pm.getElementsByTagName('Polygon')[0];
      if (polyEl) {
        const outerStr =
          polyEl.getElementsByTagName('outerBoundaryIs')[0]?.getElementsByTagName('coordinates')[0]
            ?.textContent || '';
        const outer = parseCoordsStr(outerStr);
        if (outer.length >= 3) {
          const rings: [number, number][][] = [outer];
          const innerEls = Array.from(polyEl.getElementsByTagName('innerBoundaryIs'));
          for (const innerEl of innerEls) {
            const innerStr = innerEl.getElementsByTagName('coordinates')[0]?.textContent || '';
            const inner = parseCoordsStr(innerStr);
            if (inner.length >= 3) rings.push(inner);
          }
          features.push({
            type: 'Feature',
            properties: { name, description: desc },
            geometry: { type: 'Polygon', coordinates: rings },
          });
          continue;
        }
      }

      const lineEl = pm.getElementsByTagName('LineString')[0];
      if (lineEl) {
        const coords = parseCoordsStr(
          lineEl.getElementsByTagName('coordinates')[0]?.textContent || ''
        );
        if (coords.length >= 2) {
          features.push({
            type: 'Feature',
            properties: { name, description: desc },
            geometry: { type: 'LineString', coordinates: coords },
          });
          continue;
        }
      }

      const ptEl = pm.getElementsByTagName('Point')[0];
      if (ptEl) {
        const coords = parseCoordsStr(
          ptEl.getElementsByTagName('coordinates')[0]?.textContent || ''
        );
        if (coords.length >= 1) {
          features.push({
            type: 'Feature',
            properties: { name, description: desc },
            geometry: { type: 'Point', coordinates: coords[0] },
          });
        }
      }
    }

    if (features.length === 0) {
      throw new Error('El archivo KML no contiene geometrías válidas (Point, LineString o Polygon).');
    }
    collection = { type: 'FeatureCollection', features };
  } else {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error('El archivo no contiene JSON/GeoJSON válido.');
    }
    const obj = parsed as { type?: string; features?: GeoJSON.Feature[]; geometry?: GeoJSON.Geometry };
    if (obj.type === 'FeatureCollection' && Array.isArray(obj.features)) {
      collection = obj as GeoJSON.FeatureCollection;
    } else if (obj.type === 'Feature' && obj.geometry) {
      collection = { type: 'FeatureCollection', features: [obj as GeoJSON.Feature] };
    } else if (
      obj.type &&
      ['Point', 'MultiPoint', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon'].includes(
        obj.type
      )
    ) {
      collection = {
        type: 'FeatureCollection',
        features: [{ type: 'Feature', properties: { name: file.name }, geometry: obj as GeoJSON.Geometry }],
      };
    } else {
      throw new Error('Formato GeoJSON no reconocido. Se esperaba FeatureCollection, Feature o Geometry.');
    }
  }

  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;

  const visitCoords = (coords: unknown): void => {
    if (!Array.isArray(coords)) return;
    if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
      const lng = coords[0];
      const lat = coords[1];
      if (Number.isFinite(lng) && Number.isFinite(lat)) {
        if (lng < west) west = lng;
        if (lng > east) east = lng;
        if (lat < south) south = lat;
        if (lat > north) north = lat;
      }
      return;
    }
    for (const item of coords) visitCoords(item);
  };

  for (const f of collection.features) {
    if (f.geometry && 'coordinates' in f.geometry) {
      visitCoords(f.geometry.coordinates);
    }
  }

  if (!Number.isFinite(west) || !Number.isFinite(south) || !Number.isFinite(east) || !Number.isFinite(north)) {
    throw new Error('No se encontraron coordenadas geográficas válidas dentro del archivo.');
  }

  return {
    fileName: file.name,
    format,
    featureCount: collection.features.length,
    geojson: collection,
    bounds: { west, south, east, north },
  };
}

// ============================================================================
// 6. Exportaciones coherentes (GeoJSON RFC 7946 + CSV)
// ============================================================================

export function buildHydrologyGeoJson(
  coords: Coordinates,
  basinMatch: ConaguaBasinMatch | null,
  network: LocalHydroNetworkSummary | null,
  discharge?: GlofasDischargeData | null
): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [
    {
      type: 'Feature',
      properties: {
        layer: 'sitio_analisis',
        latitude: coords.lat,
        longitude: coords.lng,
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
      },
      geometry: {
        type: 'MultiPolygon',
        coordinates: basinMatch.basin.polys,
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

      features.push({
        type: 'Feature',
        properties: {
          layer: 'red_hidrografica_osm_recortada',
          id: w.id,
          nombre: w.name,
          tipo: w.kindLabel,
          regimen: w.intermittent,
          longitud_en_circulo_km: w.lengthInsideCircleKm,
          longitud_tramo_osm_km: w.totalOsmWayLengthKm,
          distancia_minima_km: w.distanceKm,
          rumbo: w.bearingCompass,
          fuente: w.source,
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
          layer: 'cuerpo_agua_osm',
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
          fuente: wb.source,
        },
        geometry,
      });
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
  discharge?: GlofasDischargeData | null
): void {
  const fc = buildHydrologyGeoJson(coords, basinMatch, network, discharge);
  const safeName = (localityName || 'sitio').toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const blob = new Blob([JSON.stringify(fc, null, 2)], { type: 'application/geo+json;charset=utf-8' });
  triggerDownload(blob, `hidrologia_${safeName}.geojson`);
}

export function buildHydrologyCsvText(
  coords: Coordinates,
  localityName: string,
  basinMatch: ConaguaBasinMatch | null,
  network: LocalHydroNetworkSummary | null,
  discharge: GlofasDischargeData
): string {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows: string[] = [];

  rows.push(['Seccion', 'Parametro', 'Valor', 'Unidad_o_Fuente'].map(esc).join(','));
  rows.push(['Sitio', 'Localidad', localityName, 'GEOINTEGRAL'].map(esc).join(','));
  rows.push(['Sitio', 'Latitud', coords.lat.toFixed(6), 'WGS84'].map(esc).join(','));
  rows.push(['Sitio', 'Longitud', coords.lng.toFixed(6), 'WGS84'].map(esc).join(','));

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
  } else {
    rows.push(['CONAGUA', 'Cobertura', 'Fuera de cobertura de las 757 cuencas oficiales CONAGUA (Mexico)', 'CONAGUA DOF 2020/2023'].map(esc).join(','));
  }

  if (network) {
    rows.push(['Red Local OSM', 'Estado de consulta Overpass', network.queryStatus, network.endpointUsed].map(esc).join(','));
    rows.push(['Red Local OSM', 'Radio de analisis', network.radiusKm, `km (area: ${network.searchAreaKm2} km2)`].map(esc).join(','));
    rows.push([
      'Red Local OSM',
      'Segmentos cartograficos OSM / Corrientes identificadas',
      network.waterwaysAvailable
        ? `${network.waterwaySegmentsCount} segmentos / ${network.identifiedWaterwaysCount} corrientes (${network.distinctNamedStreamsCount} con nombre + ${network.unnamedWaterwaySegmentsCount} sin nombre)`
        : 'No disponible (error en subconsulta)',
      '100% procesados sin recorte estadistico',
    ].map(esc).join(','));
    rows.push([
      'Red Local OSM',
      'Longitud recortada dentro del circulo',
      network.totalWaterwayLengthKm ?? 'No disponible (error)',
      'km (interseccion exacta)',
    ].map(esc).join(','));
    rows.push([
      'Red Local OSM',
      'Longitud total sin recortar (referencia)',
      network.totalUnclippedWayLengthKm ?? 'No disponible (error)',
      'km',
    ].map(esc).join(','));
    rows.push([
      'Red Local OSM',
      'Densidad de red cartografiada en OSM',
      network.estimatedDrainageDensityKmPerKm2 ?? 'No disponible (error)',
      'km/km2 (no exhaustiva vs SIATL/MDE)',
    ].map(esc).join(','));
    rows.push([
      'Red Local OSM',
      'Cuerpos de agua (recuperados / mostrados en mapa / exportados)',
      network.waterBodiesAvailable
        ? `${network.retrievedWaterBodiesCount} / ${network.displayedWaterBodiesCount} / ${network.exportedWaterBodiesCount}`
        : 'No disponible (error en subconsulta)',
      'elementos OSM',
    ].map(esc).join(','));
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
    rows.push(['Red Hidrografica Local (OSM)', 'Tipo', 'Regimen', 'Long_En_Circulo_km', 'Long_Tramo_OSM_km', 'Dist_Min_Segmento_km', 'Rumbo'].map(esc).join(','));
    for (const w of network.waterways) {
      rows.push([
        w.name,
        w.kindLabel,
        w.intermittent,
        w.lengthInsideCircleKm,
        w.totalOsmWayLengthKm,
        w.distanceKm,
        w.bearingCompass,
      ].map(esc).join(','));
    }
  }

  if (network && network.waterBodies.length > 0) {
    rows.push('');
    rows.push(['Cuerpos de Agua y Presas (OSM)', 'Tipo', 'Geometria', 'Area_Neta_ha', 'Islas_Restadas_ha', 'Dist_Perimetro_km', 'Dist_Centro_km', 'Rumbo'].map(esc).join(','));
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
  discharge: GlofasDischargeData
): void {
  const safeName = (localityName || 'sitio').toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const bom = '\uFEFF';
  const csvText = buildHydrologyCsvText(coords, localityName, basinMatch, network, discharge);
  const blob = new Blob([bom + csvText], { type: 'text/csv;charset=utf-8' });
  triggerDownload(blob, `hidrologia_${safeName}.csv`);
}
