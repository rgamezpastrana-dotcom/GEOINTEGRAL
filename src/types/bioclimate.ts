import type { Coordinates } from '../types';

export type Et0Method = 'open_meteo_fao' | 'thornthwaite' | 'hargreaves_samani';

export type ClimateDiagramType = 'climogram' | 'bagnouls_gaussen' | 'walter_lieth';

export interface KoppenGeigerClassification {
  code: string;
  name: string;
  mainGroup: 'A' | 'B' | 'C' | 'D' | 'E';
  mainGroupLabel: string;
  precipSubgroup: string;
  tempSubgroup: string;
  aridityThresholdMm: number;
  hemisphere: 'N' | 'S';
  description: string;
  bibliographicReference: string;
}

export interface OmbrothermicMonthData {
  monthIndex: number; // 0..11
  month: string;
  tempAvg: number;
  precipitationMm: number;
  twoT: number; // 2 * T
  isDry: boolean; // P <= 2T
  isEqualityBoundary: boolean; // |P - 2T| < 1e-6
  isSubZeroTemp: boolean; // T < 0
  ombrothermicDeficitMm: number; // max(0, 2T - P)
  walterLiethRegime: 'dry' | 'humid' | 'perhumid';
}

export interface ConsecutiveMonthPeriod {
  startMonthIndex: number;
  endMonthIndex: number;
  startMonth: string;
  endMonth: string;
  lengthMonths: number;
  wrapsYearBoundary: boolean;
  label: string;
}

export interface OmbrothermicAnalysis {
  months: OmbrothermicMonthData[];
  dryMonthsCount: number;
  nonDryMonthsCount: number;
  dryMonthsPercentage: number;
  dryPeriodsCount: number;
  dryPeriods: ConsecutiveMonthPeriod[];
  maxConsecutiveDryMonths: number;
  peakDeficitMonth: {
    monthIndex: number;
    month: string;
    deficitMm: number;
  } | null;
  cumulativeOmbrothermicDeficitMm: number;
  hasSubZeroMonths: boolean;
  equalityBoundaryMonths: string[];
  methodologyNote: string;
  physicalDeficitDisclaimer: string;
}

export interface Et0SeriesResult {
  method: Et0Method;
  label: string;
  shortLabel: string;
  quantityKind: 'reference_et0' | 'potential_etp';
  quantityLabel: string;
  status: 'available' | 'unavailable';
  unavailableReason: string | null;
  monthlyMm: Array<number | null>;
  annualMm: number | null;
  validYearsMonthly?: Array<number | null>;
  validYearsRange?: { min: number; max: number } | null;
  period: string;
  source: string;
  equationSummary: string;
  limitationNote: string;
  usesEstimatedTempRange?: boolean;
}

export interface AllEt0MethodsResult {
  open_meteo_fao: Et0SeriesResult;
  thornthwaite: Et0SeriesResult;
  hargreaves_samani: Et0SeriesResult;
}

export type AridityIndexStatus = 'valid' | 'invalid_domain' | 'missing_data';

export interface AridityThresholdBand {
  label: string;
  range: string;
  colorHex: string;
}

export interface AridityIndexResult {
  id: 'de_martonne' | 'lang' | 'unep';
  name: string;
  symbol: string;
  equation: string;
  units: string;
  value: number | null;
  status: AridityIndexStatus;
  category: string | null;
  categoryCode: string | null;
  colorHex: string;
  scalePosition01: number | null; // 0 (más árido) .. 1 (más húmedo)
  validDomainDescription: string;
  invalidReason: string | null;
  sourceDescription: string;
  reference: string;
  thresholds: AridityThresholdBand[];
}

export interface AridityAnalysis {
  deMartonne: AridityIndexResult;
  lang: AridityIndexResult;
  unep: AridityIndexResult;
  et0MethodUsed: Et0Method;
  et0MethodLabel: string;
  et0AnnualMm: number | null;
  aridityVsDroughtNote: string;
}

export interface WaterBalanceMonth {
  monthIndex: number;
  month: string;
  precipitationMm: number;
  etpMm: number | null;
  balanceMm: number | null; // P - ETP
  potentialDeficitMm: number | null; // max(0, ETP - P)
  potentialSurplusMm: number | null; // max(0, P - ETP)
  hasDeficit: boolean;
}

export interface WaterBalanceAnalysis {
  method: Et0Method;
  methodLabel: string;
  quantityLabel: string;
  available: boolean;
  unavailableReason: string | null;
  months: WaterBalanceMonth[];
  annualPrecipMm: number;
  annualEtpMm: number | null;
  annualCumulativeDeficitMm: number | null;
  annualCumulativeSurplusMm: number | null;
  annualClimateBalanceMm: number | null;
  deficitMonthsCount: number | null;
  deficitPeriods: ConsecutiveMonthPeriod[];
  maxConsecutiveDeficitMonths: number | null;
  soilBalanceDisclaimer: string;
}

export type GlobalAridityLayerKind = 'ai_v3' | 'et0_v3' | 'custom';

export interface GlobalAridityV3Sample {
  layerKind: GlobalAridityLayerKind;
  sourceType: 'local_file' | 'cog_url';
  fileNameOrUrl: string;
  rawValue: number | null;
  scaleFactor: number;
  scaledValue: number | null;
  unepCategory: string | null;
  unepColorHex: string | null;
  noDataValue: number | null;
  isNoData: boolean;
  spatialResolutionArcSec: number | null;
  spatialResolutionText: string;
  crsText: string;
  referencePeriod: string;
  sampledCoords: Coordinates;
  pixelCol: number;
  pixelRow: number;
  rasterWidth: number;
  rasterHeight: number;
  comparisonNote: string;
}
