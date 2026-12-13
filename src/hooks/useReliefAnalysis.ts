import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Coordinates } from '../types';
import type {
  ElevationSourceType,
  GeoBounds,
  PointMorphometryResult,
  ProfileSamplePoint,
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
import { loadLocalGeoTiff, type LocalDemDataset } from '../utils/terrain/geotiffLoader';
import { getTerrainLayerDefinition } from '../utils/terrain/palettes';
import {
  buildCircleSelection,
  buildPolygonSelection,
  buildRectangleSelection,
  getAwsTerrariumMetadata,
  parseImportedVectorFile,
  queryPointMorphometry,
  runSurfaceAnalysis,
  runTopographicProfile,
} from '../utils/terrain/terrainService';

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
};

const DEFAULT_3D_CONFIG: Terrain3DConfig = {
  exaggeration: 1.5,
  pitch: 52,
  bearing: 0,
  drapeThematicLayer: true,
};

export function useReliefAnalysis(
  coordinates: Coordinates,
  isReliefModuleActive: boolean,
  viewport: MapViewportSnapshot
) {
  const [sourceType, setSourceType] = useState<ElevationSourceType>('aws-terrarium');
  const [localDem, setLocalDem] = useState<LocalDemDataset | null>(null);
  const [isLoadingGeoTiff, setIsLoadingGeoTiff] = useState(false);
  const [geoTiffProgress, setGeoTiffProgress] = useState(0);
  const [geoTiffError, setGeoTiffError] = useState<string | null>(null);

  const [layerConfig, setLayerConfig] = useState<TerrainLayerConfig>(DEFAULT_LAYER_CONFIG);
  const [viewMode, setViewMode] = useState<TerrainMapViewMode>('2d');
  const [terrain3DConfig, setTerrain3DConfig] = useState<Terrain3DConfig>(DEFAULT_3D_CONFIG);

  const [activeTool, setActiveTool] = useState<TerrainInteractionTool>('point');
  const [circleRadiusM, setCircleRadiusM] = useState<number>(1500);
  const [draftVertices, setDraftVertices] = useState<Coordinates[]>([]);
  const [fitBoundsTarget, setFitBoundsTarget] = useState<GeoBounds | null>(null);
  const [vectorImportError, setVectorImportError] = useState<string | null>(null);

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

  const sourceMetadata = useMemo(() => {
    if (sourceType === 'local-geotiff' && localDem) {
      return localDem.metadata;
    }
    return getAwsTerrariumMetadata(coordinates.lat, Math.max(11, Math.min(14, Math.round(viewport.zoom || 13))));
  }, [sourceType, localDem, coordinates.lat, viewport.zoom]);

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

  // Recalcular consulta puntual automáticamente cuando el módulo de relieve está activo
  const refreshPointQuery = useCallback(async () => {
    if (pointAbortRef.current) pointAbortRef.current.abort();
    const ac = new AbortController();
    pointAbortRef.current = ac;

    setPointResult((prev) =>
      prev
        ? { ...prev, status: 'loading' }
        : null
    );

    const zoomForQuery = Math.max(12, Math.min(14, Math.round(viewport.zoom || 13)));
    const res = await queryPointMorphometry(
      coordinates,
      sourceType,
      localDem,
      zoomForQuery,
      ac.signal
    );
    if (!ac.signal.aborted) {
      setPointResult(res);
    }
  }, [coordinates, sourceType, localDem, viewport.zoom]);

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
        const res = await runSurfaceAnalysis(
          selection,
          sourceType,
          localDem,
          layerConfig.activeLayer,
          (pct) => {
            if (!ac.signal.aborted) setSurfaceProgress(pct);
          },
          ac.signal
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
            totalPixels: 0,
            validPixels: 0,
            noDataPixels: 0,
            cellSizeMeters: 0,
            sourceName: sourceMetadata.name,
            crsLabel: sourceMetadata.crsCode,
            elevationStats: null,
            slopeDegStats: null,
            slopePctMean: null,
            triStats: null,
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
    [sourceType, localDem, layerConfig.activeLayer, sourceMetadata]
  );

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
    async (vertices: Coordinates[]) => {
      if (profileAbortRef.current) profileAbortRef.current.abort();
      const ac = new AbortController();
      profileAbortRef.current = ac;

      setProfileVertices(vertices);
      setIsComputingProfile(true);
      setProfileProgress(5);
      setProfileResult(null);
      setProfileHoverCoord(null);

      try {
        const res = await runTopographicProfile(
          vertices,
          sourceType,
          localDem,
          (pct) => {
            if (!ac.signal.aborted) setProfileProgress(pct);
          },
          ac.signal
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
            minElevationM: null,
            maxElevationM: null,
            elevationGainM: 0,
            elevationLossM: 0,
            netElevationChangeM: null,
            meanSlopeDeg: null,
            maxSlopeDeg: null,
            validSamplesCount: 0,
            noDataSamplesCount: 0,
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
    [sourceType, localDem, sourceMetadata]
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

  // Carga de archivo GeoTIFF local o URL COG
  const handleUploadGeoTiff = useCallback(async (file: File) => {
    setIsLoadingGeoTiff(true);
    setGeoTiffProgress(5);
    setGeoTiffError(null);
    try {
      const dem = await loadLocalGeoTiff(file, setGeoTiffProgress);
      setLocalDem(dem);
      setSourceType('local-geotiff');
      setFitBoundsTarget({ ...dem.wgs84Bounds });
      setLayerConfig((prev) =>
        prev.activeLayer === 'none'
          ? { ...prev, activeLayer: 'elevation', paletteId: 'imhof' }
          : prev
      );
    } catch (err) {
      setGeoTiffError(
        err instanceof Error
          ? err.message
          : 'No se pudo leer el archivo GeoTIFF. Verifica que sea un MDE georreferenciado válido.'
      );
    } finally {
      setIsLoadingGeoTiff(false);
    }
  }, []);

  const handleLoadCogUrl = useCallback(async (url: string) => {
    setIsLoadingGeoTiff(true);
    setGeoTiffProgress(5);
    setGeoTiffError(null);
    try {
      const dem = await loadLocalGeoTiff(url, setGeoTiffProgress);
      setLocalDem(dem);
      setSourceType('local-geotiff');
      setFitBoundsTarget({ ...dem.wgs84Bounds });
      setLayerConfig((prev) =>
        prev.activeLayer === 'none'
          ? { ...prev, activeLayer: 'elevation', paletteId: 'imhof' }
          : prev
      );
    } catch (err) {
      setGeoTiffError(
        err instanceof Error
          ? err.message
          : 'No se pudo leer el COG remoto (verifica que el servidor permita CORS).'
      );
    } finally {
      setIsLoadingGeoTiff(false);
    }
  }, []);

  const handleFitToLocalDem = useCallback(() => {
    if (localDem) {
      setFitBoundsTarget({ ...localDem.wgs84Bounds });
    }
  }, [localDem]);

  // Manejo de clics en el mapa durante herramientas de dibujo
  const handleReliefMapClick = useCallback(
    (coord: Coordinates) => {
      if (activeTool === 'circle') {
        const sel = buildCircleSelection(coord, circleRadiusM);
        setActiveTool('point');
        setDraftVertices([]);
        void executeSurfaceAnalysis(sel);
        return;
      }

      if (activeTool === 'rectangle') {
        if (draftVertices.length === 0) {
          setDraftVertices([coord]);
        } else {
          const sel = buildRectangleSelection(draftVertices[0], coord);
          setActiveTool('point');
          setDraftVertices([]);
          void executeSurfaceAnalysis(sel);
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
      const sel = buildPolygonSelection(draftVertices);
      setDraftVertices([]);
      setActiveTool('point');
      void executeSurfaceAnalysis(sel);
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
    const sel = buildCircleSelection(coordinates, circleRadiusM);
    setActiveTool('point');
    setDraftVertices([]);
    void executeSurfaceAnalysis(sel);
  }, [coordinates, circleRadiusM, executeSurfaceAnalysis]);

  const handleImportVectorFile = useCallback(
    async (file: File) => {
      setVectorImportError(null);
      try {
        const parsed = await parseImportedVectorFile(file);
        if (parsed.surface) {
          setFitBoundsTarget({ ...parsed.surface.bounds });
          void executeSurfaceAnalysis(parsed.surface);
        } else if (parsed.profileVertices && parsed.profileVertices.length >= 2) {
          const lats = parsed.profileVertices.map((v) => v.lat);
          const lngs = parsed.profileVertices.map((v) => v.lng);
          setFitBoundsTarget({
            north: Math.max(...lats),
            south: Math.min(...lats),
            east: Math.max(...lngs),
            west: Math.min(...lngs),
          });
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
    [executeSurfaceAnalysis, executeProfileAnalysis]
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
    handleUploadGeoTiff,
    handleLoadCogUrl,
    handleFitToLocalDem,
    layerConfig,
    handleLayerConfigChange,
    handleSelectLayer,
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
    cancelSurfaceAnalysis,
    clearSurfaceAnalysis,
    profileVertices,
    profileResult,
    isComputingProfile,
    profileProgress,
    cancelProfileAnalysis,
    clearProfileAnalysis,
    profileHoverCoord,
    handleHoverProfileSample,
  };
}
