import type { Coordinates } from '../types';
import type { GeoBounds } from './terrain';

export type HydrologicVertiente =
  | 'Pacífico'
  | 'Golfo de México y Mar Caribe'
  | 'Interior (Endorreica)';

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

/**
 * Registro compacto de una cuenca oficial CONAGUA (DOF 21 de septiembre de 2020)
 * servido desde public/data/conagua_cuencas_2020.json (extraído de IDEFOR/CONAFOR geonode:cuencas_disp2020_ll).
 */
export interface ConaguaBasinRecord {
  id: number; // id_cuenca oficial CONAGUA (p.ej. 2670)
  rh: number; // Región Hidrológica (1..37)
  nom: string; // nom_cuenca oficial
  rhaId: number; // id_rha (1..13)
  rhaNom: string; // nom_rha oficial
  subId: number; // id_subcue
  subNom: string; // nomsubcu
  clasif: string; // "Con disponibilidad" | "Sin disponibilidad"
  volDisp: number | null; // hm³/año (millones de m³ anuales)
  areaKm2: number | null;
  perimKm: number | null;
  fechaDof: string;
  ano: number;
  nota: string;
  bbox: [number, number, number, number]; // [west, south, east, north]
  polys: [number, number][][][]; // MultiPolygon: array de polígonos -> array de anillos -> [lng, lat][]
}

export interface ConaguaBasinsDataset {
  source: string;
  sourceUrl: string;
  dofDate: string;
  year: number;
  crs: string;
  simplificationDeg: number;
  featureCount: number;
  basins: ConaguaBasinRecord[];
}

export interface ConaguaBasinMatch {
  basin: ConaguaBasinRecord;
  region: ConaguaHydrologicRegionInfo;
  rha: ConaguaRhaInfo;
  bounds: GeoBounds;
  centroid: Coordinates;
  hasDistinctSubbasin: boolean;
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
}

export type WaterwayKind = 'river' | 'stream' | 'canal' | 'drain' | 'other';

export interface HydroWaterwayFeature {
  id: string;
  name: string;
  hasOfficialName: boolean;
  kind: WaterwayKind;
  kindLabel: string;
  intermittent: 'perennial' | 'intermittent' | 'unknown';
  lengthKm: number;
  distanceKm: number;
  bearingDeg: number;
  bearingCompass: string;
  geometry: [number, number][]; // [lat, lng][]
  source: 'OpenStreetMap (Overpass API)';
}

export type WaterBodyKind =
  | 'reservoir'
  | 'dam'
  | 'lake'
  | 'lagoon'
  | 'pond'
  | 'wetland'
  | 'water';

export interface HydroWaterBodyFeature {
  id: string;
  name: string;
  hasOfficialName: boolean;
  kind: WaterBodyKind;
  kindLabel: string;
  areaHa: number | null;
  distanceKm: number;
  bearingDeg: number;
  bearingCompass: string;
  center: Coordinates;
  rings: [number, number][][]; // anillos [lat, lng][] si es polígono
  source: 'OpenStreetMap (Overpass API)';
}

export interface LocalHydroNetworkSummary {
  radiusKm: number;
  searchAreaKm2: number;
  waterways: HydroWaterwayFeature[];
  waterBodies: HydroWaterBodyFeature[];
  totalWaterwayLengthKm: number;
  riverCount: number;
  streamCount: number;
  canalCount: number;
  waterBodyCount: number;
  damOrReservoirCount: number;
  estimatedDrainageDensityKmPerKm2: number;
  nearestWaterway: HydroWaterwayFeature | null;
  nearestWaterBody: HydroWaterBodyFeature | null;
  endpointUsed: string;
  queriedAt: string;
}

export interface RiverDischargePoint {
  date: string;
  dischargeM3s: number | null;
  meanM3s: number | null;
  maxM3s: number | null;
  isForecast: boolean;
}

export interface GlofasDischargeData {
  status: 'idle' | 'loading' | 'success' | 'error';
  gridLatitude: number | null;
  gridLongitude: number | null;
  latestDischargeM3s: number | null;
  mean30dM3s: number | null;
  max30dM3s: number | null;
  series: RiverDischargePoint[];
  sourceLabel: string;
  disclaimer: string;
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
  activeWmsLayers: HydroWmsLayerId[];
  wmsOpacity: number;
}

export interface UserImportedHydroLayer {
  fileName: string;
  format: 'geojson' | 'kml';
  featureCount: number;
  geojson: GeoJSON.FeatureCollection;
  bounds: GeoBounds;
}

export interface HydrologyAnalysisState {
  basinStatus: 'idle' | 'loading' | 'success' | 'outside_mexico' | 'error';
  basinMatch: ConaguaBasinMatch | null;
  basinError: string | null;
  datasetMeta: {
    source: string;
    sourceUrl: string;
    dofDate: string;
    featureCount: number;
  } | null;

  networkStatus: 'idle' | 'loading' | 'success' | 'error';
  networkData: LocalHydroNetworkSummary | null;
  networkError: string | null;
  searchRadiusKm: number;

  dischargeData: GlofasDischargeData;

  overlayConfig: HydroOverlayConfig;
  importedLayer: UserImportedHydroLayer | null;
  importError: string | null;
}
