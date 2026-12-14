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

export interface GeoBounds {
  north: number;
  south: number;
  east: number;
  west: number;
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
  tri: number | null;
  triClass: string;
  tpi: number | null;
  tpiClass: string;
  curvatureGeneral: number | null;
  curvatureProfile: number | null;
  curvaturePlan: number | null;
  curvatureClass: string;
  sourceName: string;
  crsLabel: string;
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
  /** Polígono(s) exterior(es) en orden [lng, lat] (WGS84) */
  rings: Array<Array<[number, number]>>;
  bounds: GeoBounds;
  center?: Coordinates;
  radiusMeters?: number;
}

export interface SurfaceRasterExportSnapshot {
  width: number;
  height: number;
  bounds: GeoBounds;
  layerId: TerrainLayerId;
  values: Float32Array;
  noDataValue: number;
  crsCode: string;
}

export interface SurfaceAnalysisResult {
  status: 'idle' | 'running' | 'success' | 'error';
  progress: number;
  geometryLabel: string;
  areaKm2: number;
  areaHa: number;
  totalPixels: number;
  validPixels: number;
  noDataPixels: number;
  cellSizeMeters: number;
  sourceName: string;
  crsLabel: string;
  elevationStats: NumericSummaryStats | null;
  slopeDegStats: NumericSummaryStats | null;
  slopePctMean: number | null;
  triStats: NumericSummaryStats | null;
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
  surfaceLength3DM: number;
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
  total3DM: number;
  minElevationM: number | null;
  maxElevationM: number | null;
  elevationGainM: number;
  elevationLossM: number;
  netElevationChangeM: number | null;
  meanSlopeDeg: number | null;
  maxSlopeDeg: number | null;
  validSamplesCount: number;
  noDataSamplesCount: number;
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
