import type {
  AspectSectorStat,
  ContourPolyline,
  GeoBounds,
  HistogramBin,
  HypsometricPoint,
  NumericSummaryStats,
  PolygonWithHoles,
  RoughnessVariant,
  TerrainLayerId,
  WindowCompleteness,
} from '../../types/terrain';

const EARTH_RADIUS_M = 6371008.8;
const WGS84_A = 6378137.0;
const WGS84_F = 1 / 298.257223563;
const WGS84_B = WGS84_A * (1 - WGS84_F);
const WGS84_E2 = 2 * WGS84_F - WGS84_F * WGS84_F;
const WGS84_E = Math.sqrt(WGS84_E2);
// Radio autálico del elipsoide WGS84 (m) para preservación exacta de área
const WGS84_AUTHALIC_RADIUS_M = 6371007.1809;
export const WEB_MERCATOR_HALF_WORLD = Math.PI * WGS84_A;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/**
 * Decodificación exacta de AWS Terrain Tiles (formato Mapzen Terrarium):
 * Z = R * 256 + G + B / 256 - 32768
 */
export function decodeTerrariumRgb(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

/**
 * Metros reales por píxel en proyección Web Mercator (EPSG:3857) para una latitud dada.
 */
export function webMercatorMetersPerPixel(latDeg: number, zoom: number): number {
  const cosLat = Math.max(0.05, Math.cos(latDeg * DEG2RAD));
  return (156543.03392804097 * cosLat) / Math.pow(2, zoom);
}

/**
 * Conversión exacta de grados geográficos WGS84 a Web Mercator (EPSG:3857) en metros.
 */
export function lngLatToWebMercator(lngDeg: number, latDeg: number): [number, number] {
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, latDeg));
  const x = (lngDeg * Math.PI * WGS84_A) / 180;
  const latRad = clampedLat * DEG2RAD;
  const y = WGS84_A * Math.log(Math.tan(Math.PI / 4 + latRad / 2));
  return [x, y];
}

/**
 * Conversión inversa exacta de Web Mercator (EPSG:3857) en metros a WGS84 [lng, lat].
 */
export function webMercatorToLngLat(x: number, y: number): [number, number] {
  const lng = (x / WGS84_A) * RAD2DEG;
  const lat = (2 * Math.atan(Math.exp(y / WGS84_A)) - Math.PI / 2) * RAD2DEG;
  return [lng, lat];
}

/**
 * Distancia geodésica en metros (fórmula de Haversine sobre esfera media WGS84).
 */
export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const dLat = (lat2 - lat1) * DEG2RAD;
  const dLng = (lng2 - lng1) * DEG2RAD;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * DEG2RAD) *
      Math.cos(lat2 * DEG2RAD) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return EARTH_RADIUS_M * c;
}

/**
 * Problema geodésico directo sobre el elipsoide WGS84 (fórmula de Vincenty, 1975).
 * Calcula el punto destino (lat, lng) a una distancia geodésica `distanceM` y acimut `azimuthDeg`
 * con precisión submilimétrica sobre el elipsoide WGS84.
 */
export function destinationPointWgs84(
  latDeg: number,
  lngDeg: number,
  azimuthDeg: number,
  distanceM: number
): { lat: number; lng: number } {
  if (distanceM <= 0) return { lat: latDeg, lng: lngDeg };

  const phi1 = latDeg * DEG2RAD;
  const lambda1 = lngDeg * DEG2RAD;
  const alpha1 = azimuthDeg * DEG2RAD;

  const sinAlpha1 = Math.sin(alpha1);
  const cosAlpha1 = Math.cos(alpha1);

  const tanU1 = (1 - WGS84_F) * Math.tan(phi1);
  const cosU1 = 1 / Math.sqrt(1 + tanU1 * tanU1);
  const sinU1 = tanU1 * cosU1;

  const sigma1 = Math.atan2(tanU1, cosAlpha1);
  const sinAlpha = cosU1 * sinAlpha1;
  const cosSqAlpha = 1 - sinAlpha * sinAlpha;
  const uSq = (cosSqAlpha * (WGS84_A * WGS84_A - WGS84_B * WGS84_B)) / (WGS84_B * WGS84_B);
  const A = 1 + (uSq / 16384) * (4096 + uSq * (-768 + uSq * (320 - 175 * uSq)));
  const B = (uSq / 1024) * (256 + uSq * (-128 + uSq * (74 - 47 * uSq)));

  let sigma = distanceM / (WGS84_B * A);
  let cos2SigmaM = 0;
  let sinSigma = 0;
  let cosSigma = 0;

  for (let iter = 0; iter < 100; iter++) {
    cos2SigmaM = Math.cos(2 * sigma1 + sigma);
    sinSigma = Math.sin(sigma);
    cosSigma = Math.cos(sigma);
    const deltaSigma =
      B *
      sinSigma *
      (cos2SigmaM +
        (B / 4) *
          (cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM) -
            (B / 6) *
              cos2SigmaM *
              (-3 + 4 * sinSigma * sinSigma) *
              (-3 + 4 * cos2SigmaM * cos2SigmaM)));
    const sigmaPrev = sigma;
    sigma = distanceM / (WGS84_B * A) + deltaSigma;
    if (Math.abs(sigma - sigmaPrev) <= 1e-12) break;
  }

  const tmp = sinU1 * sinSigma - cosU1 * cosSigma * cosAlpha1;
  const phi2 = Math.atan2(
    sinU1 * cosSigma + cosU1 * sinSigma * cosAlpha1,
    (1 - WGS84_F) * Math.sqrt(sinAlpha * sinAlpha + tmp * tmp)
  );
  const lambda = Math.atan2(
    sinSigma * sinAlpha1,
    cosU1 * cosSigma - sinU1 * sinSigma * cosAlpha1
  );
  const C = (WGS84_F / 16) * cosSqAlpha * (4 + WGS84_F * (4 - 3 * cosSqAlpha));
  const L =
    lambda -
    (1 - C) *
      WGS84_F *
      sinAlpha *
      (sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM)));

  let lng2 = (lambda1 + L) * RAD2DEG;
  if (lng2 > 180) lng2 -= 360;
  if (lng2 < -180) lng2 += 360;

  return {
    lat: Math.max(-85, Math.min(85, phi2 * RAD2DEG)),
    lng: lng2,
  };
}

/**
 * Distancia geodésica inversa sobre el elipsoide WGS84 (fórmula de Vincenty, 1975).
 * Útil para validación geodésica y medición exacta de radios y tramos.
 */
export function vincentyDistanceMeters(
  lat1Deg: number,
  lng1Deg: number,
  lat2Deg: number,
  lng2Deg: number
): number {
  const phi1 = lat1Deg * DEG2RAD;
  const phi2 = lat2Deg * DEG2RAD;
  const L = (lng2Deg - lng1Deg) * DEG2RAD;

  const U1 = Math.atan((1 - WGS84_F) * Math.tan(phi1));
  const U2 = Math.atan((1 - WGS84_F) * Math.tan(phi2));
  const sinU1 = Math.sin(U1);
  const cosU1 = Math.cos(U1);
  const sinU2 = Math.sin(U2);
  const cosU2 = Math.cos(U2);

  let lambda = L;
  let sinSigma = 0;
  let cosSigma = 0;
  let sigma = 0;
  let cosSqAlpha = 0;
  let cos2SigmaM = 0;

  for (let iter = 0; iter < 100; iter++) {
    const sinLambda = Math.sin(lambda);
    const cosLambda = Math.cos(lambda);
    sinSigma = Math.sqrt(
      Math.pow(cosU2 * sinLambda, 2) +
        Math.pow(cosU1 * sinU2 - sinU1 * cosU2 * cosLambda, 2)
    );
    if (sinSigma === 0) return 0;
    cosSigma = sinU1 * sinU2 + cosU1 * cosU2 * cosLambda;
    sigma = Math.atan2(sinSigma, cosSigma);
    const sinAlpha = (cosU1 * cosU2 * sinLambda) / sinSigma;
    cosSqAlpha = 1 - sinAlpha * sinAlpha;
    cos2SigmaM = cosSqAlpha !== 0 ? cosSigma - (2 * sinU1 * sinU2) / cosSqAlpha : 0;
    const C = (WGS84_F / 16) * cosSqAlpha * (4 + WGS84_F * (4 - 3 * cosSqAlpha));
    const lambdaPrev = lambda;
    lambda =
      L +
      (1 - C) *
        WGS84_F *
        sinAlpha *
        (sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM)));
    if (Math.abs(lambda - lambdaPrev) <= 1e-12) break;
  }

  const uSq = (cosSqAlpha * (WGS84_A * WGS84_A - WGS84_B * WGS84_B)) / (WGS84_B * WGS84_B);
  const A = 1 + (uSq / 16384) * (4096 + uSq * (-768 + uSq * (320 - 175 * uSq)));
  const B = (uSq / 1024) * (256 + uSq * (-128 + uSq * (74 - 47 * uSq)));
  const deltaSigma =
    B *
    sinSigma *
    (cos2SigmaM +
      (B / 4) *
        (cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM) -
          (B / 6) *
            cos2SigmaM *
            (-3 + 4 * sinSigma * sinSigma) *
            (-3 + 4 * cos2SigmaM * cos2SigmaM)));
  return WGS84_B * A * (sigma - deltaSigma);
}

/**
 * Convierte latitud geodésica φ (radianes) en seno de latitud autálica sin(β) sobre el elipsoide WGS84.
 */
function geodeticToSinAuthalicLat(phiRad: number): number {
  const sinPhi = Math.sin(phiRad);
  const q =
    (1 - WGS84_E2) *
    (sinPhi / (1 - WGS84_E2 * sinPhi * sinPhi) -
      (1 / (2 * WGS84_E)) * Math.log((1 - WGS84_E * sinPhi) / (1 + WGS84_E * sinPhi)));
  const qP =
    (1 - WGS84_E2) *
    (1 / (1 - WGS84_E2) -
      (1 / (2 * WGS84_E)) * Math.log((1 - WGS84_E) / (1 + WGS84_E)));
  return Math.max(-1, Math.min(1, q / qP));
}

/**
 * Área elipsoidal WGS84 de un anillo poligonal cerrado en metros cuadrados (proyección equivalente autálica).
 * Espera coordenadas [lng, lat] en grados decimales WGS84.
 */
export function computeRingAreaM2(ring: Array<[number, number]>): number {
  if (ring.length < 3) return 0;
  let total = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const [lng1, lat1] = ring[i];
    const [lng2, lat2] = ring[(i + 1) % n];
    const lon1 = lng1 * DEG2RAD;
    const lon2 = lng2 * DEG2RAD;
    const sinB1 = geodeticToSinAuthalicLat(lat1 * DEG2RAD);
    const sinB2 = geodeticToSinAuthalicLat(lat2 * DEG2RAD);
    total += (lon2 - lon1) * (2 + sinB1 + sinB2);
  }
  return Math.abs((total * WGS84_AUTHALIC_RADIUS_M * WGS84_AUTHALIC_RADIUS_M) / 2);
}

/**
 * Área elipsoidal WGS84 de un polígono respetando sus anillos interiores (huecos).
 */
export function computePolygonWithHolesAreaM2(polygon: PolygonWithHoles): number {
  const outerArea = computeRingAreaM2(polygon.outer);
  let holesArea = 0;
  for (let i = 0; i < polygon.holes.length; i++) {
    holesArea += computeRingAreaM2(polygon.holes[i]);
  }
  return Math.max(0, outerArea - holesArea);
}

interface EqualAreaRing {
  pts: Array<[number, number]>;
}

function ringToEqualAreaMeters(ring: Array<[number, number]>, lon0Rad: number): EqualAreaRing {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < ring.length; i++) {
    const lonRad = ring[i][0] * DEG2RAD;
    const latRad = ring[i][1] * DEG2RAD;
    // Proyección cilíndrica equivalente autálica WGS84: dx * dy = R_A^2 * dlon * d(sin β) = dA_WGS84 exacto
    const x = WGS84_AUTHALIC_RADIUS_M * (lonRad - lon0Rad);
    const y = WGS84_AUTHALIC_RADIUS_M * geodeticToSinAuthalicLat(latRad);
    pts.push([x, y]);
  }
  return { pts };
}

function getRingBounds(ring: Array<[number, number]>): [number, number, number, number] {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const [x, y] = ring[i];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return [minX, minY, maxX, maxY];
}

function scanlineIntervalsForRing(pts: Array<[number, number]>, y: number): Array<[number, number]> {
  const xs: number[] = [];
  const n = pts.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [x1, y1] = pts[j];
    const [x2, y2] = pts[i];
    if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
      const t = (y - y1) / (y2 - y1);
      xs.push(x1 + t * (x2 - x1));
    }
  }
  xs.sort((a, b) => a - b);
  const intervals: Array<[number, number]> = [];
  for (let i = 0; i + 1 < xs.length; i += 2) {
    if (xs[i + 1] > xs[i]) {
      intervals.push([xs[i], xs[i + 1]]);
    }
  }
  return intervals;
}

function subtractIntervals(
  base: Array<[number, number]>,
  cuts: Array<[number, number]>
): Array<[number, number]> {
  let current = base;
  for (let c = 0; c < cuts.length; c++) {
    const [c0, c1] = cuts[c];
    const next: Array<[number, number]> = [];
    for (let i = 0; i < current.length; i++) {
      const [a0, a1] = current[i];
      if (c1 <= a0 || c0 >= a1) {
        next.push([a0, a1]);
      } else {
        if (c0 > a0) next.push([a0, c0]);
        if (c1 < a1) next.push([c1, a1]);
      }
    }
    current = next;
    if (current.length === 0) break;
  }
  return current;
}

function mergeIntervalsLength(intervals: Array<[number, number]>): number {
  if (intervals.length === 0) return 0;
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  let total = 0;
  let curStart = sorted[0][0];
  let curEnd = sorted[0][1];
  for (let i = 1; i < sorted.length; i++) {
    const [s, e] = sorted[i];
    if (s <= curEnd) {
      if (e > curEnd) curEnd = e;
    } else {
      total += curEnd - curStart;
      curStart = s;
      curEnd = e;
    }
  }
  total += curEnd - curStart;
  return total;
}

function segmentIntersectionY(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): number | null {
  const denom = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
  if (Math.abs(denom) < 1e-12) return null;
  const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / denom;
  const u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / denom;
  if (t > 1e-9 && t < 1 - 1e-9 && u > 1e-9 && u < 1 - 1e-9) {
    return ay + t * (by - ay);
  }
  return null;
}

/**
 * Calcula el área elipsoidal WGS84 EXACTA de la unión de múltiples polígonos (con sus huecos),
 * evitando cualquier doble conteo en regiones superpuestas mediante barrido analítico exacto
 * por franjas (slab integration) sobre proyección equivalente autálica WGS84.
 */
export function computePolygonsUnionAreaM2(polygons: PolygonWithHoles[]): number {
  if (polygons.length === 0) return 0;
  if (polygons.length === 1) {
    return computePolygonWithHolesAreaM2(polygons[0]);
  }

  // Verificar si existen posibles superposiciones mediante cajas delimitadoras
  const bboxes = polygons.map((p) => getRingBounds(p.outer));
  let hasOverlap = false;
  for (let i = 0; i < bboxes.length && !hasOverlap; i++) {
    for (let j = i + 1; j < bboxes.length; j++) {
      const a = bboxes[i];
      const b = bboxes[j];
      if (a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]) {
        hasOverlap = true;
        break;
      }
    }
  }

  if (!hasOverlap) {
    let sum = 0;
    for (let i = 0; i < polygons.length; i++) {
      sum += computePolygonWithHolesAreaM2(polygons[i]);
    }
    return sum;
  }

  // Calcular meridiano central de referencia
  let lonSum = 0;
  let lonCount = 0;
  for (const poly of polygons) {
    for (const pt of poly.outer) {
      lonSum += pt[0];
      lonCount += 1;
    }
  }
  const lon0Rad = (lonCount > 0 ? lonSum / lonCount : 0) * DEG2RAD;

  const projectedPolys = polygons.map((poly) => ({
    outer: ringToEqualAreaMeters(poly.outer, lon0Rad).pts,
    holes: poly.holes.map((h) => ringToEqualAreaMeters(h, lon0Rad).pts),
  }));

  // Recolectar aristas y todos los eventos Y (vértices + intersecciones entre aristas)
  const allEdges: Array<[number, number, number, number]> = [];
  const yEvents: number[] = [];

  const pushRingEdges = (pts: Array<[number, number]>) => {
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const p1 = pts[i];
      const p2 = pts[(i + 1) % n];
      yEvents.push(p1[1]);
      if (Math.abs(p1[0] - p2[0]) > 1e-9 || Math.abs(p1[1] - p2[1]) > 1e-9) {
        allEdges.push([p1[0], p1[1], p2[0], p2[1]]);
      }
    }
  };

  for (const p of projectedPolys) {
    pushRingEdges(p.outer);
    for (const h of p.holes) pushRingEdges(h);
  }

  // Intersecciones exactas entre pares de aristas (hasta un límite seguro para polígonos muy complejos)
  if (allEdges.length <= 1200) {
    for (let i = 0; i < allEdges.length; i++) {
      const [ax, ay, bx, by] = allEdges[i];
      const minAx = Math.min(ax, bx);
      const maxAx = Math.max(ax, bx);
      const minAy = Math.min(ay, by);
      const maxAy = Math.max(ay, by);
      for (let j = i + 1; j < allEdges.length; j++) {
        const [cx, cy, dx, dy] = allEdges[j];
        if (
          maxAx < Math.min(cx, dx) ||
          minAx > Math.max(cx, dx) ||
          maxAy < Math.min(cy, dy) ||
          minAy > Math.max(cy, dy)
        ) {
          continue;
        }
        const iy = segmentIntersectionY(ax, ay, bx, by, cx, cy, dx, dy);
        if (iy !== null) yEvents.push(iy);
      }
    }
  }

  yEvents.sort((a, b) => a - b);
  const uniqueY: number[] = [];
  for (let i = 0; i < yEvents.length; i++) {
    if (uniqueY.length === 0 || yEvents[i] - uniqueY[uniqueY.length - 1] > 1e-7) {
      uniqueY.push(yEvents[i]);
    }
  }

  // Integración exacta por franjas: dentro de cada slab (y_k, y_{k+1}) sin cruces, W(y) es lineal
  let unionAreaM2 = 0;
  for (let k = 0; k < uniqueY.length - 1; k++) {
    const y0 = uniqueY[k];
    const y1 = uniqueY[k + 1];
    const dy = y1 - y0;
    if (dy <= 1e-7) continue;
    const yMid = (y0 + y1) * 0.5;

    const unionIntervals: Array<[number, number]> = [];
    for (let pIdx = 0; pIdx < projectedPolys.length; pIdx++) {
      const poly = projectedPolys[pIdx];
      let polyIntervals = scanlineIntervalsForRing(poly.outer, yMid);
      if (polyIntervals.length === 0) continue;
      for (let hIdx = 0; hIdx < poly.holes.length; hIdx++) {
        const holeIntervals = scanlineIntervalsForRing(poly.holes[hIdx], yMid);
        if (holeIntervals.length > 0) {
          polyIntervals = subtractIntervals(polyIntervals, holeIntervals);
        }
      }
      for (let m = 0; m < polyIntervals.length; m++) {
        unionIntervals.push(polyIntervals[m]);
      }
    }

    const widthM = mergeIntervalsLength(unionIntervals);
    unionAreaM2 += widthM * dy;
  }

  return Math.max(0, unionAreaM2);
}

/**
 * Prueba punto en anillo (ray-casting). Funciona tanto para [lng, lat] como para [x, y] proyectado.
 */
export function isPointInRing(x: number, y: number, ring: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > y !== yj > y &&
      x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-15) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function isPointInRings(
  x: number,
  y: number,
  rings: Array<Array<[number, number]>>
): boolean {
  for (let i = 0; i < rings.length; i++) {
    if (isPointInRing(x, y, rings[i])) return true;
  }
  return false;
}

/**
 * Prueba punto en polígono respetando estrictamente sus anillos interiores (huecos).
 */
export function isPointInPolygonWithHoles(
  x: number,
  y: number,
  polygon: PolygonWithHoles
): boolean {
  if (!isPointInRing(x, y, polygon.outer)) return false;
  for (let i = 0; i < polygon.holes.length; i++) {
    if (isPointInRing(x, y, polygon.holes[i])) return false;
  }
  return true;
}

/**
 * Prueba punto en colección de polígonos con huecos (unión lógica sin doble conteo).
 */
export function isPointInPolygons(
  x: number,
  y: number,
  polygons: PolygonWithHoles[]
): boolean {
  for (let i = 0; i < polygons.length; i++) {
    if (isPointInPolygonWithHoles(x, y, polygons[i])) return true;
  }
  return false;
}

/**
 * Comprueba si un valor de elevación es válido (no NaN, finito, distinto de NoData).
 */
export function isValidElevation(z: number, noData: number | null = null): boolean {
  if (!Number.isFinite(z)) return false;
  if (noData !== null && Math.abs(z - noData) < 1e-4) return false;
  // Rechazar centinelas extremos no físicos (p. ej. -32768 o -99999)
  if (z < -12000 || z > 9500) return false;
  return true;
}

export interface Neighborhood3x3Metrics {
  elevationM: number;
  dzdx: number;
  dzdy: number;
  slopeDeg: number;
  slopePct: number;
  aspectDeg: number | null; // null cuando es plano (< 0.05°)
  /** Alias retrocompatible de la variante de rugosidad seleccionada (por defecto TRI de Riley) */
  tri: number | null;
  /** TRI de Riley et al. (1999) / GDAL TRI Riley: sqrt(sum((z_i - z_0)^2)) sobre los 8 vecinos */
  triRiley: number | null;
  /** Rugosidad RMS: sqrt((1/N) * sum((z_i - z_0)^2)) */
  triRms: number | null;
  tpi: number | null;
  curvatureGeneral: number | null;
  curvatureProfile: number | null;
  curvaturePlan: number | null;
  hillshade: number;
  multidirectionalHillshade: number;
  isPeripheral: boolean;
  windowCompleteness: WindowCompleteness;
  validNeighborsCount: number;
}

/**
 * Calcula las variables morfométricas en una ventana 3×3 usando distancias horizontales reales en metros (dxM, dyM).
 * Orden de ventana:
 *   z1 z2 z3
 *   z4 z5 z6
 *   z7 z8 z9
 *
 * Rigor científico y diferenciación de bordes:
 * - Ventana completa (`windowCompleteness === 'complete_3x3'`, 8 vecinos válidos):
 *   * Pendiente y orientación: Horn (1981), equivalente a GDAL `gdaldem slope/aspect`.
 *   * TRI de Riley (1999): `sqrt(sum_{i=1..8} (z_i - z_5)^2)`, equivalente a GDAL `gdaldem TRI -alg Riley`.
 *   * Rugosidad RMS: `sqrt((1/8) * sum_{i=1..8} (z_i - z_5)^2)`.
 *   * TPI (Weiss, 2001): `z_5 - mean(z_1..z_9 sin z_5)`, equivalente a GDAL `gdaldem TPI`.
 *   * Curvaturas: Zevenbergen & Thorne (1987) en unidades estándar 100/m.
 * - Ventana parcial en borde o adyacente a NoData (`windowCompleteness === 'partial_edge'`):
 *   * Gradientes calculados con diferencias centrales disponibles o unilaterales reales.
 *   * `triRms` y `tpi` evaluados solo con vecinos válidos (mín. 3); `triRiley` se escala o se reporta solo cuando existen >= 3 vecinos (con marca explícita `partial_edge`).
 *   * Las curvaturas devuelven `null` si faltan vecinos de la plantilla de 2ª derivada.
 */
export function compute3x3Morphometry(
  z1: number, z2: number, z3: number,
  z4: number, z5: number, z6: number,
  z7: number, z8: number, z9: number,
  dxM: number,
  dyM: number,
  hillshadeAzimuthDeg = 315,
  hillshadeAltitudeDeg = 45,
  roughnessVariant: RoughnessVariant = 'tri_riley'
): Neighborhood3x3Metrics | null {
  if (
    !Number.isFinite(z5) ||
    !Number.isFinite(dxM) ||
    !Number.isFinite(dyM) ||
    dxM <= 0 ||
    dyM <= 0
  ) {
    return null;
  }

  const f1 = Number.isFinite(z1);
  const f2 = Number.isFinite(z2);
  const f3 = Number.isFinite(z3);
  const f4 = Number.isFinite(z4);
  const f6 = Number.isFinite(z6);
  const f7 = Number.isFinite(z7);
  const f8 = Number.isFinite(z8);
  const f9 = Number.isFinite(z9);

  const allEightValid = f1 && f2 && f3 && f4 && f6 && f7 && f8 && f9;

  // 1. Gradientes horizontales (Horn 1981 completo en interior; diferencias reales válidas en periferia)
  let dzdx = Number.NaN;
  let dzdyNorth = Number.NaN;

  if (allEightValid) {
    dzdx = ((z3 + 2 * z6 + z9) - (z1 + 2 * z4 + z7)) / (8 * dxM);
    dzdyNorth = ((z1 + 2 * z2 + z3) - (z7 + 2 * z8 + z9)) / (8 * dyM);
  } else {
    let numX = 0;
    let denX = 0;
    if (f3 && f1) { numX += z3 - z1; denX += 2 * dxM; }
    if (f6 && f4) { numX += 2 * (z6 - z4); denX += 4 * dxM; }
    if (f9 && f7) { numX += z9 - z7; denX += 2 * dxM; }

    if (denX > 0) {
      dzdx = numX / denX;
    } else if (f6) {
      dzdx = (z6 - z5) / dxM;
    } else if (f4) {
      dzdx = (z5 - z4) / dxM;
    }

    let numY = 0;
    let denY = 0;
    if (f1 && f7) { numY += z1 - z7; denY += 2 * dyM; }
    if (f2 && f8) { numY += 2 * (z2 - z8); denY += 4 * dyM; }
    if (f3 && f9) { numY += z3 - z9; denY += 2 * dyM; }

    if (denY > 0) {
      dzdyNorth = numY / denY;
    } else if (f2) {
      dzdyNorth = (z2 - z5) / dyM;
    } else if (f8) {
      dzdyNorth = (z5 - z8) / dyM;
    }
  }

  if (!Number.isFinite(dzdx) || !Number.isFinite(dzdyNorth)) {
    return null;
  }

  const gradMag = Math.sqrt(dzdx * dzdx + dzdyNorth * dzdyNorth);
  const slopeRad = Math.atan(gradMag);
  const slopeDeg = slopeRad * RAD2DEG;
  const slopePct = gradMag * 100;

  // 2. Orientación de ladera (Azimut geográfico 0°=Norte, 90°=Este, 180°=Sur, 270°=Oeste)
  let aspectDeg: number | null = null;
  let aspectRad = 0;
  if (slopeDeg >= 0.05) {
    const azRad = Math.atan2(-dzdx, -dzdyNorth);
    aspectDeg = ((azRad * RAD2DEG) % 360 + 360) % 360;
    aspectRad = aspectDeg * DEG2RAD;
  }

  // 3. Sombreado unidireccional (Horn / Burrough)
  const zenithRad = (90 - hillshadeAltitudeDeg) * DEG2RAD;
  const azSunRad = hillshadeAzimuthDeg * DEG2RAD;
  const cosZ = Math.cos(zenithRad);
  const sinZ = Math.sin(zenithRad);

  const computeShade = (sunAzRad: number, altDeg: number): number => {
    const zR = (90 - altDeg) * DEG2RAD;
    const raw =
      Math.cos(zR) * Math.cos(slopeRad) +
      Math.sin(zR) * Math.sin(slopeRad) * Math.cos(sunAzRad - aspectRad);
    return Math.max(0, Math.min(255, Math.round(raw * 255)));
  };

  const hillshade =
    slopeDeg < 0.05
      ? Math.round(cosZ * 255)
      : Math.max(
          0,
          Math.min(
            255,
            Math.round(
              (cosZ * Math.cos(slopeRad) +
                sinZ * Math.sin(slopeRad) * Math.cos(azSunRad - aspectRad)) *
                255
            )
          )
        );

  // 4. Sombreado multidireccional ponderado (6 direcciones estilo USGS / Mark 1992)
  const multiDirs: Array<[number, number, number]> = [
    [225, 35, 0.14],
    [270, 40, 0.20],
    [315, 45, 0.28],
    [360, 40, 0.18],
    [45, 35, 0.12],
    [90, 35, 0.08],
  ];
  let multiSum = 0;
  for (let i = 0; i < multiDirs.length; i++) {
    const [az, alt, w] = multiDirs[i];
    multiSum += computeShade(az * DEG2RAD, alt) * w;
  }
  const multidirectionalHillshade = Math.max(0, Math.min(255, Math.round(multiSum)));

  // 5 & 6. Rugosidad (TRI de Riley 1999 y Rugosidad RMS) + TPI 3×3 (Weiss 2001)
  let validCount = 0;
  let sqDiffSum = 0;
  let neighborSum = 0;

  const accumNeighbor = (zv: number, isValid: boolean) => {
    if (!isValid) return;
    validCount += 1;
    const d = zv - z5;
    sqDiffSum += d * d;
    neighborSum += zv;
  };

  accumNeighbor(z1, f1);
  accumNeighbor(z2, f2);
  accumNeighbor(z3, f3);
  accumNeighbor(z4, f4);
  accumNeighbor(z6, f6);
  accumNeighbor(z7, f7);
  accumNeighbor(z8, f8);
  accumNeighbor(z9, f9);

  // TRI de Riley (1999): sqrt(sum_{i=1..8}(z_i - z_0)^2) en ventana completa 3×3
  // (en borde parcial con N>=3 vecinos se escala por 8/N manteniendo marca windowCompleteness='partial_edge')
  const triRiley =
    validCount === 8
      ? Math.sqrt(sqDiffSum)
      : validCount >= 3
        ? Math.sqrt((sqDiffSum / validCount) * 8)
        : null;
  // Rugosidad RMS: sqrt((1/N) * sum(z_i - z_0)^2)
  const triRms = validCount >= 3 ? Math.sqrt(sqDiffSum / validCount) : null;
  const tri = roughnessVariant === 'tri_rms' ? triRms : triRiley;
  const tpi = validCount >= 3 ? z5 - neighborSum / validCount : null;

  // 7. Curvaturas (Zevenbergen & Thorne, 1987) en unidades estándar 100/m
  let curvatureGeneral: number | null = null;
  let curvatureProfile: number | null = null;
  let curvaturePlan: number | null = null;

  if (f2 && f4 && f6 && f8) {
    const dx2 = dxM * dxM;
    const dy2 = dyM * dyM;
    const D = ((z4 + z6) / 2 - z5) / dx2;
    const E = ((z2 + z8) / 2 - z5) / dy2;
    curvatureGeneral = -2 * (D + E) * 100;

    if (f1 && f3 && f7 && f9) {
      const F = (-z1 + z3 + z7 - z9) / (4 * dxM * dyM);
      const G = (z6 - z4) / (2 * dxM);
      const H = (z2 - z8) / (2 * dyM);
      const p = G * G + H * H;
      if (p > 1e-10) {
        curvatureProfile = (-2 * (D * G * G + E * H * H + F * G * H) / p) * 100;
        curvaturePlan = (2 * (D * H * H + E * G * G - F * G * H) / p) * 100;
      } else {
        curvatureProfile = 0;
        curvaturePlan = 0;
      }
    }
  }

  return {
    elevationM: z5,
    dzdx,
    dzdy: dzdyNorth,
    slopeDeg,
    slopePct,
    aspectDeg,
    tri,
    triRiley,
    triRms,
    tpi,
    curvatureGeneral,
    curvatureProfile,
    curvaturePlan,
    hillshade,
    multidirectionalHillshade,
    isPeripheral: !allEightValid,
    windowCompleteness: allEightValid ? 'complete_3x3' : 'partial_edge',
    validNeighborsCount: validCount,
  };
}

/**
 * Calcula TPI multiescala (Weiss, 2001) en la posición (cx, cy) de una matriz de elevaciones.
 * - Para `radiusCells === 1`: usa la vecindad 3×3 exacta (8 vecinos, equivalente a GDAL TPI).
 * - Para `radiusCells > 1`: usa vecindad circular isotrópica `0 < dx^2 + dy^2 <= r^2`
 *   excluyendo estrictamente valores NaN/NoData.
 */
export function computeMultiscaleTpiAt(
  elevations: Float32Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radiusCells: number
): number | null {
  if (cx < 0 || cx >= width || cy < 0 || cy >= height) return null;
  const centerZ = elevations[cy * width + cx];
  if (!Number.isFinite(centerZ)) return null;

  const r = Math.max(1, Math.round(radiusCells));
  const rSq = r === 1 ? 2 : r * r; // r=1 incluye diagonales (3×3 = 8 vecinos)
  const y0 = Math.max(0, cy - r);
  const y1 = Math.min(height - 1, cy + r);
  const x0 = Math.max(0, cx - r);
  const x1 = Math.min(width - 1, cx + r);

  let sum = 0;
  let count = 0;
  for (let y = y0; y <= y1; y++) {
    const dy = y - cy;
    const dy2 = dy * dy;
    const rowOff = y * width;
    for (let x = x0; x <= x1; x++) {
      if (x === cx && y === cy) continue;
      const dx = x - cx;
      if (dx * dx + dy2 > rSq) continue;
      const z = elevations[rowOff + x];
      if (Number.isFinite(z)) {
        sum += z;
        count += 1;
      }
    }
  }

  return count >= 3 ? centerZ - sum / count : null;
}

export function extractMetricForLayer(
  m: Neighborhood3x3Metrics,
  layerId: TerrainLayerId,
  roughnessVariant: RoughnessVariant = 'tri_riley',
  tpiOverride?: number | null
): number {
  switch (layerId) {
    case 'elevation':
    case 'contours':
      return m.elevationM;
    case 'slope_deg':
      return m.slopeDeg;
    case 'slope_pct':
      return m.slopePct;
    case 'aspect':
      return m.aspectDeg ?? -1;
    case 'hillshade':
      return m.hillshade;
    case 'multidirectional_hillshade':
      return m.multidirectionalHillshade;
    case 'tri':
      return (roughnessVariant === 'tri_rms' ? m.triRms : m.triRiley) ?? Number.NaN;
    case 'tpi':
      return (tpiOverride !== undefined ? tpiOverride : m.tpi) ?? Number.NaN;
    case 'curvature_general':
      return m.curvatureGeneral ?? Number.NaN;
    case 'curvature_profile':
      return m.curvatureProfile ?? Number.NaN;
    case 'curvature_plan':
      return m.curvaturePlan ?? Number.NaN;
    default:
      return m.elevationM;
  }
}

export function aspectDegToCompass(azDeg: number | null): string {
  if (azDeg === null || !Number.isFinite(azDeg)) return 'Plano (sin orientación)';
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
  const idx = Math.round(((azDeg % 360) / 45)) % 8;
  return dirs[idx];
}

export function classifySlopeText(slopeDeg: number | null): string {
  if (slopeDeg === null) return 'No disponible';
  if (slopeDeg < 2) return 'Plano a casi plano (< 2°)';
  if (slopeDeg < 5) return 'Suave (2° – 5°)';
  if (slopeDeg < 15) return 'Moderada (5° – 15°)';
  if (slopeDeg < 30) return 'Fuerte / escarpada (15° – 30°)';
  if (slopeDeg < 45) return 'Muy fuerte (30° – 45°)';
  return 'Escarpe extremo (> 45°)';
}

export function classifyTriText(
  tri: number | null,
  variant: RoughnessVariant = 'tri_riley'
): string {
  if (tri === null) return 'No disponible';
  // En TRI de Riley (1999) la escala es sqrt(8) ≈ 2.83× mayor que la rugosidad RMS
  const rmsEquiv = variant === 'tri_riley' ? tri / Math.SQRT2 / 2 : tri;
  if (rmsEquiv < 3) return 'Relieve muy llano';
  if (rmsEquiv < 10) return 'Relieve ligeramente rugoso';
  if (rmsEquiv < 25) return 'Relieve moderadamente rugoso';
  if (rmsEquiv < 50) return 'Relieve muy rugoso';
  return 'Relieve extremadamente accidentado';
}

export function classifyTpiText(tpi: number | null): string {
  if (tpi === null) return 'No disponible';
  if (tpi > 8) return 'Cima / cresta prominente';
  if (tpi > 2) return 'Ladera superior / loma';
  if (tpi >= -2) return 'Ladera media o superficie plana';
  if (tpi >= -8) return 'Ladera inferior / depresión suave';
  return 'Fondo de valle / barranca';
}

export function classifyCurvatureText(profile: number | null, plan: number | null): string {
  if (profile === null || plan === null) return 'No disponible';
  const profLabel =
    profile > 0.15 ? 'Perfil convexo (acelera flujo)' : profile < -0.15 ? 'Perfil cóncavo (desacelera flujo)' : 'Perfil rectilíneo';
  const planLabel =
    plan > 0.15 ? 'planta divergente (divisoria)' : plan < -0.15 ? 'planta convergente (vaguada)' : 'planta recta';
  return `${profLabel}; ${planLabel}`;
}

/**
 * Calcula estadísticas descriptivas exactas (mín, máx, media, mediana, desv. estándar, Q25, Q75).
 */
export function computeSummaryStats(values: number[]): NumericSummaryStats | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += sorted[i];
  const mean = sum / n;
  let sqSum = 0;
  for (let i = 0; i < n; i++) {
    const d = sorted[i] - mean;
    sqSum += d * d;
  }
  const stdDev = Math.sqrt(sqSum / n);
  const qAt = (p: number) => {
    const pos = p * (n - 1);
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    if (lo === hi) return sorted[lo];
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  };

  const min = sorted[0];
  const max = sorted[n - 1];
  return {
    min,
    max,
    mean,
    median: qAt(0.5),
    stdDev,
    q25: qAt(0.25),
    q75: qAt(0.75),
    range: max - min,
  };
}

export function buildElevationHistogram(values: number[], binCount = 14): HistogramBin[] {
  if (values.length === 0) return [];
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < values.length; i++) {
    if (values[i] < min) min = values[i];
    if (values[i] > max) max = values[i];
  }
  const span = Math.max(1, max - min);
  const step = span / binCount;
  const counts = new Int32Array(binCount);
  for (let i = 0; i < values.length; i++) {
    const idx = Math.min(binCount - 1, Math.max(0, Math.floor((values[i] - min) / step)));
    counts[idx] += 1;
  }
  const total = values.length;
  return Array.from({ length: binCount }, (_, i) => {
    const from = min + i * step;
    const to = min + (i + 1) * step;
    return {
      from,
      to,
      label: `${Math.round(from)}–${Math.round(to)} m`,
      count: counts[i],
      percent: (counts[i] / total) * 100,
    };
  });
}

export function buildSlopeDistribution(slopeDegValues: number[]): HistogramBin[] {
  if (slopeDegValues.length === 0) return [];
  const ranges: Array<[number, number, string]> = [
    [0, 2, '0–2° (Plano)'],
    [2, 5, '2–5° (Suave)'],
    [5, 15, '5–15° (Moderada)'],
    [15, 30, '15–30° (Fuerte)'],
    [30, 45, '30–45° (Muy fuerte)'],
    [45, 90, '>45° (Escarpe)'],
  ];
  const counts = new Int32Array(ranges.length);
  for (let i = 0; i < slopeDegValues.length; i++) {
    const s = slopeDegValues[i];
    for (let r = 0; r < ranges.length; r++) {
      if (s >= ranges[r][0] && (s < ranges[r][1] || r === ranges.length - 1)) {
        counts[r] += 1;
        break;
      }
    }
  }
  const total = slopeDegValues.length;
  return ranges.map(([from, to, label], idx) => ({
    from,
    to,
    label,
    count: counts[idx],
    percent: (counts[idx] / total) * 100,
  }));
}

export function buildAspectRose(aspectValues: Array<number | null>): AspectSectorStat[] {
  if (aspectValues.length === 0) return [];
  const sectors: Array<{ sector: string; label: string; az: number | null }> = [
    { sector: 'N', label: 'Norte', az: 0 },
    { sector: 'NE', label: 'Noreste', az: 45 },
    { sector: 'E', label: 'Este', az: 90 },
    { sector: 'SE', label: 'Sureste', az: 135 },
    { sector: 'S', label: 'Sur', az: 180 },
    { sector: 'SO', label: 'Suroeste', az: 225 },
    { sector: 'O', label: 'Oeste', az: 270 },
    { sector: 'NO', label: 'Noroeste', az: 315 },
    { sector: 'Plano', label: 'Plano (<0.05°)', az: null },
  ];
  const counts = new Int32Array(sectors.length);
  for (let i = 0; i < aspectValues.length; i++) {
    const az = aspectValues[i];
    if (az === null || az < 0 || !Number.isFinite(az)) {
      counts[8] += 1;
    } else {
      const idx = Math.round(((az % 360) / 45)) % 8;
      counts[idx] += 1;
    }
  }
  const total = aspectValues.length;
  return sectors.map((s, idx) => ({
    sector: s.sector,
    label: s.label,
    azimuthCenter: s.az,
    count: counts[idx],
    percent: (counts[idx] / total) * 100,
  }));
}

/**
 * Curva hipsométrica normalizada (Strahler, 1952) e Integral Hipsométrica (HI = (Zmean - Zmin)/(Zmax - Zmin)).
 */
export function buildHypsometricCurve(
  elevations: number[],
  steps = 24
): { curve: HypsometricPoint[]; integral: number | null } {
  if (elevations.length < 2) return { curve: [], integral: null };
  const sortedDesc = [...elevations].sort((a, b) => b - a);
  const n = sortedDesc.length;
  const maxE = sortedDesc[0];
  const minE = sortedDesc[n - 1];
  const span = maxE - minE;
  if (span <= 0.01) {
    return {
      curve: [
        { relativeArea: 0, relativeHeight: 1, elevationM: maxE },
        { relativeArea: 1, relativeHeight: 0, elevationM: minE },
      ],
      integral: 0.5,
    };
  }

  let sum = 0;
  for (let i = 0; i < n; i++) sum += sortedDesc[i];
  const meanE = sum / n;
  const integral = Math.max(0, Math.min(1, (meanE - minE) / span));

  const curve: HypsometricPoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const relArea = i / steps;
    const idx = Math.min(n - 1, Math.round(relArea * (n - 1)));
    const elev = sortedDesc[idx];
    curve.push({
      relativeArea: relArea,
      relativeHeight: (elev - minE) / span,
      elevationM: elev,
    });
  }
  return { curve, integral };
}

/**
 * Marching Squares simplificado para extraer curvas de nivel vectoriales georreferenciadas
 * (con distinción de maestras/secundarias y punto de etiqueta) desde una matriz de elevaciones.
 */
export function extractVectorContours(
  elevations: Float32Array,
  width: number,
  height: number,
  bounds: GeoBounds,
  intervalM: number,
  majorMultiple = 5,
  maxLevels = 60
): ContourPolyline[] {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 2 ||
    height < 2 ||
    !(elevations instanceof Float32Array) ||
    elevations.length < width * height ||
    !Number.isFinite(intervalM) ||
    intervalM <= 0
  ) {
    return [];
  }

  let minE = Infinity;
  let maxE = -Infinity;
  for (let i = 0; i < elevations.length; i++) {
    const z = elevations[i];
    if (Number.isFinite(z)) {
      if (z < minE) minE = z;
      if (z > maxE) maxE = z;
    }
  }
  if (!Number.isFinite(minE) || !Number.isFinite(maxE) || maxE <= minE) return [];

  const firstLevel = Math.ceil(minE / intervalM) * intervalM;
  const lastLevel = Math.floor(maxE / intervalM) * intervalM;
  const rawLevelCount = Math.floor((lastLevel - firstLevel) / intervalM) + 1;
  const effectiveInterval =
    rawLevelCount > maxLevels
      ? Math.ceil((maxE - minE) / maxLevels / intervalM) * intervalM
      : intervalM;

  const startL = Math.ceil(minE / effectiveInterval) * effectiveInterval;
  const majorStep = effectiveInterval * Math.max(2, majorMultiple);

  const lngSpan = bounds.east - bounds.west;
  const latSpan = bounds.north - bounds.south;
  const toLatLng = (gx: number, gy: number): [number, number] => [
    bounds.north - (gy / (height - 1)) * latSpan,
    bounds.west + (gx / (width - 1)) * lngSpan,
  ];

  const polylines: ContourPolyline[] = [];

  for (let level = startL; level <= maxE; level += effectiveInterval) {
    const isMajor = Math.abs(Math.round(level / majorStep) * majorStep - level) < 1e-3;
    const segments: Array<[[number, number], [number, number]]> = [];

    for (let y = 0; y < height - 1; y++) {
      for (let x = 0; x < width - 1; x++) {
        const z0 = elevations[y * width + x]; // TL
        const z1 = elevations[y * width + (x + 1)]; // TR
        const z2 = elevations[(y + 1) * width + (x + 1)]; // BR
        const z3 = elevations[(y + 1) * width + x]; // BL
        if (!Number.isFinite(z0) || !Number.isFinite(z1) || !Number.isFinite(z2) || !Number.isFinite(z3)) {
          continue;
        }

        const c0 = z0 >= level ? 1 : 0;
        const c1 = z1 >= level ? 2 : 0;
        const c2 = z2 >= level ? 4 : 0;
        const c3 = z3 >= level ? 8 : 0;
        const mask = c0 | c1 | c2 | c3;
        if (mask === 0 || mask === 15) continue;

        const interp = (za: number, zb: number) => {
          const d = zb - za;
          return Math.abs(d) < 1e-9 ? 0.5 : Math.max(0, Math.min(1, (level - za) / d));
        };

        const ptEdge = (edge: number): [number, number] => {
          switch (edge) {
            case 0: return [x + interp(z0, z1), y];
            case 1: return [x + 1, y + interp(z1, z2)];
            case 2: return [x + interp(z3, z2), y + 1];
            default: return [x, y + interp(z0, z3)];
          }
        };

        const addSeg = (eA: number, eB: number) => {
          segments.push([ptEdge(eA), ptEdge(eB)]);
        };

        switch (mask) {
          case 1: case 14: addSeg(3, 0); break;
          case 2: case 13: addSeg(0, 1); break;
          case 3: case 12: addSeg(3, 1); break;
          case 4: case 11: addSeg(1, 2); break;
          case 5: addSeg(3, 2); addSeg(0, 1); break;
          case 6: case 9: addSeg(0, 2); break;
          case 7: case 8: addSeg(3, 2); break;
          case 10: addSeg(3, 0); addSeg(1, 2); break;
        }
      }
    }

    if (segments.length === 0) continue;

    const keyOf = (p: [number, number]) => `${Math.round(p[0] * 100)},${Math.round(p[1] * 100)}`;
    const adj = new Map<string, number[]>();
    segments.forEach((seg, idx) => {
      const k0 = keyOf(seg[0]);
      const k1 = keyOf(seg[1]);
      if (!adj.has(k0)) adj.set(k0, []);
      if (!adj.has(k1)) adj.set(k1, []);
      adj.get(k0)!.push(idx);
      adj.get(k1)!.push(idx);
    });

    const used = new Uint8Array(segments.length);
    for (let sIdx = 0; sIdx < segments.length; sIdx++) {
      if (used[sIdx]) continue;
      used[sIdx] = 1;
      const chain: Array<[number, number]> = [segments[sIdx][0], segments[sIdx][1]];

      let extended = true;
      while (extended && chain.length < 600) {
        extended = false;
        const tailKey = keyOf(chain[chain.length - 1]);
        const candidates = adj.get(tailKey);
        if (!candidates) break;
        for (const cIdx of candidates) {
          if (used[cIdx]) continue;
          const [p0, p1] = segments[cIdx];
          if (keyOf(p0) === tailKey) {
            used[cIdx] = 1;
            chain.push(p1);
            extended = true;
            break;
          } else if (keyOf(p1) === tailKey) {
            used[cIdx] = 1;
            chain.push(p0);
            extended = true;
            break;
          }
        }
      }

      if (chain.length < 3) continue;
      const geoPoints = chain.map(([gx, gy]) => toLatLng(gx, gy));
      const midIdx = Math.floor(geoPoints.length / 2);
      polylines.push({
        elevationM: Math.round(level * 10) / 10,
        isMajor,
        points: geoPoints,
        labelPoint: isMajor && geoPoints.length >= 6 ? geoPoints[midIdx] : undefined,
      });
    }
  }

  return polylines;
}
