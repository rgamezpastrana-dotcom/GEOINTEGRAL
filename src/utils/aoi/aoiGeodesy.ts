import type { Coordinates } from '../../types';
import type { GeoBounds, PolygonWithHoles, SurfaceGeometrySelection } from '../../types/terrain';
import type { WorldClimZonalPolygon } from '../../types/worldclim';
import type { AoiMethodType, StudyAreaAoi } from '../../types/aoi';

// Constantes del elipsoide WGS84 (EPSG:4326)
const WGS84_A = 6378137.0; // semieje mayor (m)
const WGS84_F = 1 / 298.257223563; // achatamiento
const WGS84_B = WGS84_A * (1 - WGS84_F); // semieje menor (m)
const WGS84_E2 = 2 * WGS84_F - WGS84_F * WGS84_F; // primera excentricidad al cuadrado
const WGS84_E = Math.sqrt(WGS84_E2);
// Radio autálico exacto del elipsoide WGS84 (m) — conserva superficie elipsoidal exacta
const WGS84_AUTHALIC_RADIUS_M = 6371007.180918475;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/**
 * Convierte latitud geodésica WGS84 (rad) a latitud autálica exacta (rad)
 * para calcular áreas superficiales elipsoidales reales sin aproximaciones en grados².
 */
function geodeticToAuthalicLat(phi: number): number {
  const sinPhi = Math.sin(phi);
  const eSinPhi = WGS84_E * sinPhi;
  const q =
    (1 - WGS84_E2) *
    (sinPhi / (1 - eSinPhi * eSinPhi) -
      (1 / (2 * WGS84_E)) * Math.log((1 - eSinPhi) / (1 + eSinPhi)));
  const qP =
    (1 - WGS84_E2) *
    (1 / (1 - WGS84_E2) - (1 / (2 * WGS84_E)) * Math.log((1 - WGS84_E) / (1 + WGS84_E)));
  const ratio = Math.max(-1, Math.min(1, q / qP));
  return Math.asin(ratio);
}

/**
 * Fórmula directa de Vincenty sobre el elipsoide WGS84.
 * Devuelve el punto destino dado origen, acimut (grados) y distancia geodésica (m).
 */
export function vincentyDestinationWgs84(
  latDeg: number,
  lngDeg: number,
  bearingDeg: number,
  distanceMeters: number
): [number, number] {
  if (distanceMeters <= 0) return [lngDeg, latDeg];

  const phi1 = latDeg * DEG2RAD;
  const lambda1 = lngDeg * DEG2RAD;
  const alpha1 = bearingDeg * DEG2RAD;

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

  let sigma = distanceMeters / (WGS84_B * A);
  let sigmaPrev = 0;
  let cos2SigmaM = 0;
  let sinSigma = 0;
  let cosSigma = 0;
  let iter = 0;

  while (Math.abs(sigma - sigmaPrev) > 1e-12 && iter < 100) {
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
    sigmaPrev = sigma;
    sigma = distanceMeters / (WGS84_B * A) + deltaSigma;
    iter += 1;
  }

  const tmp = sinU1 * sinSigma - cosU1 * cosSigma * cosAlpha1;
  const phi2 = Math.atan2(
    sinU1 * cosSigma + cosU1 * sinSigma * cosAlpha1,
    (1 - WGS84_F) * Math.sqrt(sinAlpha * sinAlpha + tmp * tmp)
  );
  const lambda = Math.atan2(sinSigma * sinAlpha1, cosU1 * cosSigma - sinU1 * sinSigma * cosAlpha1);
  const C = (WGS84_F / 16) * cosSqAlpha * (4 + WGS84_F * (4 - 3 * cosSqAlpha));
  const L =
    lambda -
    (1 - C) *
      WGS84_F *
      sinAlpha *
      (sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM)));

  let lon2 = (lambda1 + L) * RAD2DEG;
  // Normalizar longitud a [-180, 180]
  lon2 = ((lon2 + 540) % 360) - 180;
  const lat2 = Math.max(-89.9999, Math.min(89.9999, phi2 * RAD2DEG));
  return [lon2, lat2];
}

/**
 * Distancia geodésica inversa sobre el elipsoide WGS84 (Vincenty con respaldo Haversine).
 */
export function vincentyDistanceMetersWgs84(
  lat1Deg: number,
  lng1Deg: number,
  lat2Deg: number,
  lng2Deg: number
): number {
  const phi1 = lat1Deg * DEG2RAD;
  const phi2 = lat2Deg * DEG2RAD;
  const L = (lng2Deg - lng1Deg) * DEG2RAD;

  if (Math.abs(phi1 - phi2) < 1e-12 && Math.abs(L) < 1e-12) return 0;

  const U1 = Math.atan((1 - WGS84_F) * Math.tan(phi1));
  const U2 = Math.atan((1 - WGS84_F) * Math.tan(phi2));
  const sinU1 = Math.sin(U1);
  const cosU1 = Math.cos(U1);
  const sinU2 = Math.sin(U2);
  const cosU2 = Math.cos(U2);

  let lambda = L;
  let lambdaPrev = 0;
  let iter = 0;
  let sinSigma = 0;
  let cosSigma = 0;
  let sigma = 0;
  let cosSqAlpha = 0;
  let cos2SigmaM = 0;

  while (Math.abs(lambda - lambdaPrev) > 1e-12 && iter < 100) {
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
    lambdaPrev = lambda;
    lambda =
      L +
      (1 - C) *
        WGS84_F *
        sinAlpha *
        (sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM)));
    iter += 1;
  }

  if (iter >= 100) {
    // Respaldo Haversine en pares casi antípodas
    const dPhi = phi2 - phi1;
    const a =
      Math.sin(dPhi / 2) ** 2 + Math.cos(phi1) * Math.cos(phi2) * Math.sin(L / 2) ** 2;
    return 2 * WGS84_AUTHALIC_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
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
 * Genera un anillo circular geodésico exacto sobre el elipsoide WGS84 ([lng, lat]).
 */
export function buildGeodesicCircleRing(
  center: Coordinates,
  radiusKm: number,
  segments = 96
): Array<[number, number]> {
  const safeRadiusM = Math.max(50, radiusKm * 1000);
  const ring: Array<[number, number]> = [];
  for (let i = 0; i < segments; i++) {
    const bearing = (i / segments) * 360;
    ring.push(vincentyDestinationWgs84(center.lat, center.lng, bearing, safeRadiusM));
  }
  if (ring.length > 0) {
    ring.push([ring[0][0], ring[0][1]]);
  }
  return ring;
}

/**
 * Genera un anillo rectangular en WGS84 a partir de dos esquinas opuestas.
 */
export function buildRectangleRing(cornerA: Coordinates, cornerB: Coordinates): Array<[number, number]> {
  const south = Math.min(cornerA.lat, cornerB.lat);
  const north = Math.max(cornerA.lat, cornerB.lat);
  const west = Math.min(cornerA.lng, cornerB.lng);
  const east = Math.max(cornerA.lng, cornerB.lng);
  return [
    [west, south],
    [east, south],
    [east, north],
    [west, north],
    [west, south],
  ];
}

/**
 * Normaliza un anillo [lng, lat] asegurando coordenadas finitas y cierre exacto.
 */
export function normalizeRingLngLat(ring: Array<[number, number]>): Array<[number, number]> {
  const cleaned: Array<[number, number]> = [];
  for (const pt of ring) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const lng = Number(pt[0]);
    const lat = Number(pt[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    if (cleaned.length > 0) {
      const prev = cleaned[cleaned.length - 1];
      if (Math.abs(prev[0] - lng) < 1e-10 && Math.abs(prev[1] - lat) < 1e-10) continue;
    }
    cleaned.push([lng, lat]);
  }
  if (cleaned.length < 3) return [];
  const first = cleaned[0];
  const last = cleaned[cleaned.length - 1];
  if (Math.abs(first[0] - last[0]) > 1e-10 || Math.abs(first[1] - last[1]) > 1e-10) {
    cleaned.push([first[0], first[1]]);
  }
  return cleaned.length >= 4 ? cleaned : [];
}

/**
 * Normaliza una colección de polígonos con huecos.
 */
export function normalizePolygonsWithHoles(polygons: PolygonWithHoles[]): PolygonWithHoles[] {
  const out: PolygonWithHoles[] = [];
  for (const poly of polygons) {
    const outer = normalizeRingLngLat(poly.outer);
    if (outer.length < 4) continue;
    const holes = (poly.holes ?? [])
      .map((h) => normalizeRingLngLat(h))
      .filter((h) => h.length >= 4);
    out.push({ outer, holes });
  }
  return out;
}

/**
 * Área geodésica elipsoidal exacta de un anillo cerrado sobre WGS84 (m²).
 * Implementa Chamberlain & Duquette (2007) con latitud autálica exacta WGS84.
 */
export function computeGeodesicRingAreaM2(ring: Array<[number, number]>): number {
  const n = ring.length;
  if (n < 4) return 0;
  // Excluir el vértice duplicado de cierre si coincide con el inicial
  const count =
    Math.abs(ring[0][0] - ring[n - 1][0]) < 1e-10 &&
    Math.abs(ring[0][1] - ring[n - 1][1]) < 1e-10
      ? n - 1
      : n;
  if (count < 3) return 0;

  let sum = 0;
  for (let i = 0; i < count; i++) {
    const prev = ring[(i - 1 + count) % count];
    const curr = ring[i];
    const next = ring[(i + 1) % count];
    let dLon = (next[0] - prev[0]) * DEG2RAD;
    if (dLon > Math.PI) dLon -= 2 * Math.PI;
    if (dLon < -Math.PI) dLon += 2 * Math.PI;
    const beta = geodeticToAuthalicLat(curr[1] * DEG2RAD);
    sum += dLon * Math.sin(beta);
  }
  return Math.abs((sum * WGS84_AUTHALIC_RADIUS_M * WGS84_AUTHALIC_RADIUS_M) / 2);
}

/**
 * Superficie geodésica exacta (km²) de polígonos con huecos (exteriores menos huecos).
 */
export function computeGeodesicPolygonsAreaKm2(polygons: PolygonWithHoles[]): number {
  let totalM2 = 0;
  for (const poly of polygons) {
    let polyArea = computeGeodesicRingAreaM2(poly.outer);
    for (const hole of poly.holes) {
      polyArea -= computeGeodesicRingAreaM2(hole);
    }
    if (polyArea > 0) totalM2 += polyArea;
  }
  return totalM2 / 1_000_000;
}

/**
 * Perímetro geodésico exacto (km) sumando longitudes Vincenty WGS84 de anillos exteriores y huecos.
 */
export function computeGeodesicPolygonsPerimeterKm(polygons: PolygonWithHoles[]): number {
  const ringPerimeterM = (ring: Array<[number, number]>): number => {
    let total = 0;
    for (let i = 1; i < ring.length; i++) {
      total += vincentyDistanceMetersWgs84(ring[i - 1][1], ring[i - 1][0], ring[i][1], ring[i][0]);
    }
    return total;
  };

  let totalM = 0;
  for (const poly of polygons) {
    totalM += ringPerimeterM(poly.outer);
    for (const hole of poly.holes) {
      totalM += ringPerimeterM(hole);
    }
  }
  return totalM / 1000;
}

/**
 * Calcula la extensión geográfica exacta (bounding box) en WGS84.
 */
export function computePolygonsBounds(polygons: PolygonWithHoles[]): GeoBounds {
  let south = 90;
  let north = -90;
  let west = 180;
  let east = -180;
  for (const poly of polygons) {
    for (const [lng, lat] of poly.outer) {
      if (lat < south) south = lat;
      if (lat > north) north = lat;
      if (lng < west) west = lng;
      if (lng > east) east = lng;
    }
  }
  if (south > north || west > east) {
    return { south: 0, north: 0, west: 0, east: 0 };
  }
  return { south, north, west, east };
}

/**
 * Centroide ponderado por área en proyección equivalente local sobre WGS84
 * (descuenta huecos interiores y soporta MultiPolygons).
 */
export function computePolygonsCentroid(polygons: PolygonWithHoles[]): Coordinates {
  const bounds = computePolygonsBounds(polygons);
  const lat0 = (bounds.south + bounds.north) / 2;
  const lng0 = (bounds.west + bounds.east) / 2;
  const cosLat0 = Math.max(0.05, Math.cos(lat0 * DEG2RAD));

  const ringMoment = (ring: Array<[number, number]>) => {
    let area2 = 0;
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < ring.length - 1; i++) {
      const x0 = (ring[i][0] - lng0) * cosLat0;
      const y0 = ring[i][1] - lat0;
      const x1 = (ring[i + 1][0] - lng0) * cosLat0;
      const y1 = ring[i + 1][1] - lat0;
      const cross = x0 * y1 - x1 * y0;
      area2 += cross;
      cx += (x0 + x1) * cross;
      cy += (y0 + y1) * cross;
    }
    const signedArea = area2 / 2;
    if (Math.abs(signedArea) < 1e-14) return { area: 0, x: 0, y: 0 };
    return {
      area: Math.abs(signedArea),
      x: cx / (3 * area2),
      y: cy / (3 * area2),
    };
  };

  let weightSum = 0;
  let wxSum = 0;
  let wySum = 0;

  for (const poly of polygons) {
    const outer = ringMoment(poly.outer);
    let polyWeight = outer.area;
    let polyWx = outer.x * outer.area;
    let polyWy = outer.y * outer.area;
    for (const hole of poly.holes) {
      const hm = ringMoment(hole);
      polyWeight -= hm.area;
      polyWx -= hm.x * hm.area;
      polyWy -= hm.y * hm.area;
    }
    if (polyWeight > 0) {
      weightSum += polyWeight;
      wxSum += polyWx;
      wySum += polyWy;
    }
  }

  if (weightSum <= 1e-14) {
    return { lat: lat0, lng: lng0 };
  }

  return {
    lat: lat0 + wySum / weightSum,
    lng: lng0 + wxSum / weightSum / cosLat0,
  };
}

export const AOI_METHOD_LABELS: Record<AoiMethodType, string> = {
  site_buffer: 'Sitio (buffer circular geodésico)',
  draw_circle: 'Dibujo sobre mapa (círculo geodésico)',
  draw_rectangle: 'Dibujo sobre mapa (rectángulo)',
  draw_polygon: 'Dibujo sobre mapa (polígono irregular)',
  import_geojson: 'Importación vectorial (GeoJSON)',
  import_kml: 'Importación vectorial (KML)',
  import_kmz: 'Importación vectorial (KMZ)',
  import_shapefile: 'Importación vectorial (Shapefile ZIP)',
  territorial_municipio: 'Unidad territorial (Municipio)',
  territorial_anp: 'Unidad territorial (Área Natural Protegida)',
  territorial_cuenca: 'Unidad territorial (Cuenca hidrográfica)',
  territorial_subcuenca: 'Unidad territorial (Subcuenca / Subunidad hidrográfica)',
};

/**
 * Construye una instancia completa de StudyAreaAoi con todas las métricas geodésicas calculadas.
 */
export function buildStudyAreaAoi(params: {
  id?: string;
  name: string;
  method: AoiMethodType;
  sourceName: string;
  sourceVersionOrDate?: string | null;
  sourceUrl?: string | null;
  sourceNotes?: string | null;
  originalCrsLabel?: string | null;
  polygons: PolygonWithHoles[];
  circleCenter?: Coordinates;
  circleRadiusKm?: number;
  attributes?: Record<string, string | number | boolean | null>;
}): StudyAreaAoi {
  const normalized = normalizePolygonsWithHoles(params.polygons);
  if (normalized.length === 0) {
    throw new Error('La geometría del área de estudio no contiene polígonos válidos.');
  }

  const areaKm2 = computeGeodesicPolygonsAreaKm2(normalized);
  const areaHa = areaKm2 * 100;
  const perimeterKm = computeGeodesicPolygonsPerimeterKm(normalized);
  const bounds = computePolygonsBounds(normalized);
  const centroid = params.circleCenter ?? computePolygonsCentroid(normalized);

  let holeCount = 0;
  let vertexCount = 0;
  for (const poly of normalized) {
    holeCount += poly.holes.length;
    vertexCount += Math.max(0, poly.outer.length - 1);
    for (const h of poly.holes) {
      vertexCount += Math.max(0, h.length - 1);
    }
  }

  return {
    id: params.id ?? `aoi-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: params.name.trim() || 'Área de estudio',
    method: params.method,
    methodLabel: AOI_METHOD_LABELS[params.method],
    sourceName: params.sourceName,
    sourceVersionOrDate: params.sourceVersionOrDate ?? null,
    sourceUrl: params.sourceUrl ?? null,
    sourceNotes: params.sourceNotes ?? null,
    crsCode: 'EPSG:4326',
    crsLabel: 'WGS84 Geográfico (EPSG:4326) · Métricas geodésicas elipsoidales WGS84',
    originalCrsLabel: params.originalCrsLabel ?? 'EPSG:4326 (WGS84)',
    polygons: normalized,
    areaKm2,
    areaHa,
    perimeterKm,
    centroid,
    bounds,
    polygonCount: normalized.length,
    holeCount,
    vertexCount,
    circleCenter: params.circleCenter,
    circleRadiusKm: params.circleRadiusKm,
    attributes: params.attributes,
    createdAt: new Date().toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }),
  };
}

/**
 * Adapta el AOI común al formato SurfaceGeometrySelection del módulo de Relieve.
 */
export function aoiToSurfaceGeometrySelection(aoi: StudyAreaAoi): SurfaceGeometrySelection {
  const isCircle = aoi.method === 'site_buffer' || aoi.method === 'draw_circle';
  const mode: SurfaceGeometrySelection['mode'] = isCircle
    ? 'circle'
    : aoi.method === 'draw_rectangle'
      ? 'rectangle'
      : aoi.method === 'draw_polygon'
        ? 'polygon'
        : 'geojson';

  return {
    mode,
    label: `AOI: ${aoi.name}`,
    rings: aoi.polygons.map((p) => p.outer),
    polygons: aoi.polygons,
    bounds: aoi.bounds,
    center: aoi.circleCenter ?? aoi.centroid,
    radiusMeters: aoi.circleRadiusKm ? aoi.circleRadiusKm * 1000 : undefined,
    isGeodesicCircle: isCircle,
  };
}

/**
 * Adapta el AOI común al formato WorldClimZonalPolygon del módulo WorldClim 2.1.
 */
export function aoiToWorldClimZonalPolygon(aoi: StudyAreaAoi): WorldClimZonalPolygon {
  const polygonsLngLat: [number, number][][][] = aoi.polygons.map((p) => [p.outer, ...p.holes]);
  const source: WorldClimZonalPolygon['source'] =
    aoi.method === 'territorial_cuenca' || aoi.method === 'territorial_subcuenca'
      ? 'conagua_basin'
      : aoi.method.startsWith('draw_') || aoi.method === 'site_buffer'
        ? 'drawn'
        : 'uploaded_geojson';

  return {
    id: `wc-aoi-${aoi.id}`,
    name: aoi.name,
    source,
    sourceDetail: `AOI (${aoi.methodLabel}) · ${aoi.sourceName}`,
    polygonsLngLat,
    bounds: aoi.bounds,
  };
}

/**
 * Serializa el AOI a GeoJSON estándar RFC 7946 con metadatos geodésicos completos.
 */
export function serializeAoiToGeoJson(aoi: StudyAreaAoi): string {
  const geometry =
    aoi.polygons.length === 1
      ? {
          type: 'Polygon',
          coordinates: [aoi.polygons[0].outer, ...aoi.polygons[0].holes],
        }
      : {
          type: 'MultiPolygon',
          coordinates: aoi.polygons.map((p) => [p.outer, ...p.holes]),
        };

  const fc = {
    type: 'FeatureCollection',
    name: aoi.name,
    generator: 'Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)',
    features: [
      {
        type: 'Feature',
        properties: {
          nombre: aoi.name,
          metodo_delimitacion: aoi.methodLabel,
          fuente_cartografica: aoi.sourceName,
          version_fecha_fuente: aoi.sourceVersionOrDate ?? 'N/D',
          superficie_km2: Number(aoi.areaKm2.toFixed(4)),
          superficie_ha: Number(aoi.areaHa.toFixed(2)),
          perimetro_km: Number(aoi.perimeterKm.toFixed(4)),
          centroide_lat: Number(aoi.centroid.lat.toFixed(6)),
          centroide_lng: Number(aoi.centroid.lng.toFixed(6)),
          bbox_sur: Number(aoi.bounds.south.toFixed(6)),
          bbox_norte: Number(aoi.bounds.north.toFixed(6)),
          bbox_oeste: Number(aoi.bounds.west.toFixed(6)),
          bbox_este: Number(aoi.bounds.east.toFixed(6)),
          crs: aoi.crsCode,
          poligonos: aoi.polygonCount,
          huecos: aoi.holeCount,
          fecha_generacion: aoi.createdAt,
          creditos: 'Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)',
          ...(aoi.attributes ?? {}),
        },
        geometry,
      },
    ],
  };
  return JSON.stringify(fc, null, 2);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Serializa el AOI a KML 2.2 conservando MultiPolygons, huecos interiores y metadatos.
 */
export function serializeAoiToKml(aoi: StudyAreaAoi): string {
  const ringToCoords = (ring: Array<[number, number]>) =>
    ring.map(([lng, lat]) => `${lng.toFixed(6)},${lat.toFixed(6)},0`).join(' ');

  const polygonXml = (poly: PolygonWithHoles) => {
    const holesXml = poly.holes
      .map(
        (h) => `          <innerBoundaryIs>
            <LinearRing>
              <coordinates>${ringToCoords(h)}</coordinates>
            </LinearRing>
          </innerBoundaryIs>`
      )
      .join('\n');

    return `        <Polygon>
          <tessellate>1</tessellate>
          <outerBoundaryIs>
            <LinearRing>
              <coordinates>${ringToCoords(poly.outer)}</coordinates>
            </LinearRing>
          </outerBoundaryIs>
${holesXml ? holesXml + '\n' : ''}        </Polygon>`;
  };

  const geomXml =
    aoi.polygons.length === 1
      ? polygonXml(aoi.polygons[0])
      : `      <MultiGeometry>\n${aoi.polygons.map(polygonXml).join('\n')}\n      </MultiGeometry>`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${escapeXml(aoi.name)}</name>
    <description>${escapeXml(
      `Área de estudio delimitada con ${aoi.methodLabel}. Fuente: ${aoi.sourceName}. Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana).`
    )}</description>
    <Style id="geoatlasAoiStyle">
      <LineStyle>
        <color>ff699605</color>
        <width>2.5</width>
      </LineStyle>
      <PolyStyle>
        <color>33699605</color>
      </PolyStyle>
    </Style>
    <Placemark>
      <name>${escapeXml(aoi.name)}</name>
      <styleUrl>#geoatlasAoiStyle</styleUrl>
      <ExtendedData>
        <Data name="metodo_delimitacion"><value>${escapeXml(aoi.methodLabel)}</value></Data>
        <Data name="fuente_cartografica"><value>${escapeXml(aoi.sourceName)}</value></Data>
        <Data name="version_fecha_fuente"><value>${escapeXml(aoi.sourceVersionOrDate ?? 'N/D')}</value></Data>
        <Data name="superficie_km2"><value>${aoi.areaKm2.toFixed(4)}</value></Data>
        <Data name="superficie_ha"><value>${aoi.areaHa.toFixed(2)}</value></Data>
        <Data name="perimetro_km"><value>${aoi.perimeterKm.toFixed(4)}</value></Data>
        <Data name="centroide_wgs84"><value>${aoi.centroid.lat.toFixed(6)}, ${aoi.centroid.lng.toFixed(6)}</value></Data>
        <Data name="crs"><value>${escapeXml(aoi.crsCode)}</value></Data>
        <Data name="creditos"><value>Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)</value></Data>
      </ExtendedData>
${geomXml}
    </Placemark>
  </Document>
</kml>`;
}

/**
 * Serializa la ficha técnica de propiedades geométricas y metadatos del AOI a CSV (UTF-8 BOM).
 */
export function serializeAoiToCsv(aoi: StudyAreaAoi): string {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows: Array<[string, string, string]> = [
    ['Campo', 'Valor', 'Unidad / Detalle'],
    ['Nombre del área de estudio', aoi.name, 'AOI activo'],
    ['Método de delimitación', aoi.methodLabel, aoi.method],
    ['Fuente cartográfica', aoi.sourceName, aoi.sourceUrl ?? ''],
    ['Fecha o versión de la fuente', aoi.sourceVersionOrDate ?? 'No especificada', ''],
    ['Superficie (km²)', aoi.areaKm2.toFixed(4), 'km² (geodésica elipsoidal WGS84)'],
    ['Superficie (hectáreas)', aoi.areaHa.toFixed(2), 'ha (geodésica elipsoidal WGS84)'],
    ['Perímetro', aoi.perimeterKm.toFixed(4), 'km (geodésico Vincenty WGS84)'],
    ['Centroide Latitud', aoi.centroid.lat.toFixed(6), 'Grados decimales WGS84'],
    ['Centroide Longitud', aoi.centroid.lng.toFixed(6), 'Grados decimales WGS84'],
    ['Extensión Sur', aoi.bounds.south.toFixed(6), 'Latitud mínima WGS84'],
    ['Extensión Norte', aoi.bounds.north.toFixed(6), 'Latitud máxima WGS84'],
    ['Extensión Oeste', aoi.bounds.west.toFixed(6), 'Longitud mínima WGS84'],
    ['Extensión Este', aoi.bounds.east.toFixed(6), 'Longitud máxima WGS84'],
    ['Sistema de referencia', aoi.crsCode, aoi.crsLabel],
    ['SRC de origen', aoi.originalCrsLabel ?? 'EPSG:4326', ''],
    ['Número de polígonos', String(aoi.polygonCount), `${aoi.holeCount} huecos · ${aoi.vertexCount} vértices`],
    ['Fecha de generación', aoi.createdAt, 'Hora local del navegador'],
    [
      'Créditos',
      'Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)',
      'Plataforma de análisis territorial',
    ],
  ];

  if (aoi.attributes) {
    for (const [k, v] of Object.entries(aoi.attributes)) {
      if (v !== null && v !== undefined && String(v).trim() !== '') {
        rows.push([`Atributo: ${k}`, String(v), 'Propiedad de origen']);
      }
    }
  }

  return '\uFEFF' + rows.map((r) => r.map(esc).join(',')).join('\n');
}

export function triggerTextDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function slugifyAoiFilename(name: string): string {
  return (
    name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .toLowerCase()
      .slice(0, 64) || 'area_de_estudio'
  );
}
