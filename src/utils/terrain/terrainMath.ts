import type {
  AspectSectorStat,
  ContourPolyline,
  GeoBounds,
  HistogramBin,
  HypsometricPoint,
  NumericSummaryStats,
  TerrainLayerId,
} from '../../types/terrain';

const EARTH_RADIUS_M = 6371008.8;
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
 * Área geodésica de un anillo poligonal cerrado en metros cuadrados (fórmula de exceso esférico).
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
    const phi1 = lat1 * DEG2RAD;
    const phi2 = lat2 * DEG2RAD;
    total += (lon2 - lon1) * (2 + Math.sin(phi1) + Math.sin(phi2));
  }
  return Math.abs((total * EARTH_RADIUS_M * EARTH_RADIUS_M) / 2);
}

/**
 * Prueba punto en polígono (ray-casting). Coordenadas [lng, lat].
 */
export function isPointInRing(lng: number, lat: number, ring: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-15) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function isPointInRings(
  lng: number,
  lat: number,
  rings: Array<Array<[number, number]>>
): boolean {
  for (let i = 0; i < rings.length; i++) {
    if (isPointInRing(lng, lat, rings[i])) return true;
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
  tri: number | null;
  tpi: number | null;
  curvatureGeneral: number | null;
  curvatureProfile: number | null;
  curvaturePlan: number | null;
  hillshade: number;
  multidirectionalHillshade: number;
  isPeripheral: boolean;
}

/**
 * Calcula las variables morfométricas en una ventana 3×3 usando distancias horizontales reales en metros (dxM, dyM).
 * Orden de ventana:
 *   z1 z2 z3
 *   z4 z5 z6
 *   z7 z8 z9
 *
 * Gestión rigurosa de píxeles periféricos y NoData (sin fabricar elevaciones ni sustituir por cero):
 * - Si los 8 vecinos son válidos: aplica operador completo de Horn (1981), TRI (Riley 1999), TPI (Weiss 2001) y curvaturas (Zevenbergen & Thorne 1987).
 * - Si el centro z5 es válido pero faltan vecinos en el borde (píxel periférico de un GeoTIFF o junto a NoData):
 *   - Gradientes dz/dx y dz/dy se calculan con diferencias centrales disponibles o diferencias unilaterales de 1er orden reales.
 *   - TRI y TPI se calculan exclusivamente sobre los vecinos válidos existentes (mínimo 3), sin incluir NaN ni ceros.
 *   - Las curvaturas (2ª derivada) se devuelven como null si faltan los vecinos requeridos por la plantilla de Zevenbergen & Thorne.
 */
export function compute3x3Morphometry(
  z1: number, z2: number, z3: number,
  z4: number, z5: number, z6: number,
  z7: number, z8: number, z9: number,
  dxM: number,
  dyM: number,
  hillshadeAzimuthDeg = 315,
  hillshadeAltitudeDeg = 45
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
    // Eje Este-Oeste (dz/dx) usando solo pares o diferencias unilaterales válidas
    let numX = 0;
    let denX = 0;
    if (f3 && f1) { numX += z3 - z1; denX += 2 * dxM; }
    if (f6 && f4) { numX += 2 * (z6 - z4); denX += 4 * dxM; }
    if (f9 && f7) { numX += z9 - z7; denX += 2 * dxM; }

    if (denX > 0) {
      dzdx = numX / denX;
    } else if (f6) {
      dzdx = (z6 - z5) / dxM; // Diferencia hacia adelante (borde oeste)
    } else if (f4) {
      dzdx = (z5 - z4) / dxM; // Diferencia hacia atrás (borde este)
    }

    // Eje Sur-Norte (dz/dy positivo hacia el Norte)
    let numY = 0;
    let denY = 0;
    if (f1 && f7) { numY += z1 - z7; denY += 2 * dyM; }
    if (f2 && f8) { numY += 2 * (z2 - z8); denY += 4 * dyM; }
    if (f3 && f9) { numY += z3 - z9; denY += 2 * dyM; }

    if (denY > 0) {
      dzdyNorth = numY / denY;
    } else if (f2) {
      dzdyNorth = (z2 - z5) / dyM; // Borde sur
    } else if (f8) {
      dzdyNorth = (z5 - z8) / dyM; // Borde norte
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

  // 5 & 6. TRI (Riley et al., 1999) y TPI (Weiss, 2001) estrictamente sobre vecinos válidos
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

  const tri = validCount >= 3 ? Math.sqrt(sqDiffSum / validCount) : null;
  const tpi = validCount >= 3 ? z5 - neighborSum / validCount : null;

  // 7. Curvaturas (Zevenbergen & Thorne, 1987) en unidades estándar 100/m
  // Requieren segundas derivadas reales: z2, z4, z6, z8 para general; los 8 vecinos para perfil y planta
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
    tpi,
    curvatureGeneral,
    curvatureProfile,
    curvaturePlan,
    hillshade,
    multidirectionalHillshade,
    isPeripheral: !allEightValid,
  };
}

export function extractMetricForLayer(
  m: Neighborhood3x3Metrics,
  layerId: TerrainLayerId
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
      return m.tri ?? Number.NaN;
    case 'tpi':
      return m.tpi ?? Number.NaN;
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

export function classifyTriText(tri: number | null): string {
  if (tri === null) return 'No disponible';
  if (tri < 3) return 'Relieve muy llano';
  if (tri < 10) return 'Relieve ligeramente rugoso';
  if (tri < 25) return 'Relieve moderadamente rugoso';
  if (tri < 50) return 'Relieve muy rugoso';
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

        // Bordes: 0=Top(0-1), 1=Right(1-2), 2=Bottom(3-2), 3=Left(0-3)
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

    // Unir segmentos adyacentes en polilíneas limpias mediante hash de extremos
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

      // Extender hacia adelante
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
