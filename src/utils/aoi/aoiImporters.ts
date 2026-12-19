import proj4 from 'proj4';
import type { PolygonWithHoles } from '../../types/terrain';
import type { AoiImportedFeatureCandidate, AoiImportParseResult } from '../../types/aoi';
import { computeGeodesicPolygonsAreaKm2, normalizePolygonsWithHoles } from './aoiGeodesy';

// Definiciones frecuentes para México (ITRF92/2008, CCL INEGI, UTM 11N–16N, Web Mercator)
const KNOWN_EPSG_DEFS: Record<string, string> = {
  'EPSG:3857': '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +no_defs',
  'EPSG:900913': '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +no_defs',
  'EPSG:6372':
    '+proj=lcc +lat_0=12 +lon_0=-102 +lat_1=17.5 +lat_2=29.5 +x_0=2500000 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs',
  'EPSG:6365': '+proj=longlat +ellps=GRS80 +no_defs',
  'EPSG:4483': '+proj=longlat +ellps=GRS80 +no_defs',
  'EPSG:4269': '+proj=longlat +ellps=GRS80 +no_defs',
};

for (let zone = 11; zone <= 16; zone++) {
  KNOWN_EPSG_DEFS[`EPSG:${32600 + zone}`] = `+proj=utm +zone=${zone} +datum=WGS84 +units=m +no_defs`;
  KNOWN_EPSG_DEFS[`EPSG:${6360 + zone - 5}`] = `+proj=utm +zone=${zone} +ellps=GRS80 +units=m +no_defs`;
}

function registerKnownDefs() {
  for (const [code, def] of Object.entries(KNOWN_EPSG_DEFS)) {
    if (!proj4.defs(code)) {
      proj4.defs(code, def);
    }
  }
}

const NAME_PROP_KEYS = [
  'NOMGEO',
  'NOMBRE',
  'NOM_MUN',
  'NOM_ENT',
  'NOM_ANP',
  'NOM_CUENCA',
  'SUBCUENCA',
  'CUENCA',
  'NAME',
  'name',
  'nombre',
  'Name',
  'title',
  'TITULO',
  'CVEGEO',
  'ID',
];

function extractFeatureName(props: Record<string, unknown>, fallbackIndex: number): string {
  for (const key of NAME_PROP_KEYS) {
    const val = props[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  for (const val of Object.values(props)) {
    if (typeof val === 'string' && val.trim().length > 0 && val.trim().length <= 120) {
      return val.trim();
    }
  }
  return `Polígono ${fallbackIndex + 1}`;
}

function sanitizeProperties(raw: unknown): Record<string, string | number | boolean | null> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v === null) {
      out[k] = null;
    } else if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      out[k] = v;
    } else if (v !== undefined) {
      out[k] = String(v);
    }
  }
  return out;
}

function transformRingIfNeeded(
  ring: unknown[],
  transformPt: ((pt: [number, number]) => [number, number]) | null
): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const coord of ring) {
    if (!Array.isArray(coord) || coord.length < 2) continue;
    const x = Number(coord[0]);
    const y = Number(coord[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const pt: [number, number] = transformPt ? transformPt([x, y]) : [x, y];
    if (Number.isFinite(pt[0]) && Number.isFinite(pt[1])) {
      out.push(pt);
    }
  }
  return out;
}

function extractPolygonsFromGeometry(
  geometry: unknown,
  transformPt: ((pt: [number, number]) => [number, number]) | null
): PolygonWithHoles[] {
  if (!geometry || typeof geometry !== 'object') return [];
  const geom = geometry as { type?: string; coordinates?: unknown; geometries?: unknown[] };
  if (geom.type === 'Polygon' && Array.isArray(geom.coordinates)) {
    const rings = geom.coordinates as unknown[][];
    if (rings.length === 0) return [];
    const outer = transformRingIfNeeded(rings[0], transformPt);
    const holes = rings.slice(1).map((r) => transformRingIfNeeded(r, transformPt));
    return normalizePolygonsWithHoles([{ outer, holes }]);
  }
  if (geom.type === 'MultiPolygon' && Array.isArray(geom.coordinates)) {
    const polys = geom.coordinates as unknown[][][];
    const result: PolygonWithHoles[] = [];
    for (const rings of polys) {
      if (!Array.isArray(rings) || rings.length === 0) continue;
      const outer = transformRingIfNeeded(rings[0], transformPt);
      const holes = rings.slice(1).map((r) => transformRingIfNeeded(r, transformPt));
      result.push({ outer, holes });
    }
    return normalizePolygonsWithHoles(result);
  }
  if (geom.type === 'GeometryCollection' && Array.isArray(geom.geometries)) {
    const result: PolygonWithHoles[] = [];
    for (const sub of geom.geometries) {
      result.push(...extractPolygonsFromGeometry(sub, transformPt));
    }
    return result;
  }
  return [];
}

function detectGeoJsonCrsCode(obj: Record<string, unknown>): string | null {
  const crs = obj.crs as { properties?: { name?: string } } | undefined;
  const rawName = crs?.properties?.name;
  if (!rawName || typeof rawName !== 'string') return null;
  const match = rawName.match(/EPSG[:/]+(\d+)/i);
  if (match) return `EPSG:${match[1]}`;
  if (/CRS84|WGS84|4326/i.test(rawName)) return 'EPSG:4326';
  return rawName;
}

function arePolygonsWithinWgs84Range(polygons: PolygonWithHoles[]): boolean {
  for (const poly of polygons) {
    for (const [lng, lat] of poly.outer) {
      if (Math.abs(lng) > 180.001 || Math.abs(lat) > 90.001) return false;
    }
  }
  return true;
}

function parseGeoJsonObject(
  data: unknown,
  fileName: string,
  format: 'geojson' | 'shapefile',
  formatLabel: string,
  overrideCrsLabel?: string,
  reprojectedFlag = false,
  extraWarnings: string[] = []
): AoiImportParseResult {
  registerKnownDefs();

  if (!data || typeof data !== 'object') {
    throw new Error('El archivo no contiene una estructura GeoJSON válida.');
  }
  const obj = data as Record<string, unknown>;
  const declaredCrs = overrideCrsLabel || detectGeoJsonCrsCode(obj) || 'EPSG:4326';

  let transformPt: ((pt: [number, number]) => [number, number]) | null = null;
  let reprojectedToWgs84 = reprojectedFlag;
  const warnings = [...extraWarnings];

  if (!reprojectedFlag && declaredCrs && declaredCrs !== 'EPSG:4326' && declaredCrs !== 'EPSG:6365') {
    if (KNOWN_EPSG_DEFS[declaredCrs] || proj4.defs(declaredCrs)) {
      const converter = proj4(declaredCrs, 'EPSG:4326');
      transformPt = (pt) => {
        const res = converter.forward(pt);
        return [res[0], res[1]];
      };
      reprojectedToWgs84 = true;
    }
  }

  const rawFeatures: Array<{ geometry: unknown; properties: Record<string, unknown> }> = [];
  if (obj.type === 'FeatureCollection' && Array.isArray(obj.features)) {
    for (const f of obj.features) {
      if (f && typeof f === 'object') {
        const feat = f as { geometry?: unknown; properties?: Record<string, unknown> };
        rawFeatures.push({
          geometry: feat.geometry,
          properties: feat.properties && typeof feat.properties === 'object' ? feat.properties : {},
        });
      }
    }
  } else if (obj.type === 'Feature') {
    rawFeatures.push({
      geometry: obj.geometry,
      properties:
        obj.properties && typeof obj.properties === 'object'
          ? (obj.properties as Record<string, unknown>)
          : {},
    });
  } else if (obj.type === 'Polygon' || obj.type === 'MultiPolygon' || obj.type === 'GeometryCollection') {
    rawFeatures.push({ geometry: obj, properties: {} });
  } else {
    throw new Error(
      `Tipo GeoJSON no admitido (${String(obj.type ?? 'desconocido')}). Se requieren polígonos o multipolígonos.`
    );
  }

  const candidates: AoiImportedFeatureCandidate[] = [];
  let nonPolygonCount = 0;

  for (let i = 0; i < rawFeatures.length; i++) {
    const f = rawFeatures[i];
    const polygons = extractPolygonsFromGeometry(f.geometry, transformPt);
    if (polygons.length === 0) {
      nonPolygonCount += 1;
      continue;
    }
    if (!arePolygonsWithinWgs84Range(polygons)) {
      throw new Error(
        `Las coordenadas exceden el rango geográfico WGS84 (±180° / ±90°). SRC detectado: ${declaredCrs}. Reproyecta el archivo a WGS84 (EPSG:4326) o incluye el archivo .prj dentro del ZIP del Shapefile.`
      );
    }

    const holeCount = polygons.reduce((acc, p) => acc + p.holes.length, 0);
    candidates.push({
      id: `imp-${i}-${Math.random().toString(36).slice(2, 6)}`,
      name: extractFeatureName(f.properties, candidates.length),
      geometryType: polygons.length > 1 ? 'MultiPolygon' : 'Polygon',
      polygons,
      areaKm2: computeGeodesicPolygonsAreaKm2(polygons),
      holeCount,
      properties: sanitizeProperties(f.properties),
    });
  }

  if (nonPolygonCount > 0 && candidates.length > 0) {
    warnings.push(
      `Se omitieron ${nonPolygonCount} entidad(es) que no son polígonos (puntos o líneas).`
    );
  }

  if (candidates.length === 0) {
    throw new Error(
      'No se encontraron geometrías poligonales válidas (Polygon o MultiPolygon) en el archivo.'
    );
  }

  return {
    fileName,
    format,
    formatLabel,
    originalCrsLabel: declaredCrs,
    reprojectedToWgs84,
    features: candidates,
    warnings,
  };
}

function parseKmlCoordinatesText(text: string): Array<[number, number]> {
  const tokens = text.trim().split(/\s+/);
  const ring: Array<[number, number]> = [];
  for (const tok of tokens) {
    const parts = tok.split(',');
    if (parts.length < 2) continue;
    const lng = Number(parts[0]);
    const lat = Number(parts[1]);
    if (Number.isFinite(lng) && Number.isFinite(lat)) {
      ring.push([lng, lat]);
    }
  }
  return ring;
}

function extractKmlPolygonsFromElement(el: Element): PolygonWithHoles[] {
  const polygonEls = Array.from(el.getElementsByTagNameNS('*', 'Polygon'));
  const polygons: PolygonWithHoles[] = [];
  for (const polyEl of polygonEls) {
    const outerEl = polyEl.getElementsByTagNameNS('*', 'outerBoundaryIs')[0];
    if (!outerEl) continue;
    const outerCoordsEl = outerEl.getElementsByTagNameNS('*', 'coordinates')[0];
    if (!outerCoordsEl?.textContent) continue;
    const outer = parseKmlCoordinatesText(outerCoordsEl.textContent);

    const innerEls = Array.from(polyEl.getElementsByTagNameNS('*', 'innerBoundaryIs'));
    const holes: Array<Array<[number, number]>> = [];
    for (const innerEl of innerEls) {
      const cEl = innerEl.getElementsByTagNameNS('*', 'coordinates')[0];
      if (cEl?.textContent) {
        holes.push(parseKmlCoordinatesText(cEl.textContent));
      }
    }
    polygons.push({ outer, holes });
  }
  return normalizePolygonsWithHoles(polygons);
}

/**
 * Parsea un documento KML (texto XML) en entidades poligonales WGS84 con soporte para huecos.
 */
export function parseKmlTextForAoi(
  kmlText: string,
  fileName: string,
  format: 'kml' | 'kmz' = 'kml'
): AoiImportParseResult {
  const parser = new DOMParser();
  const doc = parser.parseFromString(kmlText, 'application/xml');
  const parseError = doc.getElementsByTagName('parsererror')[0];
  if (parseError) {
    throw new Error('El archivo KML no es un documento XML válido.');
  }

  const placemarks = Array.from(doc.getElementsByTagNameNS('*', 'Placemark'));
  const candidates: AoiImportedFeatureCandidate[] = [];
  const warnings: string[] = [];
  let nonPolygonCount = 0;

  const inspectNode = (node: Element, idx: number) => {
    const polygons = extractKmlPolygonsFromElement(node);
    if (polygons.length === 0) {
      nonPolygonCount += 1;
      return;
    }
    if (!arePolygonsWithinWgs84Range(polygons)) {
      throw new Error('El archivo KML contiene coordenadas fuera del rango WGS84 (±180° / ±90°).');
    }
    const nameEl = node.getElementsByTagNameNS('*', 'name')[0];
    const name = nameEl?.textContent?.trim() || `Polígono KML ${candidates.length + 1}`;
    const props: Record<string, string | number | boolean | null> = {};
    const descEl = node.getElementsByTagNameNS('*', 'description')[0];
    if (descEl?.textContent?.trim()) {
      props.descripcion = descEl.textContent.trim().slice(0, 240);
    }
    const simpleDataEls = Array.from(node.getElementsByTagNameNS('*', 'SimpleData'));
    for (const sd of simpleDataEls) {
      const key = sd.getAttribute('name');
      if (key && sd.textContent !== null) props[key] = sd.textContent.trim();
    }
    const dataEls = Array.from(node.getElementsByTagNameNS('*', 'Data'));
    for (const d of dataEls) {
      const key = d.getAttribute('name');
      const valEl = d.getElementsByTagNameNS('*', 'value')[0];
      if (key && valEl?.textContent !== null) props[key] = valEl.textContent.trim();
    }

    candidates.push({
      id: `kml-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      geometryType: polygons.length > 1 ? 'MultiPolygon' : 'Polygon',
      polygons,
      areaKm2: computeGeodesicPolygonsAreaKm2(polygons),
      holeCount: polygons.reduce((acc, p) => acc + p.holes.length, 0),
      properties: props,
    });
  };

  if (placemarks.length > 0) {
    placemarks.forEach((pm, idx) => inspectNode(pm, idx));
  } else if (doc.documentElement) {
    inspectNode(doc.documentElement, 0);
  }

  if (nonPolygonCount > 0 && candidates.length > 0) {
    warnings.push(
      `Se omitieron ${nonPolygonCount} marca(s) de posición sin polígonos (puntos o rutas).`
    );
  }

  if (candidates.length === 0) {
    throw new Error('No se encontraron polígonos válidos dentro del archivo KML/KMZ.');
  }

  return {
    fileName,
    format,
    formatLabel: format === 'kmz' ? 'KMZ (KML comprimido)' : 'KML (Keyhole Markup Language)',
    originalCrsLabel: 'EPSG:4326 (WGS84 — estándar KML)',
    reprojectedToWgs84: false,
    features: candidates,
    warnings,
  };
}

/**
 * Parsea un archivo geográfico local para delimitación de AOI:
 * GeoJSON (.geojson, .json), KML (.kml), KMZ (.kmz) y Shapefile comprimido (.zip).
 */
export async function parseAoiVectorFile(file: File): Promise<AoiImportParseResult> {
  const lower = file.name.toLowerCase();

  if (lower.endsWith('.geojson') || lower.endsWith('.json')) {
    const text = await file.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error('El archivo JSON/GeoJSON tiene errores de sintaxis y no pudo leerse.');
    }
    return parseGeoJsonObject(parsed, file.name, 'geojson', 'GeoJSON');
  }

  if (lower.endsWith('.kml')) {
    const text = await file.text();
    return parseKmlTextForAoi(text, file.name, 'kml');
  }

  if (lower.endsWith('.kmz')) {
    const JSZip = (await import('jszip')).default;
    const buffer = await file.arrayBuffer();
    const zip = await JSZip.loadAsync(buffer);
    const kmlEntries = Object.keys(zip.files).filter(
      (name) => !zip.files[name].dir && name.toLowerCase().endsWith('.kml')
    );
    if (kmlEntries.length === 0) {
      throw new Error('El archivo KMZ no contiene ningún documento .kml interno.');
    }
    const primaryKml =
      kmlEntries.find((n) => n.toLowerCase().endsWith('doc.kml')) ?? kmlEntries[0];
    const kmlText = await zip.files[primaryKml].async('string');
    return parseKmlTextForAoi(kmlText, file.name, 'kmz');
  }

  if (lower.endsWith('.zip')) {
    const [JSZip, shpModule] = await Promise.all([
      import('jszip').then((m) => m.default),
      import('shpjs'),
    ]);
    const buffer = await file.arrayBuffer();
    const zip = await JSZip.loadAsync(buffer);
    const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir && !n.startsWith('__MACOSX/'));
    const shpFiles = names.filter((n) => n.toLowerCase().endsWith('.shp'));
    if (shpFiles.length === 0) {
      throw new Error(
        'El archivo ZIP no contiene ningún archivo .shp válido. Asegúrate de comprimir .shp, .shx, .dbf y .prj.'
      );
    }

    const prjFile = names.find((n) => n.toLowerCase().endsWith('.prj'));
    let prjText = '';
    if (prjFile) {
      prjText = (await zip.files[prjFile].async('string')).trim();
    }

    const warnings: string[] = [];
    if (!prjFile) {
      warnings.push(
        'El archivo ZIP no incluye .prj; se asumió WGS84 (EPSG:4326) y se validó el rango de coordenadas.'
      );
    }

    const shp = shpModule.default ?? (shpModule as unknown as (buf: ArrayBuffer) => Promise<unknown>);
    const parsedShp = await shp(buffer);

    const mergedFeatures: unknown[] = [];
    if (Array.isArray(parsedShp)) {
      for (const layer of parsedShp) {
        if (layer && typeof layer === 'object' && Array.isArray((layer as { features?: unknown[] }).features)) {
          mergedFeatures.push(...((layer as { features: unknown[] }).features));
        }
      }
    } else if (
      parsedShp &&
      typeof parsedShp === 'object' &&
      Array.isArray((parsedShp as { features?: unknown[] }).features)
    ) {
      mergedFeatures.push(...((parsedShp as { features: unknown[] }).features));
    }

    const prjLabel = prjText
      ? prjText.match(/(?:PROJCS|GEOGCS)\["([^"]+)"/i)?.[1] || 'Definido en .prj (reproyectado a WGS84)'
      : 'EPSG:4326 (sin .prj)';

    const wasReprojected = Boolean(
      prjText && !/WGS_?1984|GCS_WGS_1984|ITRF_?2008.*GEOGCS/i.test(prjText.slice(0, 60))
    );

    return parseGeoJsonObject(
      { type: 'FeatureCollection', features: mergedFeatures },
      file.name,
      'shapefile',
      'Shapefile (ZIP)',
      prjLabel,
      wasReprojected,
      warnings
    );
  }

  throw new Error(
    'Formato no admitido. Selecciona un archivo GeoJSON (.geojson, .json), KML (.kml), KMZ (.kmz) o Shapefile comprimido (.zip).'
  );
}
