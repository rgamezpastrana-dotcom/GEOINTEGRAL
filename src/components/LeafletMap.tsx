import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import maplibreGL from '@maplibre/maplibre-gl-leaflet';
import { Coordinates, NearbyLocality, OpenBasemapId, TerrestrialRoute } from '../types';
import {
  FALLBACK_BASEMAP_ID,
  getBasemapDefinition,
  isWebGLSupported,
} from '../config/basemaps';
import { ensureMaplibreWorkerConfigured } from '../utils/configureMaplibreWorker';
import { createLeafletHypsometricLayer } from '../utils/hypsometricRenderer';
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
  createLeafletThematicGridLayer,
  renderThematicOverlayCanvas,
} from '../utils/terrain/leafletTerrainOverlay';
import {
  formatDiagnosticError,
  validateWgs84Bounds,
} from '../utils/terrain/terrainDiagnostics';
import { extractContoursForBounds } from '../utils/terrain/terrainService';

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
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const rasterLayerRef = useRef<L.TileLayer | null>(null);
  const hypsometricLayerRef = useRef<L.GridLayer | null>(null);
  const overlayLayerRef = useRef<L.TileLayer | null>(null);
  const vectorLayerRef = useRef<L.MaplibreGL | null>(null);
  const thematicLayerRef = useRef<L.Layer | null>(null);
  const contourGroupRef = useRef<L.LayerGroup | null>(null);
  const demBoundsRectRef = useRef<L.Rectangle | null>(null);
  const reliefVectorGroupRef = useRef<L.LayerGroup | null>(null);
  const profileHoverMarkerRef = useRef<L.CircleMarker | null>(null);
  const manualAttributionRef = useRef<string | null>(null);
  const primaryMarkerRef = useRef<L.Marker | null>(null);
  const localityMarkerRef = useRef<L.Marker | null>(null);
  const routePolylineRef = useRef<L.Polyline | null>(null);
  const geodesicPolylineRef = useRef<L.Polyline | null>(null);
  const onViewChangeRef = useRef(onViewChange);
  const onCoordinatesChangeRef = useRef(onCoordinatesChange);
  const onBasemapFallbackRef = useRef(onBasemapFallback);
  const reliefPropsRef = useRef(reliefProps);
  const basemapSwitchTokenRef = useRef<number>(0);
  const lastFitRequestIdRef = useRef<number>(reliefProps?.fitBoundsTarget?.requestId ?? 0);
  const suppressAutoPanUntilRef = useRef<number>(0);
  const lastFittedRouteRef = useRef<TerrestrialRoute | null>(null);
  const lastFittedLocalityRef = useRef<NearbyLocality | null>(null);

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
      const rp = reliefPropsRef.current;
      if (rp && rp.activeTool !== 'point' && rp.onReliefMapClick) {
        rp.onReliefMapClick({ lat: e.latlng.lat, lng: e.latlng.lng });
        return;
      }
      onCoordinatesChangeRef.current({ lat: e.latlng.lat, lng: e.latlng.lng });
    });

    map.on('dblclick', () => {
      const rp = reliefPropsRef.current;
      if (rp && (rp.activeTool === 'profile' || rp.activeTool === 'polygon') && rp.onReliefMapDoubleClick) {
        rp.onReliefMapDoubleClick();
      }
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

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' && containerRef.current
        ? new ResizeObserver(() => {
            if (mapRef.current === map) {
              map.invalidateSize({ pan: false, animate: false });
            }
          })
        : null;
    if (resizeObserver && containerRef.current) {
      resizeObserver.observe(containerRef.current);
    }

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      basemapSwitchTokenRef.current += 1;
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
    try {
      const gridLayer = createLeafletThematicGridLayer(cfg);
      gridLayer.addTo(map);
      thematicLayerRef.current = gridLayer;
      reliefPropsRef.current?.onThematicStatusChange?.({
        kind: 'success',
        message: 'Capa temática cargada correctamente.',
      });
    } catch (err) {
      console.error('Error al cargar capa temática AWS Terrarium en Leaflet:', err);
      reliefPropsRef.current?.onThematicStatusChange?.({
        kind: 'error',
        message: `Error al generar la capa temática: ${formatDiagnosticError(err)}`,
      });
    }

    return () => {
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

    // Polígono de análisis de superficie activo
    if (reliefProps.surfaceSelection) {
      for (const ring of reliefProps.surfaceSelection.rings) {
        const latLngs: [number, number][] = ring.map(([lng, lat]) => [lat, lng]);
        L.polygon(latLngs, {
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

  return <div ref={containerRef} className="w-full h-full z-0" />;
};
