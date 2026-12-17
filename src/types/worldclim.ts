import type { Coordinates } from '../types';
import type { GeoBounds } from './terrain';

export type WorldClimBioCode =
  | 'BIO1'
  | 'BIO2'
  | 'BIO3'
  | 'BIO4'
  | 'BIO5'
  | 'BIO6'
  | 'BIO7'
  | 'BIO8'
  | 'BIO9'
  | 'BIO10'
  | 'BIO11'
  | 'BIO12'
  | 'BIO13'
  | 'BIO14'
  | 'BIO15'
  | 'BIO16'
  | 'BIO17'
  | 'BIO18'
  | 'BIO19';

export type WorldClimVariableGroup = 'temperature' | 'precipitation';
export type WorldClimRampKind =
  | 'temperature'
  | 'thermal_range'
  | 'precipitation'
  | 'precip_seasonality';

export interface WorldClimVariableDefinition {
  code: WorldClimBioCode;
  bandIndex: number; // 0-based (0..18)
  bandNumber: number; // 1-based (1..19)
  gdalBandName: string; // wc2.1_30s_bio_1..19
  group: WorldClimVariableGroup;
  nameEs: string;
  shortNameEs: string;
  nameEn: string;
  unit: string;
  decimals: number;
  descriptionEs: string;
  rampKind: WorldClimRampKind;
  /** Rango oficial nacional verificado en GDAL_METADATA de MEX_wc2.1_30s_bio.tif */
  nationalMin: number;
  nationalMax: number;
}

export interface WorldClimTileEntry {
  id: string;
  row: number;
  col: number;
  path: string;
  width: number;
  height: number;
  colOffset: number;
  rowOffset: number;
  bounds: GeoBounds;
  validPixels: number;
  totalPixels: number;
  coveragePct: number;
  sizeBytes: number;
}

export interface WorldClimTileIndex {
  schemaVersion: string;
  dataset: string;
  period: string;
  isoCountry: string;
  sourceUrl: string;
  sourceDocsUrl: string;
  bioclimDocsUrl: string;
  sourceLastModified: string;
  sourceCorsAllowed: boolean;
  sourceRangeSupported: boolean;
  generatedAt: string;
  crs: string;
  crsName: string;
  rasterType: string;
  resolutionArcSec: number;
  resolutionDeg: number;
  approxResolutionMetersAtEquator: number;
  width: number;
  height: number;
  bandCount: number;
  bandOrder: string[];
  dataType: string;
  scaleFactor: number;
  offset: number;
  noDataValue: string;
  compression: string;
  predictor: number;
  interleave: string;
  tileSizePx: number;
  tileSizeDeg: number;
  bounds: GeoBounds;
  bandStats: Array<{
    band: number;
    name: string;
    min: number;
    max: number;
  }>;
  summary: {
    totalGridCells: number;
    tileCount: number;
    skippedOceanTiles: number;
    totalSizeBytes: number;
    totalSizeMB: number;
    maxTileSizeBytes: number;
    maxTileSizeMB: number;
    githubPagesSingleFileLimitMB: number;
    githubPagesSiteLimitMB: number;
    withinGitHubPagesLimits: boolean;
  };
  tiles: WorldClimTileEntry[];
}

export type WorldClimSourceMode = 'tiles_static' | 'local_geotiff' | 'custom_url';

export type WorldClimPointStatus =
  | 'idle'
  | 'loading'
  | 'ok'
  | 'nodata'
  | 'outside_coverage'
  | 'error';

export type WorldClimValueState = 'valid' | 'zero' | 'nodata' | 'outside_coverage' | 'error';

export interface WorldClimVariableReading {
  code: WorldClimBioCode;
  bandNumber: number;
  value: number | null;
  state: WorldClimValueState;
}

export interface WorldClimPointResult {
  status: WorldClimPointStatus;
  coordinates: Coordinates;
  queriedAt: string;
  sourceMode: WorldClimSourceMode;
  sourceLabel: string;
  tileId: string | null;
  tilePath: string | null;
  fromCache: boolean;
  crs: string;
  resolutionArcSec: number;
  resolutionDeg: number;
  pixelCol: number | null;
  pixelRow: number | null;
  pixelBounds: GeoBounds | null;
  validBandCount: number;
  readings: Record<WorldClimBioCode, WorldClimVariableReading>;
  errorMessage?: string;
}

export interface WorldClimSessionPoint {
  id: string;
  label: string;
  coordinates: Coordinates;
  result: WorldClimPointResult;
}

export type WorldClimColorScaleMode = 'national' | 'viewport';

export interface WorldClimMapOverlayConfig {
  activeVariable: WorldClimBioCode | 'none';
  opacity: number;
  scaleMode: WorldClimColorScaleMode;
  showPixelCell: boolean;
}

export interface WorldClimRenderedLayer {
  variable: WorldClimBioCode;
  dataUrl: string;
  bounds: GeoBounds;
  width: number;
  height: number;
  minValue: number;
  maxValue: number;
  validPixels: number;
  totalPixels: number;
  tileIds: string[];
  rawFloat32: Float32Array;
}

export type WorldClimZonalPolygonSource = 'drawn' | 'uploaded_geojson' | 'conagua_basin';

export interface WorldClimZonalPolygon {
  id: string;
  name: string;
  source: WorldClimZonalPolygonSource;
  sourceDetail: string;
  /** MultiPolygon en [lng, lat]: polygons[p][ring][vertex] (ring 0 = exterior, ring > 0 = huecos) */
  polygonsLngLat: [number, number][][][];
  bounds: GeoBounds;
}

export interface WorldClimZonalVariableStat {
  code: WorldClimBioCode;
  weightedMean: number | null;
  unweightedMean: number | null;
  min: number | null;
  max: number | null;
  median: number | null;
  weightedStdDev: number | null;
  unweightedStdDev: number | null;
  validPixels: number;
  noDataPixels: number;
  coveragePct: number;
}

export interface WorldClimZonalStatsResult {
  status: 'idle' | 'computing' | 'success' | 'nodata' | 'outside_coverage' | 'error';
  polygon: WorldClimZonalPolygon;
  computedAt: string;
  sourceMode: WorldClimSourceMode;
  sourceLabel: string;
  totalPixelsInPolygon: number;
  validPixelsBio1: number;
  coveragePct: number;
  validAreaKm2: number;
  polygonPixelAreaKm2: number;
  tileIds: string[];
  stats: Record<WorldClimBioCode, WorldClimZonalVariableStat>;
  errorMessage?: string;
}

export interface WorldClimBatchInputRow {
  rowIndex: number;
  id: string;
  lat: number;
  lng: number;
  originalAttributes: Record<string, string | number | boolean | null>;
}

export interface WorldClimBatchOutputRow extends WorldClimBatchInputRow {
  status: 'ok' | 'nodata' | 'outside_coverage' | 'error';
  tileId: string | null;
  pixelCol: number | null;
  pixelRow: number | null;
  values: Record<WorldClimBioCode, number | null>;
  errorMessage?: string;
}

export interface WorldClimBatchResult {
  status: 'idle' | 'processing' | 'success' | 'error';
  fileName: string;
  format: 'csv' | 'geojson';
  processedAt: string;
  totalRows: number;
  validRows: number;
  noDataRows: number;
  outsideCoverageRows: number;
  errorRows: number;
  tilesFetched: number;
  originalColumns: string[];
  rows: WorldClimBatchOutputRow[];
  errorMessage?: string;
}

export interface WorldClimUploadedFeatureOption {
  index: number;
  name: string;
  polygonsLngLat: [number, number][][][];
  bounds: GeoBounds;
}
