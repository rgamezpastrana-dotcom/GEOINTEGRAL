import { useState, useEffect, useCallback, useRef } from 'react';
import type { Coordinates } from '../types';
import type { GeoBounds, MapFitBoundsRequest } from '../types/terrain';
import type { ConaguaBasinMatch } from '../types/hydrology';
import type {
  WorldClimBatchResult,
  WorldClimBioCode,
  WorldClimMapOverlayConfig,
  WorldClimPointResult,
  WorldClimRenderedLayer,
  WorldClimSessionPoint,
  WorldClimSourceMode,
  WorldClimTileIndex,
  WorldClimUploadedFeatureOption,
  WorldClimZonalPolygon,
  WorldClimZonalStatsResult,
} from '../types/worldclim';
import { WORLDCLIM_VARIABLE_MAP } from '../data/worldclimVariables';
import type { MapViewportSnapshot } from '../utils/exportMapPng';
import type { CustomWorldClimGeoTiffSource } from '../utils/worldclim/worldclimService';
import type { ParsedCsvPreview } from '../utils/worldclim/worldclimBatch';
import { MAIN_MAP_CONTAINER_ID } from './useReliefAnalysis';

const INITIAL_OVERLAY: WorldClimMapOverlayConfig = {
  activeVariable: 'none',
  opacity: 0.72,
  scaleMode: 'national',
  showPixelCell: true,
};

export function useWorldClimAnalysis(
  coordinates: Coordinates,
  isActiveModule: boolean,
  mapViewport: MapViewportSnapshot,
  localityName: string
) {
  const [tileIndex, setTileIndex] = useState<WorldClimTileIndex | null>(null);
  const [indexError, setIndexError] = useState<string | null>(null);

  const [sourceMode, setSourceMode] = useState<WorldClimSourceMode>('tiles_static');
  const [customSource, setCustomSource] = useState<CustomWorldClimGeoTiffSource | null>(null);
  const [customSourceError, setCustomSourceError] = useState<string | null>(null);
  const [isLoadingCustomSource, setIsLoadingCustomSource] = useState(false);

  const [pointResult, setPointResult] = useState<WorldClimPointResult | null>(null);
  const [isLoadingPoint, setIsLoadingPoint] = useState(false);
  const [sessionPoints, setSessionPoints] = useState<WorldClimSessionPoint[]>([]);

  const [overlayConfig, setOverlayConfig] = useState<WorldClimMapOverlayConfig>(INITIAL_OVERLAY);
  const [renderedLayer, setRenderedLayer] = useState<WorldClimRenderedLayer | null>(null);
  const [isRenderingLayer, setIsRenderingLayer] = useState(false);
  const [layerRenderError, setLayerRenderError] = useState<string | null>(null);

  // Estadísticas zonales (dibujo en mapa, GeoJSON cargado o cuenca CONAGUA)
  const [isDrawingPolygon, setIsDrawingPolygon] = useState(false);
  const [draftVertices, setDraftVertices] = useState<Coordinates[]>([]);
  const [activePolygon, setActivePolygon] = useState<WorldClimZonalPolygon | null>(null);
  const [uploadedFeatureOptions, setUploadedFeatureOptions] = useState<
    WorldClimUploadedFeatureOption[]
  >([]);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [zonalResult, setZonalResult] = useState<WorldClimZonalStatsResult | null>(null);
  const [isComputingZonal, setIsComputingZonal] = useState(false);
  const [zonalProgress, setZonalProgress] = useState<{ pct: number; message: string } | null>(null);
  const [zonalError, setZonalError] = useState<string | null>(null);

  // Extracción masiva (CSV / GeoJSON)
  const [csvPreview, setCsvPreview] = useState<{
    fileName: string;
    preview: ParsedCsvPreview;
  } | null>(null);
  const [batchResult, setBatchResult] = useState<WorldClimBatchResult | null>(null);
  const [isProcessingBatch, setIsProcessingBatch] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ pct: number; message: string } | null>(null);
  const [batchError, setBatchError] = useState<string | null>(null);

  const [cacheStats, setCacheStats] = useState<{
    cachedTiles: number;
    maxTiles: number;
    cachedTileIds: string[];
  }>({ cachedTiles: 0, maxTiles: 36, cachedTileIds: [] });
  const [fitBoundsRequest, setFitBoundsRequest] = useState<MapFitBoundsRequest | null>(null);

  const fitCounterRef = useRef(20_000);
  const pointAbortRef = useRef<AbortController | null>(null);
  const layerAbortRef = useRef<AbortController | null>(null);
  const zonalAbortRef = useRef<AbortController | null>(null);
  const batchAbortRef = useRef<AbortController | null>(null);
  const localityNameRef = useRef(localityName);
  localityNameRef.current = localityName;

  const refreshCacheStats = useCallback(() => {
    void import('../utils/worldclim/worldclimService').then(({ getWorldClimMemoryCacheStats }) => {
      setCacheStats(getWorldClimMemoryCacheStats());
    });
  }, []);

  const requestFitToBounds = useCallback((bounds: GeoBounds) => {
    fitCounterRef.current += 1;
    setFitBoundsRequest({
      bounds,
      requestId: fitCounterRef.current,
      reason: 'manual-fit',
    });
    const el = document.getElementById(MAIN_MAP_CONTAINER_ID);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, []);

  // Cargar índice JSON de bloques 2°×2° al activar el módulo
  useEffect(() => {
    if (!isActiveModule || tileIndex) return;
    let active = true;
    import('../utils/worldclim/worldclimService')
      .then(({ loadWorldClimTileIndex }) => loadWorldClimTileIndex())
      .then((idx) => {
        if (active) {
          setTileIndex(idx);
          setIndexError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setIndexError(
            err instanceof Error ? err.message : 'No se pudo cargar el índice WorldClim 2.1.'
          );
        }
      });
    return () => {
      active = false;
    };
  }, [isActiveModule, tileIndex]);

  // Cancelar modo dibujo si el usuario cambia a otro módulo
  useEffect(() => {
    if (!isActiveModule && isDrawingPolygon) {
      setIsDrawingPolygon(false);
      setDraftVertices([]);
    }
  }, [isActiveModule, isDrawingPolygon]);

  // Consulta automática por punto al cambiar coordenadas o activar el módulo
  const runPointQuery = useCallback(
    async (coords: Coordinates, recordInSession = false) => {
      pointAbortRef.current?.abort();
      const ac = new AbortController();
      pointAbortRef.current = ac;

      setIsLoadingPoint(true);
      try {
        const { queryWorldClimPoint } = await import('../utils/worldclim/worldclimService');
        const res = await queryWorldClimPoint(coords, {
          sourceMode,
          customSource,
          signal: ac.signal,
        });
        if (ac.signal.aborted) return;
        setPointResult(res);
        refreshCacheStats();

        if (recordInSession || res.status === 'ok') {
          setSessionPoints((prev) => {
            const exists = prev.some(
              (p) =>
                Math.abs(p.coordinates.lat - coords.lat) < 1e-5 &&
                Math.abs(p.coordinates.lng - coords.lng) < 1e-5
            );
            if (exists) return prev;
            const nextItem: WorldClimSessionPoint = {
              id: `WC_${String(prev.length + 1).padStart(3, '0')}`,
              label: localityNameRef.current || `Punto ${prev.length + 1}`,
              coordinates: coords,
              result: res,
            };
            return [...prev.slice(-49), nextItem];
          });
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        console.error('Error al consultar WorldClim 2.1:', err);
      } finally {
        if (!ac.signal.aborted) setIsLoadingPoint(false);
      }
    },
    [sourceMode, customSource, refreshCacheStats]
  );

  useEffect(() => {
    if (!isActiveModule) return;
    void runPointQuery(coordinates, false);
  }, [isActiveModule, coordinates.lat, coordinates.lng, runPointQuery]);

  // Renderizado cartográfico bajo demanda de la variable BIO seleccionada para el encuadre visible
  const viewportKey = mapViewport.bounds
    ? `${mapViewport.bounds.west.toFixed(2)},${mapViewport.bounds.south.toFixed(2)},${mapViewport.bounds.east.toFixed(2)},${mapViewport.bounds.north.toFixed(2)}`
    : `${mapViewport.center.lat.toFixed(2)},${mapViewport.center.lng.toFixed(2)}`;

  useEffect(() => {
    layerAbortRef.current?.abort();

    if (!isActiveModule || overlayConfig.activeVariable === 'none') {
      setRenderedLayer(null);
      setLayerRenderError(null);
      setIsRenderingLayer(false);
      return;
    }

    const activeVar = overlayConfig.activeVariable;
    const reqBounds: GeoBounds = mapViewport.bounds ?? {
      west: mapViewport.center.lng - 2,
      east: mapViewport.center.lng + 2,
      south: mapViewport.center.lat - 1.5,
      north: mapViewport.center.lat + 1.5,
    };

    const ac = new AbortController();
    layerAbortRef.current = ac;

    const timer = window.setTimeout(async () => {
      setIsRenderingLayer(true);
      setLayerRenderError(null);
      try {
        const [{ extractWorldClimBandGridForBounds }, { renderWorldClimRasterToDataUrl }] =
          await Promise.all([
            import('../utils/worldclim/worldclimService'),
            import('../utils/worldclim/worldclimPalettes'),
          ]);
        const grid = await extractWorldClimBandGridForBounds({
          code: activeVar,
          requestBounds: reqBounds,
          sourceMode,
          customSource,
          maxStride: true,
          signal: ac.signal,
        });
        if (ac.signal.aborted) return;

        if (!grid || grid.validPixels === 0) {
          setRenderedLayer(null);
          setIsRenderingLayer(false);
          refreshCacheStats();
          return;
        }

        const def = WORLDCLIM_VARIABLE_MAP[activeVar];
        const minV = overlayConfig.scaleMode === 'national' ? def.nationalMin : grid.minValue;
        const maxV = overlayConfig.scaleMode === 'national' ? def.nationalMax : grid.maxValue;
        const dataUrl = renderWorldClimRasterToDataUrl({
          code: activeVar,
          data: grid.data,
          width: grid.width,
          height: grid.height,
          minValue: minV,
          maxValue: maxV,
        });

        if (ac.signal.aborted) return;
        setRenderedLayer({
          variable: activeVar,
          dataUrl,
          bounds: grid.bounds,
          width: grid.width,
          height: grid.height,
          minValue: grid.minValue,
          maxValue: grid.maxValue,
          validPixels: grid.validPixels,
          totalPixels: grid.totalPixels,
          tileIds: grid.tileIds,
          rawFloat32: grid.data,
        });
        refreshCacheStats();
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setLayerRenderError(
          err instanceof Error ? err.message : 'Error al renderizar la capa bioclimática.'
        );
      } finally {
        if (!ac.signal.aborted) setIsRenderingLayer(false);
      }
    }, 220);

    return () => {
      window.clearTimeout(timer);
      ac.abort();
    };
  }, [
    isActiveModule,
    overlayConfig.activeVariable,
    overlayConfig.scaleMode,
    viewportKey,
    sourceMode,
    customSource,
    refreshCacheStats,
  ]);

  const updateOverlayConfig = useCallback((patch: Partial<WorldClimMapOverlayConfig>) => {
    setOverlayConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const selectMapVariable = useCallback((code: WorldClimBioCode | 'none') => {
    setOverlayConfig((prev) => ({ ...prev, activeVariable: code }));
  }, []);

  // Gestión de fuente personalizada (GeoTIFF local o URL CORS)
  const handleLoadLocalGeoTiff = useCallback(async (file: File) => {
    setIsLoadingCustomSource(true);
    setCustomSourceError(null);
    try {
      const { openCustomWorldClimSource } = await import('../utils/worldclim/worldclimService');
      const opened = await openCustomWorldClimSource(file);
      setCustomSource(opened);
      setSourceMode('local_geotiff');
    } catch (err) {
      setCustomSourceError(
        err instanceof Error ? err.message : 'No fue posible abrir el archivo GeoTIFF local.'
      );
    } finally {
      setIsLoadingCustomSource(false);
    }
  }, []);

  const handleLoadCustomUrl = useCallback(async (url: string) => {
    const trimmed = url.trim();
    if (!trimmed) return;
    setIsLoadingCustomSource(true);
    setCustomSourceError(null);
    try {
      const { openCustomWorldClimSource } = await import('../utils/worldclim/worldclimService');
      const opened = await openCustomWorldClimSource(trimmed);
      setCustomSource(opened);
      setSourceMode('custom_url');
    } catch (err) {
      setCustomSourceError(
        err instanceof Error
          ? `${err.message} (Verifica que el servidor admita CORS y HTTP Range).`
          : 'No fue posible acceder al GeoTIFF remoto.'
      );
    } finally {
      setIsLoadingCustomSource(false);
    }
  }, []);

  const handleUseStaticTiles = useCallback(() => {
    setSourceMode('tiles_static');
    setCustomSourceError(null);
  }, []);

  // ======================== ESTADÍSTICAS ZONALES ========================
  const runZonalForPolygon = useCallback(
    async (polygon: WorldClimZonalPolygon) => {
      zonalAbortRef.current?.abort();
      const ac = new AbortController();
      zonalAbortRef.current = ac;

      setActivePolygon(polygon);
      setIsComputingZonal(true);
      setZonalError(null);
      setZonalProgress({ pct: 5, message: 'Iniciando análisis zonal nativo (30")...' });

      try {
        const { computeWorldClimZonalStats } = await import('../utils/worldclim/worldclimZonal');
        const res = await computeWorldClimZonalStats({
          polygon,
          sourceMode,
          customSource,
          onProgress: (pct, message) => {
            if (!ac.signal.aborted) setZonalProgress({ pct, message });
          },
          signal: ac.signal,
        });
        if (ac.signal.aborted) return;
        setZonalResult(res);
        refreshCacheStats();
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setZonalError(
          err instanceof Error ? err.message : 'Error al calcular estadísticas zonales.'
        );
      } finally {
        if (!ac.signal.aborted) {
          setIsComputingZonal(false);
          setZonalProgress(null);
        }
      }
    },
    [sourceMode, customSource, refreshCacheStats]
  );

  const startDrawingPolygon = useCallback(() => {
    setIsDrawingPolygon(true);
    setDraftVertices([]);
    setZonalError(null);
    const el = document.getElementById(MAIN_MAP_CONTAINER_ID);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, []);

  const handleMapDrawClick = useCallback((coord: Coordinates) => {
    setDraftVertices((prev) => [...prev, coord]);
  }, []);

  const handleUndoDraftVertex = useCallback(() => {
    setDraftVertices((prev) => prev.slice(0, -1));
  }, []);

  const handleCancelDrawing = useCallback(() => {
    setIsDrawingPolygon(false);
    setDraftVertices([]);
  }, []);

  const handleFinishDrawing = useCallback(() => {
    if (draftVertices.length < 3) {
      setZonalError('Se requieren al menos 3 vértices para cerrar un polígono zonal.');
      return;
    }
    const verts = [...draftVertices];
    setIsDrawingPolygon(false);
    setDraftVertices([]);
    void import('../utils/worldclim/worldclimZonal').then(({ createDrawnZonalPolygon }) => {
      const poly = createDrawnZonalPolygon(verts);
      void runZonalForPolygon(poly);
    });
  }, [draftVertices, runZonalForPolygon]);

  const handleUploadZonalGeoJson = useCallback(
    async (file: File) => {
      setZonalError(null);
      try {
        const [{ parseGeoJsonPolygonOptions }, text] = await Promise.all([
          import('../utils/worldclim/worldclimZonal'),
          file.text(),
        ]);
        const options = parseGeoJsonPolygonOptions(text);
        setUploadedFeatureOptions(options);
        setUploadedFileName(file.name);
        const first = options[0];
        const poly: WorldClimZonalPolygon = {
          id: `geojson-${Date.now()}-0`,
          name: first.name,
          source: 'uploaded_geojson',
          sourceDetail: `GeoJSON: ${file.name} (${options.length} entidad${options.length > 1 ? 'es' : ''})`,
          polygonsLngLat: first.polygonsLngLat,
          bounds: first.bounds,
        };
        requestFitToBounds(poly.bounds);
        void runZonalForPolygon(poly);
      } catch (err) {
        setZonalError(
          err instanceof Error ? err.message : 'No fue posible procesar el archivo GeoJSON de polígonos.'
        );
      }
    },
    [requestFitToBounds, runZonalForPolygon]
  );

  const handleSelectUploadedFeature = useCallback(
    (featureIndex: number) => {
      const opt = uploadedFeatureOptions.find((o) => o.index === featureIndex);
      if (!opt) return;
      const poly: WorldClimZonalPolygon = {
        id: `geojson-${Date.now()}-${opt.index}`,
        name: opt.name,
        source: 'uploaded_geojson',
        sourceDetail: `GeoJSON: ${uploadedFileName ?? 'Polígono'}`,
        polygonsLngLat: opt.polygonsLngLat,
        bounds: opt.bounds,
      };
      requestFitToBounds(poly.bounds);
      void runZonalForPolygon(poly);
    },
    [uploadedFeatureOptions, uploadedFileName, requestFitToBounds, runZonalForPolygon]
  );

  const handleAnalyzeConaguaBasin = useCallback(
    async (basinMatch: ConaguaBasinMatch | null) => {
      setZonalError(null);
      let targetBasin = basinMatch;
      if (!targetBasin) {
        try {
          const { loadConaguaBasinsDataset, findConaguaBasinAtPoint } = await import(
            '../utils/hydrology/hydrologyService'
          );
          const ds = await loadConaguaBasinsDataset();
          targetBasin = findConaguaBasinAtPoint(coordinates, ds, 2023);
        } catch (err) {
          setZonalError(
            err instanceof Error
              ? err.message
              : 'No fue posible consultar la cuenca CONAGUA para este punto.'
          );
          return;
        }
      }
      if (!targetBasin) {
        setZonalError(
          'El punto seleccionado no se encuentra dentro de una cuenca hidrológica oficial CONAGUA en México.'
        );
        return;
      }
      const { createConaguaBasinZonalPolygon } = await import('../utils/worldclim/worldclimZonal');
      const poly = createConaguaBasinZonalPolygon(targetBasin);
      requestFitToBounds(poly.bounds);
      void runZonalForPolygon(poly);
    },
    [coordinates, requestFitToBounds, runZonalForPolygon]
  );

  const handleCancelZonal = useCallback(() => {
    zonalAbortRef.current?.abort();
    setIsComputingZonal(false);
    setZonalProgress(null);
  }, []);

  const handleClearZonal = useCallback(() => {
    zonalAbortRef.current?.abort();
    setActivePolygon(null);
    setZonalResult(null);
    setUploadedFeatureOptions([]);
    setUploadedFileName(null);
    setZonalError(null);
    setIsComputingZonal(false);
    setZonalProgress(null);
  }, []);

  // ======================== EXTRACCIÓN MASIVA ========================
  const handleSelectBatchFile = useCallback(
    async (file: File) => {
      setBatchError(null);
      setCsvPreview(null);
      const lower = file.name.toLowerCase();
      try {
        const [batchMod, text] = await Promise.all([
          import('../utils/worldclim/worldclimBatch'),
          file.text(),
        ]);
        if (lower.endsWith('.geojson') || lower.endsWith('.json')) {
          const { rows, originalColumns } = batchMod.parseBatchGeoJsonPoints(text);
          batchAbortRef.current?.abort();
          const ac = new AbortController();
          batchAbortRef.current = ac;
          setIsProcessingBatch(true);
          setBatchProgress({ pct: 5, message: `Preparando ${rows.length} puntos GeoJSON...` });

          const res = await batchMod.runWorldClimBatchExtraction({
            fileName: file.name,
            format: 'geojson',
            inputRows: rows,
            originalColumns,
            sourceMode,
            customSource,
            onProgress: (pct, message) => {
              if (!ac.signal.aborted) setBatchProgress({ pct, message });
            },
            signal: ac.signal,
          });
          if (!ac.signal.aborted) {
            setBatchResult(res);
            refreshCacheStats();
          }
          setIsProcessingBatch(false);
          setBatchProgress(null);
        } else {
          const preview = batchMod.previewBatchCsv(text);
          setCsvPreview({ fileName: file.name, preview });
          if (preview.detectedLatColumn && preview.detectedLngColumn) {
            const { rows, originalColumns } = batchMod.buildBatchRowsFromCsv({
              preview,
              latColumn: preview.detectedLatColumn,
              lngColumn: preview.detectedLngColumn,
              idColumn: preview.detectedIdColumn,
            });
            batchAbortRef.current?.abort();
            const ac = new AbortController();
            batchAbortRef.current = ac;
            setIsProcessingBatch(true);
            setBatchProgress({ pct: 5, message: `Preparando ${rows.length} registros CSV...` });

            const res = await batchMod.runWorldClimBatchExtraction({
              fileName: file.name,
              format: 'csv',
              inputRows: rows,
              originalColumns,
              sourceMode,
              customSource,
              onProgress: (pct, message) => {
                if (!ac.signal.aborted) setBatchProgress({ pct, message });
              },
              signal: ac.signal,
            });
            if (!ac.signal.aborted) {
              setBatchResult(res);
              refreshCacheStats();
            }
            setIsProcessingBatch(false);
            setBatchProgress(null);
          }
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setIsProcessingBatch(false);
        setBatchProgress(null);
        setBatchError(
          err instanceof Error ? err.message : 'Error al procesar el archivo de extracción masiva.'
        );
      }
    },
    [sourceMode, customSource, refreshCacheStats]
  );

  const handleRunCsvWithColumns = useCallback(
    async (latColumn: string, lngColumn: string, idColumn: string | null) => {
      if (!csvPreview) return;
      setBatchError(null);
      try {
        const batchMod = await import('../utils/worldclim/worldclimBatch');
        const { rows, originalColumns } = batchMod.buildBatchRowsFromCsv({
          preview: csvPreview.preview,
          latColumn,
          lngColumn,
          idColumn,
        });
        batchAbortRef.current?.abort();
        const ac = new AbortController();
        batchAbortRef.current = ac;
        setIsProcessingBatch(true);
        setBatchProgress({ pct: 5, message: `Procesando ${rows.length} puntos...` });

        const res = await batchMod.runWorldClimBatchExtraction({
          fileName: csvPreview.fileName,
          format: 'csv',
          inputRows: rows,
          originalColumns,
          sourceMode,
          customSource,
          onProgress: (pct, message) => {
            if (!ac.signal.aborted) setBatchProgress({ pct, message });
          },
          signal: ac.signal,
        });
        if (!ac.signal.aborted) {
          setBatchResult(res);
          refreshCacheStats();
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setBatchError(
          err instanceof Error ? err.message : 'Error al ejecutar la extracción masiva CSV.'
        );
      } finally {
        setIsProcessingBatch(false);
        setBatchProgress(null);
      }
    },
    [csvPreview, sourceMode, customSource, refreshCacheStats]
  );

  const handleClearBatch = useCallback(() => {
    batchAbortRef.current?.abort();
    setCsvPreview(null);
    setBatchResult(null);
    setBatchError(null);
    setIsProcessingBatch(false);
    setBatchProgress(null);
  }, []);

  const handleClearSessionPoints = useCallback(() => {
    setSessionPoints([]);
  }, []);

  useEffect(() => {
    return () => {
      pointAbortRef.current?.abort();
      layerAbortRef.current?.abort();
      zonalAbortRef.current?.abort();
      batchAbortRef.current?.abort();
    };
  }, []);

  return {
    tileIndex,
    indexError,
    sourceMode,
    customSource,
    customSourceError,
    isLoadingCustomSource,
    pointResult,
    isLoadingPoint,
    sessionPoints,
    overlayConfig,
    renderedLayer,
    isRenderingLayer,
    layerRenderError,
    isDrawingPolygon,
    draftVertices,
    activePolygon,
    uploadedFeatureOptions,
    uploadedFileName,
    zonalResult,
    isComputingZonal,
    zonalProgress,
    zonalError,
    csvPreview,
    batchResult,
    isProcessingBatch,
    batchProgress,
    batchError,
    cacheStats,
    fitBoundsRequest,
    runPointQuery,
    updateOverlayConfig,
    selectMapVariable,
    handleLoadLocalGeoTiff,
    handleLoadCustomUrl,
    handleUseStaticTiles,
    startDrawingPolygon,
    handleMapDrawClick,
    handleUndoDraftVertex,
    handleCancelDrawing,
    handleFinishDrawing,
    handleUploadZonalGeoJson,
    handleSelectUploadedFeature,
    handleAnalyzeConaguaBasin,
    runZonalForPolygon,
    handleCancelZonal,
    handleClearZonal,
    handleSelectBatchFile,
    handleRunCsvWithColumns,
    handleClearBatch,
    handleClearSessionPoints,
    requestFitToBounds,
  };
}
