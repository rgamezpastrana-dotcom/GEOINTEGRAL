import { OpenBasemapId } from '../types';

export type BasemapKind = 'vector' | 'raster' | 'hypsometric';

export interface BasemapDefinition {
  id: OpenBasemapId;
  label: string;
  shortLabel: string;
  description: string;
  kind: BasemapKind;
  /** URL del estilo vectorial (OpenFreeMap / MapLibre GL) */
  styleUrl?: string;
  /** Plantilla de URL de teselas ráster o DEM Terrarium */
  tileUrlTemplate?: string;
  /** Constructor directo de URL de tesela para exportación Canvas CORS */
  buildTileUrl?: (z: number, x: number, y: number) => string;
  /** Capa transparente opcional de toponimia, límites y vías (EOX Overlay OSM) */
  overlayTileUrlTemplate?: string;
  buildOverlayTileUrl?: (z: number, x: number, y: number) => string;
  overlayMaxNativeZoom?: number;
  overlayOpacity?: number;
  maxZoom: number;
  maxNativeZoom: number;
  isDark: boolean;
  /** Atribución en HTML para el control de Leaflet */
  attributionHtml: string;
  /** Atribución en texto plano para exportaciones PNG 300 DPI y PDF */
  attributionText: string;
  /** Aviso de licencia o uso especial (ej. uso no comercial Sentinel-2) */
  licenseNote?: string;
}

export const DEFAULT_BASEMAP_ID: OpenBasemapId = 'positron';
export const FALLBACK_BASEMAP_ID: OpenBasemapId = 'osm';

const OPENFREEMAP_ATTR_HTML =
  '<a href="https://openfreemap.org" target="_blank" rel="noopener noreferrer">OpenFreeMap</a> ' +
  '&copy; <a href="https://openmaptiles.org" target="_blank" rel="noopener noreferrer">OpenMapTiles</a> ' +
  'Datos &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>';

const OPENFREEMAP_ATTR_TEXT = 'OpenFreeMap © OpenMapTiles • Datos © OpenStreetMap colaboradores (ODbL)';

const EOX_OVERLAY_URL =
  'https://tiles.maps.eox.at/wmts/1.0.0/overlay_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.png';
const buildEoxOverlayUrl = (z: number, x: number, y: number) =>
  `https://tiles.maps.eox.at/wmts/1.0.0/overlay_3857/default/GoogleMapsCompatible/${z}/${y}/${x}.png`;

export const OPENFREEMAP_LABELS_PRIMARY_STYLE_URL =
  'https://tiles.openfreemap.org/styles/liberty';

export const OPENFREEMAP_LABELS_FALLBACK_STYLE_URL =
  'https://tiles.openfreemap.org/styles/positron';

export const OPENFREEMAP_DEFAULT_GLYPHS_URL =
  'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';

export const OPENFREEMAP_DEFAULT_SPRITE_URL =
  'https://tiles.openfreemap.org/sprites/ofm_f384/ofm';

export const OPENFREEMAP_LABELS_OVERLAY = {
  id: 'openfreemap-vector-labels',
  label: 'Etiquetas geográficas (OpenFreeMap vectorial)',
  primaryStyleUrl: OPENFREEMAP_LABELS_PRIMARY_STYLE_URL,
  fallbackStyleUrl: OPENFREEMAP_LABELS_FALLBACK_STYLE_URL,
  glyphsUrl: OPENFREEMAP_DEFAULT_GLYPHS_URL,
  spriteUrl: OPENFREEMAP_DEFAULT_SPRITE_URL,
  attributionHtml:
    'Etiquetas: <a href="https://openfreemap.org" target="_blank" rel="noopener noreferrer">OpenFreeMap</a> ' +
    '&copy; <a href="https://openmaptiles.org" target="_blank" rel="noopener noreferrer">OpenMapTiles</a> ' +
    '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>',
  attributionText:
    'Etiquetas geográficas: OpenFreeMap © OpenMapTiles • Datos © OpenStreetMap colaboradores (ODbL)',
} as const;

export const OPEN_BASEMAPS: readonly BasemapDefinition[] = [
  {
    id: 'osm',
    label: 'OSM',
    shortLabel: 'OSM',
    description: 'OpenStreetMap Estándar (ráster abierto)',
    kind: 'raster',
    tileUrlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    buildTileUrl: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
    maxZoom: 19,
    maxNativeZoom: 19,
    isDark: false,
    attributionHtml:
      '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> colaboradores',
    attributionText: 'Cartografía base: © OpenStreetMap colaboradores (ODbL)',
  },
  {
    id: 'topo',
    label: 'Topográfico',
    shortLabel: 'Topográfico',
    description: 'Topográfico hipsométrico suave (MDE SRTM/Terrarium, curvas de nivel y relieve)',
    kind: 'hypsometric',
    tileUrlTemplate: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
    buildTileUrl: (z, x, y) =>
      `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`,
    overlayTileUrlTemplate: EOX_OVERLAY_URL,
    buildOverlayTileUrl: buildEoxOverlayUrl,
    overlayMaxNativeZoom: 14,
    overlayOpacity: 0.78,
    maxZoom: 18,
    maxNativeZoom: 15,
    isDark: false,
    attributionHtml:
      'Relieve hipsométrico: <a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noopener noreferrer">MDE AWS Open Data</a> (SRTM/GMTED/ETOPO1) | Toponimia: &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> / <a href="https://maps.eox.at" target="_blank" rel="noopener noreferrer">EOX</a>',
    attributionText:
      'Topografía hipsométrica: MDE AWS Open Data (SRTM/GMTED/ETOPO1) • Toponimia y vías: © OpenStreetMap / EOX Overlay',
  },
  {
    id: 'positron',
    label: 'Claro',
    shortLabel: 'Claro',
    description: 'OpenFreeMap Positron (vectorial claro, ideal para impresión)',
    kind: 'vector',
    styleUrl: 'https://tiles.openfreemap.org/styles/positron',
    maxZoom: 19,
    maxNativeZoom: 15,
    isDark: false,
    attributionHtml: OPENFREEMAP_ATTR_HTML,
    attributionText: `Cartografía vectorial (Claro/Positron): ${OPENFREEMAP_ATTR_TEXT}`,
  },
  {
    id: 'satellite',
    label: 'Satélite',
    shortLabel: 'Satélite',
    description: 'Sentinel-2 Cloudless 2024 de EOX (WMTS público, uso no comercial)',
    kind: 'raster',
    tileUrlTemplate:
      'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg',
    buildTileUrl: (z, x, y) =>
      `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/GoogleMapsCompatible/${z}/${y}/${x}.jpg`,
    maxZoom: 18,
    maxNativeZoom: 15,
    isDark: true,
    attributionHtml:
      '<a href="https://s2maps.eu" target="_blank" rel="noopener noreferrer">Sentinel-2 cloudless</a> por <a href="https://eox.at" target="_blank" rel="noopener noreferrer">EOX IT Services GmbH</a> (Datos Copernicus Sentinel 2024, CC BY-NC-SA 4.0)',
    attributionText:
      'Imagen satelital: Sentinel-2 cloudless (https://s2maps.eu) por EOX IT Services GmbH — Datos Copernicus Sentinel 2024 (CC BY-NC-SA 4.0, uso no comercial)',
    licenseNote: 'Uso no comercial (CC BY-NC-SA 4.0)',
  },
  {
    id: 'hybrid',
    label: 'Híbrido',
    shortLabel: 'Híbrido',
    description: 'Sentinel-2 Cloudless 2024 de EOX con red vial, límites y toponimia abierta',
    kind: 'raster',
    tileUrlTemplate:
      'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg',
    buildTileUrl: (z, x, y) =>
      `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/GoogleMapsCompatible/${z}/${y}/${x}.jpg`,
    overlayTileUrlTemplate: EOX_OVERLAY_URL,
    buildOverlayTileUrl: buildEoxOverlayUrl,
    overlayMaxNativeZoom: 14,
    overlayOpacity: 0.92,
    maxZoom: 18,
    maxNativeZoom: 15,
    isDark: true,
    attributionHtml:
      '<a href="https://s2maps.eu" target="_blank" rel="noopener noreferrer">Sentinel-2 cloudless</a> por <a href="https://eox.at" target="_blank" rel="noopener noreferrer">EOX IT Services GmbH</a> (CC BY-NC-SA 4.0) | Etiquetas: &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> / EOX',
    attributionText:
      'Híbrido: Sentinel-2 cloudless (https://s2maps.eu) por EOX (CC BY-NC-SA 4.0, uso no comercial) • Vías y toponimia: © OpenStreetMap / EOX Overlay',
    licenseNote: 'Uso no comercial (CC BY-NC-SA 4.0)',
  },
] as const;

export function getBasemapDefinition(id: OpenBasemapId): BasemapDefinition {
  return OPEN_BASEMAPS.find((b) => b.id === id) ?? OPEN_BASEMAPS[0];
}

/**
 * Comprueba de forma segura si el navegador dispone de soporte WebGL para renderizar
 * cartografía vectorial con MapLibre GL JS sin provocar excepciones.
 */
export function isWebGLSupported(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: false }) ||
      canvas.getContext('webgl', { failIfMajorPerformanceCaveat: false }) ||
      canvas.getContext('experimental-webgl');
    return Boolean(gl);
  } catch {
    return false;
  }
}

/**
 * Obtiene el tamaño máximo de textura WebGL soportado por la GPU (por defecto 4096 si no se puede leer).
 */
export function getWebGLMaxTextureSize(): number {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 4096;
  try {
    const canvas = document.createElement('canvas');
    const gl =
      (canvas.getContext('webgl2') as WebGL2RenderingContext | null) ||
      (canvas.getContext('webgl') as WebGLRenderingContext | null);
    if (!gl) return 0;
    const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    return typeof maxTex === 'number' && maxTex > 0 ? maxTex : 4096;
  } catch {
    return 4096;
  }
}
