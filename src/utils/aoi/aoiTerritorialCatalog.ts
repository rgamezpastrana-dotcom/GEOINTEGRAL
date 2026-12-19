import type { PolygonWithHoles } from '../../types/terrain';
import type { AoiTerritorialCategory, AoiTerritorialSearchItem } from '../../types/aoi';
import { loadConaguaBasinsDataset } from '../hydrology/hydrologyService';
import { getHydrologicRegionInfo } from '../../data/conaguaRegions';
import { normalizePolygonsWithHoles } from './aoiGeodesy';

export interface InegiStateEntry {
  cveAgee: string;
  name: string;
  abbrev: string;
}

const INEGI_STATES_URL = 'https://gaia.inegi.org.mx/wscatgeo/mgee/';
const INEGI_MUN_LIST_BASE = 'https://gaia.inegi.org.mx/wscatgeo/mgem/';
const INEGI_MUN_GEO_BASE = 'https://gaia.inegi.org.mx/wscatgeo/v2/geo/mgem/';

const CONANP_PRIMARY_LAYER =
  'https://services2.arcgis.com/C8EMgrsFcRFL6LrL/arcgis/rest/services/CONAMP_Federal_Protected_Areas_in_Mexico_2026/FeatureServer/1';
const CONANP_FALLBACK_LAYER =
  'https://services.arcgis.com/hBEMHCkbQdfV906F/arcgis/rest/services/ANP_CONANP_04022025/FeatureServer/0';

const NOMINATIM_SEARCH_URL = 'https://nominatim.openstreetmap.org/search';

const REQUEST_TIMEOUT_MS = 18_000;

let cachedStates: InegiStateEntry[] | null = null;
const cachedMunicipalitiesByState = new Map<string, AoiTerritorialSearchItem[]>();
let cachedAnpCatalog: {
  items: AoiTerritorialSearchItem[];
  serviceUrl: string;
  versionLabel: string;
} | null = null;
let cachedConaguaItems: {
  cuencas: AoiTerritorialSearchItem[];
  subcuencas: AoiTerritorialSearchItem[];
} | null = null;

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

async function fetchJsonWithTimeout(url: string, signal?: AbortSignal): Promise<unknown> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  signal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`El servicio respondió con estado HTTP ${res.status}.`);
    }
    return await res.json();
  } finally {
    window.clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

function geoJsonGeometryToPolygons(geom: unknown): PolygonWithHoles[] {
  if (!geom || typeof geom !== 'object') return [];
  const g = geom as { type?: string; coordinates?: unknown; geometries?: unknown[] };
  if (g.type === 'Polygon' && Array.isArray(g.coordinates)) {
    const rings = g.coordinates as Array<Array<[number, number]>>;
    if (rings.length === 0) return [];
    return normalizePolygonsWithHoles([{ outer: rings[0], holes: rings.slice(1) }]);
  }
  if (g.type === 'MultiPolygon' && Array.isArray(g.coordinates)) {
    const polys = g.coordinates as Array<Array<Array<[number, number]>>>;
    const raw: PolygonWithHoles[] = [];
    for (const rings of polys) {
      if (Array.isArray(rings) && rings.length > 0) {
        raw.push({ outer: rings[0], holes: rings.slice(1) });
      }
    }
    return normalizePolygonsWithHoles(raw);
  }
  if (g.type === 'GeometryCollection' && Array.isArray(g.geometries)) {
    const collected: PolygonWithHoles[] = [];
    for (const sub of g.geometries) {
      collected.push(...geoJsonGeometryToPolygons(sub));
    }
    return collected;
  }
  return [];
}

function geoJsonRootToPolygons(root: unknown): {
  polygons: PolygonWithHoles[];
  metaVersion?: string;
} {
  if (!root || typeof root !== 'object') return { polygons: [] };
  const obj = root as Record<string, unknown>;
  const metadatos = obj.metadatos as Record<string, unknown> | undefined;
  const metaVersion =
    typeof metadatos?.Fuente_informacion_vectorial === 'string'
      ? metadatos.Fuente_informacion_vectorial
      : undefined;

  if (obj.type === 'FeatureCollection' && Array.isArray(obj.features)) {
    const polygons: PolygonWithHoles[] = [];
    for (const feat of obj.features) {
      const f = feat as { geometry?: unknown };
      polygons.push(...geoJsonGeometryToPolygons(f?.geometry));
    }
    return { polygons, metaVersion };
  }
  if (obj.type === 'Feature') {
    return { polygons: geoJsonGeometryToPolygons(obj.geometry), metaVersion };
  }
  return { polygons: geoJsonGeometryToPolygons(obj), metaVersion };
}

// ============================================================================
// 1. INEGI — Estados y Municipios (Marco Geoestadístico oficial, CORS *)
// ============================================================================

export async function fetchInegiStates(signal?: AbortSignal): Promise<InegiStateEntry[]> {
  if (cachedStates) return cachedStates;
  const data = (await fetchJsonWithTimeout(INEGI_STATES_URL, signal)) as {
    datos?: Array<{ cve_agee?: string; nom_agee?: string; nom_abrev?: string }>;
  };
  if (!data || !Array.isArray(data.datos)) {
    throw new Error('No se pudo leer el catálogo oficial de entidades federativas del INEGI.');
  }
  const states: InegiStateEntry[] = data.datos
    .filter((d) => d.cve_agee && d.nom_agee)
    .map((d) => ({
      cveAgee: String(d.cve_agee).padStart(2, '0'),
      name: String(d.nom_agee).trim(),
      abbrev: String(d.nom_abrev ?? '').trim(),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));

  cachedStates = states;
  return states;
}

export async function fetchInegiMunicipalitiesByState(
  cveAgee: string,
  stateName: string,
  signal?: AbortSignal
): Promise<AoiTerritorialSearchItem[]> {
  const code = cveAgee.padStart(2, '0');
  const cached = cachedMunicipalitiesByState.get(code);
  if (cached) return cached;

  const data = (await fetchJsonWithTimeout(`${INEGI_MUN_LIST_BASE}${code}`, signal)) as {
    datos?: Array<{
      cvegeo?: string;
      cve_agee?: string;
      cve_agem?: string;
      nom_agem?: string;
      pob?: string | number;
    }>;
  };
  if (!data || !Array.isArray(data.datos)) {
    throw new Error(`No se pudo cargar el catálogo municipal del INEGI para ${stateName}.`);
  }

  const items: AoiTerritorialSearchItem[] = data.datos
    .filter((d) => d.cve_agem && d.nom_agem)
    .map((d) => {
      const cveAgem = String(d.cve_agem).padStart(3, '0');
      const cvegeo = String(d.cvegeo ?? `${code}${cveAgem}`);
      const nom = String(d.nom_agem).trim();
      return {
        id: `inegi-mun-${cvegeo}`,
        category: 'municipio' as const,
        name: nom,
        subtitle: `${stateName} · CVEGEO ${cvegeo}`,
        stateName,
        stateCode: code,
        officialCode: cvegeo,
        sourceName: 'INEGI — Marco Geoestadístico (Servicio WSCATGEO)',
        sourceVersionOrDate: 'Marco Geoestadístico INEGI (vigente, dic. 2025)',
        sourceUrl: `${INEGI_MUN_GEO_BASE}${code}/${cveAgem}`,
        isOfficialSource: true,
        attributes: {
          cvegeo,
          entidad: stateName,
          municipio: nom,
          poblacion_ref: d.pob ?? null,
        },
        remoteRef: {
          provider: 'inegi_wscatgeo' as const,
          cveAgee: code,
          cveAgem,
        },
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));

  cachedMunicipalitiesByState.set(code, items);
  return items;
}

// ============================================================================
// 2. CONANP — Áreas Naturales Protegidas Federales (232 ANP oficiales)
// ============================================================================

async function fetchAnpFromArcGisLayer(
  layerUrl: string,
  versionLabel: string,
  signal?: AbortSignal
): Promise<AoiTerritorialSearchItem[]> {
  const params = new URLSearchParams({
    where: '1=1',
    outFields: 'FID,OBJECTID,ID_ANP,NOMBRE,CAT_MANEJO,ESTADOS,REGION,SUPERFICIE,ULT_DOF',
    returnGeometry: 'false',
    resultRecordCount: '500',
    f: 'json',
  });
  const data = (await fetchJsonWithTimeout(`${layerUrl}/query?${params.toString()}`, signal)) as {
    features?: Array<{ attributes?: Record<string, unknown> }>;
    error?: { message?: string };
  };
  if (data?.error) {
    throw new Error(data.error.message || 'Error en el servicio de ANP CONANP.');
  }
  if (!Array.isArray(data?.features) || data.features.length === 0) {
    throw new Error('El catálogo de ANP CONANP no devolvió registros.');
  }

  return data.features
    .map((f, idx) => {
      const a = f.attributes ?? {};
      const objectId = Number(a.FID ?? a.OBJECTID ?? idx + 1);
      const nombre = String(a.NOMBRE ?? `ANP #${objectId}`).trim();
      const categoria = String(a.CAT_MANEJO ?? '').trim();
      const estados = String(a.ESTADOS ?? '').trim();
      const region = String(a.REGION ?? '').trim();
      const idAnp = String(a.ID_ANP ?? objectId).trim();
      const supHa = typeof a.SUPERFICIE === 'number' ? a.SUPERFICIE : null;
      const ultDof =
        typeof a.ULT_DOF === 'number' && a.ULT_DOF > 0
          ? new Date(a.ULT_DOF).toISOString().slice(0, 10)
          : typeof a.ULT_DOF === 'string' && a.ULT_DOF.trim()
            ? a.ULT_DOF.trim()
            : null;

      return {
        id: `conanp-anp-${objectId}-${idAnp}`,
        category: 'anp' as const,
        name: nombre,
        subtitle: [categoria, estados].filter(Boolean).join(' · ') || 'ANP Federal de México',
        stateName: estados || undefined,
        officialCode: idAnp,
        sourceName: 'CONANP — Áreas Naturales Protegidas Federales de México',
        sourceVersionOrDate: ultDof ? `${versionLabel} · DOF ${ultDof}` : versionLabel,
        sourceUrl: layerUrl,
        isOfficialSource: true,
        attributes: {
          id_anp: idAnp,
          categoria_manejo: categoria || null,
          estados: estados || null,
          region_conanp: region || null,
          superficie_oficial_ha: supHa !== null ? Number(supHa.toFixed(2)) : null,
          ultimo_dof: ultDof,
        },
        remoteRef: {
          provider: 'conanp_arcgis' as const,
          objectId,
          serviceUrl: layerUrl,
        },
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

export async function fetchConanpAnpCatalog(
  signal?: AbortSignal
): Promise<AoiTerritorialSearchItem[]> {
  if (cachedAnpCatalog) return cachedAnpCatalog.items;

  try {
    const items = await fetchAnpFromArcGisLayer(
      CONANP_PRIMARY_LAYER,
      'CONANP (edición federal 2025/2026)',
      signal
    );
    cachedAnpCatalog = {
      items,
      serviceUrl: CONANP_PRIMARY_LAYER,
      versionLabel: 'CONANP (edición federal 2025/2026)',
    };
    return items;
  } catch {
    const items = await fetchAnpFromArcGisLayer(
      CONANP_FALLBACK_LAYER,
      'CONANP (corte oficial 04/02/2025)',
      signal
    );
    cachedAnpCatalog = {
      items,
      serviceUrl: CONANP_FALLBACK_LAYER,
      versionLabel: 'CONANP (corte oficial 04/02/2025)',
    };
    return items;
  }
}

// ============================================================================
// 3. CONAGUA — Cuencas hidrográficas oficiales (757) y Subunidades DOF 2020
// ============================================================================

export async function loadConaguaCatalogForAoi(): Promise<{
  cuencas: AoiTerritorialSearchItem[];
  subcuencas: AoiTerritorialSearchItem[];
}> {
  if (cachedConaguaItems) return cachedConaguaItems;

  const dataset = await loadConaguaBasinsDataset();
  const cuencas: AoiTerritorialSearchItem[] = [];
  const subcuencas: AoiTerritorialSearchItem[] = [];

  for (const b of dataset.basins) {
    const rhInfo = getHydrologicRegionInfo(b.rh);
    const polygons = normalizePolygonsWithHoles(
      b.polys.map((rings) => ({
        outer: rings[0] ?? [],
        holes: rings.slice(1),
      }))
    );
    if (polygons.length === 0) continue;

    const baseAttrs: Record<string, string | number | boolean | null> = {
      id_cuenca_conagua: b.id,
      region_hidrologica: `${rhInfo.code} ${rhInfo.name}`,
      rha: `${b.rhaId} - ${b.rhaNom}`,
      clasificacion_disponibilidad: b.clasif,
      volumen_disponible_hm3: b.volDisp,
      fecha_dof: b.fechaDof,
      area_oficial_km2: b.areaKm2,
    };

    cuencas.push({
      id: `conagua-cuenca-${b.id}`,
      category: 'cuenca',
      name: b.nom,
      subtitle: `${rhInfo.code} ${rhInfo.name} · ${b.rhaNom} · ID ${b.id}`,
      stateName: b.rhaNom,
      officialCode: String(b.id),
      sourceName: 'CONAGUA — Cuencas Hidrológicas Oficiales (DOF)',
      sourceVersionOrDate: `DOF ${b.fechaDof} (${dataset.year})`,
      sourceUrl: dataset.sourceUrl,
      isOfficialSource: true,
      polygons,
      attributes: baseAttrs,
      remoteRef: { provider: 'conagua_local' },
    });

    if (b.subNom && b.subNom.trim() && b.subNom.trim().toLowerCase() !== 'sin subcuenca') {
      subcuencas.push({
        id: `conagua-subunidad-${b.id}-${b.subId}`,
        category: 'subcuenca',
        name: b.subNom.trim(),
        subtitle: `Cuenca ${b.nom} · ${rhInfo.code} · Subunidad DOF 2020 (ID ${b.subId})`,
        stateName: b.rhaNom,
        officialCode: `${b.id}-${b.subId}`,
        sourceName: 'CONAGUA — Subunidades de Cuenca Hidrológica (DOF 2020)',
        sourceVersionOrDate: `DOF ${b.fechaDof} (unidad administrativa DOF; no sustituye SIATL 1:50,000)`,
        sourceUrl: dataset.sourceUrl,
        isOfficialSource: true,
        polygons,
        attributes: {
          ...baseAttrs,
          id_subunidad_dof: b.subId,
          nombre_subunidad_dof: b.subNom.trim(),
          cuenca_matriz: b.nom,
        },
        remoteRef: { provider: 'conagua_local' },
      });
    }
  }

  cuencas.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  subcuencas.sort((a, b) => a.name.localeCompare(b.name, 'es'));

  cachedConaguaItems = { cuencas, subcuencas };
  return cachedConaguaItems;
}

// ============================================================================
// 4. Respaldo geográfico explícito: OpenStreetMap Nominatim (solo polígonos reales)
// ============================================================================

export async function searchOsmTerritorialPolygons(
  query: string,
  category: AoiTerritorialCategory,
  stateFilter?: string,
  signal?: AbortSignal
): Promise<AoiTerritorialSearchItem[]> {
  const cleanQuery = query.trim();
  if (cleanQuery.length < 2) return [];

  const fullQuery = stateFilter ? `${cleanQuery}, ${stateFilter}, México` : `${cleanQuery}, México`;
  const params = new URLSearchParams({
    q: fullQuery,
    format: 'jsonv2',
    polygon_geojson: '1',
    countrycodes: 'mx',
    limit: '8',
    'accept-language': 'es',
  });

  const data = (await fetchJsonWithTimeout(`${NOMINATIM_SEARCH_URL}?${params.toString()}`, signal)) as Array<{
    place_id?: number;
    osm_type?: string;
    osm_id?: number;
    name?: string;
    display_name?: string;
    class?: string;
    type?: string;
    geojson?: { type?: string };
  }>;

  if (!Array.isArray(data)) return [];

  const results: AoiTerritorialSearchItem[] = [];
  for (const row of data) {
    const gType = row.geojson?.type;
    // Regla científica estricta: JAMÁS aceptar puntos ni cajas envolventes simuladas
    if (gType !== 'Polygon' && gType !== 'MultiPolygon') continue;
    const polygons = geoJsonGeometryToPolygons(row.geojson);
    if (polygons.length === 0) continue;

    results.push({
      id: `osm-${row.osm_type ?? 'rel'}-${row.osm_id ?? row.place_id ?? results.length}`,
      category,
      name: (row.name || row.display_name?.split(',')[0] || cleanQuery).trim(),
      subtitle: `${row.display_name || 'México'} · OpenStreetMap (${row.class ?? 'boundary'}/${row.type ?? 'polygon'})`,
      sourceName: 'OpenStreetMap (Nominatim — respaldo geográfico no oficial)',
      sourceVersionOrDate: 'OpenStreetMap colaborativo (consulta en vivo)',
      sourceUrl:
        row.osm_type && row.osm_id
          ? `https://www.openstreetmap.org/${row.osm_type}/${row.osm_id}`
          : 'https://www.openstreetmap.org/',
      isOfficialSource: false,
      polygons,
      attributes: {
        osm_id: row.osm_id ?? null,
        osm_type: row.osm_type ?? null,
        osm_class: row.class ?? null,
        osm_type_tag: row.type ?? null,
      },
      remoteRef: {
        provider: 'osm_nominatim',
      },
    });
  }
  return results;
}

// ============================================================================
// 5. Resolución de geometría oficial completa al seleccionar una unidad territorial
// ============================================================================

export async function resolveTerritorialItemPolygons(
  item: AoiTerritorialSearchItem,
  signal?: AbortSignal
): Promise<{
  polygons: PolygonWithHoles[];
  sourceVersionOrDate: string;
  originalCrsLabel: string;
}> {
  if (item.polygons && item.polygons.length > 0) {
    return {
      polygons: item.polygons,
      sourceVersionOrDate: item.sourceVersionOrDate,
      originalCrsLabel: 'EPSG:4326 (WGS84)',
    };
  }

  const ref = item.remoteRef;
  if (!ref) {
    throw new Error('La unidad territorial seleccionada no cuenta con referencia geométrica.');
  }

  if (ref.provider === 'inegi_wscatgeo' && ref.cveAgee && ref.cveAgem) {
    const url = `${INEGI_MUN_GEO_BASE}${ref.cveAgee}/${ref.cveAgem}`;
    const raw = await fetchJsonWithTimeout(url, signal);
    const parsed = geoJsonRootToPolygons(raw);
    if (parsed.polygons.length === 0) {
      throw new Error('El servicio oficial del INEGI no devolvió una geometría poligonal válida.');
    }
    return {
      polygons: parsed.polygons,
      sourceVersionOrDate: parsed.metaVersion || item.sourceVersionOrDate,
      originalCrsLabel: 'EPSG:6365 (ITRF2008 / equivalente a WGS84)',
    };
  }

  if (ref.provider === 'conanp_arcgis' && ref.objectId !== undefined && ref.serviceUrl) {
    const params = new URLSearchParams({
      objectIds: String(ref.objectId),
      outSR: '4326',
      f: 'geojson',
    });
    const raw = await fetchJsonWithTimeout(`${ref.serviceUrl}/query?${params.toString()}`, signal);
    const parsed = geoJsonRootToPolygons(raw);
    if (parsed.polygons.length === 0) {
      throw new Error('El servicio de ANP CONANP no devolvió una geometría poligonal válida.');
    }
    return {
      polygons: parsed.polygons,
      sourceVersionOrDate: item.sourceVersionOrDate,
      originalCrsLabel: 'EPSG:4326 (WGS84)',
    };
  }

  throw new Error('No se pudo obtener la geometría poligonal de la unidad territorial seleccionada.');
}

/**
 * Filtro utilitario por texto normalizado (insensible a acentos y mayúsculas).
 */
export function filterTerritorialItems(
  items: AoiTerritorialSearchItem[],
  query: string,
  stateFilter?: string
): AoiTerritorialSearchItem[] {
  const q = normalizeText(query);
  const st = stateFilter ? normalizeText(stateFilter) : '';
  return items.filter((item) => {
    if (st && item.stateName && !normalizeText(item.stateName).includes(st)) {
      return false;
    }
    if (!q) return true;
    return (
      normalizeText(item.name).includes(q) ||
      normalizeText(item.subtitle).includes(q) ||
      (item.officialCode ? normalizeText(item.officialCode).includes(q) : false)
    );
  });
}
