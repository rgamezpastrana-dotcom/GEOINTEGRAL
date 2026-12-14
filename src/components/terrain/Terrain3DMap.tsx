import React, { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import {
  Compass,
  Layers,
  Loader2,
  Mountain,
  RotateCcw,
  Sliders,
} from 'lucide-react';
import type { Coordinates, OpenBasemapId } from '../../types';
import type {
  ElevationSourceType,
  GeoBounds,
  MapFitBoundsRequest,
  ReliefStatusFeedback,
  SurfaceGeometrySelection,
  Terrain3DConfig,
  TerrainInteractionTool,
  TerrainLayerConfig,
} from '../../types/terrain';
import { getBasemapDefinition, isWebGLSupported } from '../../config/basemaps';
import { ensureMaplibreWorkerConfigured } from '../../utils/configureMaplibreWorker';
import type { MapViewportSnapshot } from '../../utils/exportMapPng';
import { renderHypsometricTilePngBuffer } from '../../utils/hypsometricRenderer';
import type { LocalDemDataset } from '../../utils/terrain/geotiffLoader';
import { renderThematicOverlayCanvas } from '../../utils/terrain/leafletTerrainOverlay';
import {
  formatDiagnosticError,
  validateWgs84Bounds,
} from '../../utils/terrain/terrainDiagnostics';
import { AWS_TERRARIUM_URL_TEMPLATE } from '../../utils/terrain/terrariumTileStore';

interface Terrain3DMapProps {
  center: Coordinates;
  initialZoom: number;
  mapType: OpenBasemapId;
  sourceType: ElevationSourceType;
  localDem: LocalDemDataset | null;
  layerConfig: TerrainLayerConfig;
  terrain3DConfig: Terrain3DConfig;
  onTerrain3DConfigChange: (next: Partial<Terrain3DConfig>) => void;
  activeTool: TerrainInteractionTool;
  surfaceSelection: SurfaceGeometrySelection | null;
  profileVertices: Coordinates[];
  draftVertices: Coordinates[];
  profileHoverCoord: Coordinates | null;
  fitBoundsTarget?: MapFitBoundsRequest | null;
  onFitBoundsCompleted?: (request: MapFitBoundsRequest) => void;
  onFitBoundsError?: (message: string, request?: MapFitBoundsRequest) => void;
  onThematicStatusChange?: (status: ReliefStatusFeedback | null) => void;
  onMapClick: (coord: Coordinates) => void;
  onViewChange: (view: MapViewportSnapshot) => void;
  onExit3D: () => void;
}

const TERRAIN_SOURCE_ID = 'aws-terrarium-3d-dem';
const THEMATIC_SOURCE_ID = 'relief-thematic-drape';
const THEMATIC_LAYER_ID = 'relief-thematic-drape-layer';
const VECTOR_SOURCE_ID = 'relief-vector-geoms';
const HYPSOMETRIC_PROTOCOL = 'hypsometric';

let hypsometricProtocolRegistered = false;

function ensureHypsometricProtocolRegistered(): void {
  if (hypsometricProtocolRegistered) return;
  hypsometricProtocolRegistered = true;

  maplibregl.addProtocol(HYPSOMETRIC_PROTOCOL, async (params, abortController) => {
    const match = params.url.match(/^hypsometric:\/\/(\d+)\/(-?\d+)\/(-?\d+)/);
    if (!match) {
      throw new Error(`URL de tesela hipsométrica inválida: ${params.url}`);
    }
    const z = Number(match[1]);
    const x = Number(match[2]);
    const y = Number(match[3]);
    const maxIndex = Math.pow(2, z);
    if (!Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y) || y < 0 || y >= maxIndex) {
      throw new Error(`Coordenadas de tesela hipsométrica fuera de rango: ${z}/${x}/${y}`);
    }

    const buffer = await renderHypsometricTilePngBuffer(
      z,
      x,
      y,
      AWS_TERRARIUM_URL_TEMPLATE,
      abortController.signal
    );
    return { data: buffer };
  });
}

function buildStyleForBasemap(mapType: OpenBasemapId): string | maplibregl.StyleSpecification {
  const def = getBasemapDefinition(mapType);
  if (def.kind === 'vector' && def.styleUrl) {
    return def.styleUrl;
  }

  const sources: Record<string, maplibregl.SourceSpecification> = {};
  const layers: maplibregl.LayerSpecification[] = [];

  if (def.kind === 'hypsometric') {
    // Renderizado idéntico a la vista 2D: rampa hipsométrica + sombreado analítico + curvas de nivel + EOX Overlay
    ensureHypsometricProtocolRegistered();
    layers.push({
      id: 'topo-hypsometric-bg',
      type: 'background',
      paint: { 'background-color': '#f1f5f9' },
    });
    sources['topo-hypsometric'] = {
      type: 'raster',
      tiles: [`${HYPSOMETRIC_PROTOCOL}://{z}/{x}/{y}`],
      tileSize: 256,
      maxzoom: def.maxNativeZoom,
      attribution: def.attributionText,
    };
    layers.push({
      id: 'topo-hypsometric-layer',
      type: 'raster',
      source: 'topo-hypsometric',
      paint: { 'raster-opacity': 1 },
    });

    if (def.overlayTileUrlTemplate) {
      sources['topo-eox-overlay'] = {
        type: 'raster',
        tiles: [def.overlayTileUrlTemplate],
        tileSize: 256,
        maxzoom: def.overlayMaxNativeZoom ?? 14,
      };
      layers.push({
        id: 'topo-eox-overlay-layer',
        type: 'raster',
        source: 'topo-eox-overlay',
        paint: { 'raster-opacity': def.overlayOpacity ?? 0.78 },
      });
    }
  } else if (mapType === 'satellite' || mapType === 'hybrid') {
    sources['s2-base'] = {
      type: 'raster',
      tiles: [
        'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg',
      ],
      tileSize: 256,
      maxzoom: 15,
      attribution: def.attributionText,
    };
    layers.push({ id: 's2-base-layer', type: 'raster', source: 's2-base' });

    if (mapType === 'hybrid') {
      sources['eox-overlay'] = {
        type: 'raster',
        tiles: [
          'https://tiles.maps.eox.at/wmts/1.0.0/overlay_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.png',
        ],
        tileSize: 256,
        maxzoom: 14,
      };
      layers.push({
        id: 'eox-overlay-layer',
        type: 'raster',
        source: 'eox-overlay',
        paint: { 'raster-opacity': 0.9 },
      });
    }
  } else {
    sources['osm-base'] = {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      maxzoom: 19,
      attribution: '© OpenStreetMap colaboradores (ODbL)',
    };
    layers.push({
      id: 'osm-base-layer',
      type: 'raster',
      source: 'osm-base',
      paint: { 'raster-opacity': 1 },
    });
  }

  return {
    version: 8,
    sources,
    layers,
  };
}

function buildOverlayGeoJson(
  center: Coordinates,
  surfaceSelection: SurfaceGeometrySelection | null,
  profileVertices: Coordinates[],
  draftVertices: Coordinates[],
  profileHoverCoord: Coordinates | null,
  demBounds: GeoBounds | null
): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];

  if (demBounds) {
    const validation = validateWgs84Bounds(demBounds);
    if (validation.valid && validation.bounds) {
      const { west, south, east, north } = validation.bounds;
      features.push({
        type: 'Feature',
        properties: { kind: 'dem-bounds' },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [west, south],
              [east, south],
              [east, north],
              [west, north],
              [west, south],
            ],
          ],
        },
      });
    }
  }

  if (surfaceSelection && surfaceSelection.rings.length > 0) {
    const polygons =
      surfaceSelection.polygons && surfaceSelection.polygons.length > 0
        ? surfaceSelection.polygons
        : surfaceSelection.rings.map((outer) => ({ outer, holes: [] as [number, number][][] }));

    features.push({
      type: 'Feature',
      properties: { kind: 'surface' },
      geometry:
        polygons.length === 1
          ? {
              type: 'Polygon',
              coordinates: [polygons[0].outer, ...polygons[0].holes],
            }
          : {
              type: 'MultiPolygon',
              coordinates: polygons.map((p) => [p.outer, ...p.holes]),
            },
    });
  }

  const activeLine = draftVertices.length >= 2 ? draftVertices : profileVertices;
  if (activeLine.length >= 2) {
    features.push({
      type: 'Feature',
      properties: { kind: 'profile' },
      geometry: {
        type: 'LineString',
        coordinates: activeLine.map((v) => [v.lng, v.lat]),
      },
    });
  }

  features.push({
    type: 'Feature',
    properties: { kind: 'point' },
    geometry: {
      type: 'Point',
      coordinates: [center.lng, center.lat],
    },
  });

  if (profileHoverCoord) {
    features.push({
      type: 'Feature',
      properties: { kind: 'hover' },
      geometry: {
        type: 'Point',
        coordinates: [profileHoverCoord.lng, profileHoverCoord.lat],
      },
    });
  }

  return { type: 'FeatureCollection', features };
}

export const Terrain3DMap: React.FC<Terrain3DMapProps> = ({
  center,
  initialZoom,
  mapType,
  sourceType,
  localDem,
  layerConfig,
  terrain3DConfig,
  onTerrain3DConfigChange,
  activeTool,
  surfaceSelection,
  profileVertices,
  draftVertices,
  profileHoverCoord,
  fitBoundsTarget,
  onFitBoundsCompleted,
  onFitBoundsError,
  onThematicStatusChange,
  onMapClick,
  onViewChange,
  onExit3D,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [styleReady, setStyleReady] = useState(false);
  const [isDraping, setIsDraping] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [terrainNotice, setTerrainNotice] = useState<string | null>(null);
  const [showControls, setShowControls] = useState(true);

  const onMapClickRef = useRef(onMapClick);
  const onViewChangeRef = useRef(onViewChange);
  const onTerrain3DConfigChangeRef = useRef(onTerrain3DConfigChange);
  const onFitBoundsCompletedRef = useRef(onFitBoundsCompleted);
  const onFitBoundsErrorRef = useRef(onFitBoundsError);
  const onThematicStatusChangeRef = useRef(onThematicStatusChange);
  const exaggerationRef = useRef(terrain3DConfig.exaggeration);
  const pitchRef = useRef(terrain3DConfig.pitch);
  const bearingRef = useRef(terrain3DConfig.bearing);
  const lastFitRequestIdRef = useRef<number>(fitBoundsTarget?.requestId ?? 0);
  const suppressEaseToUntilRef = useRef<number>(0);

  useEffect(() => {
    onMapClickRef.current = onMapClick;
  }, [onMapClick]);

  useEffect(() => {
    onViewChangeRef.current = onViewChange;
  }, [onViewChange]);

  useEffect(() => {
    onTerrain3DConfigChangeRef.current = onTerrain3DConfigChange;
  }, [onTerrain3DConfigChange]);

  useEffect(() => {
    onFitBoundsCompletedRef.current = onFitBoundsCompleted;
  }, [onFitBoundsCompleted]);

  useEffect(() => {
    onFitBoundsErrorRef.current = onFitBoundsError;
  }, [onFitBoundsError]);

  useEffect(() => {
    onThematicStatusChangeRef.current = onThematicStatusChange;
  }, [onThematicStatusChange]);

  useEffect(() => {
    exaggerationRef.current = terrain3DConfig.exaggeration;
  }, [terrain3DConfig.exaggeration]);

  useEffect(() => {
    pitchRef.current = terrain3DConfig.pitch;
  }, [terrain3DConfig.pitch]);

  useEffect(() => {
    bearingRef.current = terrain3DConfig.bearing;
  }, [terrain3DConfig.bearing]);

  const attachTerrainAndVectors = (map: maplibregl.Map) => {
    if (!map.getSource(TERRAIN_SOURCE_ID)) {
      map.addSource(TERRAIN_SOURCE_ID, {
        type: 'raster-dem',
        tiles: [AWS_TERRARIUM_URL_TEMPLATE],
        tileSize: 256,
        encoding: 'terrarium',
        maxzoom: 15,
      });
    }

    map.setTerrain({
      source: TERRAIN_SOURCE_ID,
      exaggeration: exaggerationRef.current,
    });

    if (!map.getSource(VECTOR_SOURCE_ID)) {
      const demBounds =
        sourceType === 'local-geotiff' && localDem ? localDem.wgs84Bounds : null;
      map.addSource(VECTOR_SOURCE_ID, {
        type: 'geojson',
        data: buildOverlayGeoJson(
          center,
          surfaceSelection,
          profileVertices,
          draftVertices,
          profileHoverCoord,
          demBounds
        ),
      });

      map.addLayer({
        id: 'relief-3d-dem-bounds-fill',
        type: 'fill',
        source: VECTOR_SOURCE_ID,
        filter: ['==', ['get', 'kind'], 'dem-bounds'],
        paint: {
          'fill-color': '#0d9488',
          'fill-opacity': 0.04,
        },
      });

      map.addLayer({
        id: 'relief-3d-dem-bounds-line',
        type: 'line',
        source: VECTOR_SOURCE_ID,
        filter: ['==', ['get', 'kind'], 'dem-bounds'],
        paint: {
          'line-color': '#0f766e',
          'line-width': 2.5,
          'line-dasharray': [4, 3],
        },
      });

      map.addLayer({
        id: 'relief-3d-surface-fill',
        type: 'fill',
        source: VECTOR_SOURCE_ID,
        filter: ['==', ['get', 'kind'], 'surface'],
        paint: {
          'fill-color': '#059669',
          'fill-opacity': 0.16,
        },
      });

      map.addLayer({
        id: 'relief-3d-surface-line',
        type: 'line',
        source: VECTOR_SOURCE_ID,
        filter: ['==', ['get', 'kind'], 'surface'],
        paint: {
          'line-color': '#047857',
          'line-width': 2.5,
        },
      });

      map.addLayer({
        id: 'relief-3d-profile-line',
        type: 'line',
        source: VECTOR_SOURCE_ID,
        filter: ['==', ['get', 'kind'], 'profile'],
        paint: {
          'line-color': '#d97706',
          'line-width': 3.5,
        },
      });

      map.addLayer({
        id: 'relief-3d-point-marker',
        type: 'circle',
        source: VECTOR_SOURCE_ID,
        filter: ['==', ['get', 'kind'], 'point'],
        paint: {
          'circle-radius': 7,
          'circle-color': '#059669',
          'circle-stroke-width': 2.5,
          'circle-stroke-color': '#ffffff',
        },
      });

      map.addLayer({
        id: 'relief-3d-hover-marker',
        type: 'circle',
        source: VECTOR_SOURCE_ID,
        filter: ['==', ['get', 'kind'], 'hover'],
        paint: {
          'circle-radius': 6,
          'circle-color': '#f59e0b',
          'circle-stroke-width': 2,
          'circle-stroke-color': '#ffffff',
        },
      });
    }
  };

  // Inicializar mapa 3D MapLibre GL JS
  useEffect(() => {
    if (!containerRef.current) return;
    if (!isWebGLSupported()) {
      setWebglError('Tu navegador no cuenta con soporte WebGL para renderizado 3D.');
      return;
    }

    ensureMaplibreWorkerConfigured();

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: buildStyleForBasemap(mapType),
      center: [center.lng, center.lat],
      zoom: Math.max(5, Math.min(16, initialZoom)),
      pitch: terrain3DConfig.pitch,
      bearing: terrain3DConfig.bearing,
      maxPitch: 75,
      canvasContextAttributes: {
        preserveDrawingBuffer: true,
        antialias: true,
      },
    });

    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');

    const emitView = () => {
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
        onTerrain3DConfigChangeRef.current({
          pitch: Math.round(map.getPitch()),
          bearing: Math.round(map.getBearing()),
        });
      } catch {
        // ignorar durante desmontaje
      }
    };

    map.on('style.load', () => {
      try {
        setTerrainNotice(null);
        attachTerrainAndVectors(map);
        setStyleReady(true);
      } catch (err) {
        console.error('Error al configurar terreno 3D:', err);
        setTerrainNotice(
          `Error en etapa de configuración 3D (AWS Terrain Tiles / PNG Terrarium): ${err instanceof Error ? err.message : String(err)}`
        );
      }
    });

    map.on('error', (ev: { error?: { message?: string; status?: number }; sourceId?: string }) => {
      const msg = ev?.error?.message || '';
      if (!msg || /abort/i.test(msg)) return;
      if (ev?.sourceId === TERRAIN_SOURCE_ID || /terrarium/i.test(msg)) {
        setTerrainNotice(
          `Aviso en malla 3D [Fuente: AWS Terrain Tiles | Formato: PNG Terrarium | Etapa: Descarga/Decodificación 3D]: ${msg}`
        );
      }
    });

    map.on('click', (e) => {
      onMapClickRef.current({ lat: e.lngLat.lat, lng: e.lngLat.lng });
    });

    map.on('moveend', emitView);
    map.on('pitchend', emitView);
    map.on('rotateend', emitView);

    mapRef.current = map;

    return () => {
      setStyleReady(false);
      mapRef.current = null;
      try {
        map.remove();
      } catch {
        // ignorar
      }
    };
    // Re-crear estilo cuando cambia el mapa base
  }, [mapType]);

  // Actualizar exageración vertical sin reconstruir el mapa
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady) return;
    try {
      if (map.getSource(TERRAIN_SOURCE_ID)) {
        map.setTerrain({
          source: TERRAIN_SOURCE_ID,
          exaggeration: terrain3DConfig.exaggeration,
        });
      }
    } catch {
      // ignorar si el estilo está recargando
    }
  }, [terrain3DConfig.exaggeration, styleReady]);

  // Sincronizar pitch / bearing cuando se mueven desde los controles deslizantes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady) return;
    const hasPendingFit = Boolean(
      fitBoundsTarget && fitBoundsTarget.requestId !== lastFitRequestIdRef.current
    );
    if (hasPendingFit || Date.now() < suppressEaseToUntilRef.current) return;
    if (Math.abs(map.getPitch() - terrain3DConfig.pitch) > 2) {
      map.easeTo({ pitch: terrain3DConfig.pitch, duration: 200 });
    }
    if (Math.abs(map.getBearing() - terrain3DConfig.bearing) > 2) {
      map.easeTo({ bearing: terrain3DConfig.bearing, duration: 200 });
    }
  }, [terrain3DConfig.pitch, terrain3DConfig.bearing, styleReady, fitBoundsTarget]);

  // Sincronizar centro cuando cambia desde búsqueda o consulta puntual (sin sobrescribir fitBounds)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady) return;
    const hasPendingFit = Boolean(
      fitBoundsTarget && fitBoundsTarget.requestId !== lastFitRequestIdRef.current
    );
    if (hasPendingFit || Date.now() < suppressEaseToUntilRef.current) return;
    const cur = map.getCenter();
    const dist = Math.hypot(cur.lat - center.lat, cur.lng - center.lng);
    if (dist > 0.005) {
      map.easeTo({ center: [center.lng, center.lat], duration: 450 });
    }
  }, [center.lat, center.lng, styleReady, fitBoundsTarget]);

  // Encuadre efectivo en 3D (MapLibre GL JS en orden [lng, lat]) para "Centrar en MDE" y vectores
  useEffect(() => {
    const map = mapRef.current;
    if (!fitBoundsTarget || !map || !styleReady) return;
    if (fitBoundsTarget.requestId === lastFitRequestIdRef.current) return;

    const validation = validateWgs84Bounds(fitBoundsTarget.bounds);
    if (!validation.valid || !validation.bounds) {
      lastFitRequestIdRef.current = fitBoundsTarget.requestId;
      const errMsg =
        validation.error ||
        'No se pudo centrar la vista 3D: los límites WGS84 del MDE no son válidos.';
      setTerrainNotice(errMsg);
      onFitBoundsErrorRef.current?.(errMsg, fitBoundsTarget);
      return;
    }

    lastFitRequestIdRef.current = fitBoundsTarget.requestId;
    suppressEaseToUntilRef.current = Date.now() + 1400;

    const { west, south, east, north } = validation.bounds;
    try {
      map.stop();
      map.resize();
      map.fitBounds(
        [
          [west, south],
          [east, north],
        ],
        {
          padding: 48,
          maxZoom: 15,
          pitch: pitchRef.current,
          bearing: bearingRef.current,
          duration: 700,
        }
      );
      onFitBoundsCompletedRef.current?.(fitBoundsTarget);
    } catch (err) {
      console.error('Error al centrar el mapa 3D MapLibre en la extensión del MDE:', err);
      const errMsg = `Error al centrar el mapa 3D en el MDE: ${formatDiagnosticError(err)}`;
      setTerrainNotice(errMsg);
      onFitBoundsErrorRef.current?.(errMsg, fitBoundsTarget);
    }
  }, [fitBoundsTarget, styleReady]);

  // Actualizar geometrías vectoriales y perímetro del MDE en 3D
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady) return;
    const src = map.getSource(VECTOR_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
    if (src) {
      const demBounds =
        sourceType === 'local-geotiff' && localDem ? localDem.wgs84Bounds : null;
      src.setData(
        buildOverlayGeoJson(
          center,
          surfaceSelection,
          profileVertices,
          draftVertices,
          profileHoverCoord,
          demBounds
        )
      );
    }
  }, [
    center,
    surfaceSelection,
    profileVertices,
    draftVertices,
    profileHoverCoord,
    sourceType,
    localDem,
    styleReady,
  ]);

  // Drapear capa temática activa (AWS Terrarium o GeoTIFF local) sobre la malla 3D
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady) return;

    const removeThematicDrape = () => {
      if (map.getLayer(THEMATIC_LAYER_ID)) map.removeLayer(THEMATIC_LAYER_ID);
      if (map.getSource(THEMATIC_SOURCE_ID)) map.removeSource(THEMATIC_SOURCE_ID);
    };

    if (layerConfig.activeLayer === 'none' || !terrain3DConfig.drapeThematicLayer) {
      removeThematicDrape();
      onThematicStatusChangeRef.current?.(null);
      return;
    }

    let timer: number | null = null;
    let activeAbort: AbortController | null = null;

    const refreshDrape = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(async () => {
        if (activeAbort) activeAbort.abort();
        activeAbort = new AbortController();
        setIsDraping(true);
        onThematicStatusChangeRef.current?.({
          kind: 'loading',
          message: 'Generando capa temática...',
        });

        try {
          const b = map.getBounds();
          let targetBounds: GeoBounds;

          if (sourceType === 'local-geotiff' && localDem) {
            const validation = validateWgs84Bounds(localDem.wgs84Bounds);
            if (!validation.valid || !validation.bounds) {
              const errMsg =
                validation.error ||
                'No se pudo generar la capa temática 3D: límites WGS84 del GeoTIFF inválidos.';
              setTerrainNotice(errMsg);
              onThematicStatusChangeRef.current?.({ kind: 'error', message: errMsg });
              return;
            }
            targetBounds = validation.bounds;
          } else {
            targetBounds = {
              north: Math.min(84, b.getNorth()),
              south: Math.max(-84, b.getSouth()),
              east: Math.min(179.9, b.getEast()),
              west: Math.max(-179.9, b.getWest()),
            };
          }

          const rendered = await renderThematicOverlayCanvas(
            targetBounds,
            layerConfig,
            sourceType,
            localDem,
            130_000,
            activeAbort.signal
          );

          if (activeAbort.signal.aborted || !mapRef.current) return;
          if (!rendered) {
            if (sourceType === 'local-geotiff') {
              const errMsg =
                'No se encontraron valores de elevación válidos en el GeoTIFF para generar la capa temática 3D.';
              setTerrainNotice(errMsg);
              onThematicStatusChangeRef.current?.({ kind: 'error', message: errMsg });
            }
            return;
          }

          const coords: [
            [number, number],
            [number, number],
            [number, number],
            [number, number],
          ] = [
            [rendered.bounds.west, rendered.bounds.north],
            [rendered.bounds.east, rendered.bounds.north],
            [rendered.bounds.east, rendered.bounds.south],
            [rendered.bounds.west, rendered.bounds.south],
          ];

          const existing = map.getSource(THEMATIC_SOURCE_ID) as
            | maplibregl.ImageSource
            | undefined;

          if (existing) {
            existing.updateImage({ url: rendered.dataUrl, coordinates: coords });
            if (map.getLayer(THEMATIC_LAYER_ID)) {
              map.setPaintProperty(THEMATIC_LAYER_ID, 'raster-opacity', layerConfig.opacity);
            }
          } else {
            map.addSource(THEMATIC_SOURCE_ID, {
              type: 'image',
              url: rendered.dataUrl,
              coordinates: coords,
            });
            const beforeLayer = map.getLayer('relief-3d-dem-bounds-fill')
              ? 'relief-3d-dem-bounds-fill'
              : map.getLayer('relief-3d-surface-fill')
                ? 'relief-3d-surface-fill'
                : undefined;
            map.addLayer(
              {
                id: THEMATIC_LAYER_ID,
                type: 'raster',
                source: THEMATIC_SOURCE_ID,
                paint: {
                  'raster-opacity': layerConfig.opacity,
                  'raster-fade-duration': 150,
                },
              },
              beforeLayer
            );
          }

          onThematicStatusChangeRef.current?.({
            kind: 'success',
            message: 'Capa temática cargada correctamente.',
          });
        } catch (err) {
          const isAborted =
            activeAbort?.signal.aborted ||
            (err instanceof DOMException && err.name === 'AbortError');
          if (isAborted) return;
          console.error('Error al drapear capa temática en vista 3D:', err);
          const errMsg = `Error al generar la capa temática 3D: ${formatDiagnosticError(err)}`;
          setTerrainNotice(errMsg);
          onThematicStatusChangeRef.current?.({ kind: 'error', message: errMsg });
        } finally {
          setIsDraping(false);
        }
      }, 380);
    };

    refreshDrape();
    map.on('moveend', refreshDrape);

    return () => {
      if (timer !== null) window.clearTimeout(timer);
      if (activeAbort) activeAbort.abort();
      map.off('moveend', refreshDrape);
    };
  }, [layerConfig, terrain3DConfig.drapeThematicLayer, sourceType, localDem, styleReady]);

  if (webglError) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-slate-100 text-slate-700 p-6 text-center">
        <Mountain className="w-8 h-8 text-slate-400 mb-2" />
        <p className="text-sm font-semibold">{webglError}</p>
        <button
          type="button"
          onClick={onExit3D}
          className="mt-3 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 transition"
        >
          Volver a vista 2D Leaflet
        </button>
      </div>
    );
  }

  return (
    <div className="relative w-full h-full bg-slate-900">
      <div
        ref={containerRef}
        className={`w-full h-full ${activeTool !== 'point' ? 'cursor-crosshair' : ''}`}
      />

      {terrainNotice && (
        <div className="absolute bottom-3 left-3 right-3 sm:right-auto sm:max-w-md z-20 bg-amber-950/92 text-amber-100 border border-amber-500/60 rounded-lg px-3 py-2 text-[11px] flex items-start justify-between gap-2 shadow-lg">
          <span className="leading-snug break-words">{terrainNotice}</span>
          <button
            type="button"
            onClick={() => setTerrainNotice(null)}
            className="text-amber-200 hover:text-white font-bold px-1 shrink-0"
            aria-label="Cerrar aviso 3D"
          >
            ×
          </button>
        </div>
      )}

      {/* Panel compacto de controles 3D (Inclinación, Rotación, Exageración Vertical) */}
      <div className="absolute top-3 left-3 z-20 bg-white/95 backdrop-blur-xs border border-slate-200 rounded-lg shadow-md text-xs text-slate-800 w-60">
        <div className="flex items-center justify-between px-3 py-2 border-b border-slate-200">
          <span className="font-semibold flex items-center gap-1.5 text-slate-900">
            <Mountain className="w-3.5 h-3.5 text-emerald-600" />
            <span>Terreno 3D</span>
          </span>
          <div className="flex items-center gap-1">
            {isDraping && <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />}
            <button
              type="button"
              onClick={() => setShowControls((s) => !s)}
              className="p-1 rounded hover:bg-slate-100 text-slate-500"
              title="Mostrar u ocultar controles 3D"
            >
              <Sliders className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {showControls && (
          <div className="p-3 space-y-2.5 text-[11px]">
            <div>
              <div className="flex items-center justify-between mb-1">
                <span className="text-slate-600 font-medium">Exageración vertical</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900">
                  {terrain3DConfig.exaggeration.toFixed(1)}×
                </span>
              </div>
              <input
                type="range"
                min={0.5}
                max={3.0}
                step={0.1}
                value={terrain3DConfig.exaggeration}
                onChange={(e) =>
                  onTerrain3DConfigChange({ exaggeration: Number(e.target.value) })
                }
                className="w-full accent-emerald-600"
              />
              <p className="text-[10px] text-slate-500 leading-tight mt-0.5">
                Solo visual; los cálculos morfométricos siempre usan factor 1.0×.
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <span className="text-slate-600 font-medium">Inclinación (Pitch)</span>
                <span className="font-mono tabular-nums text-slate-800">
                  {Math.round(terrain3DConfig.pitch)}°
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={75}
                step={1}
                value={terrain3DConfig.pitch}
                onChange={(e) =>
                  onTerrain3DConfigChange({ pitch: Number(e.target.value) })
                }
                className="w-full accent-slate-700"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <span className="text-slate-600 font-medium">Rotación (Azimut)</span>
                <span className="font-mono tabular-nums text-slate-800">
                  {Math.round(terrain3DConfig.bearing)}°
                </span>
              </div>
              <input
                type="range"
                min={-180}
                max={180}
                step={5}
                value={terrain3DConfig.bearing}
                onChange={(e) =>
                  onTerrain3DConfigChange({ bearing: Number(e.target.value) })
                }
                className="w-full accent-slate-700"
              />
            </div>

            {layerConfig.activeLayer !== 'none' && (
              <label className="flex items-center justify-between pt-1 border-t border-slate-100 cursor-pointer">
                <span className="flex items-center gap-1.5 text-slate-700 font-medium">
                  <Layers className="w-3.5 h-3.5 text-emerald-600" />
                  Superponer capa temática
                </span>
                <input
                  type="checkbox"
                  checked={terrain3DConfig.drapeThematicLayer}
                  onChange={(e) =>
                    onTerrain3DConfigChange({ drapeThematicLayer: e.target.checked })
                  }
                  className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
              </label>
            )}

            <div className="flex items-center gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  onTerrain3DConfigChange({ bearing: 0, pitch: 52, exaggeration: 1.5 });
                  mapRef.current?.easeTo({ bearing: 0, pitch: 52, duration: 350 });
                }}
                className="flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 font-medium"
              >
                <Compass className="w-3 h-3" />
                Norte
              </button>
              <button
                type="button"
                onClick={onExit3D}
                className="flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-medium"
              >
                <RotateCcw className="w-3 h-3" />
                Vista 2D
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
