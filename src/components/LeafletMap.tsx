import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import maplibreGL from '@maplibre/maplibre-gl-leaflet';
import { Coordinates, NearbyLocality, OpenBasemapId, TerrestrialRoute } from '../types';
import {
  FALLBACK_BASEMAP_ID,
  OPENFREEMAP_LABELS_OVERLAY,
  getBasemapDefinition,
  isWebGLSupported,
} from '../config/basemaps';
import { ensureMaplibreWorkerConfigured } from '../utils/configureMaplibreWorker';
import { createLeafletHypsometricLayer } from '../utils/hypsometricRenderer';
import {
  GeographicLabelsConfig,
  DEFAULT_GEOGRAPHIC_LABELS_CONFIG,
} from '../types/labels';
import {
  LabelLayerRuntimeMeta,
  applyLabelsConfigToMap,
  buildGeographicLabelsStyle,
  fetchOpenFreeMapBaseStyle,
} from '../utils/labels/openFreeMapLabelsStyle';
import type { MapViewportSnapshot } from '../utils/exportMapPng';
import type {
  ElevationSourceType,
  MapFitBoundsRequest,
  ReliefStatusFeedback,
  SurfaceGeometrySelection,
  TerrainInteractionTool,
  TerrainLayerConfig,
} from '../types/terrain';
import type { LocalDemDataset } from '../utils/terrain/geotiffLoader';
import {
  formatDiagnosticError,
  validateWgs84Bounds,
} from '../utils/terrain/terrainDiagnostics';

import type {
  ConaguaBasinMatch,
  GlofasDischargeData,
  HydroOverlayConfig,
  LocalHydroNetworkSummary,
  UserHydroLayerCategory,
  UserHydroVectorLayersMap,
  UserImportedHydroLayer,
} from '../types/hydrology';
import { getHydroWmsLayerById } from '../data/conaguaRegions';

import type {
  WorldClimBatchResult,
  WorldClimMapOverlayConfig,
  WorldClimPointResult,
  WorldClimRenderedLayer,
  WorldClimZonalPolygon,
} from '../types/worldclim';
import { formatWorldClimValue } from '../data/worldclimVariables';
import type {
  AoiDrawDraftState,
  AoiStyleConfig,
  StudyAreaAoi,
} from '../types/aoi';
import type { AoiFitBoundsRequest } from '../hooks/useAoiState';
import {
  buildGeodesicCircleRing,
  buildRectangleRing,
  vincentyDistanceMetersWgs84,
} from '../utils/aoi/aoiGeodesy';

export interface LeafletAoiOverlayProps {
  aoi: StudyAreaAoi | null;
  style: AoiStyleConfig;
  drawDraft: AoiDrawDraftState;
  isPickingSiteOnMap: boolean;
  siteDraftCenter: Coordinates | null;
  fitBoundsRequest: AoiFitBoundsRequest | null;
  onMapClickForAoi: (coord: Coordinates) => boolean;
  onFinishDraw: () => void;
  onUndoDrawVertex: () => void;
  onCancelDraw: () => void;
  onMoveEditVertex: (polyIdx: number, ringIdx: number, vertexIdx: number, coord: Coordinates) => void;
  onDeleteEditVertex: (polyIdx: number, ringIdx: number, vertexIdx: number) => void;
}

export interface LeafletWorldClimOverlayProps {
  isWorldClimModuleActive: boolean;
  overlayConfig: WorldClimMapOverlayConfig;
  renderedLayer: WorldClimRenderedLayer | null;
  pointResult: WorldClimPointResult | null;
  isDrawingPolygon: boolean;
  draftVertices: Coordinates[];
  activePolygon: WorldClimZonalPolygon | null;
  batchResult: WorldClimBatchResult | null;
  fitBoundsTarget?: MapFitBoundsRequest | null;
  onMapDrawClick?: (coord: Coordinates) => void;
  onMapDrawDoubleClick?: () => void;
  onFinishDrawing?: () => void;
  onUndoDraftVertex?: () => void;
  onCancelDrawing?: () => void;
}

export interface LeafletHydrologyOverlayProps {
  isHydrologyModuleActive: boolean;
  basinMatch: ConaguaBasinMatch | null;
  networkData: LocalHydroNetworkSummary | null;
  dischargeData: GlofasDischargeData;
  searchRadiusKm: number;
  overlayConfig: HydroOverlayConfig;
  userVectorLayers?: UserHydroVectorLayersMap;
  userVectorLayerVisibility?: Record<UserHydroLayerCategory, boolean>;
  importedLayer: UserImportedHydroLayer | null;
  fitBoundsTarget?: MapFitBoundsRequest | null;
}

export interface LeafletReliefOverlayProps {
  sourceType: ElevationSourceType;
  localDem: LocalDemDataset | null;
  layerConfig: TerrainLayerConfig;
  activeTool: TerrainInteractionTool;
  surfaceSelection: SurfaceGeometrySelection | null;
  profileVertices: Coordinates[];
  draftVertices: Coordinates[];
  profileHoverCoord: Coordinates | null;
  fitBoundsTarget?: MapFitBoundsRequest | null;
  demCenterStatus?: ReliefStatusFeedback | null;
  thematicLayerStatus?: ReliefStatusFeedback | null;
  onFitBoundsCompleted?: (request: MapFitBoundsRequest) => void;
  onFitBoundsError?: (message: string, request?: MapFitBoundsRequest) => void;
  onThematicStatusChange?: (status: ReliefStatusFeedback | null) => void;
  onReliefMapClick?: (coord: Coordinates) => void;
  onReliefMapDoubleClick?: () => void;
}

interface LeafletMapProps {
  center: Coordinates;
  onCoordinatesChange: (coords: Coordinates) => void;
  selectedLocality: NearbyLocality | null;
  terrestrialRoute?: TerrestrialRoute | null;
  mapType: OpenBasemapId;
  initialZoom?: number;
  onViewChange?: (view: MapViewportSnapshot) => void;
  onBasemapFallback?: (
    failedId: OpenBasemapId,
    fallbackId: OpenBasemapId,
    reason: string
  ) => void;
  reliefProps?: LeafletReliefOverlayProps;
  hydrologyProps?: LeafletHydrologyOverlayProps;
  worldclimProps?: LeafletWorldClimOverlayProps;
  aoiProps?: LeafletAoiOverlayProps;
  labelsConfig?: GeographicLabelsConfig;
  onLabelsError?: (message: string) => void;
}

function escapeHtmlSafe(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Icono personalizado con HTML/SVG para evitar dependencias de rutas de imagen en bundlers / GitHub Pages
const createPrimaryPinIcon = () => {
  return L.divIcon({
    className: 'custom-leaflet-marker',
    html: `
      <div style="position: relative; width: 32px; height: 32px; transform: translate(-50%, -100%);">
        <svg viewBox="0 0 24 24" width="32" height="32" fill="#059669" stroke="#ffffff" stroke-width="1.5">
          <path d="M12 0C7.58 0 4 3.58 4 8c0 5.25 8 13 8 13s8-7.75 8-13c0-4.42-3.58-8-8-8zm0 11c-1.66 0-3-1.34-3-3s1.34-3 3-3 3 1.34 3 3-1.34 3-3 3z"/>
        </svg>
        <div style="position: absolute; bottom: 0; left: 50%; transform: translate(-50%, 50%); width: 8px; height: 4px; background: rgba(0,0,0,0.3); border-radius: 50%;"></div>
      </div>
    `,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
};

const createSecondaryPinIcon = (color: string) => {
  return L.divIcon({
    className: 'custom-leaflet-marker-secondary',
    html: `
      <div style="position: relative; width: 26px; height: 26px; transform: translate(-50%, -100%);">
        <svg viewBox="0 0 24 24" width="26" height="26" fill="${color}" stroke="#ffffff" stroke-width="1.5">
          <path d="M12 0C7.58 0 4 3.58 4 8c0 5.25 8 13 8 13s8-7.75 8-13c0-4.42-3.58-8-8-8zm0 11c-1.66 0-3-1.34-3-3s1.34-3 3-3 3 1.34 3 3-1.34 3-3 3z"/>
        </svg>
      </div>
    `,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
};

export const LeafletMap: React.FC<LeafletMapProps> = ({
  center,
  onCoordinatesChange,
  selectedLocality,
  terrestrialRoute,
  mapType,
  initialZoom = 11,
  onViewChange,
  onBasemapFallback,
  reliefProps,
  hydrologyProps,
  worldclimProps,
  aoiProps,
  labelsConfig = DEFAULT_GEOGRAPHIC_LABELS_CONFIG,
  onLabelsError,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const rasterLayerRef = useRef<L.TileLayer | null>(null);
  const hypsometricLayerRef = useRef<L.GridLayer | null>(null);
  const overlayLayerRef = useRef<L.TileLayer | null>(null);
  const topLabelsLayerRef = useRef<L.MaplibreGL | null>(null);
  const topLabelsLayerMetaRef = useRef<LabelLayerRuntimeMeta[]>([]);
  const topLabelsStyleReadyRef = useRef<boolean>(false);
  const topLabelsAttrRef = useRef<string | null>(null);
  const topLabelsLoadTokenRef = useRef<number>(0);
  const vectorLayerRef = useRef<L.MaplibreGL | null>(null);
  const thematicLayerRef = useRef<L.Layer | null>(null);
  const contourGroupRef = useRef<L.LayerGroup | null>(null);
  const demBoundsRectRef = useRef<L.Rectangle | null>(null);
  const reliefVectorGroupRef = useRef<L.LayerGroup | null>(null);
  const hydroWmsLayersRef = useRef<L.TileLayer.WMS[]>([]);
  const hydroVectorGroupRef = useRef<L.LayerGroup | null>(null);
  const worldclimRasterRef = useRef<L.ImageOverlay | null>(null);
  const worldclimVectorGroupRef = useRef<L.LayerGroup | null>(null);
  const aoiLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const aoiHoverPreviewGroupRef = useRef<L.LayerGroup | null>(null);
  const lastAoiFitNonceRef = useRef<number>(aoiProps?.fitBoundsRequest?.nonce ?? 0);
  const lastHydroFitRequestIdRef = useRef<number>(hydrologyProps?.fitBoundsTarget?.requestId ?? 0);
  const lastWorldClimFitRequestIdRef = useRef<number>(
    worldclimProps?.fitBoundsTarget?.requestId ?? 0
  );
  const profileHoverMarkerRef = useRef<L.CircleMarker | null>(null);
  const manualAttributionRef = useRef<string | null>(null);
  const primaryMarkerRef = useRef<L.Marker | null>(null);
  const localityMarkerRef = useRef<L.Marker | null>(null);
  const routePolylineRef = useRef<L.Polyline | null>(null);
  const geodesicPolylineRef = useRef<L.Polyline | null>(null);
  const onViewChangeRef = useRef(onViewChange);
  const onCoordinatesChangeRef = useRef(onCoordinatesChange);
  const onBasemapFallbackRef = useRef(onBasemapFallback);
  const onLabelsErrorRef = useRef(onLabelsError);
  const labelsConfigRef = useRef(labelsConfig);
  const reliefPropsRef = useRef(reliefProps);
  const worldclimPropsRef = useRef(worldclimProps);
  const aoiPropsRef = useRef(aoiProps);
  const basemapSwitchTokenRef = useRef<number>(0);
  const lastFitRequestIdRef = useRef<number>(reliefProps?.fitBoundsTarget?.requestId ?? 0);
  const suppressAutoPanUntilRef = useRef<number>(0);
  const lastFittedRouteRef = useRef<TerrestrialRoute | null>(null);
  const lastFittedLocalityRef = useRef<NearbyLocality | null>(null);

  useEffect(() => {
    onLabelsErrorRef.current = onLabelsError;
  }, [onLabelsError]);

  useEffect(() => {
    labelsConfigRef.current = labelsConfig;
  }, [labelsConfig]);

  useEffect(() => {
    onViewChangeRef.current = onViewChange;
  }, [onViewChange]);

  useEffect(() => {
    onCoordinatesChangeRef.current = onCoordinatesChange;
  }, [onCoordinatesChange]);

  useEffect(() => {
    onBasemapFallbackRef.current = onBasemapFallback;
  }, [onBasemapFallback]);

  useEffect(() => {
    reliefPropsRef.current = reliefProps;
  }, [reliefProps]);

  useEffect(() => {
    worldclimPropsRef.current = worldclimProps;
  }, [worldclimProps]);

  useEffect(() => {
    aoiPropsRef.current = aoiProps;
  }, [aoiProps]);

  // Inicializar mapa principal de Leaflet (una sola vez; posición y zoom se conservan al cambiar mapa base)
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [center.lat, center.lng],
      zoom: initialZoom,
      zoomControl: true,
      attributionControl: true,
      maxZoom: 19,
    });

    // Panel independiente para etiquetas vectoriales OpenFreeMap (por encima de todas las capas temáticas y debajo de marcadores/controles)
    const topLabelsPane = map.createPane('topLabelsPane');
    topLabelsPane.style.zIndex = '625';
    topLabelsPane.style.pointerEvents = 'none';
    const markerPane = map.getPane('markerPane');
    if (markerPane) {
      markerPane.style.zIndex = '640';
    }
    const shadowPane = map.getPane('shadowPane');
    if (shadowPane) {
      shadowPane.style.zIndex = '635';
    }

    const emitViewport = () => {
      if (!onViewChangeRef.current) return;
      try {
        const c = map.getCenter();
        const b = map.getBounds();
        onViewChangeRef.current({
          center: { lat: c.lat, lng: c.lng },
          zoom: map.getZoom(),
          bounds: {
            north: b.getNorth(),
            south: b.getSouth(),
            east: b.getEast(),
            west: b.getWest(),
          },
        });
      } catch {
        // Ignorar si el contenedor aún no tiene dimensiones finales
      }
    };

    map.on('click', (e: L.LeafletMouseEvent) => {
      const ap = aoiPropsRef.current;
      if (
        ap &&
        (ap.isPickingSiteOnMap ||
          (ap.drawDraft.mode !== 'none' && ap.drawDraft.mode !== 'edit_vertices'))
      ) {
        const consumed = ap.onMapClickForAoi({ lat: e.latlng.lat, lng: e.latlng.lng });
        if (consumed) return;
      }
      const wp = worldclimPropsRef.current;
      if (wp && wp.isWorldClimModuleActive && wp.isDrawingPolygon && wp.onMapDrawClick) {
        wp.onMapDrawClick({ lat: e.latlng.lat, lng: e.latlng.lng });
        return;
      }
      const rp = reliefPropsRef.current;
      if (rp && rp.activeTool !== 'point' && rp.onReliefMapClick) {
        rp.onReliefMapClick({ lat: e.latlng.lat, lng: e.latlng.lng });
        return;
      }
      onCoordinatesChangeRef.current({ lat: e.latlng.lat, lng: e.latlng.lng });
    });

    map.on('dblclick', (e: L.LeafletMouseEvent) => {
      const ap = aoiPropsRef.current;
      if (ap && ap.drawDraft.mode === 'polygon' && ap.drawDraft.vertices.length >= 3) {
        L.DomEvent.stop(e);
        ap.onFinishDraw();
        return;
      }
      const wp = worldclimPropsRef.current;
      if (wp && wp.isWorldClimModuleActive && wp.isDrawingPolygon && wp.onMapDrawDoubleClick) {
        wp.onMapDrawDoubleClick();
        return;
      }
      const rp = reliefPropsRef.current;
      if (rp && (rp.activeTool === 'profile' || rp.activeTool === 'polygon') && rp.onReliefMapDoubleClick) {
        rp.onReliefMapDoubleClick();
      }
    });

    map.on('mousemove', (e: L.LeafletMouseEvent) => {
      const ap = aoiPropsRef.current;
      if (aoiHoverPreviewGroupRef.current && map.hasLayer(aoiHoverPreviewGroupRef.current)) {
        map.removeLayer(aoiHoverPreviewGroupRef.current);
        aoiHoverPreviewGroupRef.current = null;
      }
      if (!ap) return;
      const mode = ap.drawDraft.mode;
      const verts = ap.drawDraft.vertices;
      if (mode === 'none' || mode === 'edit_vertices' || verts.length === 0) return;

      const hoverCoord: Coordinates = { lat: e.latlng.lat, lng: e.latlng.lng };
      const previewGroup = L.layerGroup();
      const stroke = ap.style.strokeColor || '#059669';

      if (mode === 'circle' && verts.length === 1) {
        const centerPt = verts[0];
        const distKm =
          vincentyDistanceMetersWgs84(centerPt.lat, centerPt.lng, hoverCoord.lat, hoverCoord.lng) / 1000;
        if (distKm >= 0.05) {
          const ring = buildGeodesicCircleRing(centerPt, distKm, 64);
          L.polygon(
            ring.map(([lng, lat]) => [lat, lng] as [number, number]),
            {
              color: stroke,
              weight: 2,
              dashArray: '5, 5',
              fillColor: stroke,
              fillOpacity: 0.14,
              interactive: false,
            }
          ).addTo(previewGroup);
          L.polyline(
            [
              [centerPt.lat, centerPt.lng],
              [hoverCoord.lat, hoverCoord.lng],
            ],
            { color: stroke, weight: 1.5, dashArray: '3, 4', interactive: false }
          )
            .bindTooltip(`Radio: ${distKm.toFixed(2)} km`, { permanent: true, direction: 'center' })
            .addTo(previewGroup);
        }
      } else if (mode === 'rectangle' && verts.length === 1) {
        const ring = buildRectangleRing(verts[0], hoverCoord);
        L.polygon(
          ring.map(([lng, lat]) => [lat, lng] as [number, number]),
          {
            color: stroke,
            weight: 2,
            dashArray: '5, 5',
            fillColor: stroke,
            fillOpacity: 0.14,
            interactive: false,
          }
        ).addTo(previewGroup);
      } else if (mode === 'polygon' && verts.length >= 1) {
        const last = verts[verts.length - 1];
        L.polyline(
          [
            [last.lat, last.lng],
            [hoverCoord.lat, hoverCoord.lng],
          ],
          { color: stroke, weight: 1.8, dashArray: '4, 4', interactive: false }
        ).addTo(previewGroup);
      }

      previewGroup.addTo(map);
      aoiHoverPreviewGroupRef.current = previewGroup;
    });

    map.on('moveend', emitViewport);
    map.on('zoomend', emitViewport);

    mapRef.current = map;
    emitViewport();

    const rafId = requestAnimationFrame(() => {
      if (mapRef.current === map) {
        map.invalidateSize();
        emitViewport();
      }
    });

    const handleWindowResize = () => {
      if (mapRef.current === map) {
        map.invalidateSize({ pan: false, animate: false });
        try {
          vectorLayerRef.current?.getMaplibreMap()?.resize();
        } catch {
          // ignorar si no hay capa base vectorial activa
        }
        try {
          topLabelsLayerRef.current?.getMaplibreMap()?.resize();
        } catch {
          // ignorar si no hay capa de etiquetas activa
        }
      }
    };
    window.addEventListener('resize', handleWindowResize);

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' && containerRef.current
        ? new ResizeObserver(() => {
            handleWindowResize();
          })
        : null;
    if (resizeObserver && containerRef.current) {
      resizeObserver.observe(containerRef.current);
    }

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleWindowResize);
      resizeObserver?.disconnect();
      basemapSwitchTokenRef.current += 1;
      topLabelsLoadTokenRef.current += 1;
      try {
        if (topLabelsLayerRef.current) {
          map.removeLayer(topLabelsLayerRef.current);
          topLabelsLayerRef.current = null;
        }
      } catch {
        // Ignorar errores de desmontaje rápido en StrictMode
      }
      try {
        if (vectorLayerRef.current) {
          map.removeLayer(vectorLayerRef.current);
          vectorLayerRef.current = null;
        }
      } catch {
        // Ignorar errores de desmontaje rápido en StrictMode
      }
      try {
        map.remove();
      } catch {
        // Ignorar errores al limpiar instancia
      }
      mapRef.current = null;
      rasterLayerRef.current = null;
      hypsometricLayerRef.current = null;
      overlayLayerRef.current = null;
      topLabelsLayerRef.current = null;
      topLabelsLayerMetaRef.current = [];
      topLabelsStyleReadyRef.current = false;
      topLabelsAttrRef.current = null;
      vectorLayerRef.current = null;
      manualAttributionRef.current = null;
      primaryMarkerRef.current = null;
      localityMarkerRef.current = null;
      routePolylineRef.current = null;
      geodesicPolylineRef.current = null;
    };
  }, []);

  // Actualizar capa de mapa base (Vectorial OpenFreeMap, Ráster abierto o Sin fondo) conservando zoom, posición y capas temáticas
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const switchToken = ++basemapSwitchTokenRef.current;
    const basemap = getBasemapDefinition(mapType);

    let cleanupCurrentAttempt: (() => void) | undefined;

    const clearManualAttribution = () => {
      if (manualAttributionRef.current && map.attributionControl) {
        map.attributionControl.removeAttribution(manualAttributionRef.current);
        manualAttributionRef.current = null;
      }
    };

    const setManualAttribution = (html: string) => {
      clearManualAttribution();
      if (map.attributionControl && html) {
        map.attributionControl.addAttribution(html);
        manualAttributionRef.current = html;
      }
    };

    const removeRasterLayer = () => {
      if (rasterLayerRef.current) {
        try {
          map.removeLayer(rasterLayerRef.current);
        } catch {
          // Ignorar si ya fue removida
        }
        rasterLayerRef.current = null;
      }
      if (hypsometricLayerRef.current) {
        try {
          map.removeLayer(hypsometricLayerRef.current);
        } catch {
          // Ignorar si ya fue removida
        }
        hypsometricLayerRef.current = null;
      }
      if (overlayLayerRef.current) {
        try {
          map.removeLayer(overlayLayerRef.current);
        } catch {
          // Ignorar si ya fue removida
        }
        overlayLayerRef.current = null;
      }
    };

    const removeVectorLayer = () => {
      if (vectorLayerRef.current) {
        try {
          map.removeLayer(vectorLayerRef.current);
        } catch {
          // Ignorar si ya fue removida
        }
        vectorLayerRef.current = null;
      }
    };

    // Ajustar suavemente el zoom solo si excede el máximo de la nueva capa (conservando la posición)
    map.setMaxZoom(basemap.maxZoom);
    if (map.getZoom() > basemap.maxZoom) {
      map.setZoom(basemap.maxZoom, { animate: false });
    }

    // Color de fondo del contenedor acorde al mapa base
    if (containerRef.current) {
      containerRef.current.style.backgroundColor = basemap.isDark ? '#0f172a' : '#f1f5f9';
    }

    // 1. Mapas base vectoriales (OpenFreeMap Positron mediante MapLibre GL JS + @maplibre/maplibre-gl-leaflet)
    if (basemap.kind === 'vector' && basemap.styleUrl) {
      removeRasterLayer();

      if (!isWebGLSupported()) {
        removeVectorLayer();
        clearManualAttribution();
        if (mapType !== FALLBACK_BASEMAP_ID) {
          onBasemapFallbackRef.current?.(
            mapType,
            FALLBACK_BASEMAP_ID,
            'Tu navegador no dispone de soporte WebGL para cartografía vectorial. Se activó OpenStreetMap automáticamente.'
          );
        }
        return;
      }

      const styleUrl = basemap.styleUrl;
      let styleLoaded = false;
      let fallbackTriggered = false;

      const triggerVectorFallback = (reason: string) => {
        if (fallbackTriggered || basemapSwitchTokenRef.current !== switchToken) return;
        fallbackTriggered = true;
        removeVectorLayer();
        clearManualAttribution();
        if (mapType !== FALLBACK_BASEMAP_ID) {
          onBasemapFallbackRef.current?.(mapType, FALLBACK_BASEMAP_ID, reason);
        }
      };

      try {
        ensureMaplibreWorkerConfigured();
        let glLayer = vectorLayerRef.current;

        if (!glLayer) {
          glLayer = maplibreGL({
            style: styleUrl,
            interactive: false,
            attributionControl: false,
            canvasContextAttributes: {
              preserveDrawingBuffer: true,
              antialias: true,
            },
          });
          glLayer.addTo(map);
          vectorLayerRef.current = glLayer;
        } else {
          const existingGlMap = glLayer.getMaplibreMap();
          existingGlMap.setStyle(styleUrl);
        }

        // Asegurar atribución siempre visible en Leaflet incluso tras llamadas a setStyle
        setManualAttribution(basemap.attributionHtml);

        const glMap = glLayer.getMaplibreMap();
        let errorCount = 0;

        const handleStyleLoad = () => {
          styleLoaded = true;
        };

        const handleMapError = (event: { error?: { message?: string; status?: number } }) => {
          if (basemapSwitchTokenRef.current !== switchToken) return;
          errorCount += 1;
          const msg = event?.error?.message || '';
          const isFatalStyleError =
            !styleLoaded &&
            (errorCount >= 2 ||
              msg.includes('Failed to fetch') ||
              msg.includes('NetworkError') ||
              msg.includes('404') ||
              msg.includes('403') ||
              msg.includes('WebGL'));

          if (isFatalStyleError) {
            triggerVectorFallback(
              `No se pudo cargar el estilo vectorial "${basemap.label}" de OpenFreeMap. Se cambió a OpenStreetMap como respaldo.`
            );
          }
        };

        const canvas = glMap.getCanvas();
        const handleContextLost = (ev: Event) => {
          ev.preventDefault();
          triggerVectorFallback(
            `Se perdió el contexto WebGL al mostrar "${basemap.label}". Se cambió automáticamente a OpenStreetMap.`
          );
        };

        glMap.on('load', handleStyleLoad);
        glMap.on('style.load', handleStyleLoad);
        glMap.on('error', handleMapError);
        canvas?.addEventListener('webglcontextlost', handleContextLost);

        const loadTimer = window.setTimeout(() => {
          if (!styleLoaded && basemapSwitchTokenRef.current === switchToken) {
            // Verificar si el estilo ya cargó silenciosamente
            try {
              if (glMap.isStyleLoaded()) {
                styleLoaded = true;
                return;
              }
            } catch {
              // continuar con recuperación
            }
            triggerVectorFallback(
              `El servidor vectorial de OpenFreeMap tardó demasiado en responder para "${basemap.label}". Se activó OpenStreetMap como respaldo.`
            );
          }
        }, 12000);

        cleanupCurrentAttempt = () => {
          window.clearTimeout(loadTimer);
          try {
            glMap.off('load', handleStyleLoad);
            glMap.off('style.load', handleStyleLoad);
            glMap.off('error', handleMapError);
            canvas?.removeEventListener('webglcontextlost', handleContextLost);
          } catch {
            // Ignorar si glMap ya fue removido
          }
        };
      } catch (err) {
        console.error('Error al inicializar MapLibre GL en Leaflet:', err);
        triggerVectorFallback(
          `No fue posible iniciar el renderizado vectorial para "${basemap.label}". Se activó OpenStreetMap como respaldo.`
        );
      }

      return () => {
        cleanupCurrentAttempt?.();
      };
    }

    // 3. Topográfico Hipsométrico Dinámico (MDE Terrarium AWS Open Data + toponimia abierta)
    if (basemap.kind === 'hypsometric' && basemap.tileUrlTemplate) {
      removeVectorLayer();
      removeRasterLayer();
      clearManualAttribution();

      let loadedCount = 0;
      let errorCount = 0;
      let fallbackTriggered = false;

      const hypsometricLayer = createLeafletHypsometricLayer({
        terrariumUrlTemplate: basemap.tileUrlTemplate,
        maxZoom: basemap.maxZoom,
        maxNativeZoom: basemap.maxNativeZoom,
        attribution: basemap.attributionHtml,
        onTileLoaded: () => {
          loadedCount += 1;
        },
        onTileFailed: () => {
          if (basemapSwitchTokenRef.current !== switchToken || fallbackTriggered) return;
          errorCount += 1;
          if (loadedCount === 0 && errorCount >= 6 && mapType !== FALLBACK_BASEMAP_ID) {
            fallbackTriggered = true;
            onBasemapFallbackRef.current?.(
              mapType,
              FALLBACK_BASEMAP_ID,
              'El servidor de elevación MDE no respondió temporalmente. Se activó OpenStreetMap como respaldo.'
            );
          }
        },
      });

      hypsometricLayer.addTo(map);
      hypsometricLayerRef.current = hypsometricLayer;

      if (basemap.overlayTileUrlTemplate) {
        const overlay = L.tileLayer(basemap.overlayTileUrlTemplate, {
          maxZoom: basemap.maxZoom,
          maxNativeZoom: basemap.overlayMaxNativeZoom ?? 14,
          opacity: basemap.overlayOpacity ?? 0.78,
          crossOrigin: 'anonymous',
        });
        overlay.addTo(map);
        overlayLayerRef.current = overlay;
      }

      return;
    }

    // 3. Mapas base ráster abiertos (OSM, Satélite y Híbrido Sentinel-2 EOxCloudless)
    removeVectorLayer();
    removeRasterLayer();
    clearManualAttribution();

    if (basemap.tileUrlTemplate) {
      const tileLayer = L.tileLayer(basemap.tileUrlTemplate, {
        attribution: basemap.attributionHtml,
        maxZoom: basemap.maxZoom,
        maxNativeZoom: basemap.maxNativeZoom,
        crossOrigin: 'anonymous',
      });

      let loadedCount = 0;
      let errorCount = 0;
      let fallbackTriggered = false;

      const handleTileLoad = () => {
        loadedCount += 1;
      };

      const handleTileError = () => {
        if (basemapSwitchTokenRef.current !== switchToken || fallbackTriggered) return;
        errorCount += 1;
        if (loadedCount === 0 && errorCount >= 6 && mapType !== FALLBACK_BASEMAP_ID) {
          fallbackTriggered = true;
          onBasemapFallbackRef.current?.(
            mapType,
            FALLBACK_BASEMAP_ID,
            `El servidor de teselas "${basemap.label}" no respondió temporalmente. Se activó OpenStreetMap como respaldo.`
          );
        }
      };

      tileLayer.on('tileload', handleTileLoad);
      tileLayer.on('tileerror', handleTileError);
      tileLayer.addTo(map);
      rasterLayerRef.current = tileLayer;

      if (basemap.overlayTileUrlTemplate) {
        const overlay = L.tileLayer(basemap.overlayTileUrlTemplate, {
          maxZoom: basemap.maxZoom,
          maxNativeZoom: basemap.overlayMaxNativeZoom ?? 14,
          opacity: basemap.overlayOpacity ?? 0.92,
          crossOrigin: 'anonymous',
        });
        overlay.addTo(map);
        overlayLayerRef.current = overlay;
      }

      return () => {
        tileLayer.off('tileload', handleTileLoad);
        tileLayer.off('tileerror', handleTileError);
      };
    }
  }, [mapType]);

  // Capa vectorial transparente de etiquetas geográficas (OpenFreeMap + MapLibre GL JS sobre Leaflet)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const loadToken = ++topLabelsLoadTokenRef.current;
    let cleanupListeners: (() => void) | undefined;

    const removeLabelsAttribution = () => {
      if (topLabelsAttrRef.current && map.attributionControl) {
        try {
          map.attributionControl.removeAttribution(topLabelsAttrRef.current);
        } catch {
          // ignorar si el control ya no existe
        }
        topLabelsAttrRef.current = null;
      }
    };

    const removeTopLabels = () => {
      cleanupListeners?.();
      cleanupListeners = undefined;
      topLabelsStyleReadyRef.current = false;
      topLabelsLayerMetaRef.current = [];
      removeLabelsAttribution();
      if (topLabelsLayerRef.current) {
        try {
          map.removeLayer(topLabelsLayerRef.current);
        } catch {
          // ignorar si ya fue removida
        }
        topLabelsLayerRef.current = null;
      }
    };

    if (!labelsConfig.enabled) {
      removeTopLabels();
      return;
    }

    if (!isWebGLSupported()) {
      removeTopLabels();
      onLabelsErrorRef.current?.(
        'No fue posible activar las etiquetas vectoriales de OpenFreeMap porque tu navegador no dispone de soporte WebGL.'
      );
      return;
    }

    let cancelled = false;

    const mountLabelsLayer = async () => {
      try {
        const raw = await fetchOpenFreeMapBaseStyle();
        if (cancelled || topLabelsLoadTokenRef.current !== loadToken || !mapRef.current) return;

        const built = buildGeographicLabelsStyle(raw.style, labelsConfigRef.current, {
          is3D: false,
          sourceStyleUrl: raw.sourceStyleUrl,
        });

        ensureMaplibreWorkerConfigured();

        const glLabelsLayer = maplibreGL({
          pane: 'topLabelsPane',
          style: built.style,
          interactive: false,
          attributionControl: false,
          canvasContextAttributes: {
            preserveDrawingBuffer: true,
            antialias: true,
            alpha: true,
          },
        } as L.LeafletMaplibreGLOptions & { pane?: string });

        glLabelsLayer.addTo(map);
        topLabelsLayerRef.current = glLabelsLayer;
        topLabelsLayerMetaRef.current = built.layerMeta;

        if (map.attributionControl) {
          removeLabelsAttribution();
          map.attributionControl.addAttribution(OPENFREEMAP_LABELS_OVERLAY.attributionHtml);
          topLabelsAttrRef.current = OPENFREEMAP_LABELS_OVERLAY.attributionHtml;
        }

        const glMap = glLabelsLayer.getMaplibreMap();
        let styleLoaded = false;
        let errorCount = 0;
        let failed = false;

        const failLabelsOnly = (reason: string) => {
          if (failed || cancelled || topLabelsLoadTokenRef.current !== loadToken) return;
          failed = true;
          removeTopLabels();
          onLabelsErrorRef.current?.(reason);
        };

        const handleReady = () => {
          if (cancelled || topLabelsLoadTokenRef.current !== loadToken) return;
          styleLoaded = true;
          topLabelsStyleReadyRef.current = true;
          try {
            applyLabelsConfigToMap(glMap, topLabelsLayerMetaRef.current, labelsConfigRef.current);
          } catch {
            // ignorar si el estilo cambió en el mismo tick
          }
        };

        const handleError = (event: { error?: { message?: string; status?: number } }) => {
          if (cancelled || topLabelsLoadTokenRef.current !== loadToken) return;
          errorCount += 1;
          const msg = event?.error?.message || '';
          const isFatal =
            !styleLoaded &&
            (errorCount >= 3 ||
              msg.includes('Failed to fetch') ||
              msg.includes('NetworkError') ||
              msg.includes('WebGL') ||
              msg.includes('403') ||
              msg.includes('404'));
          if (isFatal) {
            failLabelsOnly(
              'No fue posible cargar las etiquetas geográficas de OpenFreeMap. La capa de etiquetas se desactivó automáticamente.'
            );
          }
        };

        const canvas = glMap.getCanvas();
        const handleContextLost = (ev: Event) => {
          ev.preventDefault();
          failLabelsOnly(
            'Se perdió el contexto WebGL de la capa de etiquetas de OpenFreeMap. La capa de etiquetas se desactivó automáticamente.'
          );
        };

        glMap.on('load', handleReady);
        glMap.on('style.load', handleReady);
        glMap.on('error', handleError);
        canvas?.addEventListener('webglcontextlost', handleContextLost);

        const loadTimer = window.setTimeout(() => {
          if (cancelled || styleLoaded || topLabelsLoadTokenRef.current !== loadToken) return;
          try {
            if (glMap.isStyleLoaded()) {
              handleReady();
              return;
            }
          } catch {
            // continuar con fallo controlado
          }
          failLabelsOnly(
            'El servicio de etiquetas vectoriales OpenFreeMap tardó demasiado en responder. La capa de etiquetas se desactivó automáticamente.'
          );
        }, 14000);

        cleanupListeners = () => {
          window.clearTimeout(loadTimer);
          try {
            glMap.off('load', handleReady);
            glMap.off('style.load', handleReady);
            glMap.off('error', handleError);
            canvas?.removeEventListener('webglcontextlost', handleContextLost);
          } catch {
            // ignorar si glMap ya fue destruido
          }
        };
      } catch (err) {
        if (cancelled || topLabelsLoadTokenRef.current !== loadToken) return;
        console.warn('Error al inicializar etiquetas vectoriales OpenFreeMap:', err);
        removeTopLabels();
        onLabelsErrorRef.current?.(
          'No fue posible obtener el estilo vectorial de etiquetas de OpenFreeMap. La capa de etiquetas se desactivó automáticamente.'
        );
      }
    };

    void mountLabelsLayer();

    return () => {
      cancelled = true;
      removeTopLabels();
    };
  }, [labelsConfig.enabled]);

  // Actualizar dinámicamente categorías, tamaño, opacidad, halo y contraste sin recrear la instancia MapLibre
  useEffect(() => {
    const glLayer = topLabelsLayerRef.current;
    if (!labelsConfig.enabled || !glLayer || !topLabelsStyleReadyRef.current) return;
    try {
      const glMap = glLayer.getMaplibreMap();
      applyLabelsConfigToMap(glMap, topLabelsLayerMetaRef.current, labelsConfig);
    } catch {
      // ignorar si el estilo aún está terminando de inicializarse
    }
  }, [labelsConfig]);

  // Actualizar marcador principal y centrado cuando cambian las coordenadas seleccionadas
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!primaryMarkerRef.current) {
      const marker = L.marker([center.lat, center.lng], {
        icon: createPrimaryPinIcon(),
        draggable: true,
      }).addTo(map);

      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        onCoordinatesChangeRef.current({ lat: pos.lat, lng: pos.lng });
      });

      primaryMarkerRef.current = marker;
    } else {
      primaryMarkerRef.current.setLatLng([center.lat, center.lng]);
    }

    const pendingFit = reliefProps?.fitBoundsTarget;
    const hasPendingFit = Boolean(
      pendingFit && pendingFit.requestId !== lastFitRequestIdRef.current
    );
    if (!hasPendingFit && Date.now() >= suppressAutoPanUntilRef.current) {
      map.panTo([center.lat, center.lng], { animate: true });
    }
  }, [center.lat, center.lng, reliefProps?.fitBoundsTarget]);

  // Manejar trazado de ruta terrestre por carretera
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (routePolylineRef.current) {
      map.removeLayer(routePolylineRef.current);
      routePolylineRef.current = null;
    }

    if (terrestrialRoute && terrestrialRoute.status === 'success' && terrestrialRoute.path.length > 0) {
      const latLngs: [number, number][] = terrestrialRoute.path.map((p) => [p.lat, p.lng]);
      const polyline = L.polyline(latLngs, {
        color: '#059669',
        weight: 5,
        opacity: 0.9,
      }).addTo(map);

      routePolylineRef.current = polyline;

      const pendingFit = reliefProps?.fitBoundsTarget;
      const hasPendingFit = Boolean(
        pendingFit && pendingFit.requestId !== lastFitRequestIdRef.current
      );
      if (
        terrestrialRoute !== lastFittedRouteRef.current &&
        !hasPendingFit &&
        Date.now() >= suppressAutoPanUntilRef.current
      ) {
        const bounds = L.latLngBounds(latLngs);
        bounds.extend([center.lat, center.lng]);
        bounds.extend([terrestrialRoute.destinationCoords.lat, terrestrialRoute.destinationCoords.lng]);
        map.fitBounds(bounds, { padding: [50, 50] });
      }
      lastFittedRouteRef.current = terrestrialRoute;
    } else {
      lastFittedRouteRef.current = null;
    }
  }, [terrestrialRoute, center.lat, center.lng, reliefProps?.fitBoundsTarget]);

  // Manejar trazado de vector geodésico y marcador de localidad seleccionada
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (localityMarkerRef.current) {
      map.removeLayer(localityMarkerRef.current);
      localityMarkerRef.current = null;
    }

    if (geodesicPolylineRef.current) {
      map.removeLayer(geodesicPolylineRef.current);
      geodesicPolylineRef.current = null;
    }

    if (selectedLocality) {
      const marker = L.marker([selectedLocality.lat, selectedLocality.lng], {
        icon: createSecondaryPinIcon('#4f46e5'),
      }).addTo(map);
      marker.bindPopup(
        `<strong>${selectedLocality.name}</strong><br/>Distancia: ${selectedLocality.distanceKm.toFixed(1)} km<br/>Rumbo: ${selectedLocality.bearingDeg.toFixed(1)}° (${selectedLocality.bearingQuadrant})`
      );
      localityMarkerRef.current = marker;

      const polyline = L.polyline(
        [
          [center.lat, center.lng],
          [selectedLocality.lat, selectedLocality.lng],
        ],
        {
          color: '#4f46e5',
          weight: 3,
          opacity: 0.8,
          dashArray: '6, 6',
        }
      ).addTo(map);

      geodesicPolylineRef.current = polyline;

      const pendingFit = reliefProps?.fitBoundsTarget;
      const hasPendingFit = Boolean(
        pendingFit && pendingFit.requestId !== lastFitRequestIdRef.current
      );
      if (
        selectedLocality !== lastFittedLocalityRef.current &&
        (!terrestrialRoute || terrestrialRoute.status !== 'success') &&
        !hasPendingFit &&
        Date.now() >= suppressAutoPanUntilRef.current
      ) {
        const bounds = L.latLngBounds([
          [center.lat, center.lng],
          [selectedLocality.lat, selectedLocality.lng],
        ]);
        map.fitBounds(bounds, { padding: [60, 60] });
      }
      lastFittedLocalityRef.current = selectedLocality;
    } else {
      lastFittedLocalityRef.current = null;
    }
  }, [selectedLocality, center.lat, center.lng, terrestrialRoute, reliefProps?.fitBoundsTarget]);

  // Capa temática de relieve (AWS Terrarium GridLayer o GeoTIFF local ImageOverlay)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const removeThematic = () => {
      if (thematicLayerRef.current) {
        if (map.hasLayer(thematicLayerRef.current)) {
          map.removeLayer(thematicLayerRef.current);
        }
        thematicLayerRef.current = null;
      }
    };

    const cfg = reliefProps?.layerConfig;
    if (!reliefProps || !cfg || cfg.activeLayer === 'none') {
      removeThematic();
      reliefPropsRef.current?.onThematicStatusChange?.(null);
      return;
    }

    // Para curvas de nivel, la capa vectorial de abajo se encarga de maestras, secundarias y etiquetas
    if (cfg.activeLayer === 'contours') {
      removeThematic();
      return;
    }

    if (reliefProps.sourceType === 'local-geotiff') {
      removeThematic();
      if (!reliefProps.localDem) {
        reliefPropsRef.current?.onThematicStatusChange?.(null);
        return;
      }

      const boundsValidation = validateWgs84Bounds(reliefProps.localDem.wgs84Bounds);
      if (!boundsValidation.valid || !boundsValidation.bounds) {
        reliefPropsRef.current?.onThematicStatusChange?.({
          kind: 'error',
          message:
            boundsValidation.error ||
            'No se pudo generar la capa temática: límites WGS84 del GeoTIFF inválidos.',
        });
        return;
      }

      const ac = new AbortController();
      reliefPropsRef.current?.onThematicStatusChange?.({
        kind: 'loading',
        message: 'Generando capa temática...',
      });

      void (async () => {
        try {
          const { renderThematicOverlayCanvas } = await import(
            '../utils/terrain/leafletTerrainOverlay'
          );
          const rendered = await renderThematicOverlayCanvas(
            boundsValidation.bounds!,
            cfg,
            'local-geotiff',
            reliefProps.localDem,
            320_000,
            ac.signal
          );
          if (ac.signal.aborted || mapRef.current !== map) return;
          if (!rendered) {
            reliefPropsRef.current?.onThematicStatusChange?.({
              kind: 'error',
              message:
                'No se encontraron valores de elevación válidos en el GeoTIFF para generar la capa temática.',
            });
            return;
          }
          const imgOverlay = L.imageOverlay(
            rendered.dataUrl,
            [
              [rendered.bounds.south, rendered.bounds.west],
              [rendered.bounds.north, rendered.bounds.east],
            ],
            { opacity: cfg.opacity, zIndex: 260 }
          );
          imgOverlay.addTo(map);
          thematicLayerRef.current = imgOverlay;
          if (demBoundsRectRef.current && map.hasLayer(demBoundsRectRef.current)) {
            demBoundsRectRef.current.bringToFront();
          }
          reliefPropsRef.current?.onThematicStatusChange?.({
            kind: 'success',
            message: 'Capa temática cargada correctamente.',
          });
        } catch (err) {
          const isAborted =
            ac.signal.aborted ||
            (err instanceof DOMException && err.name === 'AbortError');
          if (isAborted) return;
          console.error('Error al renderizar capa temática de GeoTIFF en Leaflet:', err);
          reliefPropsRef.current?.onThematicStatusChange?.({
            kind: 'error',
            message: `Error al generar la capa temática del MDE: ${formatDiagnosticError(err)}`,
          });
        }
      })();

      return () => {
        ac.abort();
        removeThematic();
      };
    }

    removeThematic();
    let cancelled = false;
    void import('../utils/terrain/leafletTerrainOverlay')
      .then(({ createLeafletThematicGridLayer }) => {
        if (cancelled || mapRef.current !== map) return;
        const gridLayer = createLeafletThematicGridLayer(cfg);
        gridLayer.addTo(map);
        thematicLayerRef.current = gridLayer;
        reliefPropsRef.current?.onThematicStatusChange?.({
          kind: 'success',
          message: 'Capa temática cargada correctamente.',
        });
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('Error al cargar capa temática AWS Terrarium en Leaflet:', err);
        reliefPropsRef.current?.onThematicStatusChange?.({
          kind: 'error',
          message: `Error al generar la capa temática: ${formatDiagnosticError(err)}`,
        });
      });

    return () => {
      cancelled = true;
      removeThematic();
    };
  }, [
    reliefProps?.sourceType,
    reliefProps?.localDem,
    reliefProps?.layerConfig.activeLayer,
    reliefProps?.layerConfig.paletteId,
    reliefProps?.layerConfig.opacity,
    reliefProps?.layerConfig.classificationMode,
    reliefProps?.layerConfig.customBreaks,
    reliefProps?.layerConfig.domainMin,
    reliefProps?.layerConfig.domainMax,
    reliefProps?.layerConfig.hillshadeAzimuth,
    reliefProps?.layerConfig.hillshadeAltitude,
    reliefProps?.layerConfig.roughnessVariant,
    reliefProps?.layerConfig.tpiRadiusCells,
  ]);

  // Curvas de nivel vectoriales dinámicas con distinción de maestras/secundarias y etiquetas de altitud
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const clearContours = () => {
      if (contourGroupRef.current) {
        if (map.hasLayer(contourGroupRef.current)) {
          map.removeLayer(contourGroupRef.current);
        }
        contourGroupRef.current = null;
      }
    };

    const cfg = reliefProps?.layerConfig;
    if (!reliefProps || !cfg || cfg.activeLayer !== 'contours') {
      clearContours();
      return;
    }

    let timer: number | null = null;
    let activeAbort: AbortController | null = null;

    const renderContours = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(async () => {
        if (activeAbort) activeAbort.abort();
        activeAbort = new AbortController();

        reliefPropsRef.current?.onThematicStatusChange?.({
          kind: 'loading',
          message: 'Generando capa temática...',
        });

        try {
          const { extractContoursForBounds } = await import(
            '../utils/terrain/terrainService'
          );
          const b = map.getBounds();
          const lines = await extractContoursForBounds(
            {
              north: b.getNorth(),
              south: b.getSouth(),
              east: b.getEast(),
              west: b.getWest(),
            },
            cfg.contourIntervalM,
            cfg.majorContourMultiple,
            reliefProps.sourceType,
            reliefProps.localDem,
            activeAbort.signal
          );

          if (activeAbort.signal.aborted || mapRef.current !== map) return;
          clearContours();

          const group = L.layerGroup();
          let labelsPlaced = 0;

          for (const line of lines) {
            L.polyline(line.points, {
              color: line.isMajor ? '#5c3418' : '#8b5e34',
              weight: line.isMajor ? 1.85 : 0.95,
              opacity: Math.max(0.25, cfg.opacity * (line.isMajor ? 0.95 : 0.72)),
              interactive: false,
            }).addTo(group);

            if (cfg.showContourLabels && line.isMajor && line.labelPoint && labelsPlaced < 45) {
              labelsPlaced += 1;
              L.marker(line.labelPoint, {
                interactive: false,
                icon: L.divIcon({
                  className: 'contour-elev-label',
                  html: `<span style="display:inline-block;padding:0 3px;border-radius:2px;background:rgba(255,255,255,0.82);color:#451a03;font-size:9px;font-family:ui-monospace,monospace;font-weight:700;border:1px solid rgba(120,53,15,0.22);transform:translate(-50%,-50%);white-space:nowrap;">${Math.round(line.elevationM)} m</span>`,
                  iconSize: [0, 0],
                }),
              }).addTo(group);
            }
          }

          group.addTo(map);
          contourGroupRef.current = group;
          reliefPropsRef.current?.onThematicStatusChange?.({
            kind: 'success',
            message: 'Capa temática cargada correctamente.',
          });
        } catch (err) {
          const isAborted =
            activeAbort?.signal.aborted ||
            (err instanceof DOMException && err.name === 'AbortError');
          if (isAborted) return;
          console.error('Error al generar curvas de nivel en Leaflet:', err);
          reliefPropsRef.current?.onThematicStatusChange?.({
            kind: 'error',
            message: `Error al generar curvas de nivel: ${formatDiagnosticError(err)}`,
          });
        }
      }, 260);
    };

    renderContours();
    map.on('moveend', renderContours);
    map.on('zoomend', renderContours);

    return () => {
      if (timer !== null) window.clearTimeout(timer);
      if (activeAbort) activeAbort.abort();
      map.off('moveend', renderContours);
      map.off('zoomend', renderContours);
      clearContours();
    };
  }, [
    reliefProps?.sourceType,
    reliefProps?.localDem,
    reliefProps?.layerConfig.activeLayer,
    reliefProps?.layerConfig.contourIntervalM,
    reliefProps?.layerConfig.majorContourMultiple,
    reliefProps?.layerConfig.showContourLabels,
    reliefProps?.layerConfig.opacity,
  ]);

  // Huella perimetral de cobertura del GeoTIFF local cargado
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (demBoundsRectRef.current) {
      if (map.hasLayer(demBoundsRectRef.current)) {
        map.removeLayer(demBoundsRectRef.current);
      }
      demBoundsRectRef.current = null;
    }

    if (reliefProps?.sourceType === 'local-geotiff' && reliefProps.localDem) {
      const validation = validateWgs84Bounds(reliefProps.localDem.wgs84Bounds);
      if (!validation.valid || !validation.bounds) return;
      const b = validation.bounds;
      const rect = L.rectangle(
        [
          [b.south, b.west],
          [b.north, b.east],
        ],
        {
          color: '#0f766e',
          weight: 2.5,
          dashArray: '7, 5',
          fillColor: '#0d9488',
          fillOpacity: 0.04,
          interactive: false,
        }
      ).addTo(map);
      rect.bringToFront();
      demBoundsRectRef.current = rect;
    }
  }, [reliefProps?.sourceType, reliefProps?.localDem]);

  // Geometrías de análisis de superficie, trayectorias de perfil y borrador de dibujo
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (reliefVectorGroupRef.current) {
      map.removeLayer(reliefVectorGroupRef.current);
      reliefVectorGroupRef.current = null;
    }

    if (!reliefProps) return;

    const group = L.layerGroup();

    // Polígono(s) de análisis de superficie activo (preservando anillos interiores / huecos)
    if (reliefProps.surfaceSelection) {
      const polygons =
        reliefProps.surfaceSelection.polygons &&
        reliefProps.surfaceSelection.polygons.length > 0
          ? reliefProps.surfaceSelection.polygons
          : reliefProps.surfaceSelection.rings.map((outer) => ({
              outer,
              holes: [] as [number, number][][],
            }));

      for (const poly of polygons) {
        const ringsLatLngs: [number, number][][] = [
          poly.outer.map(([lng, lat]) => [lat, lng]),
          ...poly.holes.map((hole) => hole.map(([lng, lat]) => [lat, lng] as [number, number])),
        ];
        L.polygon(ringsLatLngs, {
          color: '#047857',
          weight: 2.5,
          fillColor: '#10b981',
          fillOpacity: 0.14,
          interactive: false,
        }).addTo(group);
      }
    }

    // Trayectoria de perfil topográfico confirmada
    if (reliefProps.profileVertices.length >= 2) {
      const pts: [number, number][] = reliefProps.profileVertices.map((v) => [v.lat, v.lng]);
      L.polyline(pts, {
        color: '#d97706',
        weight: 3.5,
        opacity: 0.95,
        interactive: false,
      }).addTo(group);

      reliefProps.profileVertices.forEach((v, idx) => {
        L.circleMarker([v.lat, v.lng], {
          radius: idx === 0 || idx === reliefProps.profileVertices.length - 1 ? 5 : 3.5,
          color: '#ffffff',
          weight: 2,
          fillColor: idx === 0 ? '#059669' : idx === reliefProps.profileVertices.length - 1 ? '#dc2626' : '#d97706',
          fillOpacity: 1,
          interactive: false,
        }).addTo(group);
      });
    }

    // Borrador en curso (dibujando perfil, polígono o rectángulo)
    if (reliefProps.draftVertices.length > 0) {
      const pts: [number, number][] = reliefProps.draftVertices.map((v) => [v.lat, v.lng]);
      if (reliefProps.activeTool === 'polygon' && pts.length >= 3) {
        L.polygon(pts, {
          color: '#0284c7',
          weight: 2,
          dashArray: '5, 5',
          fillColor: '#38bdf8',
          fillOpacity: 0.15,
          interactive: false,
        }).addTo(group);
      } else if (pts.length >= 2) {
        L.polyline(pts, {
          color: '#0284c7',
          weight: 2.5,
          dashArray: '5, 5',
          interactive: false,
        }).addTo(group);
      }

      pts.forEach((p) => {
        L.circleMarker(p, {
          radius: 4.5,
          color: '#ffffff',
          weight: 2,
          fillColor: '#0284c7',
          fillOpacity: 1,
          interactive: false,
        }).addTo(group);
      });
    }

    group.addTo(map);
    reliefVectorGroupRef.current = group;

    // Cursor visual acorde a la herramienta de dibujo activa
    if (containerRef.current) {
      containerRef.current.style.cursor =
        reliefProps.activeTool !== 'point' ? 'crosshair' : '';
    }
  }, [
    reliefProps?.surfaceSelection,
    reliefProps?.profileVertices,
    reliefProps?.draftVertices,
    reliefProps?.activeTool,
  ]);

  // Marcador sincronizado con el cursor del gráfico de perfil topográfico
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (profileHoverMarkerRef.current) {
      map.removeLayer(profileHoverMarkerRef.current);
      profileHoverMarkerRef.current = null;
    }

    const pt = reliefProps?.profileHoverCoord;
    if (pt) {
      const m = L.circleMarker([pt.lat, pt.lng], {
        radius: 7,
        color: '#ffffff',
        weight: 2.5,
        fillColor: '#f59e0b',
        fillOpacity: 1,
        interactive: false,
      }).addTo(map);
      profileHoverMarkerRef.current = m;
    }
  }, [reliefProps?.profileHoverCoord]);

  // Encuadre efectivo al importar GeoTIFF, presionar "Centrar en MDE" o importar polígono vectorial
  useEffect(() => {
    const map = mapRef.current;
    const target = reliefProps?.fitBoundsTarget;
    if (!target) return;
    if (target.requestId === lastFitRequestIdRef.current) return;

    if (!map) {
      reliefPropsRef.current?.onFitBoundsError?.(
        'El mapa Leaflet aún no está inicializado para centrar el MDE.',
        target
      );
      return;
    }

    const validation = validateWgs84Bounds(target.bounds);
    if (!validation.valid || !validation.bounds) {
      lastFitRequestIdRef.current = target.requestId;
      reliefPropsRef.current?.onFitBoundsError?.(
        validation.error || 'No se pudo centrar el mapa: los límites WGS84 del MDE no son válidos.',
        target
      );
      return;
    }

    lastFitRequestIdRef.current = target.requestId;
    suppressAutoPanUntilRef.current = Date.now() + 1200;

    const { south, west, north, east } = validation.bounds;
    let rafId: number | null = null;

    try {
      map.stop();
      map.invalidateSize({ pan: false, animate: false });
      const leafletBounds = L.latLngBounds([south, west], [north, east]);
      map.fitBounds(leafletBounds, {
        padding: [36, 36],
        maxZoom: 16,
        animate: true,
      });

      // Confirmar tamaño del contenedor tras un posible scrollIntoView o cambio de layout
      rafId = window.requestAnimationFrame(() => {
        if (mapRef.current !== map) return;
        const size = map.getSize();
        if (size.x <= 0 || size.y <= 0) {
          map.invalidateSize({ pan: false, animate: false });
          map.fitBounds(leafletBounds, {
            padding: [36, 36],
            maxZoom: 16,
            animate: false,
          });
        }
      });

      reliefPropsRef.current?.onFitBoundsCompleted?.(target);
    } catch (err) {
      console.error('Error al centrar el mapa Leaflet en los límites del MDE:', err);
      reliefPropsRef.current?.onFitBoundsError?.(
        `Error al centrar el mapa en la extensión del MDE: ${formatDiagnosticError(err)}`,
        target
      );
    }

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [reliefProps?.fitBoundsTarget]);

  // Capas OGC WMS oficiales del Módulo Hidrológico (CONAFOR/CONAGUA IDEFOR e INEGI SIATL)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const clearHydroWms = () => {
      for (const layer of hydroWmsLayersRef.current) {
        if (map.hasLayer(layer)) {
          map.removeLayer(layer);
        }
      }
      hydroWmsLayersRef.current = [];
    };

    clearHydroWms();

    if (!hydrologyProps || !hydrologyProps.isHydrologyModuleActive) {
      return;
    }

    const activeIds = hydrologyProps.overlayConfig.activeWmsLayers;
    const opacity = hydrologyProps.overlayConfig.wmsOpacity;

    activeIds.forEach((layerId, idx) => {
      const def = getHydroWmsLayerById(layerId);
      if (!def) return;
      const wmsLayer = L.tileLayer.wms(def.baseUrl, {
        layers: def.layersParam,
        format: 'image/png',
        transparent: true,
        version: def.version,
        opacity,
        zIndex: 270 + idx,
        attribution: def.agency,
      });
      wmsLayer.addTo(map);
      hydroWmsLayersRef.current.push(wmsLayer);
    });

    return () => {
      clearHydroWms();
    };
  }, [
    hydrologyProps?.isHydrologyModuleActive,
    hydrologyProps?.overlayConfig.activeWmsLayers,
    hydrologyProps?.overlayConfig.wmsOpacity,
  ]);

  // Capas vectoriales del Módulo Hidrológico (Cuenca CONAGUA, Red OSM, Cuerpos de Agua, Radio y GeoJSON/KML)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (hydroVectorGroupRef.current) {
      if (map.hasLayer(hydroVectorGroupRef.current)) {
        map.removeLayer(hydroVectorGroupRef.current);
      }
      hydroVectorGroupRef.current = null;
    }

    if (!hydrologyProps || !hydrologyProps.isHydrologyModuleActive) {
      return;
    }

    const group = L.layerGroup();
    const cfg = hydrologyProps.overlayConfig;

    // 1. Polígono oficial de Cuenca Hidrológica CONAGUA (DOF 2023 / 2020, topología validada)
    if (cfg.showBasinPolygon && hydrologyProps.basinMatch) {
      const {
        basin,
        region,
        rha,
        activeAvailability,
        selectedYear,
        identificationQualityLabel,
      } = hydrologyProps.basinMatch;
      const isDisp = activeAvailability.clasif.toLowerCase().includes('con disponibilidad');
      for (const poly of basin.polys) {
        const ringsLatLng: [number, number][][] = poly.map((ring) =>
          ring.map(([lng, lat]) => [lat, lng])
        );
        const layer = L.polygon(ringsLatLng, {
          color: isDisp ? '#0369a1' : '#be123c',
          weight: 2.5,
          dashArray: '6, 4',
          fillColor: isDisp ? '#0ea5e9' : '#f43f5e',
          fillOpacity: 0.11,
        });
        layer.bindTooltip(
          `<strong>Cuenca [${basin.id}] ${escapeHtmlSafe(basin.nom)}</strong><br/>${escapeHtmlSafe(region.code)} ${escapeHtmlSafe(region.name)} · RHA ${escapeHtmlSafe(rha.roman)}<br/>DOF ${selectedYear}: ${escapeHtmlSafe(activeAvailability.clasif)}${activeAvailability.volDisp !== null ? ` (${activeAvailability.volDisp.toFixed(3)} hm³/año)` : ''}<br/><em>${escapeHtmlSafe(identificationQualityLabel)}</em>`,
          { sticky: true }
        );
        layer.addTo(group);
      }
    }

    // 1b. Celda efectiva GloFAS v4 (~0.05° × 0.05°)
    if (
      cfg.showGlofasCell &&
      hydrologyProps.dischargeData?.cellBounds &&
      hydrologyProps.dischargeData.gridLatitude !== null &&
      hydrologyProps.dischargeData.gridLongitude !== null
    ) {
      const cb = hydrologyProps.dischargeData.cellBounds;
      const d = hydrologyProps.dischargeData;
      const cellRect = L.rectangle(
        [
          [cb.south, cb.west],
          [cb.north, cb.east],
        ],
        {
          color: '#d97706',
          weight: 2,
          dashArray: '6, 4',
          fillColor: '#f59e0b',
          fillOpacity: 0.1,
        }
      );
      cellRect.bindTooltip(
        `<strong>Celda efectiva GloFAS v4 (~0.05°)</strong><br/>Centro: ${d.gridLatitude.toFixed(3)}°, ${d.gridLongitude.toFixed(3)}°${d.distanceToGridKm !== null ? `<br/>Distancia al sitio: ${d.distanceToGridKm} km (${escapeHtmlSafe(d.bearingToGridCompass ?? '')})` : ''}${d.latestDischargeM3s !== null ? `<br/>Último caudal modelado: ${d.latestDischargeM3s} m³/s` : ''}`,
        { sticky: true }
      );
      cellRect.addTo(group);

      L.circleMarker([d.gridLatitude, d.gridLongitude], {
        radius: 4.5,
        color: '#ffffff',
        weight: 1.5,
        fillColor: '#d97706',
        fillOpacity: 0.95,
        interactive: false,
      }).addTo(group);
    }

    // 2. Círculo de radio de búsqueda local
    if (cfg.showSearchRadius && hydrologyProps.searchRadiusKm > 0) {
      L.circle([center.lat, center.lng], {
        radius: hydrologyProps.searchRadiusKm * 1000,
        color: '#0284c7',
        weight: 1.4,
        dashArray: '5, 6',
        fillColor: '#38bdf8',
        fillOpacity: 0.03,
        interactive: false,
      }).addTo(group);
    }

    // 3. Red hidrográfica local (tramos recortados destacados dentro del radio)
    if (
      cfg.showOsmWaterways &&
      hydrologyProps.networkData &&
      hydrologyProps.networkData.waterwaysAvailable
    ) {
      const displayWaterways = hydrologyProps.networkData.waterways.slice(
        0,
        hydrologyProps.networkData.mapDisplayLimitWaterways
      );
      for (const w of displayWaterways) {
        const color =
          w.kind === 'river'
            ? '#1d4ed8'
            : w.kind === 'canal' || w.kind === 'drain' || w.kind === 'ditch'
              ? '#0d9488'
              : '#3b82f6';
        const weight =
          w.kind === 'river'
            ? 3
            : w.kind === 'stream'
              ? 1.8
              : w.kind === 'ditch'
                ? 1.5
                : 2.2;
        const strahlerLine =
          w.strahlerOrder !== undefined ? `<br/>Orden Strahler: ${w.strahlerOrder}` : '';
        const popupHtml = `<strong>${escapeHtmlSafe(w.name)}</strong><br/>Tipo: ${escapeHtmlSafe(w.kindLabel)}${strahlerLine}<br/>Long. en círculo: <strong>${w.lengthInsideCircleKm} km</strong> (tramo completo: ${w.totalOsmWayLengthKm} km)<br/>Dist. mín. segmento: ${w.distanceKm === 0 ? '0 km (atraviesa el punto)' : `${w.distanceKm} km (${escapeHtmlSafe(w.bearingCompass)})`}<br/>Fuente: ${escapeHtmlSafe(w.source)}`;

        // Referencia tenue del tramo completo fuera del círculo
        if (w.totalOsmWayLengthKm > w.lengthInsideCircleKm + 0.05) {
          L.polyline(w.geometry, {
            color,
            weight: Math.max(1.2, weight * 0.6),
            opacity: 0.25,
            dashArray: '4, 6',
            interactive: false,
          }).addTo(group);
        }

        // Segmentos recortados estrictamente al círculo de estudio
        const segs = w.clippedSegments.length > 0 ? w.clippedSegments : [w.geometry];
        for (const seg of segs) {
          if (seg.length < 2) continue;
          const line = L.polyline(seg, {
            color,
            weight,
            opacity: 0.9,
            dashArray:
              w.intermittent === 'intermittent' || w.kind === 'ditch' ? '5, 4' : undefined,
          });
          line.bindPopup(popupHtml);
          line.addTo(group);
        }
      }
    }

    // 4. Cuerpos de agua, humedales, lagos, lagunas y presas (multipolígonos con islas + cortinas lineales)
    if (
      cfg.showOsmWaterBodies &&
      hydrologyProps.networkData &&
      hydrologyProps.networkData.waterBodiesAvailable
    ) {
      const displayWaterBodies = hydrologyProps.networkData.waterBodies.slice(
        0,
        hydrologyProps.networkData.mapDisplayLimitWaterBodies
      );
      for (const wb of displayWaterBodies) {
        const isDam = wb.kind === 'dam' || wb.kind === 'reservoir';
        const isWetland = wb.kind === 'wetland';
        const strokeColor = isDam ? '#b45309' : isWetland ? '#047857' : '#0e7490';
        const fillColor = isDam ? '#f59e0b' : isWetland ? '#10b981' : '#06b6d4';
        const popupHtml = `<strong>${escapeHtmlSafe(wb.name)}</strong><br/>Categoría: ${escapeHtmlSafe(wb.kindLabel)} (${escapeHtmlSafe(wb.geometryKind)})${
          wb.areaHa !== null
            ? `<br/>Área neta: ${wb.areaHa.toLocaleString('es-MX')} ha${wb.islandCount > 0 ? ` (−${wb.holesAreaHa.toLocaleString('es-MX')} ha en ${wb.islandCount} isla${wb.islandCount > 1 ? 's' : ''})` : ''}`
            : ''
        }<br/>Dist. perímetro: ${wb.distanceToPerimeterKm === 0 ? '0 km (dentro)' : `${wb.distanceToPerimeterKm} km (${escapeHtmlSafe(wb.bearingCompass)})`}<br/>Dist. centro: ${wb.distanceToCenterKm} km<br/>Fuente: ${escapeHtmlSafe(wb.source)}`;

        if (wb.polygons.length > 0) {
          for (const part of wb.polygons) {
            const poly = L.polygon([part.outer, ...part.holes], {
              color: strokeColor,
              weight: 2,
              fillColor,
              fillOpacity: isWetland ? 0.25 : 0.35,
            });
            poly.bindPopup(popupHtml);
            poly.addTo(group);
          }
        } else if (wb.geometryKind === 'LineString' && wb.lineGeometry && wb.lineGeometry.length >= 2) {
          const line = L.polyline(wb.lineGeometry, {
            color: strokeColor,
            weight: 4,
            opacity: 0.95,
          });
          line.bindPopup(popupHtml);
          line.addTo(group);
        } else {
          const marker = L.circleMarker([wb.center.lat, wb.center.lng], {
            radius: isDam ? 6.5 : 5,
            color: '#ffffff',
            weight: 2,
            fillColor: strokeColor,
            fillOpacity: 0.95,
          });
          marker.bindPopup(popupHtml);
          marker.addTo(group);
        }
      }
    }

    // 4b. Cuenca alternativa (HydroBASINS / INEGI / archivo vectorial local)
    if (
      cfg.showBasinPolygon &&
      hydrologyProps.networkData?.hydroBasinsMatch &&
      hydrologyProps.networkData.hydroBasinsMatch.polygons.length > 0
    ) {
      const hb = hydrologyProps.networkData.hydroBasinsMatch;
      const hbPopup = `<strong>${escapeHtmlSafe(hb.name)}</strong><br/>Fuente: ${escapeHtmlSafe(hb.sourceLabel)}<br/>ID cuenca: ${escapeHtmlSafe(hb.basinId)}${
        hb.pfafId ? `<br/>Código Pfafstetter: ${escapeHtmlSafe(hb.pfafId)}` : ''
      }${hb.subAreaKm2 !== null ? `<br/>Área subcuenca: ${hb.subAreaKm2.toLocaleString('es-MX')} km²` : ''}`;
      for (const polyRingsLngLat of hb.polygons) {
        const ringsLatLng = polyRingsLngLat.map((ring) =>
          ring.map(([lng, lat]) => [lat, lng] as [number, number])
        );
        const poly = L.polygon(ringsLatLng, {
          color: '#4f46e5',
          weight: 2.2,
          dashArray: '6, 4',
          fillColor: '#6366f1',
          fillOpacity: 0.08,
        });
        poly.bindPopup(hbPopup);
        poly.addTo(group);
      }
    }

    // 5. Capas vectoriales locales subidas por el usuario (Cuencas, Subcuencas, Red hídrica y Cuerpos de agua)
    const userLayersMap = hydrologyProps.userVectorLayers;
    const userVisibility = hydrologyProps.userVectorLayerVisibility;
    const hasCategorizedLayers =
      userLayersMap && Object.values(userLayersMap).some((l) => Boolean(l));

    if (hasCategorizedLayers && userLayersMap) {
      const categoryConfigs: Array<{
        key: UserHydroLayerCategory;
        label: string;
        color: string;
        fillColor: string;
        weight: number;
        fillOpacity: number;
        dashArray?: string;
      }> = [
        {
          key: 'basins',
          label: 'Cuencas (usuario)',
          color: '#4338ca',
          fillColor: '#6366f1',
          weight: 2.6,
          fillOpacity: 0.1,
          dashArray: '8, 4',
        },
        {
          key: 'subbasins',
          label: 'Subcuencas (usuario)',
          color: '#7c3aed',
          fillColor: '#8b5cf6',
          weight: 2.0,
          fillOpacity: 0.12,
          dashArray: '5, 4',
        },
        {
          key: 'waterBodies',
          label: 'Cuerpos de agua (usuario)',
          color: '#0e7490',
          fillColor: '#06b6d4',
          weight: 2.0,
          fillOpacity: 0.32,
        },
        {
          key: 'waterways',
          label: 'Red hídrica (usuario)',
          color: '#1d4ed8',
          fillColor: '#3b82f6',
          weight: 2.4,
          fillOpacity: 0.2,
        },
      ];

      for (const catCfg of categoryConfigs) {
        const layerData = userLayersMap[catCfg.key];
        if (!layerData) continue;
        if (userVisibility && userVisibility[catCfg.key] === false) continue;

        const userGeo = L.geoJSON(layerData.geojson, {
          style: () => ({
            color: catCfg.color,
            weight: catCfg.weight,
            opacity: 0.92,
            fillColor: catCfg.fillColor,
            fillOpacity: catCfg.fillOpacity,
            dashArray: catCfg.dashArray,
          }),
          pointToLayer: (_feat, latlng) =>
            L.circleMarker(latlng, {
              radius: 5.5,
              color: '#ffffff',
              weight: 1.8,
              fillColor: catCfg.color,
              fillOpacity: 0.95,
            }),
          onEachFeature: (feature, layer) => {
            const props = feature.properties as Record<string, unknown> | null;
            const header = `<div style="font-weight:700;color:${catCfg.color};margin-bottom:3px;">${escapeHtmlSafe(catCfg.label)} · ${escapeHtmlSafe(layerData.fileName)}</div>`;
            if (!props) {
              layer.bindPopup(header);
              return;
            }
            const entries = Object.entries(props)
              .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '')
              .slice(0, 8);
            const body = entries
              .map(
                ([k, v]) =>
                  `<strong>${escapeHtmlSafe(k)}:</strong> ${escapeHtmlSafe(String(v))}`
              )
              .join('<br/>');
            layer.bindPopup(body ? `${header}${body}` : header);
          },
        });
        userGeo.addTo(group);
      }
    } else if (hydrologyProps.importedLayer) {
      const userGeo = L.geoJSON(hydrologyProps.importedLayer.geojson, {
        style: () => ({
          color: '#7c3aed',
          weight: 2.2,
          fillColor: '#8b5cf6',
          fillOpacity: 0.14,
        }),
        pointToLayer: (_feat, latlng) =>
          L.circleMarker(latlng, {
            radius: 5.5,
            color: '#ffffff',
            weight: 1.8,
            fillColor: '#7c3aed',
            fillOpacity: 0.95,
          }),
        onEachFeature: (feature, layer) => {
          const props = feature.properties as Record<string, unknown> | null;
          if (!props) return;
          const entries = Object.entries(props)
            .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '')
            .slice(0, 8);
          if (entries.length > 0) {
            const html = entries
              .map(
                ([k, v]) =>
                  `<strong>${escapeHtmlSafe(k)}:</strong> ${escapeHtmlSafe(String(v))}`
              )
              .join('<br/>');
            layer.bindPopup(html);
          }
        },
      });
      userGeo.addTo(group);
    }

    group.addTo(map);
    hydroVectorGroupRef.current = group;

    return () => {
      if (hydroVectorGroupRef.current && map.hasLayer(hydroVectorGroupRef.current)) {
        map.removeLayer(hydroVectorGroupRef.current);
      }
      hydroVectorGroupRef.current = null;
    };
  }, [
    hydrologyProps?.isHydrologyModuleActive,
    hydrologyProps?.basinMatch,
    hydrologyProps?.networkData,
    hydrologyProps?.dischargeData,
    hydrologyProps?.searchRadiusKm,
    hydrologyProps?.overlayConfig.showBasinPolygon,
    hydrologyProps?.overlayConfig.showOsmWaterways,
    hydrologyProps?.overlayConfig.showOsmWaterBodies,
    hydrologyProps?.overlayConfig.showSearchRadius,
    hydrologyProps?.overlayConfig.showGlofasCell,
    hydrologyProps?.userVectorLayers,
    hydrologyProps?.userVectorLayerVisibility,
    hydrologyProps?.importedLayer,
    center.lat,
    center.lng,
  ]);

  // Encuadre solicitado desde el Módulo Hidrológico ("Centrar en cuenca" o importación GeoJSON/KML)
  useEffect(() => {
    const map = mapRef.current;
    const target = hydrologyProps?.fitBoundsTarget;
    if (!map || !target) return;
    if (target.requestId === lastHydroFitRequestIdRef.current) return;

    const validation = validateWgs84Bounds(target.bounds);
    if (!validation.valid || !validation.bounds) return;

    lastHydroFitRequestIdRef.current = target.requestId;
    suppressAutoPanUntilRef.current = Date.now() + 1200;

    const { south, west, north, east } = validation.bounds;
    map.stop();
    map.invalidateSize({ pan: false, animate: false });
    map.fitBounds(
      L.latLngBounds([south, west], [north, east]),
      { padding: [36, 36], maxZoom: 15, animate: true }
    );
  }, [hydrologyProps?.fitBoundsTarget]);

  // Capa temática ráster WorldClim 2.1 (resolución original 30", píxeles nítidos sin suavizado)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const clearRaster = () => {
      if (worldclimRasterRef.current) {
        if (map.hasLayer(worldclimRasterRef.current)) {
          map.removeLayer(worldclimRasterRef.current);
        }
        worldclimRasterRef.current = null;
      }
    };

    clearRaster();

    if (
      !worldclimProps ||
      !worldclimProps.isWorldClimModuleActive ||
      worldclimProps.overlayConfig.activeVariable === 'none' ||
      !worldclimProps.renderedLayer
    ) {
      return;
    }

    const layer = worldclimProps.renderedLayer;
    const overlay = L.imageOverlay(
      layer.dataUrl,
      [
        [layer.bounds.south, layer.bounds.west],
        [layer.bounds.north, layer.bounds.east],
      ],
      {
        opacity: worldclimProps.overlayConfig.opacity,
        zIndex: 265,
        interactive: false,
        className: 'worldclim-pixelated-layer',
      }
    );
    overlay.addTo(map);
    worldclimRasterRef.current = overlay;

    return () => {
      clearRaster();
    };
  }, [
    worldclimProps?.isWorldClimModuleActive,
    worldclimProps?.overlayConfig.activeVariable,
    worldclimProps?.overlayConfig.opacity,
    worldclimProps?.renderedLayer,
  ]);

  // Elementos vectoriales WorldClim 2.1: celda exacta del píxel 30", polígono zonal, borrador de dibujo y puntos masivos
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (worldclimVectorGroupRef.current) {
      if (map.hasLayer(worldclimVectorGroupRef.current)) {
        map.removeLayer(worldclimVectorGroupRef.current);
      }
      worldclimVectorGroupRef.current = null;
    }

    if (!worldclimProps || !worldclimProps.isWorldClimModuleActive) return;

    const group = L.layerGroup();

    // 1. Celda exacta del píxel nativo consultado (30" × 30")
    if (worldclimProps.overlayConfig.showPixelCell && worldclimProps.pointResult?.pixelBounds) {
      const pb = worldclimProps.pointResult.pixelBounds;
      const rect = L.rectangle(
        [
          [pb.south, pb.west],
          [pb.north, pb.east],
        ],
        {
          color: '#0f172a',
          weight: 2,
          fillColor: '#6366f1',
          fillOpacity: 0.08,
          interactive: false,
        }
      );
      rect.addTo(group);
    }

    // 2. Polígono zonal activo (dibujado, GeoJSON municipio/ANP/cuenca o cuenca CONAGUA)
    if (worldclimProps.activePolygon) {
      const poly = worldclimProps.activePolygon;
      for (const part of poly.polygonsLngLat) {
        const ringsLatLng: [number, number][][] = part.map((ring) =>
          ring.map(([lng, lat]) => [lat, lng])
        );
        const lPoly = L.polygon(ringsLatLng, {
          color: '#4338ca',
          weight: 2.5,
          dashArray: '6, 4',
          fillColor: '#6366f1',
          fillOpacity: 0.12,
        });
        lPoly.bindTooltip(
          `<strong>Zona bioclimática: ${escapeHtmlSafe(poly.name)}</strong><br/>${escapeHtmlSafe(poly.sourceDetail)}`,
          { sticky: true }
        );
        lPoly.addTo(group);
      }
    }

    // 3. Borrador interactivo mientras el usuario dibuja un polígono zonal
    if (worldclimProps.isDrawingPolygon && worldclimProps.draftVertices.length > 0) {
      const pts: [number, number][] = worldclimProps.draftVertices.map((v) => [v.lat, v.lng]);
      if (pts.length >= 2) {
        L.polyline(pts, {
          color: '#4f46e5',
          weight: 2.5,
          dashArray: '5, 5',
          interactive: false,
        }).addTo(group);
      }
      if (pts.length >= 3) {
        L.polygon(pts, {
          color: '#4f46e5',
          weight: 1.5,
          fillColor: '#6366f1',
          fillOpacity: 0.14,
          interactive: false,
        }).addTo(group);
      }
      pts.forEach((p) => {
        L.circleMarker(p, {
          radius: 4.5,
          color: '#ffffff',
          weight: 1.8,
          fillColor: '#4f46e5',
          fillOpacity: 1,
          interactive: false,
        }).addTo(group);
      });
    }

    // 4. Marcadores de localidades de extracción masiva (hasta 400 visibles en mapa para rendimiento)
    if (worldclimProps.batchResult && worldclimProps.batchResult.rows.length > 0) {
      const previewRows = worldclimProps.batchResult.rows.slice(0, 400);
      for (const r of previewRows) {
        const isOk = r.status === 'ok';
        const marker = L.circleMarker([r.lat, r.lng], {
          radius: 4.5,
          color: '#ffffff',
          weight: 1.5,
          fillColor: isOk ? '#4f46e5' : r.status === 'nodata' ? '#d97706' : '#dc2626',
          fillOpacity: 0.9,
        });
        const bio1 = formatWorldClimValue('BIO1', r.values.BIO1);
        const bio12 = formatWorldClimValue('BIO12', r.values.BIO12);
        marker.bindPopup(
          `<strong>${escapeHtmlSafe(r.id)}</strong><br/>BIO1 (T. media): <strong>${bio1} °C</strong><br/>BIO12 (P. anual): <strong>${bio12} mm</strong><br/>Estado: ${escapeHtmlSafe(r.status)}`
        );
        marker.addTo(group);
      }
    }

    group.addTo(map);
    worldclimVectorGroupRef.current = group;

    return () => {
      if (worldclimVectorGroupRef.current && map.hasLayer(worldclimVectorGroupRef.current)) {
        map.removeLayer(worldclimVectorGroupRef.current);
      }
      worldclimVectorGroupRef.current = null;
    };
  }, [
    worldclimProps?.isWorldClimModuleActive,
    worldclimProps?.overlayConfig.showPixelCell,
    worldclimProps?.pointResult,
    worldclimProps?.activePolygon,
    worldclimProps?.isDrawingPolygon,
    worldclimProps?.draftVertices,
    worldclimProps?.batchResult,
  ]);

  // Encuadre solicitado desde el módulo WorldClim 2.1
  useEffect(() => {
    const map = mapRef.current;
    const target = worldclimProps?.fitBoundsTarget;
    if (!map || !target) return;
    if (target.requestId === lastWorldClimFitRequestIdRef.current) return;

    const validation = validateWgs84Bounds(target.bounds);
    if (!validation.valid || !validation.bounds) return;

    lastWorldClimFitRequestIdRef.current = target.requestId;
    suppressAutoPanUntilRef.current = Date.now() + 1200;

    const { south, west, north, east } = validation.bounds;
    map.stop();
    map.invalidateSize({ pan: false, animate: false });
    map.fitBounds(
      L.latLngBounds([south, west], [north, east]),
      { padding: [36, 36], maxZoom: 13, animate: true }
    );
  }, [worldclimProps?.fitBoundsTarget]);

  // Capa persistente del Área de estudio (AOI), borrador de dibujo y editor interactivo de vértices
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (aoiLayerGroupRef.current) {
      if (map.hasLayer(aoiLayerGroupRef.current)) {
        map.removeLayer(aoiLayerGroupRef.current);
      }
      aoiLayerGroupRef.current = null;
    }
    if (aoiHoverPreviewGroupRef.current) {
      if (map.hasLayer(aoiHoverPreviewGroupRef.current)) {
        map.removeLayer(aoiHoverPreviewGroupRef.current);
      }
      aoiHoverPreviewGroupRef.current = null;
    }

    if (!aoiProps) return;
    const { aoi, style, drawDraft, isPickingSiteOnMap, siteDraftCenter } = aoiProps;

    const group = L.layerGroup();
    const stroke = style.strokeColor || '#059669';

    // Cursor de precisión cuando se dibuja o se selecciona punto en mapa
    const containerEl = map.getContainer();
    if (isPickingSiteOnMap || (drawDraft.mode !== 'none' && drawDraft.mode !== 'edit_vertices')) {
      containerEl.style.cursor = 'crosshair';
    } else {
      containerEl.style.cursor = '';
    }

    // 1. AOI activo (visible en todos los módulos si style.visible es true y no se están editando vértices)
    if (aoi && style.visible && drawDraft.mode !== 'edit_vertices') {
      for (const poly of aoi.polygons) {
        const ringsLatLng: [number, number][][] = [
          poly.outer.map(([lng, lat]) => [lat, lng]),
          ...poly.holes.map((h) => h.map(([lng, lat]) => [lat, lng])),
        ];
        const lPoly = L.polygon(ringsLatLng, {
          color: stroke,
          weight: 2.6,
          opacity: 0.95,
          fillColor: stroke,
          fillOpacity: style.fillOpacity,
        });
        lPoly.bindTooltip(
          `<strong>AOI: ${escapeHtmlSafe(aoi.name)}</strong><br/>Superficie: ${aoi.areaKm2.toLocaleString('es-MX', { maximumFractionDigits: 2 })} km² (${aoi.areaHa.toLocaleString('es-MX', { maximumFractionDigits: 1 })} ha)<br/>Fuente: ${escapeHtmlSafe(aoi.sourceName)}`,
          { sticky: true }
        );
        lPoly.addTo(group);
      }
    }

    // 2. Edición interactiva de vértices del AOI (arrastrar para mover, clic derecho para eliminar)
    if (drawDraft.mode === 'edit_vertices' && drawDraft.editablePolygons) {
      drawDraft.editablePolygons.forEach((poly, polyIdx) => {
        const ringsLatLng: [number, number][][] = [
          poly.outer.map(([lng, lat]) => [lat, lng]),
          ...poly.holes.map((h) => h.map(([lng, lat]) => [lat, lng])),
        ];
        L.polygon(ringsLatLng, {
          color: stroke,
          weight: 2.5,
          dashArray: '6, 4',
          fillColor: stroke,
          fillOpacity: Math.max(0.12, style.fillOpacity),
          interactive: false,
        }).addTo(group);

        const allRings = [poly.outer, ...poly.holes];
        allRings.forEach((ring, ringIdx) => {
          const openCount =
            ring.length > 1 &&
            ring[0][0] === ring[ring.length - 1][0] &&
            ring[0][1] === ring[ring.length - 1][1]
              ? ring.length - 1
              : ring.length;

          for (let vIdx = 0; vIdx < openCount; vIdx++) {
            const [lng, lat] = ring[vIdx];
            const handleIcon = L.divIcon({
              className: 'aoi-vertex-handle',
              html: `<div style="width:12px;height:12px;border-radius:50%;background:#ffffff;border:2.5px solid ${stroke};box-shadow:0 1px 4px rgba(15,23,42,0.45);cursor:grab;"></div>`,
              iconSize: [12, 12],
              iconAnchor: [6, 6],
            });
            const marker = L.marker([lat, lng], {
              icon: handleIcon,
              draggable: true,
              title: 'Arrastra para mover · Clic derecho para eliminar vértice',
            });
            marker.on('dragend', () => {
              const pos = marker.getLatLng();
              aoiPropsRef.current?.onMoveEditVertex(polyIdx, ringIdx, vIdx, {
                lat: pos.lat,
                lng: pos.lng,
              });
            });
            marker.on('contextmenu', (ev) => {
              L.DomEvent.stop(ev);
              aoiPropsRef.current?.onDeleteEditVertex(polyIdx, ringIdx, vIdx);
            });
            marker.addTo(group);
          }
        });
      });
    }

    // 3. Borrador de dibujo en curso (círculo, rectángulo o polígono)
    if (drawDraft.mode !== 'none' && drawDraft.mode !== 'edit_vertices' && drawDraft.vertices.length > 0) {
      const pts: [number, number][] = drawDraft.vertices.map((v) => [v.lat, v.lng]);
      if (drawDraft.mode === 'polygon') {
        if (pts.length >= 2) {
          L.polyline(pts, {
            color: stroke,
            weight: 2.4,
            dashArray: '5, 4',
            interactive: false,
          }).addTo(group);
        }
        if (pts.length >= 3) {
          L.polygon(pts, {
            color: stroke,
            weight: 1.5,
            fillColor: stroke,
            fillOpacity: 0.16,
            interactive: false,
          }).addTo(group);
        }
      }
      pts.forEach((p, idx) => {
        L.circleMarker(p, {
          radius: idx === 0 ? 5.5 : 4.5,
          color: '#ffffff',
          weight: 2,
          fillColor: stroke,
          fillOpacity: 1,
          interactive: false,
        }).addTo(group);
      });
    }

    // 4. Punto borrador cuando se elige sitio sobre el mapa
    if (isPickingSiteOnMap && siteDraftCenter) {
      L.circleMarker([siteDraftCenter.lat, siteDraftCenter.lng], {
        radius: 6,
        color: '#ffffff',
        weight: 2,
        fillColor: stroke,
        fillOpacity: 0.9,
        interactive: false,
      }).addTo(group);
    }

    group.addTo(map);
    aoiLayerGroupRef.current = group;

    return () => {
      containerEl.style.cursor = '';
      if (aoiLayerGroupRef.current && map.hasLayer(aoiLayerGroupRef.current)) {
        map.removeLayer(aoiLayerGroupRef.current);
      }
      aoiLayerGroupRef.current = null;
    };
  }, [
    aoiProps?.aoi,
    aoiProps?.style,
    aoiProps?.drawDraft,
    aoiProps?.isPickingSiteOnMap,
    aoiProps?.siteDraftCenter,
  ]);

  // Encuadre automático al delimitar o centrar el AOI
  useEffect(() => {
    const map = mapRef.current;
    const req = aoiProps?.fitBoundsRequest;
    if (!map || !req) return;
    if (req.nonce === lastAoiFitNonceRef.current) return;

    const validation = validateWgs84Bounds(req.bounds);
    if (!validation.valid || !validation.bounds) return;

    lastAoiFitNonceRef.current = req.nonce;
    suppressAutoPanUntilRef.current = Date.now() + 1200;

    const { south, west, north, east } = validation.bounds;
    map.stop();
    map.invalidateSize({ pan: false, animate: false });
    map.fitBounds(
      L.latLngBounds([south, west], [north, east]),
      { padding: [42, 42], maxZoom: 15, animate: true }
    );
  }, [aoiProps?.fitBoundsRequest]);

  return <div ref={containerRef} className="w-full h-full z-0" />;
};
