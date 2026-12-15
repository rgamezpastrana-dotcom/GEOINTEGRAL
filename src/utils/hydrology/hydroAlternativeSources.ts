import type { Coordinates } from '../../types';
import type { GeoBounds } from '../../types/terrain';
import type {
  HydroBasinAltMatch,
  HydroCategoryStatus,
  HydroConcreteSourceId,
  HydroPolygonPart,
  HydroStaticManifestEntry,
  HydroStaticRegionFile,
  HydroWaterBodyFeature,
  HydroWaterwayFeature,
  UserImportedHydroLayer,
  WaterBodyGeometryKind,
  WaterBodyKind,
  WaterwayKind,
} from '../../types/hydrology';
import { calculateBearing, calculateDistanceKm, getCompassDirection } from '../geo';
import {
  bboxesIntersect,
  buildSearchCircleBbox,
  clipPolylineToCircle,
  computePolygonPartAreaHa,
  distanceToWaterBodyPerimeterKm,
  isPointInRing,
  pointToPolylineDistanceKm,
} from './hydroGeometry';
import { HYDRO_SOURCE_CATALOG } from './hydroSourcesRegistry';

// ============================================================================
// Lectura de archivos locales y remotos (FlatGeobuf .fgb con índice espacial,
// GeoJSON y KML preservando anillos interiores) sin depender de Overpass
// ============================================================================

export function computeFeatureCollectionBounds(
  features: GeoJSON.Feature[]
): { bounds: GeoBounds | null; hasLines: boolean; hasPolygons: boolean; hasPoints: boolean } {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  let hasLines = false;
  let hasPolygons = false;
  let hasPoints = false;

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

  for (const f of features) {
    if (!f.geometry) continue;
    const t = f.geometry.type;
    if (t === 'LineString' || t === 'MultiLineString') hasLines = true;
    else if (t === 'Polygon' || t === 'MultiPolygon') hasPolygons = true;
    else if (t === 'Point' || t === 'MultiPoint') hasPoints = true;
    if ('coordinates' in f.geometry) {
      visitCoords(f.geometry.coordinates);
    }
  }

  const valid =
    Number.isFinite(west) && Number.isFinite(south) && Number.isFinite(east) && Number.isFinite(north);

  return {
    bounds: valid ? { west, south, east, north } : null,
    hasLines,
    hasPolygons,
    hasPoints,
  };
}

/**
 * Lee un buffer o URL FlatGeobuf (.fgb) usando índice espacial R-Tree cuando se pasa `bbox`.
 * Si el archivo `.fgb` fue serializado sin índice espacial, realiza lectura secuencial
 * y filtra por intersección de envolvente (`bbox`) sin fallar.
 */
export async function readFlatGeobufFeatures(
  input: Uint8Array | string,
  bbox?: GeoBounds,
  signal?: AbortSignal
): Promise<GeoJSON.Feature[]> {
  const { deserialize: deserializeFgbGeoJson } = await import('flatgeobuf/geojson');
  const options = {
    ...(bbox
      ? {
          rect: {
            minX: bbox.west,
            minY: bbox.south,
            maxX: bbox.east,
            maxY: bbox.north,
          },
        }
      : {}),
    ...(signal ? { signal } : {}),
  };

  try {
    const features: GeoJSON.Feature[] = [];
    const iterator = deserializeFgbGeoJson(input, options);
    for await (const feat of iterator) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      features.push(feat as unknown as GeoJSON.Feature);
    }
    return features;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (bbox && /no index|filtered by bbox/i.test(msg)) {
      const features: GeoJSON.Feature[] = [];
      const fallbackIter = deserializeFgbGeoJson(input, signal ? { signal } : undefined);
      for await (const feat of fallbackIter) {
        if (signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        const geoFeat = feat as unknown as GeoJSON.Feature;
        const { bounds } = computeFeatureCollectionBounds([geoFeat]);
        if (!bounds || bboxesIntersect(bounds, bbox)) {
          features.push(geoFeat);
        }
      }
      return features;
    }
    throw err;
  }
}

/**
 * Parsea un archivo vectorial local (.fgb FlatGeobuf, .geojson, .json o .kml) en el navegador.
 * Conserva `rawFgbBytes` cuando es FlatGeobuf para aprovechar el índice espacial en cada radio.
 */
export async function parseHydroVectorFile(
  file: File,
  targetSource: HydroConcreteSourceId = 'user_vectors'
): Promise<UserImportedHydroLayer> {
  const lower = file.name.toLowerCase();
  const loadedAt = new Date().toLocaleString('es-MX', {
    dateStyle: 'medium',
    timeStyle: 'medium',
  });

  if (lower.endsWith('.fgb')) {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    if (bytes.byteLength < 8) {
      throw new Error('El archivo FlatGeobuf (.fgb) está vacío o corrupto.');
    }
    const features = await readFlatGeobufFeatures(bytes);
    if (features.length === 0) {
      throw new Error('El archivo FlatGeobuf (.fgb) no contiene geometrías legibles.');
    }
    const { bounds, hasLines, hasPolygons, hasPoints } = computeFeatureCollectionBounds(features);
    if (!bounds) {
      throw new Error('No se encontraron coordenadas geográficas válidas (WGS84) en el archivo .fgb.');
    }
    return {
      fileName: file.name,
      format: 'fgb',
      featureCount: features.length,
      geojson: { type: 'FeatureCollection', features },
      bounds,
      targetSource,
      rawFgbBytes: bytes,
      loadedAt,
      hasLineFeatures: hasLines,
      hasPolygonFeatures: hasPolygons,
      hasPointFeatures: hasPoints,
    };
  }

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
      throw new Error('Formato vectorial no reconocido. Se esperaba FlatGeobuf (.fgb), GeoJSON o KML.');
    }
  }

  const { bounds, hasLines, hasPolygons, hasPoints } = computeFeatureCollectionBounds(
    collection.features
  );
  if (!bounds) {
    throw new Error('No se encontraron coordenadas geográficas válidas dentro del archivo.');
  }

  return {
    fileName: file.name,
    format,
    featureCount: collection.features.length,
    geojson: collection,
    bounds,
    targetSource,
    loadedAt,
    hasLineFeatures: hasLines,
    hasPolygonFeatures: hasPolygons,
    hasPointFeatures: hasPoints,
  };
}

// ============================================================================
// Clasificación de atributos de HydroRIVERS, HydroLAKES, HydroBASINS, INEGI y OSM
// ============================================================================

function getPropString(props: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const val = props[key];
    if (typeof val === 'string' && val.trim().length > 0) return val.trim();
    if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  }
  // Búsqueda insensible a mayúsculas
  const lowerMap = new Map<string, unknown>();
  for (const [k, v] of Object.entries(props)) {
    lowerMap.set(k.toLowerCase(), v);
  }
  for (const key of keys) {
    const val = lowerMap.get(key.toLowerCase());
    if (typeof val === 'string' && val.trim().length > 0) return val.trim();
    if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  }
  return '';
}

function getPropNumber(props: Record<string, unknown>, keys: string[]): number | null {
  const lowerMap = new Map<string, unknown>();
  for (const [k, v] of Object.entries(props)) {
    lowerMap.set(k.toLowerCase(), v);
  }
  for (const key of keys) {
    const val = props[key] ?? lowerMap.get(key.toLowerCase());
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (typeof val === 'string' && val.trim() !== '') {
      const n = Number(val);
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

function classifyVectorWaterway(
  props: Record<string, unknown>,
  sourceId: HydroConcreteSourceId
): { kind: WaterwayKind; label: string; intermittent: 'perennial' | 'intermittent' | 'unknown' } {
  const rawType = getPropString(props, [
    'waterway',
    'TIPO',
    'tipo',
    'CLASE',
    'clase',
    'ENTIDAD',
    'FC',
    'kind',
    'type',
    'class',
    'fclass',
  ]).toLowerCase();

  const rawCond = getPropString(props, [
    'CONDICION',
    'condicion',
    'REGIMEN',
    'regimen',
    'intermittent',
    'seasonal',
  ]).toLowerCase();

  let intermittent: 'perennial' | 'intermittent' | 'unknown' = 'unknown';
  if (
    rawCond === 'yes' ||
    rawCond.includes('intermit') ||
    rawCond.includes('efim') ||
    rawCond.includes('estacional')
  ) {
    intermittent = 'intermittent';
  } else if (rawCond === 'no' || rawCond.includes('peren') || rawCond.includes('perman')) {
    intermittent = 'perennial';
  }

  if (sourceId === 'hydrorivers') {
    const ord = getPropNumber(props, ['ORD_STRA', 'ord_stra', 'ORD_FLOW']);
    if (ord !== null && ord >= 4) {
      return { kind: 'river', label: `Río principal (Strahler ${ord})`, intermittent };
    }
    return {
      kind: ord !== null && ord <= 2 ? 'stream' : 'river',
      label: ord !== null ? `Cauce HydroRIVERS (Strahler ${ord})` : 'Cauce HydroRIVERS',
      intermittent,
    };
  }

  if (rawType.includes('canal') || rawType.includes('acueducto')) {
    return { kind: 'canal', label: 'Canal', intermittent };
  }
  if (rawType.includes('dren') || rawType.includes('drain')) {
    return { kind: 'drain', label: 'Dren', intermittent };
  }
  if (rawType.includes('zanja') || rawType.includes('ditch')) {
    return { kind: 'ditch', label: 'Zanja', intermittent };
  }
  if (rawType.includes('arroyo') || rawType.includes('stream') || rawType.includes('quebrada')) {
    return { kind: 'stream', label: 'Arroyo / Corriente', intermittent };
  }
  if (rawType.includes('rio') || rawType.includes('río') || rawType.includes('river') || rawType.includes('corriente')) {
    return { kind: 'river', label: 'Río / Corriente', intermittent };
  }
  return { kind: 'stream', label: 'Corriente / Cauce', intermittent };
}

function classifyVectorWaterBody(
  props: Record<string, unknown>,
  sourceId: HydroConcreteSourceId
): { kind: WaterBodyKind; label: string } {
  if (sourceId === 'hydrolakes') {
    const lakeType = getPropNumber(props, ['Lake_type', 'lake_type']);
    if (lakeType === 2) return { kind: 'reservoir', label: 'Embalse / Presa (HydroLAKES)' };
    if (lakeType === 3) return { kind: 'lake', label: 'Lago regulado (HydroLAKES)' };
    return { kind: 'lake', label: 'Lago / Cuerpo ≥10 ha (HydroLAKES)' };
  }

  const rawType = getPropString(props, [
    'water',
    'natural',
    'waterway',
    'landuse',
    'TIPO',
    'tipo',
    'CLASE',
    'ENTIDAD',
    'fclass',
    'kind',
    'type',
  ]).toLowerCase();

  if (rawType.includes('dam') || rawType.includes('cortina')) {
    return { kind: 'dam', label: 'Presa / Cortina' };
  }
  if (rawType.includes('reservoir') || rawType.includes('presa') || rawType.includes('embalse')) {
    return { kind: 'reservoir', label: 'Presa / Embalse' };
  }
  if (rawType.includes('wetland') || rawType.includes('humedal') || rawType.includes('pantano') || rawType.includes('cienega') || rawType.includes('ciénega') || rawType.includes('manglar')) {
    return { kind: 'wetland', label: 'Humedal' };
  }
  if (rawType.includes('lagoon') || rawType.includes('laguna') || rawType.includes('estero')) {
    return { kind: 'lagoon', label: 'Laguna' };
  }
  if (rawType.includes('lake') || rawType.includes('lago')) {
    return { kind: 'lake', label: 'Lago' };
  }
  if (rawType.includes('pond') || rawType.includes('bordo') || rawType.includes('estanque') || rawType.includes('jaguey') || rawType.includes('jagüey')) {
    return { kind: 'pond', label: 'Estanque / Bordo' };
  }
  return { kind: 'water', label: 'Cuerpo de agua' };
}

function isLikelyBasinFeature(
  props: Record<string, unknown>,
  sourceId: HydroConcreteSourceId
): boolean {
  if (sourceId === 'hydrobasins') return true;
  const keys = Object.keys(props).map((k) => k.toLowerCase());
  return (
    keys.includes('hybas_id') ||
    keys.includes('pfaf_id') ||
    keys.includes('id_cuenca') ||
    keys.includes('nom_cuenca') ||
    keys.includes('cve_subc')
  );
}

// ============================================================================
// Procesamiento analítico en navegador de GeoJSON / FlatGeobuf / KML
// (recorte exacto al círculo, distancias punto-segmento y resta de islas)
// ============================================================================

export interface VectorProcessingResult {
  sourceId: HydroConcreteSourceId;
  sourceLabel: string;
  outOfCoverage: boolean;
  rawFeaturesEvaluated: number;
  waterways: HydroWaterwayFeature[];
  waterBodies: HydroWaterBodyFeature[];
  basinMatch: HydroBasinAltMatch | null;
}

export function processVectorFeaturesForHydro(
  features: GeoJSON.Feature[],
  origin: Coordinates,
  radiusKm: number,
  sourceId: HydroConcreteSourceId,
  sourceLabel: string,
  datasetBounds?: GeoBounds | null
): VectorProcessingResult {
  const searchBbox = buildSearchCircleBbox(origin, radiusKm, 1.02);

  // Verificar cobertura espacial si conocemos la extensión del dataset
  if (datasetBounds && !bboxesIntersect(datasetBounds, searchBbox)) {
    return {
      sourceId,
      sourceLabel,
      outOfCoverage: true,
      rawFeaturesEvaluated: 0,
      waterways: [],
      waterBodies: [],
      basinMatch: null,
    };
  }

  const waterways: HydroWaterwayFeature[] = [];
  const waterBodies: HydroWaterBodyFeature[] = [];
  let basinMatch: HydroBasinAltMatch | null = null;

  let seq = 0;

  for (const feat of features) {
    if (!feat?.geometry) continue;
    seq += 1;
    const props = (feat.properties || {}) as Record<string, unknown>;
    const geom = feat.geometry;

    // A) Geometrías lineales -> Red hidrográfica (excepto cortinas de presa marcadas explícitamente)
    if (geom.type === 'LineString' || geom.type === 'MultiLineString') {
      const linesRaw: number[][][] =
        geom.type === 'LineString' ? [geom.coordinates] : geom.coordinates;
      const rawTypeLower = getPropString(props, ['waterway', 'TIPO', 'tipo']).toLowerCase();
      const isDamLine = rawTypeLower === 'dam' || rawTypeLower.includes('cortina');

      if (isDamLine && sourceId !== 'hydrorivers') {
        const pts: [number, number][] = (linesRaw[0] || [])
          .filter((c) => Number.isFinite(c[0]) && Number.isFinite(c[1]))
          .map((c) => [c[1], c[0]]);
        if (pts.length >= 2) {
          const distRes = pointToPolylineDistanceKm(origin, pts);
          if (Number.isFinite(distRes.distanceKm) && distRes.distanceKm <= radiusKm) {
            const mid = pts[Math.floor(pts.length / 2)];
            const distCenter = Number(
              calculateDistanceKm(origin.lat, origin.lng, mid[0], mid[1]).toFixed(3)
            );
            const bearingDeg =
              distRes.distanceKm === 0
                ? 0
                : calculateBearing(origin.lat, origin.lng, distRes.nearestLatLng[0], distRes.nearestLatLng[1]);
            const rawName = getPropString(props, ['name', 'NOMBRE', 'nombre', 'NOM_PRESA']);
            waterBodies.push({
              id: `${sourceId}-dam-${seq}`,
              name: rawName || `Presa / Cortina (${sourceLabel} #${seq})`,
              hasOfficialName: Boolean(rawName),
              kind: 'dam',
              kindLabel: 'Presa / Cortina',
              geometryKind: 'LineString',
              areaHa: null,
              grossAreaHa: null,
              holesAreaHa: 0,
              islandCount: 0,
              distanceToPerimeterKm: distRes.distanceKm === 0 ? 0 : Number(distRes.distanceKm.toFixed(3)),
              distanceToCenterKm: distCenter,
              distanceKm: distRes.distanceKm === 0 ? 0 : Number(distRes.distanceKm.toFixed(3)),
              bearingDeg: Number(bearingDeg.toFixed(1)),
              bearingCompass:
                distRes.distanceKm === 0 ? 'Cruza sitio' : getCompassDirection(bearingDeg),
              center: { lat: mid[0], lng: mid[1] },
              polygons: [],
              lineGeometry: pts,
              rings: [],
              source: sourceLabel,
              sourceId,
            });
          }
        }
        continue;
      }

      if (sourceId === 'hydrolakes' || sourceId === 'hydrobasins') continue;

      const { kind, label, intermittent } = classifyVectorWaterway(props, sourceId);
      const hyrivId = getPropString(props, ['HYRIV_ID', 'hyriv_id', 'ID', 'id', 'OBJECTID', 'FID']);
      const rawName = getPropString(props, [
        'name',
        'name:es',
        'official_name',
        'NOMBRE',
        'nombre',
        'NOM_CORR',
        'RIV_NAME',
        'riv_name',
      ]);
      const strahlerOrder = getPropNumber(props, ['ORD_STRA', 'ord_stra', 'ORDEN', 'orden']);
      const avgDischargeM3s = getPropNumber(props, ['DIS_AV_CMS', 'dis_av_cms']);

      let partIdx = 0;
      for (const rawCoords of linesRaw) {
        partIdx += 1;
        const geomLatLng: [number, number][] = rawCoords
          .filter((c) => Number.isFinite(c[0]) && Number.isFinite(c[1]))
          .map((c) => [c[1], c[0]]);
        if (geomLatLng.length < 2) continue;

        const clipped = clipPolylineToCircle(geomLatLng, origin, radiusKm);
        if (clipped.clippedLengthKm <= 0) continue;

        const distRes = pointToPolylineDistanceKm(origin, geomLatLng);
        const bearingDeg =
          distRes.distanceKm === 0
            ? 0
            : calculateBearing(origin.lat, origin.lng, distRes.nearestLatLng[0], distRes.nearestLatLng[1]);

        const fallbackName =
          sourceId === 'hydrorivers' && hyrivId
            ? `Cauce HydroRIVERS #${hyrivId}`
            : `${label} sin nombre (${sourceId.toUpperCase()} #${hyrivId || seq})`;

        const clippedLen = Number(clipped.clippedLengthKm.toFixed(3));
        const fullLen = Number(clipped.fullLengthKm.toFixed(3));

        waterways.push({
          id: `${sourceId}-line-${hyrivId || seq}-${partIdx}`,
          name: rawName || fallbackName,
          hasOfficialName: Boolean(rawName),
          kind,
          kindLabel: label,
          intermittent,
          lengthInsideCircleKm: clippedLen,
          totalOsmWayLengthKm: fullLen,
          lengthKm: clippedLen,
          distanceKm: distRes.distanceKm === 0 ? 0 : Number(distRes.distanceKm.toFixed(3)),
          bearingDeg: Number(bearingDeg.toFixed(1)),
          bearingCompass: distRes.distanceKm === 0 ? 'Cruza sitio' : getCompassDirection(bearingDeg),
          geometry: geomLatLng,
          clippedSegments: clipped.clippedSegments,
          source: sourceLabel,
          sourceId,
          strahlerOrder,
          avgDischargeM3s,
        });
      }
      continue;
    }

    // B) Geometrías poligonales -> HydroBASINS o Cuerpos de agua (respetando anillos interiores / islas)
    if (geom.type === 'Polygon' || geom.type === 'MultiPolygon') {
      const rawPolysLngLat: number[][][][] =
        geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;

      // Evaluar si corresponde a delimitación de cuencas (HydroBASINS o capa de cuencas)
      if (isLikelyBasinFeature(props, sourceId)) {
        let containsPoint = false;
        const normalizedPolysLngLat: [number, number][][][] = [];
        let bWest = Infinity;
        let bSouth = Infinity;
        let bEast = -Infinity;
        let bNorth = -Infinity;

        for (const poly of rawPolysLngLat) {
          const rings: [number, number][][] = poly
            .map((ring) =>
              ring
                .filter((c) => Number.isFinite(c[0]) && Number.isFinite(c[1]))
                .map((c) => {
                  const pt: [number, number] = [c[0], c[1]];
                  if (pt[0] < bWest) bWest = pt[0];
                  if (pt[0] > bEast) bEast = pt[0];
                  if (pt[1] < bSouth) bSouth = pt[1];
                  if (pt[1] > bNorth) bNorth = pt[1];
                  return pt;
                })
            )
            .filter((r) => r.length >= 3);
          if (rings.length === 0) continue;
          normalizedPolysLngLat.push(rings);

          if (!containsPoint && isPointInRing(origin.lng, origin.lat, rings[0])) {
            let inHole = false;
            for (let h = 1; h < rings.length; h += 1) {
              if (isPointInRing(origin.lng, origin.lat, rings[h])) {
                inHole = true;
                break;
              }
            }
            if (!inHole) containsPoint = true;
          }
        }

        if (containsPoint && !basinMatch && Number.isFinite(bWest)) {
          const hybasId = getPropString(props, ['HYBAS_ID', 'hybas_id', 'id_cuenca', 'CVE_SUBC', 'ID', 'id']) || String(seq);
          const name =
            getPropString(props, ['NOM_CUENCA', 'nom_cuenca', 'NOMBRE', 'nombre', 'name']) ||
            `Cuenca HydroBASINS ${hybasId}`;
          const pfafId = getPropString(props, ['PFAF_ID', 'pfaf_id']) || null;
          const subAreaKm2 = getPropNumber(props, ['SUB_AREA', 'sub_area', 'AREA_KM2', 'area_km2']);
          const upAreaKm2 = getPropNumber(props, ['UP_AREA', 'up_area']);
          const mainBasId = getPropString(props, ['MAIN_BAS', 'main_bas']) || null;

          const cleanProps: Record<string, string | number | boolean | null> = {};
          for (const [k, v] of Object.entries(props).slice(0, 14)) {
            if (v === null) {
              cleanProps[k] = null;
            } else if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
              cleanProps[k] = v;
            }
          }

          basinMatch = {
            sourceId,
            sourceLabel,
            basinId: hybasId,
            name,
            pfafId,
            subAreaKm2,
            upAreaKm2,
            mainBasId,
            properties: cleanProps,
            polygons: normalizedPolysLngLat,
            bounds: { west: bWest, south: bSouth, east: bEast, north: bNorth },
          };
        }

        if (sourceId === 'hydrobasins') continue;
      }

      if (sourceId === 'hydrorivers') continue;

      const parts: HydroPolygonPart[] = [];
      for (const poly of rawPolysLngLat) {
        if (!poly.length) continue;
        const outer: [number, number][] = poly[0]
          .filter((c) => Number.isFinite(c[0]) && Number.isFinite(c[1]))
          .map((c) => [c[1], c[0]]);
        if (outer.length < 3) continue;
        const holes: [number, number][][] = [];
        for (let h = 1; h < poly.length; h += 1) {
          const hole: [number, number][] = poly[h]
            .filter((c) => Number.isFinite(c[0]) && Number.isFinite(c[1]))
            .map((c) => [c[1], c[0]]);
          if (hole.length >= 3) holes.push(hole);
        }
        parts.push({ outer, holes });
      }
      if (parts.length === 0) continue;

      const firstOuter = parts[0].outer;
      const nVerts = Math.max(1, firstOuter.length - 1);
      const centerLat = firstOuter.slice(0, nVerts).reduce((a, p) => a + p[0], 0) / nVerts;
      const centerLng = firstOuter.slice(0, nVerts).reduce((a, p) => a + p[1], 0) / nVerts;
      const centerCoords: Coordinates = { lat: centerLat, lng: centerLng };

      const perimRes = distanceToWaterBodyPerimeterKm(origin, parts, undefined, centerCoords);
      if (!Number.isFinite(perimRes.distanceKm) || perimRes.distanceKm > radiusKm) {
        continue;
      }

      let grossSum = 0;
      let holesSum = 0;
      let netSum = 0;
      let islandCount = 0;
      for (const part of parts) {
        const a = computePolygonPartAreaHa(part);
        grossSum += a.grossHa;
        holesSum += a.holesHa;
        netSum += a.netHa;
        islandCount += part.holes.length;
      }

      // HydroLAKES provee Lake_area en km²; si tenemos geometría calculamos área neta WGS84 real
      const hydroLakesAreaKm2 = getPropNumber(props, ['Lake_area', 'lake_area']);
      const volumeMcm = getPropNumber(props, ['Vol_total', 'vol_total']);
      const avgDepthM = getPropNumber(props, ['Depth_avg', 'depth_avg']);

      const areaHa =
        grossSum > 0.0001
          ? Number(netSum.toFixed(2))
          : hydroLakesAreaKm2 !== null
            ? Number((hydroLakesAreaKm2 * 100).toFixed(2))
            : null;

      const { kind, label } = classifyVectorWaterBody(props, sourceId);
      const hylakId = getPropString(props, ['Hylak_id', 'hylak_id', 'ID', 'id', 'OBJECTID']);
      const rawName = getPropString(props, [
        'Lake_name',
        'lake_name',
        'name',
        'name:es',
        'NOMBRE',
        'nombre',
        'NOM_CUERPO',
      ]);

      const distanceToPerimeterKm =
        perimRes.distanceKm === 0 ? 0 : Number(perimRes.distanceKm.toFixed(3));
      const distanceToCenterKm = Number(
        calculateDistanceKm(origin.lat, origin.lng, centerLat, centerLng).toFixed(3)
      );
      const bearingDeg =
        distanceToPerimeterKm === 0
          ? 0
          : calculateBearing(origin.lat, origin.lng, perimRes.nearestLatLng[0], perimRes.nearestLatLng[1]);

      const geometryKind: WaterBodyGeometryKind = parts.length > 1 ? 'MultiPolygon' : 'Polygon';

      waterBodies.push({
        id: `${sourceId}-wb-${hylakId || seq}`,
        name:
          rawName ||
          (sourceId === 'hydrolakes' && hylakId
            ? `Lago HydroLAKES #${hylakId}`
            : `${label} sin nombre (${sourceId.toUpperCase()} #${hylakId || seq})`),
        hasOfficialName: Boolean(rawName),
        kind,
        kindLabel: label,
        geometryKind,
        areaHa,
        grossAreaHa: grossSum > 0.0001 ? Number(grossSum.toFixed(2)) : areaHa,
        holesAreaHa: Number(holesSum.toFixed(2)),
        islandCount,
        distanceToPerimeterKm,
        distanceToCenterKm,
        distanceKm: distanceToPerimeterKm,
        bearingDeg: Number(bearingDeg.toFixed(1)),
        bearingCompass:
          distanceToPerimeterKm === 0 ? 'Dentro de espejo' : getCompassDirection(bearingDeg),
        center: centerCoords,
        polygons: parts,
        rings: parts.map((p) => p.outer),
        source: sourceLabel,
        sourceId,
        volumeMcm,
        avgDepthM,
      });
      continue;
    }

    // C) Puntos (p.ej., presas o cuerpos de agua puntuales)
    if (geom.type === 'Point' && sourceId !== 'hydrorivers' && sourceId !== 'hydrobasins') {
      const [lng, lat] = geom.coordinates;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const distKm = calculateDistanceKm(origin.lat, origin.lng, lat, lng);
      if (distKm > radiusKm) continue;
      const { kind, label } = classifyVectorWaterBody(props, sourceId);
      const rawName = getPropString(props, ['name', 'NOMBRE', 'nombre', 'NOM_PRESA']);
      const bearingDeg = distKm === 0 ? 0 : calculateBearing(origin.lat, origin.lng, lat, lng);
      const roundedDist = Number(distKm.toFixed(3));
      waterBodies.push({
        id: `${sourceId}-pt-${seq}`,
        name: rawName || `${label} sin nombre (${sourceId.toUpperCase()} #${seq})`,
        hasOfficialName: Boolean(rawName),
        kind,
        kindLabel: label,
        geometryKind: 'Point',
        areaHa: null,
        grossAreaHa: null,
        holesAreaHa: 0,
        islandCount: 0,
        distanceToPerimeterKm: roundedDist,
        distanceToCenterKm: roundedDist,
        distanceKm: roundedDist,
        bearingDeg: Number(bearingDeg.toFixed(1)),
        bearingCompass: roundedDist === 0 ? 'En sitio' : getCompassDirection(bearingDeg),
        center: { lat, lng },
        polygons: [],
        rings: [],
        source: sourceLabel,
        sourceId,
      });
    }
  }

  return {
    sourceId,
    sourceLabel,
    outOfCoverage: false,
    rawFeaturesEvaluated: features.length,
    waterways,
    waterBodies,
    basinMatch,
  };
}

// ============================================================================
// Consulta unificada de una fuente alternativa (archivo local o manifiesto estático)
// Sin conexión a Overpass API
// ============================================================================

export interface AlternativeSourceQueryResult {
  sourceId: HydroConcreteSourceId;
  sourceLabel: string;
  scaleOrResolution: string;
  coverage: string;
  limitations: string;
  dateOrVersion: string;
  waterwaysStatus: HydroCategoryStatus;
  waterBodiesStatus: HydroCategoryStatus;
  basinsStatus: HydroCategoryStatus;
  waterways: HydroWaterwayFeature[];
  waterBodies: HydroWaterBodyFeature[];
  basinMatch: HydroBasinAltMatch | null;
  rawElementsCount: number;
  responseTimeMs: number;
  detailMessage: string;
  endpointOrFileUsed: string;
}

function resolveStaticAssetUrl(rawUrl: string): string {
  if (/^https?:\/\//i.test(rawUrl)) return rawUrl;
  const baseUrl = (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || '/';
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const cleanRel = rawUrl.startsWith('/') ? rawUrl.slice(1) : rawUrl;
  return `${normalizedBase}${cleanRel}`;
}

async function loadStaticRegionFileFeatures(
  regionFile: HydroStaticRegionFile,
  searchBbox: GeoBounds,
  signal?: AbortSignal
): Promise<GeoJSON.Feature[]> {
  const resolvedUrl = resolveStaticAssetUrl(regionFile.url);
  if (regionFile.format === 'fgb') {
    // Aprovecha HTTP Range + índice espacial R-Tree en FlatGeobuf
    return readFlatGeobufFeatures(resolvedUrl, searchBbox, signal);
  }
  const res = await fetch(resolvedUrl, { signal });
  if (!res.ok) {
    throw new Error(`No se pudo cargar ${regionFile.label} (HTTP ${res.status}).`);
  }
  const parsed = (await res.json()) as GeoJSON.FeatureCollection;
  return Array.isArray(parsed?.features) ? parsed.features : [];
}

export async function queryAlternativeHydroSource(
  sourceId: HydroConcreteSourceId,
  origin: Coordinates,
  radiusKm: number,
  options: {
    localDataset?: UserImportedHydroLayer | null;
    manifestEntry?: HydroStaticManifestEntry | null;
    signal?: AbortSignal;
  }
): Promise<AlternativeSourceQueryResult> {
  const startedAt = Date.now();
  const meta = HYDRO_SOURCE_CATALOG[sourceId];
  const searchBbox = buildSearchCircleBbox(origin, radiusKm, 1.02);

  // 1. Prioridad a archivo local cargado por el usuario para esta fuente (100% en navegador)
  if (options.localDataset) {
    const local = options.localDataset;
    const sourceLabel = `${meta.shortLabel} — ${local.fileName}`;
    const inCoverage = bboxesIntersect(local.bounds, searchBbox);

    if (!inCoverage) {
      const msg = `El archivo local "${local.fileName}" no cubre el círculo de análisis (extensión archivo: ${local.bounds.south.toFixed(3)}°..${local.bounds.north.toFixed(3)}° N, ${local.bounds.west.toFixed(3)}°..${local.bounds.east.toFixed(3)}° E).`;
      return {
        sourceId,
        sourceLabel,
        scaleOrResolution: meta.scaleOrResolution,
        coverage: `Archivo local (${local.format.toUpperCase()}) fuera de cobertura del sitio`,
        limitations: meta.limitations,
        dateOrVersion: local.loadedAt || meta.defaultDateOrVersion,
        waterwaysStatus: 'out_of_coverage',
        waterBodiesStatus: 'out_of_coverage',
        basinsStatus: 'out_of_coverage',
        waterways: [],
        waterBodies: [],
        basinMatch: null,
        rawElementsCount: 0,
        responseTimeMs: Date.now() - startedAt,
        detailMessage: msg,
        endpointOrFileUsed: `local://${local.fileName}`,
      };
    }

    // Si es FlatGeobuf (.fgb), usar su índice espacial R-Tree sobre los bytes locales
    const features =
      local.format === 'fgb' && local.rawFgbBytes
        ? await readFlatGeobufFeatures(local.rawFgbBytes, searchBbox, options.signal)
        : local.geojson.features;

    const processed = processVectorFeaturesForHydro(
      features,
      origin,
      radiusKm,
      sourceId,
      sourceLabel,
      local.bounds
    );

    const waterwaysSupported =
      meta.supportsWaterways &&
      (sourceId !== 'user_vectors' || Boolean(local.hasLineFeatures) || processed.waterways.length > 0);
    const waterBodiesSupported =
      meta.supportsWaterBodies &&
      (sourceId !== 'user_vectors' ||
        Boolean(local.hasPolygonFeatures || local.hasPointFeatures) ||
        processed.waterBodies.length > 0);

    const waterwaysStatus: HydroCategoryStatus = !waterwaysSupported
      ? 'out_of_coverage'
      : processed.waterways.length > 0
        ? 'success_with_results'
        : 'success_empty';

    const waterBodiesStatus: HydroCategoryStatus = !waterBodiesSupported
      ? 'out_of_coverage'
      : processed.waterBodies.length > 0
        ? 'success_with_results'
        : 'success_empty';

    const basinsStatus: HydroCategoryStatus = !meta.supportsBasins
      ? 'out_of_coverage'
      : processed.basinMatch
        ? 'success_with_results'
        : 'success_empty';

    return {
      sourceId,
      sourceLabel,
      scaleOrResolution: meta.scaleOrResolution,
      coverage: `Archivo local ${local.format.toUpperCase()} (${local.featureCount.toLocaleString('es-MX')} elementos totales)`,
      limitations: meta.limitations,
      dateOrVersion: local.loadedAt || meta.defaultDateOrVersion,
      waterwaysStatus,
      waterBodiesStatus,
      basinsStatus,
      waterways: processed.waterways,
      waterBodies: processed.waterBodies,
      basinMatch: processed.basinMatch,
      rawElementsCount: processed.rawFeaturesEvaluated,
      responseTimeMs: Date.now() - startedAt,
      detailMessage: `Procesado localmente en navegador desde ${local.fileName} (${local.format.toUpperCase()}) sin conexión a Overpass.`,
      endpointOrFileUsed: `local://${local.fileName}`,
    };
  }

  // 2. Archivos regionalizados alojados en el manifiesto estático (GitHub Pages)
  const manifest = options.manifestEntry;
  if (manifest?.configured && manifest.files.length > 0) {
    const matchingFiles = manifest.files.filter((f) => {
      const fBounds: GeoBounds = {
        west: f.bbox[0],
        south: f.bbox[1],
        east: f.bbox[2],
        north: f.bbox[3],
      };
      return bboxesIntersect(fBounds, searchBbox);
    });

    if (matchingFiles.length === 0) {
      return {
        sourceId,
        sourceLabel: meta.label,
        scaleOrResolution: manifest.scaleOrResolution || meta.scaleOrResolution,
        coverage: manifest.coverage || meta.coverageDescription,
        limitations: meta.limitations,
        dateOrVersion: manifest.version || meta.defaultDateOrVersion,
        waterwaysStatus: 'out_of_coverage',
        waterBodiesStatus: 'out_of_coverage',
        basinsStatus: 'out_of_coverage',
        waterways: [],
        waterBodies: [],
        basinMatch: null,
        rawElementsCount: 0,
        responseTimeMs: Date.now() - startedAt,
        detailMessage: `Los archivos regionalizados alojados de ${meta.label} no cubren la coordenada solicitada.`,
        endpointOrFileUsed: 'manifest://out_of_coverage',
      };
    }

    const loadedFeatures: GeoJSON.Feature[] = [];
    for (const regionFile of matchingFiles) {
      if (options.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const feats = await loadStaticRegionFileFeatures(regionFile, searchBbox, options.signal);
      loadedFeatures.push(...feats);
    }

    const sourceLabel = `${meta.label} (${matchingFiles.map((f) => f.label).join(', ')})`;
    const processed = processVectorFeaturesForHydro(
      loadedFeatures,
      origin,
      radiusKm,
      sourceId,
      sourceLabel
    );

    return {
      sourceId,
      sourceLabel,
      scaleOrResolution: manifest.scaleOrResolution || meta.scaleOrResolution,
      coverage: manifest.coverage || meta.coverageDescription,
      limitations: meta.limitations,
      dateOrVersion: manifest.version || meta.defaultDateOrVersion,
      waterwaysStatus: !meta.supportsWaterways
        ? 'out_of_coverage'
        : processed.waterways.length > 0
          ? 'success_with_results'
          : 'success_empty',
      waterBodiesStatus: !meta.supportsWaterBodies
        ? 'out_of_coverage'
        : processed.waterBodies.length > 0
          ? 'success_with_results'
          : 'success_empty',
      basinsStatus: !meta.supportsBasins
        ? 'out_of_coverage'
        : processed.basinMatch
          ? 'success_with_results'
          : 'success_empty',
      waterways: processed.waterways,
      waterBodies: processed.waterBodies,
      basinMatch: processed.basinMatch,
      rawElementsCount: processed.rawFeaturesEvaluated,
      responseTimeMs: Date.now() - startedAt,
      detailMessage: `Cargado desde archivo regionalizado estático (${matchingFiles.map((f) => f.format.toUpperCase()).join(', ')}) sin conexión a Overpass.`,
      endpointOrFileUsed: matchingFiles.map((f) => f.url).join(' + '),
    };
  }

  // 3. Fuente no configurada ni cargada localmente — jamás inventar datos ni devolver ceros
  return {
    sourceId,
    sourceLabel: meta.label,
    scaleOrResolution: meta.scaleOrResolution,
    coverage: meta.coverageDescription,
    limitations: meta.limitations,
    dateOrVersion: meta.defaultDateOrVersion,
    waterwaysStatus: 'not_configured',
    waterBodiesStatus: 'not_configured',
    basinsStatus: 'not_configured',
    waterways: [],
    waterBodies: [],
    basinMatch: null,
    rawElementsCount: 0,
    responseTimeMs: Date.now() - startedAt,
    detailMessage:
      sourceId === 'user_vectors'
        ? 'No has cargado todavía un archivo vectorial local (.fgb, .geojson, .json o .kml). Impórtalo para analizarlo directamente en el navegador.'
        : `La fuente "${meta.label}" no tiene archivos regionalizados alojados ni configurados en este sitio. Descárgalos desde su fuente oficial y cárgalos localmente (.fgb / .geojson / .kml) o regístralos en public/data/hydro_sources_manifest.json.`,
    endpointOrFileUsed: 'unconfigured',
  };
}
