import type { Coordinates } from '../types';
import type { GeoBounds, PolygonWithHoles } from './terrain';

export type AoiDelimiterTab = 'site' | 'draw' | 'import' | 'territorial';

export type AoiMethodType =
  | 'site_buffer'
  | 'draw_circle'
  | 'draw_rectangle'
  | 'draw_polygon'
  | 'import_geojson'
  | 'import_kml'
  | 'import_kmz'
  | 'import_shapefile'
  | 'territorial_municipio'
  | 'territorial_anp'
  | 'territorial_cuenca'
  | 'territorial_subcuenca';

export type AoiDrawMode = 'none' | 'circle' | 'rectangle' | 'polygon' | 'edit_vertices';

export type AoiTerritorialCategory = 'municipio' | 'anp' | 'cuenca' | 'subcuenca';

export interface AoiStyleConfig {
  strokeColor: string;
  fillOpacity: number; // 0.05 a 0.75
  visible: boolean;
}

export const AOI_COLOR_PRESETS: ReadonlyArray<{ label: string; hex: string }> = [
  { label: 'Esmeralda', hex: '#059669' },
  { label: 'Cian técnico', hex: '#0284c7' },
  { label: 'Ámbar', hex: '#d97706' },
  { label: 'Carmesí', hex: '#dc2626' },
  { label: 'Índigo', hex: '#4f46e5' },
  { label: 'Pizarra', hex: '#0f172a' },
] as const;

export const DEFAULT_AOI_STYLE: AoiStyleConfig = {
  strokeColor: '#059669',
  fillOpacity: 0.2,
  visible: true,
};

export const SITE_BUFFER_PRESETS_KM = [1, 5, 10, 20, 25, 50] as const;

/**
 * Área de Estudio (AOI) centralizada y compartida por todos los módulos de GeoATLAS.
 * Todas las geometrías internas están normalizadas en WGS84 (EPSG:4326) con orden [lng, lat]
 * y soporte completo para MultiPolygons y huecos interiores.
 */
export interface StudyAreaAoi {
  id: string;
  name: string;
  method: AoiMethodType;
  methodLabel: string;
  sourceName: string;
  sourceVersionOrDate: string | null;
  sourceUrl?: string | null;
  sourceNotes?: string | null;
  crsCode: string;
  crsLabel: string;
  originalCrsLabel?: string | null;
  /** Polígonos normalizados en WGS84 [lng, lat] con soporte para huecos */
  polygons: PolygonWithHoles[];
  /** Métricas geodésicas exactas sobre elipsoide WGS84 */
  areaKm2: number;
  areaHa: number;
  perimeterKm: number;
  centroid: Coordinates;
  bounds: GeoBounds;
  polygonCount: number;
  holeCount: number;
  vertexCount: number;
  /** Parámetros opcionales para círculos geodésicos */
  circleCenter?: Coordinates;
  circleRadiusKm?: number;
  /** Propiedades temáticas originales (municipio, ANP, cuenca, entidad importada) */
  attributes?: Record<string, string | number | boolean | null>;
  createdAt: string;
}

export interface AoiImportedFeatureCandidate {
  id: string;
  name: string;
  geometryType: 'Polygon' | 'MultiPolygon';
  polygons: PolygonWithHoles[];
  areaKm2: number;
  holeCount: number;
  properties: Record<string, string | number | boolean | null>;
}

export interface AoiImportParseResult {
  fileName: string;
  format: 'geojson' | 'kml' | 'kmz' | 'shapefile';
  formatLabel: string;
  originalCrsLabel: string;
  reprojectedToWgs84: boolean;
  features: AoiImportedFeatureCandidate[];
  warnings: string[];
}

export interface AoiDrawDraftState {
  mode: AoiDrawMode;
  /** Vértices de polígono en curso o esquina 1 de rectángulo o centro de círculo */
  vertices: Coordinates[];
  /** Radio preliminar en km cuando se dibuja círculo (clic centro + clic borde) */
  circleRadiusKm: number | null;
  /** Segunda esquina cuando se dibuja rectángulo */
  rectangleCorner: Coordinates | null;
  /** Polígonos editables cuando mode === 'edit_vertices' */
  editablePolygons: PolygonWithHoles[] | null;
}

export interface AoiTerritorialSearchItem {
  id: string;
  category: AoiTerritorialCategory;
  name: string;
  subtitle: string;
  stateName?: string;
  stateCode?: string;
  officialCode?: string;
  sourceName: string;
  sourceVersionOrDate: string;
  sourceUrl?: string;
  isOfficialSource: boolean;
  /** Carga perezosa o precargada del polígono completo en WGS84 */
  polygons?: PolygonWithHoles[];
  attributes?: Record<string, string | number | boolean | null>;
  /** Referencia interna para consulta remota (p. ej. FID ArcGIS o CVEGEO INEGI) */
  remoteRef?: {
    provider: 'inegi_wscatgeo' | 'conanp_arcgis' | 'conagua_local' | 'osm_nominatim';
    cveAgee?: string;
    cveAgem?: string;
    objectId?: number;
    serviceUrl?: string;
    osmGeoJson?: unknown;
  };
}
