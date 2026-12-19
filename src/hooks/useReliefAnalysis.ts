import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Coordinates } from '../types';
import type {
  AnalysisResolutionZoom,
  ElevationSourceType,
  MapFitBoundsRequest,
  PointMorphometryResult,
  ProfileAnalysisMode,
  ProfileSamplePoint,
  ReliefStatusFeedback,
  SurfaceAnalysisResult,
  SurfaceGeometrySelection,
  Terrain3DConfig,
  TerrainInteractionTool,
  TerrainLayerConfig,
  TerrainLayerId,
  TerrainMapViewMode,
  TopographicProfileResult,
} from '../types/terrain';
import type { MapViewportSnapshot } from '../utils/exportMapPng';
import type { LocalDemDataset } from '../utils/terrain/geotiffLoader';
import { getTerrainLayerDefinition } from '../utils/terrain/palettes';
import { validateWgs84Bounds } from '../utils/terrain/terrainDiagnostics';
import type { TerrainSourceMetadata } from '../types/terrain';

function buildLightweightAwsTerrariumMetadata(
  lat = 19.5,
  analysisZoom: AnalysisResolutionZoom | number = 'auto'
): TerrainSourceMetadata {
  const effectiveZoom =
    typeof analysisZoom === 'number'
      ? Math.min(15, Math.max(0, Math.round(analysisZoom)))
      : 13;
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
  const effectiveResM =
    (156543.03392804097 * Math.cos((clampedLat * Math.PI) / 180)) / Math.pow(2, effectiveZoom);
  return {
    id: 'aws-terrarium',
    name: 'AWS Terrain Tiles (Mapzen Terrarium)',
    provider: 'Registry of Open Data on AWS (SRTM, GMTED, ETOPO1, ArcticDEM, NED)',
    crsCode: 'EPSG:3857',
    crsName: 'WGS 84 / Pseudo-Mercator (distancias reales corregidas por latitud)',
    isProjected: true,
    nativeResolutionText: `Nativa nominal ~30 m (SRTM 1") · Muestreo efectivo ~${effectiveResM.toFixed(1)} m/píxel (z=${effectiveZoom})`,
    nativeResolutionMeters: 30,
    effectiveResolutionMeters: effectiveResM,
    approxResolutionMeters: effectiveResM,
    bounds: { north: 85.05, south: -85.05, west: -180, east: 180 },
    elevationUnits: 'metros (m) — decodificación Z = R×256 + G + B/256 − 32768',
    noDataValue: null,
    verticalDatum: 'Nivel medio del mar aproximado (EGM96 / compuestos regionales)',
    attribution: 'Elevation tiles © Mapzen / Tilezen / AWS Open Data (SRTM, GMTED, ETOPO1)',
    verticalAccuracyNote:
      'La resolución nativa (~30 m SRTM 1") y la resolución efectiva de muestreo (m/píxel según nivel de análisis) no equivalen a exactitud vertical. En SRTM global el error vertical típico oscila entre ±5 m y ±16 m RMSEz según cobertura y pendiente.',
    isAvailable: true,
  };
}

const DEFAULT_LAYER_CONFIG: TerrainLayerConfig = {
  activeLayer: 'none',
  paletteId: 'imhof',
  opacity: 0.78,
  classificationMode: 'continuous',
  customBreaks: [0, 500, 1000, 2000, 3000, 4500],
  domainMin: null,
  domainMax: null,
  contourIntervalM: 50,
  majorContourMultiple: 5,
  showContourLabels: true,
  hillshadeAzimuth: 315,
  hillshadeAltitude: 45,
  roughnessVariant: 'tri_riley',
  tpiRadiusCells: 1,
};

const DEFAULT_3D_CONFIG: Terrain3DConfig = {
  exaggeration: 1.5,
  pitch: 52,
  bearing: 0,
  drapeThematicLayer: true,
};

export const MAIN_MAP_CONTAINER_ID = 'main-map-container';

function scrollToMainMapContainer(): void {
  if (typeof document === 'undefined') return;
  const el = document.getElementById(MAIN_MAP_CONTAINER_ID);
  if (el && typeof el.scrollIntoView === 'function') {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

export function useReliefAnalysis(
  coordinates: Coordinates,
  isReliefModuleActive: boolean,
  viewport: MapViewportSnapshot,
  onSelectCoordinates?: (coords: Coordinates) => void
) {
  const [sourceType, setSourceType] = useState<ElevationSourceType>('aws-terrarium');
  const [localDem, setLocalDem] = useState<LocalDemDataset | null>(null);
  const [isLoadingGeoTiff, setIsLoadingGeoTiff] = useState(false);
  const [geoTiffProgress, setGeoTiffProgress] = useState(0);
  const [geoTiffError, setGeoTiffError] = useState<string | null>(null);
  const [demCenterStatus, setDemCenterStatus] = useState<ReliefStatusFeedback | null>(null);
  const [thematicLayerStatus, setThematicLayerStatus] = useState<ReliefStatusFeedback | null>(null);

  const [layerConfig, setLayerConfig] = useState<TerrainLayerConfig>(DEFAULT_LAYER_CONFIG);
  const [viewMode, setViewMode] = useState<TerrainMapViewMode>('2d');
  const [terrain3DConfig, setTerrain3DConfig] = useState<Terrain3DConfig>(DEFAULT_3D_CONFIG);

  // Resolución de análisis desacoplada del zoom visual del mapa
  const [analysisZoom, setAnalysisZoom] = useState<AnalysisResolutionZoom>('auto');
  // Modalidad e intervalo de muestreo explícito (m) para perfiles topográficos
  const [profileMode, setProfileMode] = useState<ProfileAnalysisMode>('detailed');
  const [profileIntervalM, setProfileIntervalM] = useState<number | null>(null);

  const [activeTool, setActiveTool] = useState<TerrainInteractionTool>('point');
  const [circleRadiusM, setCircleRadiusM] = useState<number>(1500);
  const [draftVertices, setDraftVertices] = useState<Coordinates[]>([]);
  const [fitBoundsTarget, setFitBoundsTarget] = useState<MapFitBoundsRequest | null>(null);
  const fitRequestSeqRef = useRef<number>(0);
  const [vectorImportError, setVectorImportError] = useState<string | null>(null);

  const onSelectCoordinatesRef = useRef(onSelectCoordinates);
  useEffect(() => {
    onSelectCoordinatesRef.current = onSelectCoordinates;
  }, [onSelectCoordinates]);

  // Consulta puntual
  const [pointResult, setPointResult] = useState<PointMorphometryResult | null>(null);
  const pointAbortRef = useRef<AbortController | null>(null);

  // Análisis de superficies
  const [surfaceSelection, setSurfaceSelection] = useState<SurfaceGeometrySelection | null>(null);
  const [surfaceResult, setSurfaceResult] = useState<SurfaceAnalysisResult | null>(null);
  const [isAnalyzingSurface, setIsAnalyzingSurface] = useState(false);
  const [surfaceProgress, setSurfaceProgress] = useState(0);
  const surfaceAbortRef = useRef<AbortController | null>(null);

  // Perfil topográfico
  const [profileVertices, setProfileVertices] = useState<Coordinates[]>([]);
  const [profileResult, setProfileResult] = useState<TopographicProfileResult | null>(null);
  const [isComputingProfile, setIsComputingProfile] = useState(false);
  const [profileProgress, setProfileProgress] = useState(0);
  const [profileHoverCoord, setProfileHoverCoord] = useState<Coordinates | null>(null);
  const profileAbortRef = useRef<AbortController | null>(null);

  // Nota: viewport se conserva en la firma por compatibilidad, pero la resolución de análisis
  // ya NO depende de viewport.zoom para garantizar reproducibilidad independiente del encuadre.
  void viewport;

  const sourceMetadata = useMemo(() => {
    if (sourceType === 'local-geotiff' && localDem) {
      return localDem.metadata;
    }
    return buildLightweightAwsTerrariumMetadata(coordinates.lat, analysisZoom);
  }, [sourceType, localDem, coordinates.lat, analysisZoom]);

  const handleLayerConfigChange = useCallback((patch: Partial<TerrainLayerConfig>) => {
    setLayerConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleSelectLayer = useCallback((layerId: TerrainLayerId) => {
    if (layerId === 'none') {
      setLayerConfig((prev) => ({ ...prev, activeLayer: 'none' }));
      return;
    }
    const def = getTerrainLayerDefinition(layerId);
    setLayerConfig((prev) => ({
      ...prev,
      activeLayer: layerId,
      paletteId: def ? def.defaultPalette : prev.paletteId,
      domainMin: def ? def.defaultDomain[0] : null,
      domainMax: def ? def.defaultDomain[1] : null,
      customBreaks: def ? [...def.defaultBreaks] : prev.customBreaks,
      classificationMode: 'continuous',
    }));
  }, []);

  const handleTerrain3DConfigChange = useCallback((patch: Partial<Terrain3DConfig>) => {
    setTerrain3DConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  // Recalcular consulta puntual automáticamente usando la resolución de análisis explícita (independiente del zoom visual)
  const refreshPointQuery = useCallback(async () => {
    if (pointAbortRef.current) pointAbortRef.current.abort();
    const ac = new AbortController();
    pointAbortRef.current = ac;

    setPointResult((prev) =>
      prev
        ? { ...prev, status: 'loading' }
        : null
    );

    const { queryPointMorphometry } = await import('../utils/terrain/terrainService');
    const res = await queryPointMorphometry(
      coordinates,
      sourceType,
      localDem,
      analysisZoom,
      ac.signal,
      {
        roughnessVariant: layerConfig.roughnessVariant,
        tpiRadiusCells: layerConfig.tpiRadiusCells,
      }
    );
    if (!ac.signal.aborted) {
      setPointResult(res);
    }
  }, [
    coordinates,
    sourceType,
    localDem,
    analysisZoom,
    layerConfig.roughnessVariant,
    layerConfig.tpiRadiusCells,
  ]);

  useEffect(() => {
    if (!isReliefModuleActive) return;
    void refreshPointQuery();
    return () => {
      pointAbortRef.current?.abort();
    };
  }, [isReliefModuleActive, refreshPointQuery]);

  // Al cambiar de módulo, restaurar herramienta a 'point' y limpiar vista 3D solo si se desea
  useEffect(() => {
    if (!isReliefModuleActive && activeTool !== 'point') {
      setActiveTool('point');
      setDraftVertices([]);
    }
  }, [isReliefModuleActive, activeTool]);

  // Ejecutar análisis de superficie en Web Worker
  const executeSurfaceAnalysis = useCallback(
    async (selection: SurfaceGeometrySelection) => {
      if (surfaceAbortRef.current) surfaceAbortRef.current.abort();
      const ac = new AbortController();
      surfaceAbortRef.current = ac;

      setSurfaceSelection(selection);
      setIsAnalyzingSurface(true);
      setSurfaceProgress(4);
      setSurfaceResult(null);

      try {
        const { runSurfaceAnalysis } = await import('../utils/terrain/terrainService');
        const res = await runSurfaceAnalysis(
          selection,
          sourceType,
          localDem,
          layerConfig.activeLayer,
          (pct) => {
            if (!ac.signal.aborted) setSurfaceProgress(pct);
          },
          ac.signal,
          {
            analysisZoom,
            roughnessVariant: layerConfig.roughnessVariant,
            tpiRadiusCells: layerConfig.tpiRadiusCells,
          }
        );
        if (!ac.signal.aborted) {
          setSurfaceResult(res);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          setSurfaceResult(null);
        } else if (!ac.signal.aborted) {
          setSurfaceResult({
            status: 'error',
            progress: 0,
            geometryLabel: selection.label,
            areaKm2: 0,
            areaHa: 0,
            rasterCoveredAreaKm2: 0,
            validDataAreaKm2: 0,
            validCoveragePercent: 0,
            polygonCount: selection.polygons?.length ?? selection.rings.length,
            holeCount: selection.polygons?.reduce((a, p) => a + p.holes.length, 0) ?? 0,
            totalPixels: 0,
            validPixels: 0,
            noDataPixels: 0,
            completeWindowPixels: 0,
            partialEdgePixels: 0,
            nativeResolutionMeters: sourceMetadata.nativeResolutionMeters ?? null,
            cellSizeMeters: 0,
            verticalAccuracyNote: sourceMetadata.verticalAccuracyNote,
            sourceName: sourceMetadata.name,
            crsLabel: sourceMetadata.crsCode,
            roughnessVariant: layerConfig.roughnessVariant,
            tpiRadiusCells: layerConfig.tpiRadiusCells,
            elevationStats: null,
            slopeDegStats: null,
            slopePctMean: null,
            triStats: null,
            triRileyStats: null,
            triRmsStats: null,
            tpiMean: null,
            elevationHistogram: [],
            slopeDistribution: [],
            aspectDistribution: [],
            hypsometricCurve: [],
            hypsometricIntegral: null,
            errorMessage:
              err instanceof Error
                ? err.message
                : 'No fue posible completar el análisis de superficie.',
          });
        }
      } finally {
        if (!ac.signal.aborted) {
          setIsAnalyzingSurface(false);
        }
      }
    },
    [
      sourceType,
      localDem,
      layerConfig.activeLayer,
      layerConfig.roughnessVariant,
      layerConfig.tpiRadiusCells,
      analysisZoom,
      sourceMetadata,
    ]
  );

  const rerunSurfaceAnalysis = useCallback(() => {
    if (surfaceSelection) {
      void executeSurfaceAnalysis(surfaceSelection);
    }
  }, [surfaceSelection, executeSurfaceAnalysis]);

  const cancelSurfaceAnalysis = useCallback(() => {
    surfaceAbortRef.current?.abort();
    setIsAnalyzingSurface(false);
    setSurfaceProgress(0);
  }, []);

  const clearSurfaceAnalysis = useCallback(() => {
    surfaceAbortRef.current?.abort();
    setIsAnalyzingSurface(false);
    setSurfaceSelection(null);
    setSurfaceResult(null);
    setDraftVertices([]);
  }, []);

  // Ejecutar perfil topográfico en Web Worker
  const executeProfileAnalysis = useCallback(
    async (
      vertices: Coordinates[],
      override?: { mode?: ProfileAnalysisMode; intervalMeters?: number | null }
    ) => {
      if (profileAbortRef.current) profileAbortRef.current.abort();
      const ac = new AbortController();
      profileAbortRef.current = ac;

      const effMode = override?.mode ?? profileMode;
      const effInterval = override && 'intervalMeters' in override ? override.intervalMeters ?? null : profileIntervalM;

      setProfileVertices(vertices);
      setIsComputingProfile(true);
      setProfileProgress(5);
      setProfileResult(null);
      setProfileHoverCoord(null);

      try {
        const { runTopographicProfile } = await import('../utils/terrain/terrainService');
        const res = await runTopographicProfile(
          vertices,
          sourceType,
          localDem,
          (pct) => {
            if (!ac.signal.aborted) setProfileProgress(pct);
          },
          ac.signal,
          {
            mode: effMode,
            intervalMeters: effInterval,
            analysisZoom,
          }
        );
        if (!ac.signal.aborted) {
          setProfileResult(res);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          setProfileResult(null);
        } else if (!ac.signal.aborted) {
          setProfileResult({
            status: 'error',
            progress: 0,
            vertices,
            samples: [],
            segments: [],
            totalHorizontalM: 0,
            total3DM: 0,
            validHorizontalM: 0,
            missingElevationHorizontalM: 0,
            missingElevationSegmentsCount: 0,
            profileMode: effMode,
            requestedIntervalM: effInterval,
            actualSpacingM: 0,
            totalSamplesCount: 0,
            minElevationM: null,
            maxElevationM: null,
            elevationGainM: 0,
            elevationLossM: 0,
            netElevationChangeM: null,
            meanSlopeDeg: null,
            maxSlopeDeg: null,
            validSamplesCount: 0,
            noDataSamplesCount: 0,
            nativeResolutionMeters: sourceMetadata.nativeResolutionMeters ?? null,
            cellSizeMeters: 0,
            sourceName: sourceMetadata.name,
            crsLabel: sourceMetadata.crsCode,
            errorMessage:
              err instanceof Error
                ? err.message
                : 'No fue posible calcular el perfil topográfico.',
          });
        }
      } finally {
        if (!ac.signal.aborted) {
          setIsComputingProfile(false);
        }
      }
    },
    [sourceType, localDem, sourceMetadata, profileMode, profileIntervalM, analysisZoom]
  );

  const rerunProfileAnalysis = useCallback(
    (override?: { mode?: ProfileAnalysisMode; intervalMeters?: number | null }) => {
      if (profileVertices.length >= 2) {
        void executeProfileAnalysis(profileVertices, override);
      }
    },
    [profileVertices, executeProfileAnalysis]
  );

  const cancelProfileAnalysis = useCallback(() => {
    profileAbortRef.current?.abort();
    setIsComputingProfile(false);
    setProfileProgress(0);
  }, []);

  const clearProfileAnalysis = useCallback(() => {
    profileAbortRef.current?.abort();
    setIsComputingProfile(false);
    setProfileVertices([]);
    setProfileResult(null);
    setProfileHoverCoord(null);
    setDraftVertices([]);
  }, []);

  const dispatchFitBounds = useCallback(
    (
      bounds: { north: number; south: number; east: number; west: number },
      source: 'local-dem' | 'vector',
      label?: string
    ): MapFitBoundsRequest | null => {
      const validation = validateWgs84Bounds(bounds);
      if (!validation.valid || !validation.bounds) {
        if (source === 'local-dem') {
          setDemCenterStatus({
            kind: 'error',
            message: validation.error || 'Los límites WGS84 del MDE no son válidos.',
          });
        }
        return null;
      }
      const nextRequest: MapFitBoundsRequest = {
        bounds: { ...validation.bounds },
        requestId: ++fitRequestSeqRef.current,
        source,
        label,
      };
      setFitBoundsTarget(nextRequest);
      return nextRequest;
    },
    []
  );

  const centerOnDemDataset = useCallback(
    (dem: LocalDemDataset, options?: { scroll?: boolean; updateMarker?: boolean }): boolean => {
      const validation = validateWgs84Bounds(dem.wgs84Bounds);
      if (!validation.valid || !validation.bounds || !validation.center) {
        setDemCenterStatus({
          kind: 'error',
          message:
            validation.error ||
            'No se pudo centrar el mapa porque los límites WGS84 del GeoTIFF no son válidos.',
        });
        return false;
      }

      setSourceType('local-geotiff');
      setDemCenterStatus({
        kind: 'loading',
        message: 'Centrando mapa en la extensión del MDE...',
      });

      // Si ninguna capa temática está activa, activar Hipsometría conservando paleta y opacidad
      setLayerConfig((prev) =>
        prev.activeLayer === 'none'
          ? {
              ...prev,
              activeLayer: 'elevation',
            }
          : prev
      );

      // Actualizar marcador principal y coordenadas seleccionadas al centro del MDE
      if (options?.updateMarker !== false && onSelectCoordinatesRef.current) {
        onSelectCoordinatesRef.current({
          lat: validation.center.lat,
          lng: validation.center.lng,
        });
      }

      // Emitir nueva solicitud con identificador único para garantizar re-centrado cada vez
      const request = dispatchFitBounds(
        validation.bounds,
        'local-dem',
        dem.metadata.fileName || dem.metadata.name
      );

      if (!request) {
        return false;
      }

      if (options?.scroll !== false) {
        scrollToMainMapContainer();
      }

      return true;
    },
    [dispatchFitBounds]
  );

  const handleFitBoundsCompleted = useCallback((request: MapFitBoundsRequest) => {
    if (request.source === 'local-dem') {
      setDemCenterStatus({
        kind: 'success',
        message: 'MDE centrado correctamente.',
      });
    }
  }, []);

  const handleFitBoundsError = useCallback((message: string, request?: MapFitBoundsRequest) => {
    if (!request || request.source === 'local-dem') {
      setDemCenterStatus({
        kind: 'error',
        message,
      });
    }
  }, []);

  const handleThematicStatusChange = useCallback((status: ReliefStatusFeedback | null) => {
    setThematicLayerStatus(status);
  }, []);

  // Carga de archivo GeoTIFF local o URL COG
  const handleUploadGeoTiff = useCallback(
    async (file: File) => {
      setIsLoadingGeoTiff(true);
      setGeoTiffProgress(5);
      setGeoTiffError(null);
      setDemCenterStatus(null);
      setThematicLayerStatus(null);
      try {
        const { loadLocalGeoTiff } = await import('../utils/terrain/geotiffLoader');
        const dem = await loadLocalGeoTiff(file, setGeoTiffProgress);
        setLocalDem(dem);
        centerOnDemDataset(dem, { scroll: true, updateMarker: true });
      } catch (err) {
        setGeoTiffError(
          err instanceof Error
            ? err.message
            : 'No se pudo leer el archivo GeoTIFF. Verifica que sea un MDE georreferenciado válido.'
        );
      } finally {
        setIsLoadingGeoTiff(false);
      }
    },
    [centerOnDemDataset]
  );

  const handleLoadCogUrl = useCallback(
    async (url: string) => {
      setIsLoadingGeoTiff(true);
      setGeoTiffProgress(5);
      setGeoTiffError(null);
      setDemCenterStatus(null);
      setThematicLayerStatus(null);
      try {
        const { loadLocalGeoTiff } = await import('../utils/terrain/geotiffLoader');
        const dem = await loadLocalGeoTiff(url, setGeoTiffProgress);
        setLocalDem(dem);
        centerOnDemDataset(dem, { scroll: true, updateMarker: true });
      } catch (err) {
        setGeoTiffError(
          err instanceof Error
            ? err.message
            : 'No se pudo leer el COG remoto (verifica que el servidor permita CORS).'
        );
      } finally {
        setIsLoadingGeoTiff(false);
      }
    },
    [centerOnDemDataset]
  );

  const handleFitToLocalDem = useCallback(() => {
    if (!localDem) {
      setDemCenterStatus({
        kind: 'error',
        message: 'No hay ningún archivo GeoTIFF/MDE cargado para centrar el mapa.',
      });
      return;
    }
    centerOnDemDataset(localDem, { scroll: true, updateMarker: true });
  }, [localDem, centerOnDemDataset]);

  // Manejo de clics en el mapa durante herramientas de dibujo
  const handleReliefMapClick = useCallback(
    (coord: Coordinates) => {
      if (activeTool === 'circle') {
        setActiveTool('point');
        setDraftVertices([]);
        void import('../utils/terrain/terrainService').then(({ buildCircleSelection }) => {
          const sel = buildCircleSelection(coord, circleRadiusM);
          void executeSurfaceAnalysis(sel);
        });
        return;
      }

      if (activeTool === 'rectangle') {
        if (draftVertices.length === 0) {
          setDraftVertices([coord]);
        } else {
          const first = draftVertices[0];
          setActiveTool('point');
          setDraftVertices([]);
          void import('../utils/terrain/terrainService').then(({ buildRectangleSelection }) => {
            const sel = buildRectangleSelection(first, coord);
            void executeSurfaceAnalysis(sel);
          });
        }
        return;
      }

      if (activeTool === 'polygon' || activeTool === 'profile') {
        setDraftVertices((prev) => [...prev, coord]);
      }
    },
    [activeTool, circleRadiusM, draftVertices, executeSurfaceAnalysis]
  );

  const handleFinishDrawing = useCallback(() => {
    if (activeTool === 'profile' && draftVertices.length >= 2) {
      const verts = [...draftVertices];
      setDraftVertices([]);
      setActiveTool('point');
      void executeProfileAnalysis(verts);
    } else if (activeTool === 'polygon' && draftVertices.length >= 3) {
      const verts = [...draftVertices];
      setDraftVertices([]);
      setActiveTool('point');
      void import('../utils/terrain/terrainService').then(({ buildPolygonSelection }) => {
        const sel = buildPolygonSelection(verts);
        void executeSurfaceAnalysis(sel);
      });
    }
  }, [activeTool, draftVertices, executeProfileAnalysis, executeSurfaceAnalysis]);

  const handleUndoDraftVertex = useCallback(() => {
    setDraftVertices((prev) => prev.slice(0, -1));
  }, []);

  const handleCancelDrawing = useCallback(() => {
    setDraftVertices([]);
    setActiveTool('point');
  }, []);

  const handleActiveToolChange = useCallback((tool: TerrainInteractionTool) => {
    setDraftVertices([]);
    setActiveTool(tool);
  }, []);

  const handleApplyCircleAtCenter = useCallback(() => {
    setActiveTool('point');
    setDraftVertices([]);
    void import('../utils/terrain/terrainService').then(({ buildCircleSelection }) => {
      const sel = buildCircleSelection(coordinates, circleRadiusM);
      void executeSurfaceAnalysis(sel);
    });
  }, [coordinates, circleRadiusM, executeSurfaceAnalysis]);

  const handleImportVectorFile = useCallback(
    async (file: File) => {
      setVectorImportError(null);
      try {
        const { parseImportedVectorFile } = await import('../utils/terrain/terrainService');
        const parsed = await parseImportedVectorFile(file);
        if (parsed.surface) {
          dispatchFitBounds(parsed.surface.bounds, 'vector', file.name);
          void executeSurfaceAnalysis(parsed.surface);
        } else if (parsed.profileVertices && parsed.profileVertices.length >= 2) {
          const lats = parsed.profileVertices.map((v) => v.lat);
          const lngs = parsed.profileVertices.map((v) => v.lng);
          dispatchFitBounds(
            {
              north: Math.max(...lats),
              south: Math.min(...lats),
              east: Math.max(...lngs),
              west: Math.min(...lngs),
            },
            'vector',
            file.name
          );
          void executeProfileAnalysis(parsed.profileVertices);
        }
      } catch (err) {
        setVectorImportError(
          err instanceof Error
            ? err.message
            : 'No fue posible importar el archivo vectorial.'
        );
      }
    },
    [dispatchFitBounds, executeSurfaceAnalysis, executeProfileAnalysis]
  );

  const handleHoverProfileSample = useCallback(
    (sample: ProfileSamplePoint | null) => {
      setProfileHoverCoord(sample ? { lat: sample.lat, lng: sample.lng } : null);
    },
    []
  );

  return {
    sourceType,
    setSourceType,
    sourceMetadata,
    localDem,
    isLoadingGeoTiff,
    geoTiffProgress,
    geoTiffError,
    demCenterStatus,
    thematicLayerStatus,
    handleUploadGeoTiff,
    handleLoadCogUrl,
    handleFitToLocalDem,
    handleFitBoundsCompleted,
    handleFitBoundsError,
    handleThematicStatusChange,
    layerConfig,
    handleLayerConfigChange,
    handleSelectLayer,
    analysisZoom,
    setAnalysisZoom,
    profileMode,
    setProfileMode,
    profileIntervalM,
    setProfileIntervalM,
    viewMode,
    setViewMode,
    terrain3DConfig,
    handleTerrain3DConfigChange,
    activeTool,
    handleActiveToolChange,
    circleRadiusM,
    setCircleRadiusM,
    handleApplyCircleAtCenter,
    draftVertices,
    fitBoundsTarget,
    handleReliefMapClick,
    handleFinishDrawing,
    handleUndoDraftVertex,
    handleCancelDrawing,
    handleImportVectorFile,
    vectorImportError,
    pointResult,
    refreshPointQuery,
    surfaceSelection,
    surfaceResult,
    isAnalyzingSurface,
    surfaceProgress,
    executeSurfaceAnalysis,
    rerunSurfaceAnalysis,
    cancelSurfaceAnalysis,
    clearSurfaceAnalysis,
    profileVertices,
    profileResult,
    isComputingProfile,
    profileProgress,
    rerunProfileAnalysis,
    cancelProfileAnalysis,
    clearProfileAnalysis,
    profileHoverCoord,
    handleHoverProfileSample,
  };
}
