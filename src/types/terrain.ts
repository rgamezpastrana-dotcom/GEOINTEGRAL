import type { Coordinates, DMSData, UTMData } from '../types';

export type ElevationSourceType = 'aws-terrarium' | 'local-geotiff';

export type TerrainLayerId =
  | 'none'
  | 'elevation'
  | 'slope_deg'
  | 'slope_pct'
  | 'aspect'
  | 'hillshade'
  | 'multidirectional_hillshade'
  | 'contours'
  | 'tri'
  | 'tpi'
  | 'curvature_general'
  | 'curvature_profile'
  | 'curvature_plan';

export type TerrainPaletteId =
  | 'imhof'
  | 'viridis'
  | 'magma'
  | 'spectral'
  | 'grayscale'
  | 'aspect_cyclic'
  | 'diverging_rdbu'
  | 'slope_risk';

export type TerrainClassificationMode = 'continuous' | 'custom_intervals';

export type TerrainMapViewMode = '2d' | '3d';

export type TerrainInteractionTool =
  | 'point'
  | 'profile'
  | 'circle'
  | 'rectangle'
  | 'polygon';

/** Variante de rugosidad topográfica */
export type RoughnessVariant = 'tri_riley' | 'tri_rms';

/** Radio de vecindad en celdas para TPI multiescala (1 = 3×3 estándar) */
export type TpiWindowRadius = 1 | 2 | 3 | 5 | 10;

/** Resolución de análisis independiente del zoom de visualización del mapa */
export type AnalysisResolutionZoom = 'auto' | 11 | 12 | 13 | 14 | 15;

/** Modalidad de cálculo para perfiles topográficos */
export type ProfileAnalysisMode = 'fast' | 'detailed';

/** Completitud de la ventana 3×3 usada en derivadas locales */
export type WindowCompleteness = 'complete_3x3' | 'partial_edge';

export interface GeoBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

export interface ProjectedBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface NativeGridMetadata {
  crsCode: string;
  epsgCode: number | null;
  isProjected: boolean;
  bounds: ProjectedBounds; // [minX, minY, maxX, maxY] en unidades nativas (metros si proyectado, grados si geográfico)
  linearUnitToMeters: number;
}

export interface PolygonWithHoles {
  /** Anillo exterior en orden [lng, lat] (WGS84) o [x, y] (CRS proyectado) */
  outer: Array<[number, number]>;
  /** Anillos interiores (huecos / exclusiones) */
  holes: Array<Array<[number, number]>>;
}

export interface MapFitBoundsRequest {
  bounds: GeoBounds;
  requestId: number;
  source?: 'local-dem' | 'vector';
  label?: string;
}

export interface ReliefStatusFeedback {
  kind: 'info' | 'loading' | 'success' | 'error';
  message: string;
}

export interface TerrainSourceMetadata {
  id: ElevationSourceType;
  name: string;
  provider: string;
  crsCode: string;
  crsName: string;
  isProjected: boolean;
  nativeResolutionText: string;
  /** Resolución nativa nominal del MDE (m/píxel) */
  nativeResolutionMeters?: number | null;
  /** Resolución efectiva de muestreo aplicada al análisis (m/píxel) */
  effectiveResolutionMeters?: number | null;
  approxResolutionMeters: number | null;
  bounds: GeoBounds;
  elevationUnits: string;
  noDataValue: number | null;
  verticalDatum: string;
  width?: number;
  height?: number;
  fileName?: string;
  attribution: string;
  verticalAccuracyNote: string;
  isAvailable: boolean;
}

export interface TerrainLayerConfig {
  activeLayer: TerrainLayerId;
  paletteId: TerrainPaletteId;
  opacity: number; // 0 a 1
  classificationMode: TerrainClassificationMode;
  customBreaks: number[];
  domainMin: number | null;
  domainMax: number | null;
  contourIntervalM: number;
  majorContourMultiple: number;
  showContourLabels: boolean;
  hillshadeAzimuth: number; // grados (0-360, por defecto 315 NW)
  hillshadeAltitude: number; // grados (5-85, por defecto 45)
  roughnessVariant: RoughnessVariant;
  tpiRadiusCells: TpiWindowRadius;
}

export interface Terrain3DConfig {
  exaggeration: number; // 0.5 a 3.0 (solo visualización; nunca afecta cálculos científicos)
  pitch: number; // 0 a 75 grados
  bearing: number; // -180 a 180 grados
  drapeThematicLayer: boolean;
}

export interface PointMorphometryResult {
  status: 'idle' | 'loading' | 'success' | 'nodata' | 'error';
  coordinates: Coordinates;
  dms: DMSData;
  utm: UTMData;
  elevationM: number | null;
  slopeDeg: number | null;
  slopePct: number | null;
  slopeClass: string;
  aspectDeg: number | null;
  aspectCompass: string;
  /** Valor de rugosidad activo según roughnessVariant */
  tri: number | null;
  /** TRI de Riley et al. (1999): sqrt(sum((zi - z0)^2)) */
  triRiley: number | null;
  /** Rugosidad RMS: sqrt((1/N) * sum((zi - z0)^2)) */
  triRms: number | null;
  roughnessVariant: RoughnessVariant;
  triClass: string;
  /** TPI calculado con el radio tpiRadiusCells */
  tpi: number | null;
  tpiRadiusCells: TpiWindowRadius;
  tpiRadiusMeters: number | null;
  tpiClass: string;
  curvatureGeneral: number | null;
  curvatureProfile: number | null;
  curvaturePlan: number | null;
  curvatureClass: string;
  /** Indica si las derivadas usaron ventana 3×3 completa (8 vecinos) o diferencias parciales en borde */
  windowCompleteness: WindowCompleteness;
  validNeighborsCount: number;
  sourceName: string;
  crsLabel: string;
  /** Resolución nativa nominal del MDE (m/píxel) */
  nativeResolutionM: number | null;
  /** Resolución efectiva de muestreo empleada en el cálculo (m/píxel) */
  spatialResolutionM: number | null;
  verticalAccuracyNote: string;
  errorMessage?: string;
}

export interface NumericSummaryStats {
  min: number;
  max: number;
  mean: number;
  median: number;
  stdDev: number;
  q25: number;
  q75: number;
  range: number;
}

export interface HistogramBin {
  from: number;
  to: number;
  label: string;
  count: number;
  percent: number;
}

export interface AspectSectorStat {
  sector: string;
  label: string;
  azimuthCenter: number | null; // null para plano
  count: number;
  percent: number;
}

export interface HypsometricPoint {
  relativeArea: number; // a/A (0 a 1)
  relativeHeight: number; // h/H (0 a 1)
  elevationM: number;
}

export interface SurfaceGeometrySelection {
  mode: 'circle' | 'rectangle' | 'polygon' | 'geojson';
  label: string;
  /** Anillos exteriores en orden [lng, lat] (WGS84) — conservado por compatibilidad */
  rings: Array<Array<[number, number]>>;
  /** Polígonos completos con anillos exteriores y huecos interiores (WGS84 [lng, lat]) */
  polygons: PolygonWithHoles[];
  bounds: GeoBounds;
  center?: Coordinates;
  radiusMeters?: number;
  /** Indica si la geometría fue generada mediante geodesia sobre elipsoide WGS84 */
  isGeodesicCircle?: boolean;
}

export interface SurfaceRasterExportSnapshot {
  width: number;
  height: number;
  bounds: GeoBounds;
  projectedBounds?: ProjectedBounds | null;
  epsgCode?: number | null;
  isProjected?: boolean;
  layerId: TerrainLayerId;
  values: Float32Array;
  noDataValue: number;
  crsCode: string;
}

export interface SurfaceAnalysisResult {
  status: 'idle' | 'running' | 'success' | 'error';
  progress: number;
  geometryLabel: string;
  /** Superficie geométrica exacta de la unión de polígonos menos huecos (km²) */
  areaKm2: number;
  /** Superficie geométrica exacta (ha) */
  areaHa: number;
  /** Superficie con cobertura ráster (píxeles dentro del polígono que intersectan el MDE, km²) */
  rasterCoveredAreaKm2: number;
  /** Superficie con datos altimétricos válidos excluyendo NoData (km²) */
  validDataAreaKm2: number;
  /** Porcentaje de cobertura válida respecto a la superficie geométrica (%) */
  validCoveragePercent: number;
  /** Número de polígonos y huecos interiores preservados */
  polygonCount: number;
  holeCount: number;
  totalPixels: number;
  validPixels: number;
  noDataPixels: number;
  /** Píxeles evaluados con ventana 3×3 completa (8 vecinos válidos) */
  completeWindowPixels: number;
  /** Píxeles evaluados con diferencias parciales en borde / adyacentes a NoData */
  partialEdgePixels: number;
  /** Resolución nativa nominal del MDE (m/píxel) */
  nativeResolutionMeters: number | null;
  /** Resolución efectiva de muestreo del análisis (m/píxel) */
  cellSizeMeters: number;
  verticalAccuracyNote: string;
  sourceName: string;
  crsLabel: string;
  roughnessVariant: RoughnessVariant;
  tpiRadiusCells: TpiWindowRadius;
  elevationStats: NumericSummaryStats | null;
  slopeDegStats: NumericSummaryStats | null;
  slopePctMean: number | null;
  /** Estadísticas de la variante de rugosidad seleccionada */
  triStats: NumericSummaryStats | null;
  triRileyStats: NumericSummaryStats | null;
  triRmsStats: NumericSummaryStats | null;
  tpiMean: number | null;
  elevationHistogram: HistogramBin[];
  slopeDistribution: HistogramBin[];
  aspectDistribution: AspectSectorStat[];
  hypsometricCurve: HypsometricPoint[];
  hypsometricIntegral: number | null;
  rasterSnapshot?: SurfaceRasterExportSnapshot | null;
  geoJsonFeature?: Record<string, unknown> | null;
  errorMessage?: string;
}

export interface ProfileSamplePoint {
  index: number;
  lat: number;
  lng: number;
  distanceHorizontalM: number;
  /** Distancia 3D acumulada calculada exclusivamente sobre tramos con elevación válida */
  distance3DM: number;
  elevationM: number | null;
  slopeDeg: number | null;
  slopePct: number | null;
}

export interface ProfileSegmentSummary {
  index: number;
  fromDistanceM: number;
  toDistanceM: number;
  horizontalLengthM: number;
  /** Longitud 3D calculada sobre subtramos válidos (null si el tramo carece de datos altimétricos) */
  surfaceLength3DM: number | null;
  missingElevationHorizontalM: number;
  deltaElevationM: number | null;
  slopeDeg: number | null;
  slopePct: number | null;
  direction: 'ascenso' | 'descenso' | 'llano' | 'sin_datos';
}

export interface TopographicProfileResult {
  status: 'idle' | 'running' | 'success' | 'error';
  progress: number;
  vertices: Coordinates[];
  samples: ProfileSamplePoint[];
  segments: ProfileSegmentSummary[];
  totalHorizontalM: number;
  /** Distancia tridimensional calculada ÚNICAMENTE sobre segmentos con datos altimétricos válidos */
  total3DM: number;
  /** Longitud horizontal cubierta por segmentos con elevación válida */
  validHorizontalM: number;
  /** Longitud horizontal correspondiente a segmentos con datos altimétricos faltantes (NoData) */
  missingElevationHorizontalM: number;
  /** Número de segmentos elementales con información altimétrica faltante */
  missingElevationSegmentsCount: number;
  /** Modalidad de análisis utilizada */
  profileMode: ProfileAnalysisMode;
  /** Intervalo de muestreo solicitado por el usuario (m), o null si automático */
  requestedIntervalM: number | null;
  /** Separación real promedio entre muestras consecutivas (m) */
  actualSpacingM: number;
  /** Número total de muestras generadas */
  totalSamplesCount: number;
  minElevationM: number | null;
  maxElevationM: number | null;
  elevationGainM: number;
  elevationLossM: number;
  netElevationChangeM: number | null;
  meanSlopeDeg: number | null;
  maxSlopeDeg: number | null;
  validSamplesCount: number;
  noDataSamplesCount: number;
  nativeResolutionMeters: number | null;
  cellSizeMeters: number;
  sourceName: string;
  crsLabel: string;
  geoJsonFeature?: Record<string, unknown> | null;
  errorMessage?: string;
}

export interface ContourPolyline {
  elevationM: number;
  isMajor: boolean;
  /** Coordenadas geográficas [lat, lng] */
  points: Array<[number, number]>;
  labelPoint?: [number, number];
}

export interface TerrainLayerDefinition {
  id: TerrainLayerId;
  label: string;
  shortLabel: string;
  unit: string;
  defaultPalette: TerrainPaletteId;
  defaultDomain: [number, number];
  defaultBreaks: number[];
  algorithm: string;
  formulaText: string;
  reference: string;
  limitations: string;
}
