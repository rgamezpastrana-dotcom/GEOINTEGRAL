import type {
  AllEt0MethodsResult,
  KoppenGeigerClassification,
  OmbrothermicAnalysis,
} from './types/bioclimate';

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface DMSCoordinate {
  degrees: number;
  minutes: number;
  seconds: number;
  direction: 'N' | 'S' | 'E' | 'O' | 'W';
  formatted: string;
}

export interface DMSData {
  lat: DMSCoordinate;
  lng: DMSCoordinate;
  fullFormatted: string;
}

export interface UTMData {
  zone: number;
  hemisphere: 'N' | 'S';
  easting: number; // Coordenada X (Este)
  northing: number; // Coordenada Y (Norte)
  centralMeridian: number;
  convergenceDeg: number;
  scaleFactor: number;
  formatted: string;
}

export type OpenBasemapId =
  | 'osm'
  | 'topo'
  | 'positron'
  | 'satellite'
  | 'hybrid';

export interface ElevationData {
  elevationMeters: number | null;
  resolutionMeters?: number | null;
  source: 'open-meteo' | 'estimated';
  status: 'loading' | 'success' | 'error';
}

export interface MonthlyClimate {
  month: string;
  tempAvg: number;
  tempMax: number;
  tempMin: number;
  precipitationMm: number;
  validYearsTemp?: number;
  validYearsPrecip?: number;
  validYearsHumidity?: number;
  et0FaoMm?: number | null;
  validYearsEt0?: number;
  isTempRangeEstimated?: boolean;
}

export interface EnriquetaGarciaClimate {
  formula: string; // e.g., "C(w1)(w)(b')ig"
  climateName: string; // e.g., "Templado subhúmedo con lluvias en verano"
  mainGroup: string; // A (Cálido), A(C)/(A)C (Semicálido), B (Seco), C (Templado), C(E) / E (Semifrío/Frío)
  moistureSubtype: string; // w0, w1, w2, m, f, etc.
  winterRainPercentage: number; // % de lluvia en meses fríos invernales
  winterRainCategory: string; // "(w)": <5%, "w": 5-10.2%, "(x')": >10.2%, "s": >36%
  ptQuotient: number; // Cociente P/T (mm/°C)
  thermalOscillation: number; // Diferencia entre mes más cálido y más frío
  thermalOscillationCategory: string; // i (<5°C), i' (5-7°C), e (7-14°C), e' (>14°C)
  summerType: string; // a (verano cálido), b/b' (verano fresco), c
  gangesRegime: boolean; // Marcha tipo Ganges (mes más cálido antes del solsticio de verano)
  canicula: boolean; // Presencia de sequía intraestival / canícula
  detailedDescription: string;
  stationSiteNote: string; // Nota del sitio del cual se expresan los valores
  aridityLimitMm?: number; // Límite de aridez r de Köppen–García en mm
  hemisphere?: 'N' | 'S';
  bibliographicReference?: string;
}

export type StationProvenanceStatus =
  | 'unverified_internal_reference'
  | 'verified_primary_source';

export interface StationVerification {
  stationId: string;
  stationName: string;
  state: string;
  municipality?: string;
  distanceKm: number;
  bearingDeg: number;
  bearingCompass: string;
  stationElevationMeters: number;
  altitudeDeltaMeters: number;
  officialFormula: string;
  officialClimateName: string;
  annualMeanTemp: number;
  annualPrecipitation: number;
  ptQuotient: number;
  winterRainPercentage: number;
  thermalOscillation: number;
  sourceAgency: string;
  notes: string;
  catalogOrigin: 'internal_reference_catalog';
  documentaryReference: string;
  climatologicalPeriod: string;
  sourceUrl: string | null;
  consultedDate: string | null;
  provenanceStatus: StationProvenanceStatus;
}

export interface VariableValidYearsRange {
  min: number;
  max: number;
}

export interface ClimateSourceMetadata {
  providerName: string;
  modelId: string;
  dataset: string;
  period: string;
  yearsCount: number;
  validYearsByVariable?: {
    temperature: VariableValidYearsRange;
    precipitation: VariableValidYearsRange;
    humidity: VariableValidYearsRange | null;
    et0?: VariableValidYearsRange | null;
  };
  spatialResolution: string;
  gridElevationMeters: number | null;
  tempRangeMethod: 'direct_daily_mean' | 'diurnal_range_derived';
  humidityAvailable: boolean;
  et0FaoAvailable?: boolean;
  isFallback: boolean;
}

export type ClimateCategoricalMatch =
  | 'same_group'
  | 'adjacent_group'
  | 'different_group'
  | 'no_reference_station';

export interface ClimateQuantitativeComparison {
  tempDiffC: number; // Reanálisis - Estación (°C)
  precipDiffMm: number; // Reanálisis - Estación (mm)
  precipDiffPct: number | null; // ((Reanálisis - Estación) / Estación) * 100 (%)
  ptDiff: number; // Reanálisis P/T - Estación P/T
  altitudeDeltaMeters: number; // Sitio - Estación (m)
}

export interface DoubleVerificationData {
  status: 'full_concordance' | 'topographic_variation' | 'microclimate_transition' | 'international' | 'unverified';
  verdictTitle: string;
  verdictDescription: string;
  categoricalMatch: ClimateCategoricalMatch;
  categoricalMatchLabel: string;
  primaryGroupCode: string;
  stationGroupCode: string | null;
  quantitativeComparison: ClimateQuantitativeComparison | null;
  isInternalCatalog: boolean;
  catalogDisclaimer: string;
  isMexicoTerritory: boolean;
  primarySource: {
    name: string;
    modelId: string;
    period: string;
    spatialResolution?: string;
    gridElevationMeters?: number | null;
    annualMeanTemp: number;
    annualPrecipitation: number;
    ptQuotient: number;
    formula: string;
    climateName: string;
  };
  stationSource?: StationVerification | null;
  zeroInventionDisclaimer: string;
}

export interface ClimateData {
  annualMeanTemp: number;
  annualMaxTemp: number;
  annualMinTemp: number;
  annualPrecipitation: number;
  annualEt0FaoMm?: number | null;
  avgHumidity: number | null;
  climateType: string;
  description: string;
  monthly: MonthlyClimate[];
  koppenGeiger?: KoppenGeigerClassification | null;
  garcia?: EnriquetaGarciaClimate;
  ombrothermic?: OmbrothermicAnalysis | null;
  et0Methods?: AllEt0MethodsResult;
  doubleVerification?: DoubleVerificationData;
  sourceMetadata?: ClimateSourceMetadata;
  isMexicoTerritory?: boolean;
  stationNote: string;
  status: 'loading' | 'success' | 'error';
  errorMessage?: string;
}

export interface TerrestrialRoute {
  status: 'idle' | 'loading' | 'success' | 'no_route' | 'error';
  destinationId: string;
  destinationName: string;
  destinationCoords: Coordinates;
  distanceKm: number;
  durationText: string;
  durationMinutes: number;
  sinuosityFactor: number; // Distancia ruta / Distancia geodésica
  summaryRoads: string;
  path: Coordinates[];
  steps?: string[];
  errorMessage?: string;
}

export interface NearbyLocality {
  id: string;
  name: string;
  type: string;
  lat: number;
  lng: number;
  distanceKm: number;
  bearingDeg: number;
  bearingCompass: string;
  bearingQuadrant: string;
}

export interface SearchMatchOption {
  id: string;
  name: string;
  formattedAddress: string;
  administrativeArea?: string;
  country?: string;
  coordinates: Coordinates;
  type?: string;
}

export interface LocationReport {
  coordinates: Coordinates;
  address: string;
  country: string;
  administrativeArea: string;
  localityName: string;
  dms: DMSData;
  utm: UTMData;
  elevation: ElevationData;
  climate: ClimateData;
  nearbyLocalities: NearbyLocality[];
  terrestrialRoute?: TerrestrialRoute | null;
  timestamp: string;
}
