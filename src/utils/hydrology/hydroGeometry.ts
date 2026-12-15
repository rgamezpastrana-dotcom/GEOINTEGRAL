import type { Coordinates } from '../../types';
import type { GeoBounds } from '../../types/terrain';
import type { HydroPolygonPart } from '../../types/hydrology';
import { calculateDistanceKm } from '../geo';

const WGS84_A = 6378137.0;
const WGS84_E2 = 0.006694379990141316;
const DEG2RAD = Math.PI / 180;

/**
 * Factores métricos exactos (m/grado) sobre el elipsoide WGS84 a una latitud dada.
 */
export function getWgs84MetersPerDeg(latDeg: number): { mPerDegLat: number; mPerDegLng: number } {
  const phi = latDeg * DEG2RAD;
  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const denom = Math.sqrt(1 - WGS84_E2 * sinPhi * sinPhi);
  const N = WGS84_A / denom;
  const M = (WGS84_A * (1 - WGS84_E2)) / (denom * denom * denom);
  return {
    mPerDegLat: M * DEG2RAD,
    mPerDegLng: N * cosPhi * DEG2RAD,
  };
}

export function toLocalMeters(
  lat: number,
  lng: number,
  origin: Coordinates,
  scale: { mPerDegLat: number; mPerDegLng: number }
): [number, number] {
  return [(lng - origin.lng) * scale.mPerDegLng, (lat - origin.lat) * scale.mPerDegLat];
}

export function fromLocalMeters(
  x: number,
  y: number,
  origin: Coordinates,
  scale: { mPerDegLat: number; mPerDegLng: number }
): [number, number] {
  const lat = origin.lat + y / scale.mPerDegLat;
  const lng = origin.lng + x / (scale.mPerDegLng || 1e-9);
  return [lat, lng];
}

export function buildSearchCircleBbox(
  coords: Coordinates,
  radiusKm: number,
  marginFactor = 1.02
): GeoBounds {
  const safeRadiusKm = Math.max(0.5, Math.min(25, radiusKm));
  const radiusM = safeRadiusKm * 1000 * marginFactor;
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

export function bboxesIntersect(a: GeoBounds, b: GeoBounds): boolean {
  return a.west <= b.east && a.east >= b.west && a.south <= b.north && a.north >= b.south;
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
 * Algoritmo punto-en-anillo para coordenadas [lat, lng] (usado en polígonos OSM / Leaflet).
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
    t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
  }
  const px = ax + t * dx;
  const py = ay + t * dy;
  const distM = Math.hypot(px, py);
  const nearestLatLng = fromLocalMeters(px, py, point, scale);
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

    const a = dx * dx + dy * dy;
    const b = 2 * (x1 * dx + y1 * dy);
    const c = x1 * x1 + y1 * y1 - R2;
    const disc = b * b - 4 * a * c;

    if (disc < 0) {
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

export function distanceToWaterBodyPerimeterKm(
  origin: Coordinates,
  polygons: HydroPolygonPart[],
  lineGeometry?: [number, number][],
  center?: Coordinates
): { distanceKm: number; nearestLatLng: [number, number] } {
  if (polygons.length > 0) {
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
