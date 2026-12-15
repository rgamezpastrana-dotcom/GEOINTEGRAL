import type {
  HydroConcreteSourceId,
  HydroSourceAvailability,
  HydroSourceMetadata,
  HydroSourceOptionId,
  HydroSourcesManifest,
  HydroStaticManifestEntry,
  UserImportedHydroLayer,
} from '../../types/hydrology';

export const HYDRO_SOURCE_OPTIONS_ORDER: HydroSourceOptionId[] = [
  'auto',
  'overpass',
  'hydrorivers',
  'hydrolakes',
  'hydrobasins',
  'inegi',
  'user_vectors',
];

export const HYDRO_SOURCE_CATALOG: Record<HydroSourceOptionId, HydroSourceMetadata> = {
  auto: {
    id: 'auto',
    label: 'Automática',
    shortLabel: 'Automática',
    supportsWaterways: true,
    supportsWaterBodies: true,
    supportsBasins: true,
    scaleOrResolution: 'Dependiente de la fuente efectiva asignada por categoría',
    coverageDescription: 'Global (Overpass API) con respaldo automático a fuentes alternativas alojadas o locales configuradas',
    limitations:
      'Consulta categorías de forma independiente sin mezclar ni sumar redes de fuentes distintas. Si Overpass falla, usa exclusivamente fuentes alternativas realmente disponibles.',
    officialUrl: 'https://www.openstreetmap.org/',
    secondaryUrl: 'https://download.geofabrik.de/',
    secondaryUrlLabel: 'Extractos regionales Geofabrik',
    defaultDateOrVersion: 'Resolución automática por categoría',
  },
  overpass: {
    id: 'overpass',
    label: 'OpenStreetMap / Overpass',
    shortLabel: 'OSM / Overpass',
    supportsWaterways: true,
    supportsWaterBodies: true,
    supportsBasins: false,
    scaleOrResolution: 'Variable según mapeo comunitario OSM (típ. 1:10,000 – 1:100,000)',
    coverageDescription: 'Global en línea (servidores públicos overpass-api.de y overpass.private.coffee)',
    limitations:
      'Cartografía colaborativa no exhaustiva frente a redes hidrográficas oficiales o extraídas de MDE; sujeta a disponibilidad y cuotas de servidores públicos Overpass. Para extractos locales sin dependencia de Overpass puede descargarse desde Geofabrik.',
    officialUrl: 'https://www.openstreetmap.org/',
    secondaryUrl: 'https://download.geofabrik.de/',
    secondaryUrlLabel: 'Geofabrik (extractos regionales OSM)',
    defaultDateOrVersion: 'Consulta en vivo OpenStreetMap',
  },
  hydrorivers: {
    id: 'hydrorivers',
    label: 'HydroRIVERS',
    shortLabel: 'HydroRIVERS',
    supportsWaterways: true,
    supportsWaterBodies: false,
    supportsBasins: false,
    scaleOrResolution: '15 segundos de arco (~500 m en ecuador); cauces con área drenada ≥ 10 km² o caudal medio ≥ 0.1 m³/s',
    coverageDescription: 'Global (requiere archivo regionalizado .fgb/.geojson alojado o cargado localmente)',
    limitations:
      'HydroRIVERS no representa necesariamente arroyos pequeños, zanjas ni canales de riego/drenaje, y no incluye inventario de cuerpos de agua poligonales.',
    officialUrl: 'https://www.hydrosheds.org/products/hydrorivers',
    defaultDateOrVersion: 'HydroRIVERS v1.0 (HydroSHEDS)',
  },
  hydrolakes: {
    id: 'hydrolakes',
    label: 'HydroLAKES',
    shortLabel: 'HydroLAKES',
    supportsWaterways: false,
    supportsWaterBodies: true,
    supportsBasins: false,
    scaleOrResolution: 'Polígonos globales de cuerpos de agua lenticos con superficie ≥ 10 hectáreas (≥ 0.1 km²)',
    coverageDescription: 'Global (requiere archivo regionalizado .fgb/.geojson alojado o cargado localmente)',
    limitations:
      'HydroLAKES incluye principalmente cuerpos de agua de superficie ≥ 10 hectáreas (≥ 0.1 km²); excluye estanques pequeños, bordos locales y no contiene red fluvial lineal.',
    officialUrl: 'https://www.hydrosheds.org/products/hydrolakes',
    defaultDateOrVersion: 'HydroLAKES v1.0 (HydroSHEDS)',
  },
  hydrobasins: {
    id: 'hydrobasins',
    label: 'HydroBASINS',
    shortLabel: 'HydroBASINS',
    supportsWaterways: false,
    supportsWaterBodies: false,
    supportsBasins: true,
    scaleOrResolution: '15 segundos de arco (~500 m); polígonos jerárquicos de cuencas Pfafstetter (niveles 1–12)',
    coverageDescription: 'Global (requiere archivo regionalizado .fgb/.geojson alojado o cargado localmente)',
    limitations:
      'HydroBASINS proporciona delimitación poligonal de cuencas y subcuencas hidrográficas (niveles Pfafstetter), no redes hidrográficas lineales ni polígonos de lagos/presas.',
    officialUrl: 'https://www.hydrosheds.org/products/hydrobasins',
    defaultDateOrVersion: 'HydroBASINS v1.c (HydroSHEDS)',
  },
  inegi: {
    id: 'inegi',
    label: 'Cartografía oficial INEGI',
    shortLabel: 'INEGI Oficial',
    supportsWaterways: true,
    supportsWaterBodies: true,
    supportsBasins: true,
    scaleOrResolution: 'Escala 1:50,000 (SIATL Red Hidrográfica) o 1:250,000 según archivo oficial cargado',
    coverageDescription: 'México (capas WMS solo visuales en mapa 2D; análisis vectorial requiere archivo .fgb/.geojson/.kml alojado o local)',
    limitations:
      'Los servicios WMS oficiales INEGI/CONAFOR bloquean lectura directa por CORS en navegador estático; para cuantificación vectorial sin Overpass debe cargarse el archivo oficial INEGI (.fgb, .geojson o .kml) o alojarse regionalizado en el sitio.',
    officialUrl: 'https://antares.inegi.org.mx/analisis/red_hidro/siatl/',
    secondaryUrl: 'https://www.inegi.org.mx/temas/hidrografia/',
    secondaryUrlLabel: 'Portal Hidrografía INEGI',
    defaultDateOrVersion: 'INEGI Red Hidrográfica / SIATL',
  },
  user_vectors: {
    id: 'user_vectors',
    label: 'Archivos vectoriales del usuario',
    shortLabel: 'Vectores del usuario',
    supportsWaterways: true,
    supportsWaterBodies: true,
    supportsBasins: true,
    scaleOrResolution: 'Según fuente, escala y precisión del archivo vectorial importado por el usuario',
    coverageDescription: 'Procesamiento 100% local en navegador (.fgb con índice espacial, .geojson, .json o .kml) sin conexión a Overpass',
    limitations:
      'La exactitud, vigencia y completitud dependen exclusivamente del archivo vectorial cargado por el usuario (se asume CRS geográfico WGS84 / EPSG:4326).',
    officialUrl: 'https://download.geofabrik.de/',
    secondaryUrl: 'https://www.hydrosheds.org/products/hydrorivers',
    secondaryUrlLabel: 'HydroSHEDS',
    defaultDateOrVersion: 'Archivo local del usuario',
  },
};

export const DEFAULT_STATIC_MANIFEST_ENTRIES: HydroStaticManifestEntry[] = [
  {
    sourceId: 'hydrorivers',
    configured: false,
    version: 'HydroRIVERS v1.0',
    scaleOrResolution: HYDRO_SOURCE_CATALOG.hydrorivers.scaleOrResolution,
    coverage: HYDRO_SOURCE_CATALOG.hydrorivers.coverageDescription,
    notes: 'Sin archivos regionalizados alojados aún; requiere carga local (.fgb/.geojson/.kml) o configuración en public/data/hydro_sources_manifest.json.',
    files: [],
  },
  {
    sourceId: 'hydrolakes',
    configured: false,
    version: 'HydroLAKES v1.0',
    scaleOrResolution: HYDRO_SOURCE_CATALOG.hydrolakes.scaleOrResolution,
    coverage: HYDRO_SOURCE_CATALOG.hydrolakes.coverageDescription,
    notes: 'Sin archivos regionalizados alojados aún; requiere carga local (.fgb/.geojson/.kml) o configuración en public/data/hydro_sources_manifest.json.',
    files: [],
  },
  {
    sourceId: 'hydrobasins',
    configured: false,
    version: 'HydroBASINS v1.c',
    scaleOrResolution: HYDRO_SOURCE_CATALOG.hydrobasins.scaleOrResolution,
    coverage: HYDRO_SOURCE_CATALOG.hydrobasins.coverageDescription,
    notes: 'Sin archivos regionalizados alojados aún; requiere carga local (.fgb/.geojson/.kml) o configuración en public/data/hydro_sources_manifest.json.',
    files: [],
  },
  {
    sourceId: 'inegi',
    configured: false,
    version: 'INEGI Red Hidrográfica / SIATL',
    scaleOrResolution: HYDRO_SOURCE_CATALOG.inegi.scaleOrResolution,
    coverage: HYDRO_SOURCE_CATALOG.inegi.coverageDescription,
    notes: 'Sin archivos vectoriales INEGI alojados aún; requiere carga local (.fgb/.geojson/.kml) o configuración en public/data/hydro_sources_manifest.json.',
    files: [],
  },
];

let cachedManifest: HydroStaticManifestEntry[] | null = null;
let pendingManifestPromise: Promise<HydroStaticManifestEntry[]> | null = null;

export function clearHydroManifestCache(): void {
  cachedManifest = null;
  pendingManifestPromise = null;
}

export async function loadHydroSourcesManifest(): Promise<HydroStaticManifestEntry[]> {
  if (cachedManifest) return cachedManifest;
  if (pendingManifestPromise) return pendingManifestPromise;

  const baseUrl = (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || '/';
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const url = `${normalizedBase}data/hydro_sources_manifest.json`;

  pendingManifestPromise = fetch(url)
    .then(async (res) => {
      if (!res.ok) return DEFAULT_STATIC_MANIFEST_ENTRIES;
      const data = (await res.json()) as HydroSourcesManifest;
      if (!data || !Array.isArray(data.sources)) {
        return DEFAULT_STATIC_MANIFEST_ENTRIES;
      }
      // Validación estricta: nunca marcar configured=true si files está vacío
      const sanitized = data.sources.map((entry) => {
        const validFiles = Array.isArray(entry.files)
          ? entry.files.filter(
              (f) =>
                Boolean(f?.url) &&
                Array.isArray(f?.bbox) &&
                f.bbox.length === 4 &&
                (f.format === 'fgb' || f.format === 'geojson')
            )
          : [];
        return {
          ...entry,
          configured: Boolean(entry.configured) && validFiles.length > 0,
          files: validFiles,
        };
      });
      cachedManifest = sanitized;
      return sanitized;
    })
    .catch(() => DEFAULT_STATIC_MANIFEST_ENTRIES)
    .finally(() => {
      pendingManifestPromise = null;
    });

  return pendingManifestPromise;
}

export function evaluateHydroSourcesAvailability(
  manifestEntries: HydroStaticManifestEntry[],
  sourceDatasets: Partial<Record<HydroConcreteSourceId, UserImportedHydroLayer>>
): HydroSourceAvailability[] {
  const manifestById = new Map<HydroConcreteSourceId, HydroStaticManifestEntry>();
  for (const entry of manifestEntries) {
    manifestById.set(entry.sourceId, entry);
  }

  return HYDRO_SOURCE_OPTIONS_ORDER.map((id): HydroSourceAvailability => {
    const meta = HYDRO_SOURCE_CATALOG[id];
    if (id === 'auto') {
      const configuredAlts = HYDRO_SOURCE_OPTIONS_ORDER.filter((altId) => {
        if (altId === 'auto' || altId === 'overpass') return false;
        const m = manifestById.get(altId);
        return Boolean(sourceDatasets[altId] || (m?.configured && m.files.length > 0));
      });
      return {
        id,
        label: meta.label,
        available: true,
        availabilityKind: 'automatic',
        badgeText:
          configuredAlts.length > 0
            ? `Overpass + ${configuredAlts.length} respaldo${configuredAlts.length > 1 ? 's' : ''}`
            : 'Overpass (sin respaldo local)',
        detailText:
          configuredAlts.length > 0
            ? `Respaldos activos disponibles: ${configuredAlts.map((a) => HYDRO_SOURCE_CATALOG[a].shortLabel).join(', ')}.`
            : 'Consultará Overpass API; carga archivos locales (.fgb/.geojson/.kml) para habilitar respaldo automático sin conexión.',
        hostedFilesCount: 0,
        localFileName: null,
      };
    }

    if (id === 'overpass') {
      return {
        id,
        label: meta.label,
        available: true,
        availabilityKind: 'live_api',
        badgeText: 'En línea (API pública)',
        detailText: 'Servidores overpass-api.de y overpass.private.coffee con presupuesto de tiempo, enfriamiento 429/5xx y caché por categoría.',
        hostedFilesCount: 0,
        localFileName: null,
      };
    }

    const localDataset = sourceDatasets[id];
    if (localDataset) {
      return {
        id,
        label: meta.label,
        available: true,
        availabilityKind: 'local_loaded',
        badgeText: `Cargado (${localDataset.format.toUpperCase()})`,
        detailText: `Archivo local: ${localDataset.fileName} (${localDataset.featureCount.toLocaleString('es-MX')} elementos) — procesamiento en navegador sin Overpass.`,
        hostedFilesCount: 0,
        localFileName: localDataset.fileName,
      };
    }

    const manifestEntry = manifestById.get(id);
    if (manifestEntry?.configured && manifestEntry.files.length > 0) {
      return {
        id,
        label: meta.label,
        available: true,
        availabilityKind: 'hosted_static',
        badgeText: `Alojado (${manifestEntry.files.length} reg.)`,
        detailText: `${manifestEntry.files.length} archivo(s) regionalizado(s) configurado(s) en el manifiesto estático.`,
        hostedFilesCount: manifestEntry.files.length,
        localFileName: null,
      };
    }

    return {
      id,
      label: meta.label,
      available: false,
      availabilityKind: 'not_configured',
      badgeText: id === 'user_vectors' ? 'Sin archivo cargado' : 'No configurado',
      detailText:
        id === 'user_vectors'
          ? 'Importa un archivo local .fgb, .geojson, .json o .kml para analizarlo directamente en el navegador.'
          : 'Sin archivos regionalizados alojados en este sitio. Importa un archivo local (.fgb / .geojson / .kml) o regístralo en hydro_sources_manifest.json.',
      hostedFilesCount: 0,
      localFileName: null,
    };
  });
}

export function getCategoryStatusLabel(status: string | undefined): string {
  switch (status) {
    case 'success_with_results':
      return 'Exitosa con elementos';
    case 'success_empty':
      return 'Exitosa sin elementos en radio';
    case 'failed':
      return 'Fallida (error de servicio/red)';
    case 'out_of_coverage':
      return 'Fuera de cobertura / no aplica';
    case 'not_configured':
      return 'Fuente no configurada';
    case 'cancelled':
      return 'Cancelada por el usuario';
    default:
      return 'Sin consultar';
  }
}
