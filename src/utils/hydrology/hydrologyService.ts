import type { Coordinates } from '../../types';
import type { GeoBounds } from '../../types/terrain';
import type {
  ConaguaBasinMatch,
  ConaguaBasinRecord,
  ConaguaBasinsDataset,
  GlofasDischargeData,
  HydroWaterBodyFeature,
  HydroWaterwayFeature,
  LocalHydroNetworkSummary,
  RiverDischargePoint,
  UserImportedHydroLayer,
  WaterBodyKind,
  WaterwayKind,
} from '../../types/hydrology';
import { getConaguaRhaInfo, getHydrologicRegionInfo } from '../../data/conaguaRegions';
import { calculateBearing, calculateDistanceKm, getCompassDirection } from '../geo';

let cachedBasinsDataset: ConaguaBasinsDataset | null = null;
let pendingDatasetPromise: Promise<ConaguaBasinsDataset> | null = null;

/**
 * Carga diferida del catálogo geoespacial oficial de 757 cuencas CONAGUA (DOF 21 sep 2020)
 * empaquetado estáticamente en public/data/conagua_cuencas_2020.json (100% compatible con GitHub Pages).
 */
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
 * Evalúa si un punto WGS84 cae dentro de un MultiPolygon (respetando anillos interiores/huecos).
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

function computeBasinCentroid(basin: ConaguaBasinRecord): Coordinates {
  const [west, south, east, north] = basin.bbox;
  // Preferir el centroide promedio del anillo exterior más grande; si cae fuera, usar centro de bbox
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

/**
 * Identifica la Región Hidrológica (RH), Región Hidrológico-Administrativa (RHA),
 * Cuenca Hidrológica y Subcuenca/Unidad oficial CONAGUA (DOF 2020) para un punto dado.
 */
export function findConaguaBasinAtPoint(
  coords: Coordinates,
  dataset: ConaguaBasinsDataset
): ConaguaBasinMatch | null {
  let matched: ConaguaBasinRecord | null = null;

  for (const basin of dataset.basins) {
    if (isPointInBasin(coords.lat, coords.lng, basin)) {
      matched = basin;
      break;
    }
  }

  // Tolerancia costera/limítrofe por simplificación geométrica (~0.015° ≈ 1.5 km):
  // solo si cae dentro del bbox expandido y muy cerca del borde de una cuenca
  if (!matched) {
    let bestDistDeg = 0.02;
    for (const basin of dataset.basins) {
      const [west, south, east, north] = basin.bbox;
      if (
        coords.lng < west - 0.02 ||
        coords.lng > east + 0.02 ||
        coords.lat < south - 0.02 ||
        coords.lat > north + 0.02
      ) {
        continue;
      }
      for (const poly of basin.polys) {
        const ring = poly[0];
        if (!ring) continue;
        for (let i = 0; i < ring.length; i += 1) {
          const d = Math.hypot(ring[i][0] - coords.lng, ring[i][1] - coords.lat);
          if (d < bestDistDeg) {
            bestDistDeg = d;
            matched = basin;
          }
        }
      }
    }
  }

  if (!matched) return null;

  const region = getHydrologicRegionInfo(matched.rh);
  const rha = getConaguaRhaInfo(matched.rhaId, matched.rhaNom);
  const [west, south, east, north] = matched.bbox;
  const sameRh = dataset.basins
    .filter((b) => b.rh === matched!.rh)
    .sort((a, b) => a.id - b.id);

  const normNom = (matched.nom || '').trim().toLowerCase();
  const normSub = (matched.subNom || '').trim().toLowerCase();
  const hasDistinctSubbasin = Boolean(
    matched.subNom && (matched.subId !== matched.id || normSub !== normNom)
  );

  return {
    basin: matched,
    region,
    rha,
    bounds: { west, south, east, north },
    centroid: computeBasinCentroid(matched),
    hasDistinctSubbasin,
    sameRhBasinsCount: sameRh.length,
    sameRhBasins: sameRh.map((b) => ({
      id: b.id,
      nom: b.nom,
      clasif: b.clasif,
      volDisp: b.volDisp,
      areaKm2: b.areaKm2,
      centroid: computeBasinCentroid(b),
    })),
    datasetSource: dataset.source,
    datasetDofDate: dataset.dofDate,
  };
}

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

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
  if (w === 'lagoon') return { kind: 'lagoon', label: 'Laguna' };
  if (w === 'pond' || w === 'basin') return { kind: 'pond', label: 'Estanque / Bordo' };
  if (tags.natural === 'wetland') return { kind: 'wetland', label: 'Humedal' };
  return { kind: 'water', label: 'Cuerpo de agua' };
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
 * Calcula área aproximada en hectáreas de un anillo cerrado [lat, lng][] mediante proyección equirectangular local.
 */
export function computeRingAreaHa(ring: [number, number][]): number {
  if (ring.length < 3) return 0;
  let meanLat = 0;
  for (const p of ring) meanLat += p[0];
  meanLat /= ring.length;
  const metersPerDegLat = 111132.954;
  const metersPerDegLng = 111319.491 * Math.cos((meanLat * Math.PI) / 180);

  let area2 = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xj = ring[j][1] * metersPerDegLng;
    const yj = ring[j][0] * metersPerDegLat;
    const xi = ring[i][1] * metersPerDegLng;
    const yi = ring[i][0] * metersPerDegLat;
    area2 += xj * yi - xi * yj;
  }
  const areaM2 = Math.abs(area2) / 2;
  return areaM2 / 10000;
}

interface OverpassGeomNode {
  lat: number;
  lon: number;
}

interface OverpassElement {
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

export function parseOverpassHydroResponse(
  elements: OverpassElement[],
  origin: Coordinates,
  radiusKm: number,
  endpointUsed: string
): LocalHydroNetworkSummary {
  const waterways: HydroWaterwayFeature[] = [];
  const waterBodies: HydroWaterBodyFeature[] = [];

  for (const el of elements) {
    const tags = el.tags || {};

    // 1. Corrientes y cauces (red hidrográfica)
    if (
      el.type === 'way' &&
      tags.waterway &&
      ['river', 'stream', 'canal', 'drain'].includes(tags.waterway) &&
      Array.isArray(el.geometry) &&
      el.geometry.length >= 2
    ) {
      const geom: [number, number][] = el.geometry.map((g) => [g.lat, g.lon]);
      const lengthKm = computePolylineLengthKm(geom);

      // Encontrar el vértice más cercano al punto de estudio
      let minDist = Infinity;
      let nearestPt: [number, number] = geom[0];
      for (const pt of geom) {
        const d = calculateDistanceKm(origin.lat, origin.lng, pt[0], pt[1]);
        if (d < minDist) {
          minDist = d;
          nearestPt = pt;
        }
      }

      const bearingDeg = calculateBearing(origin.lat, origin.lng, nearestPt[0], nearestPt[1]);
      const { kind, label } = classifyWaterway(tags.waterway);
      const rawName = (tags.name || tags['name:es'] || '').trim();

      let intermittent: 'perennial' | 'intermittent' | 'unknown' = 'unknown';
      if (tags.intermittent === 'yes' || tags.seasonal === 'yes') {
        intermittent = 'intermittent';
      } else if (tags.intermittent === 'no') {
        intermittent = 'perennial';
      }

      waterways.push({
        id: `way-${el.id}`,
        name: rawName || `${label} sin nombre (OSM #${el.id})`,
        hasOfficialName: Boolean(rawName),
        kind,
        kindLabel: label,
        intermittent,
        lengthKm: Number(lengthKm.toFixed(2)),
        distanceKm: Number(minDist.toFixed(2)),
        bearingDeg: Number(bearingDeg.toFixed(1)),
        bearingCompass: getCompassDirection(bearingDeg),
        geometry: geom,
        source: 'OpenStreetMap (Overpass API)',
      });
      continue;
    }

    // 2. Cuerpos de agua, embalses y presas
    const isWaterBody =
      tags.natural === 'water' ||
      tags.waterway === 'dam' ||
      tags.landuse === 'reservoir' ||
      tags.natural === 'wetland' ||
      Boolean(tags.water);

    if (!isWaterBody) continue;

    // Ignorar polígonos de "water=river" si no tienen nombre para no duplicar ríos ya listados en waterways
    if (tags.water === 'river' && !tags.name) continue;

    const { kind, label } = classifyWaterBody(tags);
    const rawName = (tags.name || tags['name:es'] || '').trim();
    const rings: [number, number][][] = [];
    let centerLat: number | null = el.center?.lat ?? el.lat ?? null;
    let centerLng: number | null = el.center?.lon ?? el.lon ?? null;

    if (el.type === 'way' && Array.isArray(el.geometry) && el.geometry.length >= 3) {
      const ring: [number, number][] = el.geometry.map((g) => [g.lat, g.lon]);
      rings.push(ring);
      if (centerLat === null || centerLng === null) {
        centerLat = ring.reduce((acc, p) => acc + p[0], 0) / ring.length;
        centerLng = ring.reduce((acc, p) => acc + p[1], 0) / ring.length;
      }
    } else if (el.type === 'relation' && Array.isArray(el.members)) {
      for (const m of el.members) {
        if (m.role === 'outer' && Array.isArray(m.geometry) && m.geometry.length >= 3) {
          rings.push(m.geometry.map((g) => [g.lat, g.lon]));
        }
      }
      if ((centerLat === null || centerLng === null) && rings.length > 0) {
        const first = rings[0];
        centerLat = first.reduce((acc, p) => acc + p[0], 0) / first.length;
        centerLng = first.reduce((acc, p) => acc + p[1], 0) / first.length;
      }
    }

    if (centerLat === null || centerLng === null) continue;

    let areaHa: number | null = null;
    if (rings.length > 0) {
      const totalHa = rings.reduce((acc, r) => acc + computeRingAreaHa(r), 0);
      if (totalHa > 0.01) {
        areaHa = Number(totalHa.toFixed(2));
      }
    }

    // Filtrar charcos urbanos diminutos sin nombre (< 0.15 ha) para mantener relevancia hidrológica
    if (!rawName && kind !== 'dam' && kind !== 'reservoir' && areaHa !== null && areaHa < 0.15) {
      continue;
    }

    const distanceKm = calculateDistanceKm(origin.lat, origin.lng, centerLat, centerLng);
    const bearingDeg = calculateBearing(origin.lat, origin.lng, centerLat, centerLng);

    waterBodies.push({
      id: `${el.type}-${el.id}`,
      name: rawName || `${label} sin nombre (OSM #${el.id})`,
      hasOfficialName: Boolean(rawName),
      kind,
      kindLabel: label,
      areaHa,
      distanceKm: Number(distanceKm.toFixed(2)),
      bearingDeg: Number(bearingDeg.toFixed(1)),
      bearingCompass: getCompassDirection(bearingDeg),
      center: { lat: centerLat, lng: centerLng },
      rings,
      source: 'OpenStreetMap (Overpass API)',
    });
  }

  // Ordenar: primero elementos con nombre y más cercanos; priorizar ríos y presas
  waterways.sort((a, b) => {
    if (a.hasOfficialName !== b.hasOfficialName) return a.hasOfficialName ? -1 : 1;
    if (a.kind === 'river' && b.kind !== 'river') return -1;
    if (b.kind === 'river' && a.kind !== 'river') return 1;
    return a.distanceKm - b.distanceKm;
  });

  waterBodies.sort((a, b) => {
    if (a.hasOfficialName !== b.hasOfficialName) return a.hasOfficialName ? -1 : 1;
    return a.distanceKm - b.distanceKm;
  });

  const totalWaterwayLengthKm = Number(
    waterways.reduce((acc, w) => acc + w.lengthKm, 0).toFixed(2)
  );
  const searchAreaKm2 = Number((Math.PI * radiusKm * radiusKm).toFixed(2));
  const estimatedDrainageDensityKmPerKm2 =
    searchAreaKm2 > 0 ? Number((totalWaterwayLengthKm / searchAreaKm2).toFixed(3)) : 0;

  const nearestWaterway =
    waterways.length > 0
      ? [...waterways].sort((a, b) => a.distanceKm - b.distanceKm)[0]
      : null;
  const nearestWaterBody =
    waterBodies.length > 0
      ? [...waterBodies].sort((a, b) => a.distanceKm - b.distanceKm)[0]
      : null;

  return {
    radiusKm,
    searchAreaKm2,
    waterways: waterways.slice(0, 140),
    waterBodies: waterBodies.slice(0, 80),
    totalWaterwayLengthKm,
    riverCount: waterways.filter((w) => w.kind === 'river').length,
    streamCount: waterways.filter((w) => w.kind === 'stream').length,
    canalCount: waterways.filter((w) => w.kind === 'canal' || w.kind === 'drain').length,
    waterBodyCount: waterBodies.length,
    damOrReservoirCount: waterBodies.filter((wb) => wb.kind === 'dam' || wb.kind === 'reservoir')
      .length,
    estimatedDrainageDensityKmPerKm2,
    nearestWaterway,
    nearestWaterBody,
    endpointUsed,
    queriedAt: new Date().toLocaleString('es-MX', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }),
  };
}

/**
 * Consulta en vivo la red hidrográfica (ríos, arroyos, canales) y cuerpos de agua / presas
 * alrededor de las coordenadas seleccionadas mediante OpenStreetMap Overpass API (CORS *).
 */
export async function fetchLocalHydroNetwork(
  coords: Coordinates,
  radiusKm: number,
  signal?: AbortSignal
): Promise<LocalHydroNetworkSummary> {
  const radiusM = Math.round(Math.max(1000, Math.min(20000, radiusKm * 1000)));
  const lat = coords.lat.toFixed(6);
  const lng = coords.lng.toFixed(6);

  const query = `[out:json][timeout:18];
(
  way["waterway"~"^(river|stream|canal|drain)$"](around:${radiusM},${lat},${lng});
  way["natural"="water"](around:${radiusM},${lat},${lng});
  way["waterway"="dam"](around:${radiusM},${lat},${lng});
  node["waterway"="dam"](around:${radiusM},${lat},${lng});
  relation["natural"="water"](around:${radiusM},${lat},${lng});
);
out center geom 240;`;

  let lastError: unknown = null;

  for (const endpoint of OVERPASS_ENDPOINTS) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 18000);
    const onExternalAbort = () => controller.abort();
    signal?.addEventListener('abort', onExternalAbort);

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      window.clearTimeout(timer);
      signal?.removeEventListener('abort', onExternalAbort);

      if (!res.ok) {
        throw new Error(`Overpass respondió HTTP ${res.status}`);
      }
      const json = (await res.json()) as { elements?: OverpassElement[] };
      return parseOverpassHydroResponse(json.elements || [], coords, radiusKm, endpoint);
    } catch (err) {
      window.clearTimeout(timer);
      signal?.removeEventListener('abort', onExternalAbort);
      if (signal?.aborted) throw err;
      lastError = err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('No fue posible consultar la red hidrográfica en Overpass API.');
}

/**
 * Consulta caudal fluvial diario modelado (Copernicus EMS GloFAS v4, resolución ~5 km)
 * vía Open-Meteo Flood API (abierta, sin clave API y con CORS *).
 */
export async function fetchGlofasRiverDischarge(
  coords: Coordinates,
  signal?: AbortSignal
): Promise<GlofasDischargeData> {
  const url = `https://flood-api.open-meteo.com/v1/flood?latitude=${coords.lat.toFixed(5)}&longitude=${coords.lng.toFixed(5)}&daily=river_discharge,river_discharge_mean,river_discharge_max&past_days=30&forecast_days=7`;

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 10000);
  const onExternalAbort = () => controller.abort();
  signal?.addEventListener('abort', onExternalAbort);

  try {
    const res = await fetch(url, { signal: controller.signal });
    window.clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);

    if (!res.ok) {
      throw new Error(`Open-Meteo Flood API respondió HTTP ${res.status}`);
    }

    const data = (await res.json()) as {
      latitude?: number;
      longitude?: number;
      daily?: {
        time?: string[];
        river_discharge?: Array<number | null>;
        river_discharge_mean?: Array<number | null>;
        river_discharge_max?: Array<number | null>;
      };
    };

    const times = data.daily?.time || [];
    const dis = data.daily?.river_discharge || [];
    const means = data.daily?.river_discharge_mean || [];
    const maxs = data.daily?.river_discharge_max || [];

    const todayIso = new Date().toISOString().slice(0, 10);
    const series: RiverDischargePoint[] = times.map((date, idx) => ({
      date,
      dischargeM3s: typeof dis[idx] === 'number' && Number.isFinite(dis[idx]) ? dis[idx] : null,
      meanM3s: typeof means[idx] === 'number' && Number.isFinite(means[idx]) ? means[idx] : null,
      maxM3s: typeof maxs[idx] === 'number' && Number.isFinite(maxs[idx]) ? maxs[idx] : null,
      isForecast: date > todayIso,
    }));

    const pastValues = series
      .filter((p) => !p.isForecast && p.dischargeM3s !== null)
      .map((p) => p.dischargeM3s as number);

    const latestDischargeM3s =
      pastValues.length > 0 ? Number(pastValues[pastValues.length - 1].toFixed(2)) : null;
    const mean30dM3s =
      pastValues.length > 0
        ? Number((pastValues.reduce((a, b) => a + b, 0) / pastValues.length).toFixed(2))
        : null;
    const max30dM3s =
      pastValues.length > 0 ? Number(Math.max(...pastValues).toFixed(2)) : null;

    return {
      status: 'success',
      gridLatitude: typeof data.latitude === 'number' ? data.latitude : null,
      gridLongitude: typeof data.longitude === 'number' ? data.longitude : null,
      latestDischargeM3s,
      mean30dM3s,
      max30dM3s,
      series,
      sourceLabel: 'Copernicus EMS GloFAS v4 (vía Open-Meteo Flood API, malla ~0.05° / ~5 km)',
      disclaimer:
        'Estimación hidrológica modelada sobre malla satelital (~5 km). No sustituye mediciones hidrométricas directas de estaciones CONAGUA (BANDAS).',
    };
  } catch (err) {
    window.clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
    if (signal?.aborted) {
      throw err;
    }
    return {
      status: 'error',
      gridLatitude: null,
      gridLongitude: null,
      latestDischargeM3s: null,
      mean30dM3s: null,
      max30dM3s: null,
      series: [],
      sourceLabel: 'Copernicus EMS GloFAS v4 (vía Open-Meteo Flood API)',
      disclaimer:
        'Estimación hidrológica modelada sobre malla satelital (~5 km). No sustituye mediciones hidrométricas directas de estaciones CONAGUA.',
      errorMessage:
        err instanceof Error ? err.message : 'No se pudo consultar el caudal modelado GloFAS.',
    };
  }
}

/**
 * Parsea un archivo vectorial local GeoJSON o KML importado por el usuario
 * (p. ej. subcuencas SIATL 1:50,000, acuíferos o presas descargados de CONAGUA/INEGI).
 */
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
          features.push({
            type: 'Feature',
            properties: { name, description: desc },
            geometry: { type: 'Polygon', coordinates: [outer] },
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

/**
 * Construye un GeoJSON completo con la cuenca CONAGUA, red hidrográfica y cuerpos de agua locales.
 */
export function buildHydrologyGeoJson(
  coords: Coordinates,
  basinMatch: ConaguaBasinMatch | null,
  network: LocalHydroNetworkSummary | null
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
        layer: 'cuenca_conagua_2020',
        id_cuenca: basinMatch.basin.id,
        nom_cuenca: basinMatch.basin.nom,
        rh_codigo: basinMatch.region.code,
        rh_nombre: basinMatch.region.name,
        vertiente: basinMatch.region.vertiente,
        rha_romano: basinMatch.rha.roman,
        rha_nombre: basinMatch.rha.name,
        id_subcue: basinMatch.basin.subId,
        nomsubcu: basinMatch.basin.subNom,
        clasif_disponibilidad: basinMatch.basin.clasif,
        vol_disp_hm3_ano: basinMatch.basin.volDisp,
        area_km2: basinMatch.basin.areaKm2,
        fecha_dof: basinMatch.basin.fechaDof,
        fuente: basinMatch.datasetSource,
      },
      geometry: {
        type: 'MultiPolygon',
        coordinates: basinMatch.basin.polys,
      },
    });
  }

  if (network) {
    for (const w of network.waterways) {
      features.push({
        type: 'Feature',
        properties: {
          layer: 'red_hidrografica_osm',
          id: w.id,
          nombre: w.name,
          tipo: w.kindLabel,
          regimen: w.intermittent,
          longitud_km: w.lengthKm,
          distancia_km: w.distanceKm,
          rumbo: w.bearingCompass,
          fuente: w.source,
        },
        geometry: {
          type: 'LineString',
          coordinates: w.geometry.map(([lat, lng]) => [lng, lat]),
        },
      });
    }

    for (const wb of network.waterBodies) {
      if (wb.rings.length > 0) {
        features.push({
          type: 'Feature',
          properties: {
            layer: 'cuerpo_agua_osm',
            id: wb.id,
            nombre: wb.name,
            tipo: wb.kindLabel,
            superficie_ha: wb.areaHa,
            distancia_km: wb.distanceKm,
            rumbo: wb.bearingCompass,
            fuente: wb.source,
          },
          geometry: {
            type: 'Polygon',
            coordinates: wb.rings.map((ring) => ring.map(([lat, lng]) => [lng, lat])),
          },
        });
      } else {
        features.push({
          type: 'Feature',
          properties: {
            layer: 'cuerpo_agua_osm',
            id: wb.id,
            nombre: wb.name,
            tipo: wb.kindLabel,
            superficie_ha: wb.areaHa,
            distancia_km: wb.distanceKm,
            rumbo: wb.bearingCompass,
            fuente: wb.source,
          },
          geometry: {
            type: 'Point',
            coordinates: [wb.center.lng, wb.center.lat],
          },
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
  network: LocalHydroNetworkSummary | null
): void {
  const fc = buildHydrologyGeoJson(coords, basinMatch, network);
  const safeName = (localityName || 'sitio').toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const blob = new Blob([JSON.stringify(fc, null, 2)], { type: 'application/geo+json;charset=utf-8' });
  triggerDownload(blob, `hidrologia_${safeName}.geojson`);
}

export function exportHydrologyCsv(
  coords: Coordinates,
  localityName: string,
  basinMatch: ConaguaBasinMatch | null,
  network: LocalHydroNetworkSummary | null,
  discharge: GlofasDischargeData
): void {
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows: string[] = [];

  rows.push(['Seccion', 'Parametro', 'Valor', 'Unidad_o_Fuente'].map(esc).join(','));
  rows.push(['Sitio', 'Localidad', localityName, 'GEOINTEGRAL'].map(esc).join(','));
  rows.push(['Sitio', 'Latitud', coords.lat.toFixed(6), 'WGS84'].map(esc).join(','));
  rows.push(['Sitio', 'Longitud', coords.lng.toFixed(6), 'WGS84'].map(esc).join(','));

  if (basinMatch) {
    rows.push(['CONAGUA', 'Region Hidrologica', `${basinMatch.region.code} - ${basinMatch.region.name}`, basinMatch.region.vertiente].map(esc).join(','));
    rows.push(['CONAGUA', 'Region Hidrologico-Administrativa (RHA)', `${basinMatch.rha.roman} - ${basinMatch.rha.name}`, 'CONAGUA'].map(esc).join(','));
    rows.push(['CONAGUA', 'Cuenca Hidrologica', `[${basinMatch.basin.id}] ${basinMatch.basin.nom}`, basinMatch.datasetSource].map(esc).join(','));
    rows.push(['CONAGUA', 'Subcuenca / Unidad DOF', `[${basinMatch.basin.subId}] ${basinMatch.basin.subNom}`, basinMatch.basin.fechaDof].map(esc).join(','));
    rows.push(['CONAGUA', 'Clasificacion Disponibilidad Superficial', basinMatch.basin.clasif, `DOF ${basinMatch.basin.fechaDof}`].map(esc).join(','));
    rows.push(['CONAGUA', 'Volumen Disponible Medio Anual', basinMatch.basin.volDisp ?? 'N/D', 'hm3/ano'].map(esc).join(','));
    rows.push(['CONAGUA', 'Superficie Oficial Cuenca', basinMatch.basin.areaKm2 ?? 'N/D', 'km2'].map(esc).join(','));
  } else {
    rows.push(['CONAGUA', 'Cobertura', 'Fuera de poligonos de cuencas CONAGUA (Mexico)', 'CONAGUA DOF 2020'].map(esc).join(','));
  }

  if (network) {
    rows.push(['Red Local', 'Radio de busqueda', network.radiusKm, 'km (OSM Overpass)'].map(esc).join(','));
    rows.push(['Red Local', 'Corrientes detectadas', network.waterways.length, 'tramos'].map(esc).join(','));
    rows.push(['Red Local', 'Longitud total cauces OSM', network.totalWaterwayLengthKm, 'km'].map(esc).join(','));
    rows.push(['Red Local', 'Densidad de drenaje estimada (OSM)', network.estimatedDrainageDensityKmPerKm2, 'km/km2'].map(esc).join(','));
    rows.push(['Red Local', 'Cuerpos de agua / presas detectados', network.waterBodyCount, 'elementos'].map(esc).join(','));
  }

  if (discharge.status === 'success') {
    rows.push(['Caudal Modelado', 'Ultimo caudal diario (GloFAS v4)', discharge.latestDischargeM3s ?? 'N/D', 'm3/s (modelado ~5km)'].map(esc).join(','));
    rows.push(['Caudal Modelado', 'Caudal medio ultimos 30 dias', discharge.mean30dM3s ?? 'N/D', 'm3/s'].map(esc).join(','));
    rows.push(['Caudal Modelado', 'Caudal maximo ultimos 30 dias', discharge.max30dM3s ?? 'N/D', 'm3/s'].map(esc).join(','));
  }

  if (network && network.waterways.length > 0) {
    rows.push('');
    rows.push(['Red Hidrografica Local (OSM)', 'Tipo', 'Regimen', 'Longitud_km', 'Distancia_km', 'Rumbo'].map(esc).join(','));
    for (const w of network.waterways) {
      rows.push([w.name, w.kindLabel, w.intermittent, w.lengthKm, w.distanceKm, w.bearingCompass].map(esc).join(','));
    }
  }

  if (network && network.waterBodies.length > 0) {
    rows.push('');
    rows.push(['Cuerpos de Agua y Presas (OSM)', 'Tipo', 'Area_ha', 'Distancia_km', 'Rumbo', 'Lat_Lng'].map(esc).join(','));
    for (const wb of network.waterBodies) {
      rows.push([
        wb.name,
        wb.kindLabel,
        wb.areaHa ?? 'N/D',
        wb.distanceKm,
        wb.bearingCompass,
        `${wb.center.lat.toFixed(5)}, ${wb.center.lng.toFixed(5)}`,
      ].map(esc).join(','));
    }
  }

  const safeName = (localityName || 'sitio').toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const bom = '\uFEFF';
  const blob = new Blob([bom + rows.join('\n')], { type: 'text/csv;charset=utf-8' });
  triggerDownload(blob, `hidrologia_${safeName}.csv`);
}
