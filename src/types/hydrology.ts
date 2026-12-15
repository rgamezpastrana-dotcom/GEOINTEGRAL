import type { Coordinates } from '../types';
import type { GeoBounds } from './terrain';

export type HydrologicVertiente =
  | 'Pacífico'
  | 'Golfo de México y Mar Caribe'
  | 'Interior (Endorreica)';

export type ConaguaReferenceYear = 2023 | 2020;

export type HydroSourceOptionId =
  | 'auto'
  | 'overpass'
  | 'hydrorivers'
  | 'hydrolakes'
  | 'hydrobasins'
  | 'inegi'
  | 'user_vectors';

export type HydroConcreteSourceId = Exclude<HydroSourceOptionId, 'auto'>;

export type HydroCategoryStatus =
  | 'success_with_results'
  | 'success_empty'
  | 'failed'
  | 'out_of_coverage'
  | 'not_configured'
  | 'cancelled';

export interface HydroStaticRegionFile {
  id: string;
  label: string;
  format: 'fgb' | 'geojson';
  /** Ruta relativa en public/data/... (compatible con GitHub Pages) o URL HTTPS CORS-habilitada */
  url: string;
  /** Extensión espacial [west, south, east, north] en WGS84 */
  bbox: [number, number, number, number];
  hasSpatialIndex?: boolean;
  categories?: Array<'waterways' | 'waterBodies' | 'basins'>;
  scaleOrResolution?: string;
  dateOrVersion?: string;
}

export interface HydroStaticManifestEntry {
  sourceId: HydroConcreteSourceId;
  configured: boolean;
  version?: string;
  updatedAt?: string;
  scaleOrResolution?: string;
  coverage?: string;
  notes?: string;
  files: HydroStaticRegionFile[];
}

export interface HydroSourcesManifest {
  schemaVersion: number;
  generatedNote: string;
  sources: HydroStaticManifestEntry[];
}

export interface HydroSourceMetadata {
  id: HydroSourceOptionId;
  label: string;
  shortLabel: string;
  supportsWaterways: boolean;
  supportsWaterBodies: boolean;
  supportsBasins: boolean;
  scaleOrResolution: string;
  coverageDescription: string;
  limitations: string;
  officialUrl: string;
  secondaryUrl?: string;
  secondaryUrlLabel?: string;
  defaultDateOrVersion: string;
}

export interface HydroSourceAvailability {
  id: HydroSourceOptionId;
  label: string;
  available: boolean;
  availabilityKind:
    | 'automatic'
    | 'live_api'
    | 'hosted_static'
    | 'local_loaded'
    | 'not_configured';
  badgeText: string;
  detailText: string;
  hostedFilesCount: number;
  localFileName: string | null;
}

export interface HydroCategoryProvenance {
  category: 'waterways' | 'waterBodies' | 'basins';
  status: HydroCategoryStatus;
  sourceId: HydroConcreteSourceId | null;
  sourceLabel: string;
  scaleOrResolution: string;
  coverage: string;
  limitations: string;
  dateOrVersion: string;
  fromCache: boolean;
  fallbackUsed: boolean;
  detailMessage: string;
}

export interface HydroBasinAltMatch {
  sourceId: HydroConcreteSourceId;
  sourceLabel: string;
  basinId: string;
  name: string;
  pfafId: string | null;
  subAreaKm2: number | null;
  upAreaKm2: number | null;
  mainBasId: string | null;
  properties: Record<string, string | number | boolean | null>;
  polygons: [number, number][][][]; // MultiPolygon [lng, lat]
  bounds: GeoBounds;
}

export interface ConaguaHydrologicRegionInfo {
  id: number;
  code: string; // e.g. "RH26"
  name: string; // e.g. "Pánuco"
  vertiente: HydrologicVertiente;
}

export interface ConaguaRhaInfo {
  id: number;
  roman: string; // I .. XIII
  name: string;
}

export interface ConaguaAvailabilityEdition {
  volDisp: number | null; // hm³/año (millones de m³ anuales)
  clasif: string; // "Con disponibilidad" | "Sin disponibilidad" | "Sin disponibilidad (Déficit)"
  fechaDof: string;
  ano: number;
  nota: string;
  grouped: boolean; // true en subregiones Río Bravo (Tratado 1944) publicadas conjuntamente
  cp?: number | null; // Escurrimiento natural medio anual (DOF 2023, hm³/año)
  ab?: number | null; // Escurrimiento aguas abajo (DOF 2023, hm³/año)
  rxy?: number | null; // Volumen comprometido aguas abajo (DOF 2023, hm³/año)
  desc?: string;
}

export interface ConaguaEditionMeta {
  year: number;
  dofDate: string;
  label: string;
  sourceUrl: string;
  coveredBasins: number;
}

export interface ConaguaTopologyAuditMetadata {
  method: string;
  toleranceDeg: number;
  approxToleranceMeters: number;
  coordPrecisionDecimals: number;
  validatedBasins: number;
  invalidGeometriesCount: number;
  totalPolygons: number;
  totalInteriorHoles: number;
  cartographicUseNote: string;
}

/**
 * Registro compacto de una cuenca oficial CONAGUA (geometría topológicamente validada)
 * con disponibilidad histórica DOF 21 sep 2020 y actualización oficial DOF 28 dic 2023.
 */
export interface ConaguaBasinRecord {
  id: number; // id_cuenca oficial CONAGUA (p.ej. 2670)
  rh: number; // Región Hidrológica (1..37)
  nom: string; // nom_cuenca oficial
  rhaId: number; // id_rha (1..13)
  rhaNom: string; // nom_rha oficial
  subId: number; // id_subcue (unidad DOF 2020; NO es subcuenca SIATL 1:50,000)
  subNom: string; // nomsubcu
  clasif: string; // última edición
  volDisp: number | null; // última edición (hm³/año)
  areaKm2: number | null;
  perimKm: number | null;
  fechaDof: string;
  ano: number;
  nota: string;
  dof2023Desc?: string;
  availabilityByYear?: {
    '2020'?: ConaguaAvailabilityEdition;
    '2023'?: ConaguaAvailabilityEdition;
  };
  bbox: [number, number, number, number]; // [west, south, east, north]
  polys: [number, number][][][]; // MultiPolygon RFC 7946: polígono -> anillos (outer CCW, inner CW) -> [lng, lat][]
}

export interface ConaguaBasinsDataset {
  source: string;
  sourceUrl: string;
  geometrySourceUrl?: string;
  dofDate: string;
  year: number;
  availableYears?: number[];
  editions?: Record<string, ConaguaEditionMeta>;
  crs: string;
  simplificationDeg: number;
  topologyAudit?: ConaguaTopologyAuditMetadata;
  featureCount: number;
  basins: ConaguaBasinRecord[];
}

export type BasinIdentificationQuality =
  | 'exact_containment'
  | 'border_proximity_approx';

export interface ConaguaBasinMatch {
  basin: ConaguaBasinRecord;
  region: ConaguaHydrologicRegionInfo;
  rha: ConaguaRhaInfo;
  bounds: GeoBounds;
  centroid: Coordinates;
  hasDistinctSubbasinUnit: boolean;
  /** Distinción explícita entre pertenencia geométrica efectiva y aproximación limítrofe */
  identificationQuality: BasinIdentificationQuality;
  identificationQualityLabel: string;
  isApproximateAssignment: boolean;
  distanceToBoundaryKm: number;
  /** Año de referencia seleccionado (2023 o 2020) y comparativa histórica */
  selectedYear: ConaguaReferenceYear;
  availableYears: ConaguaReferenceYear[];
  activeAvailability: ConaguaAvailabilityEdition;
  availability2020: ConaguaAvailabilityEdition | null;
  availability2023: ConaguaAvailabilityEdition | null;
  deltaVolDisp2023vs2020: number | null;
  sameRhBasinsCount: number;
  sameRhBasins: Array<{
    id: number;
    nom: string;
    clasif: string;
    volDisp: number | null;
    areaKm2: number | null;
    centroid: Coordinates;
  }>;
  datasetSource: string;
  datasetDofDate: string;
  topologyAudit: ConaguaTopologyAuditMetadata | null;
}

export type WaterwayKind = 'river' | 'stream' | 'canal' | 'drain' | 'ditch' | 'other';

export interface HydroWaterwayFeature {
  id: string;
  name: string;
  hasOfficialName: boolean;
  kind: WaterwayKind;
  kindLabel: string;
  intermittent: 'perennial' | 'intermittent' | 'unknown';
  /** Longitud recortada estrictamente dentro del círculo de estudio (km) */
  lengthInsideCircleKm: number;
  /** Longitud total del tramo recuperado de la fuente vectorial (km) */
  totalOsmWayLengthKm: number;
  /** Alias de compatibilidad: igual a lengthInsideCircleKm */
  lengthKm: number;
  /** Distancia mínima exacta punto-segmento en km (0 si la corriente atraviesa el punto) */
  distanceKm: number;
  bearingDeg: number;
  bearingCompass: string;
  /** Geometría original del tramo [lat, lng][] */
  geometry: [number, number][];
  /** Subsegmentos recortados dentro del círculo de análisis [lat, lng][][] */
  clippedSegments: [number, number][][];
  source: string;
  sourceId?: HydroConcreteSourceId;
  /** Atributos opcionales de HydroRIVERS / cartografía hidrológica */
  strahlerOrder?: number | null;
  avgDischargeM3s?: number | null;
}

export type WaterBodyKind =
  | 'reservoir'
  | 'dam'
  | 'lake'
  | 'lagoon'
  | 'pond'
  | 'wetland'
  | 'water';

export type WaterBodyGeometryKind = 'Polygon' | 'MultiPolygon' | 'LineString' | 'Point';

export interface HydroPolygonPart {
  outer: [number, number][]; // [lat, lng][]
  holes: [number, number][][]; // anillos interiores / islas [lat, lng][]
}

export interface HydroWaterBodyFeature {
  id: string;
  name: string;
  hasOfficialName: boolean;
  kind: WaterBodyKind;
  kindLabel: string;
  geometryKind: WaterBodyGeometryKind;
  /** Área neta de espejo de agua tras restar islas/huecos interiores (ha) */
  areaHa: number | null;
  /** Área bruta exterior antes de restar huecos (ha) */
  grossAreaHa: number | null;
  /** Superficie total de islas/huecos interiores restados (ha) */
  holesAreaHa: number;
  islandCount: number;
  /** Distancia mínima al perímetro/geometría (0 si el punto está dentro del espejo de agua) */
  distanceToPerimeterKm: number;
  /** Distancia al centroide del cuerpo de agua */
  distanceToCenterKm: number;
  /** Alias principal para ordenamiento: igual a distanceToPerimeterKm */
  distanceKm: number;
  bearingDeg: number;
  bearingCompass: string;
  center: Coordinates;
  /** Multipolígono reconstruido respetando outer e inner (islas) */
  polygons: HydroPolygonPart[];
  /** Geometría lineal para cortinas de presa abiertas (waterway=dam) */
  lineGeometry?: [number, number][];
  /** Compatibilidad con anillos externos simples */
  rings: [number, number][][];
  source: string;
  sourceId?: HydroConcreteSourceId;
  /** Atributos opcionales de HydroLAKES */
  volumeMcm?: number | null;
  avgDepthM?: number | null;
}

export type HydroNetworkQueryStatus =
  | 'idle'
  | 'loading'
  | 'success_with_results'
  | 'success_empty'
  | 'partial'
  | 'connection_error'
  | 'service_unavailable'
  | 'out_of_coverage'
  | 'not_configured'
  | 'cancelled';

export type OverpassErrorCategory =
  | 'timeout'
  | 'budget_exceeded'
  | 'cooldown_active'
  | 'cors_or_network'
  | 'http_error'
  | 'service_unavailable'
  | 'overpass_remark'
  | 'invalid_json'
  | 'cancelled';

export interface OverpassSubqueryDiagnostic {
  scope: 'waterways' | 'waterBodies';
  status: 'success' | 'error' | 'skipped' | 'cancelled' | 'out_of_coverage' | 'not_configured';
  categoryStatus?: HydroCategoryStatus;
  sourceId?: HydroConcreteSourceId | null;
  sourceLabel?: string;
  endpointUsed: string | null;
  responseTimeMs: number;
  elementsReceived: number;
  processedGeometries: number;
  attempts: number;
  fromCache?: boolean;
  fallbackUsed?: boolean;
  errorCategory?: OverpassErrorCategory;
  errorMessage?: string;
}

export interface HydrologyQueryDiagnostics {
  status: HydroNetworkQueryStatus;
  selectedSourceMode?: HydroSourceOptionId;
  serverUsed: string;
  serversTried: string[];
  queryCoordinates: Coordinates;
  searchRadiusKm: number;
  totalResponseTimeMs: number;
  timeBudgetMs?: number;
  rawElementsReceived: number;
  processedGeometriesCount: number;
  waterwaysQuery: OverpassSubqueryDiagnostic;
  waterBodiesQuery: OverpassSubqueryDiagnostic;
  errors: string[];
  updatedAt: string;
  fromCache: boolean;
  fallbackTriggered?: boolean;
  fallbackReason?: string | null;
}

export interface LocalHydroNetworkSummary {
  origin: Coordinates;
  radiusKm: number;
  searchAreaKm2: number;
  /** Fuente seleccionada por el usuario en el selector */
  selectedSourceMode?: HydroSourceOptionId;
  /** Estado detallado de la consulta */
  queryStatus:
    | 'success_with_results'
    | 'success_empty'
    | 'partial'
    | 'out_of_coverage'
    | 'not_configured'
    | 'cancelled';
  /** Estado riguroso e independiente por categoría */
  waterwaysStatus?: HydroCategoryStatus;
  waterBodiesStatus?: HydroCategoryStatus;
  /** Procedencia y metadatos explícitos por categoría (nunca se mezclan redes de fuentes distintas) */
  waterwaysSource?: HydroCategoryProvenance;
  waterBodiesSource?: HydroCategoryProvenance;
  /** Resultado opcional de HydroBASINS o capa vectorial de cuencas */
  hydroBasinsStatus?: HydroCategoryStatus;
  hydroBasinsMatch?: HydroBasinAltMatch | null;
  /** Disponibilidad independiente por subconsulta (false si esa subconsulta falló, se canceló, está fuera de cobertura o no configurada) */
  waterwaysAvailable: boolean;
  waterBodiesAvailable: boolean;
  /** Conjuntos completos procesados (sin recorte arbitrario de estadísticas ni exportaciones) */
  waterways: HydroWaterwayFeature[];
  waterBodies: HydroWaterBodyFeature[];
  /** Límites opcionales únicamente para renderizado visual por rendimiento */
  mapDisplayLimitWaterways: number;
  mapDisplayLimitWaterBodies: number;
  /** Trazabilidad explícita: recibidos / mostrados en mapa / exportados (100% completos) */
  retrievedWaterwaysCount: number;
  displayedWaterwaysCount: number;
  exportedWaterwaysCount: number;
  retrievedWaterBodiesCount: number;
  displayedWaterBodiesCount: number;
  exportedWaterBodiesCount: number;
  truncatedWaterwaysByCap: boolean;
  truncatedWaterBodiesByCap: boolean;
  overpassRawElementsCount: number;
  overpassElementCapHit: boolean;
  /** Distinción explícita entre segmentos cartográficos y corrientes identificadas (0 solo cuando waterwaysAvailable === true) */
  waterwaySegmentsCount: number;
  distinctNamedStreamsCount: number;
  unnamedWaterwaySegmentsCount: number;
  identifiedWaterwaysCount: number;
  /** Longitud total estrictamente recortada dentro del círculo de estudio (km) — null si la categoría no está disponible */
  totalWaterwayLengthKm: number | null;
  /** Longitud total sin recortar de los tramos recuperados (referencia) — null si no está disponible */
  totalUnclippedWayLengthKm: number | null;
  riverCount: number;
  streamCount: number;
  canalCount: number;
  drainCount: number;
  ditchCount: number;
  waterBodyCount: number | null;
  damOrReservoirCount: number | null;
  /** Densidad de la red cartografiada = longitud recortada / área círculo (km/km²) — null si la categoría no está disponible */
  estimatedDrainageDensityKmPerKm2: number | null;
  nearestWaterway: HydroWaterwayFeature | null;
  nearestWaterBody: HydroWaterBodyFeature | null;
  endpointUsed: string;
  queriedAt: string;
  fromCache: boolean;
  diagnostics: HydrologyQueryDiagnostics;
}

export interface RiverDischargePoint {
  date: string;
  dischargeM3s: number | null;
  meanM3s: number | null;
  medianM3s: number | null;
  minM3s: number | null;
  maxM3s: number | null;
  p25M3s: number | null;
  p75M3s: number | null;
  isForecast: boolean;
}

export interface GlofasDischargeData {
  status: 'idle' | 'loading' | 'success' | 'no_data' | 'error';
  queryCoordinates: Coordinates | null;
  gridLatitude: number | null;
  gridLongitude: number | null;
  /** Celda efectiva aproximada del modelo GloFAS v4 (~0.05° × 0.05°) */
  cellBounds: GeoBounds | null;
  distanceToGridKm: number | null;
  bearingToGridCompass: string | null;
  latestDischargeM3s: number | null;
  latestMedianM3s: number | null;
  latestP25M3s: number | null;
  latestP75M3s: number | null;
  latestMinM3s: number | null;
  latestMaxM3s: number | null;
  mean30dM3s: number | null;
  max30dM3s: number | null;
  forecastMeanM3s: number | null;
  forecastMaxM3s: number | null;
  validPastDays: number;
  totalPastDays: number;
  validForecastDays: number;
  totalForecastDays: number;
  series: RiverDischargePoint[];
  sourceLabel: string;
  disclaimer: string;
  floodRiskDisclaimer: string;
  fromCache?: boolean;
  errorMessage?: string;
}

export type HydroWmsLayerId =
  | 'conagua_cuencas_2020'
  | 'inegi_red_hidro_250k'
  | 'inegi_siatl_etiquetas';

export interface HydroWmsLayerDefinition {
  id: HydroWmsLayerId;
  label: string;
  shortLabel: string;
  agency: string;
  baseUrl: string;
  layersParam: string;
  version: '1.1.1' | '1.3.0';
  description: string;
  defaultOpacity: number;
}

export interface HydroOverlayConfig {
  showBasinPolygon: boolean;
  showOsmWaterways: boolean;
  showOsmWaterBodies: boolean;
  showSearchRadius: boolean;
  showGlofasCell: boolean;
  activeWmsLayers: HydroWmsLayerId[];
  wmsOpacity: number;
}

export type UserHydroLayerCategory = 'basins' | 'subbasins' | 'waterways' | 'waterBodies';

export interface UserImportedHydroLayer {
  fileName: string;
  format: 'geojson' | 'kml' | 'fgb';
  featureCount: number;
  geojson: GeoJSON.FeatureCollection;
  bounds: GeoBounds;
  category?: UserHydroLayerCategory;
  targetSource?: HydroConcreteSourceId;
  /** Bytes originales cuando se importa FlatGeobuf (.fgb) para reutilizar índice espacial R-Tree en consultas por radio */
  rawFgbBytes?: Uint8Array;
  loadedAt?: string;
  hasLineFeatures?: boolean;
  hasPolygonFeatures?: boolean;
  hasPointFeatures?: boolean;
}

export type UserHydroVectorLayersMap = Partial<Record<UserHydroLayerCategory, UserImportedHydroLayer>>;

export interface HydrologyAnalysisState {
  referenceYear: ConaguaReferenceYear;
  hydroSourceMode: HydroSourceOptionId;
  basinStatus: 'idle' | 'loading' | 'success' | 'outside_mexico' | 'error';
  basinMatch: ConaguaBasinMatch | null;
  basinError: string | null;
  datasetMeta: {
    source: string;
    sourceUrl: string;
    dofDate: string;
    featureCount: number;
    availableYears: ConaguaReferenceYear[];
    topologyAudit: ConaguaTopologyAuditMetadata | null;
  } | null;

  networkStatus: HydroNetworkQueryStatus;
  networkData: LocalHydroNetworkSummary | null;
  networkError: string | null;
  networkDiagnostics: HydrologyQueryDiagnostics | null;
  retryingCategory: 'waterways' | 'waterBodies' | null;
  searchRadiusKm: number;

  dischargeData: GlofasDischargeData;

  overlayConfig: HydroOverlayConfig;
  /** Capas vectoriales subidas por el usuario por categoría (cuencas, subcuencas, red hídrica, cuerpos de agua) */
  userVectorLayers: UserHydroVectorLayersMap;
  /** Visibilidad independiente en mapa 2D y exportaciones por categoría de capa vectorial del usuario */
  userVectorLayerVisibility: Record<UserHydroLayerCategory, boolean>;
  /** Capa vectorial principal importada (compatibilidad) */
  importedLayer: UserImportedHydroLayer | null;
  /** Datasets locales cargados por fuente alternativa */
  sourceDatasets: Partial<Record<HydroConcreteSourceId, UserImportedHydroLayer>>;
  /** Catálogo estático alojado en public/data/hydro_sources_manifest.json */
  manifestEntries: HydroStaticManifestEntry[];
  importError: string | null;
}
