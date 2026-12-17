import { useState, useEffect, useCallback, useRef } from 'react';
import type { Coordinates } from '../types';
import type { MapFitBoundsRequest } from '../types/terrain';
import type {
  ConaguaBasinsDataset,
  ConaguaReferenceYear,
  GlofasDischargeData,
  HydroOverlayConfig,
  HydroWmsLayerId,
  HydrologyAnalysisState,
  UserHydroLayerCategory,
  UserHydroVectorLayersMap,
} from '../types/hydrology';
import { DEFAULT_STATIC_MANIFEST_ENTRIES } from '../utils/hydrology/hydroSourcesRegistry';
import { MAIN_MAP_CONTAINER_ID } from './useReliefAnalysis';

const INITIAL_DISCHARGE: GlofasDischargeData = {
  status: 'idle',
  queryCoordinates: null,
  gridLatitude: null,
  gridLongitude: null,
  cellBounds: null,
  distanceToGridKm: null,
  bearingToGridCompass: null,
  latestDischargeM3s: null,
  latestMedianM3s: null,
  latestP25M3s: null,
  latestP75M3s: null,
  latestMinM3s: null,
  latestMaxM3s: null,
  mean30dM3s: null,
  max30dM3s: null,
  forecastMeanM3s: null,
  forecastMaxM3s: null,
  validPastDays: 0,
  totalPastDays: 0,
  validForecastDays: 0,
  totalForecastDays: 0,
  series: [],
  sourceLabel: 'Copernicus EMS GloFAS v4 (vía Open-Meteo Flood API, malla ~0.05°)',
  disclaimer:
    'Caudales modelados (Copernicus EMS GloFAS v4, malla ~0.05° / ~5 km). No constituyen observaciones hidrométricas directas de estaciones CONAGUA (BANDAS).',
  floodRiskDisclaimer:
    'El caudal modelado GloFAS no permite clasificar por sí solo un sitio como zona inundable.',
};

const INITIAL_OVERLAY: HydroOverlayConfig = {
  showBasinPolygon: true,
  showOsmWaterways: false,
  showOsmWaterBodies: false,
  showSearchRadius: false,
  showGlofasCell: true,
  activeWmsLayers: [],
  wmsOpacity: 0.68,
};

const INITIAL_USER_LAYER_VISIBILITY: Record<UserHydroLayerCategory, boolean> = {
  basins: true,
  subbasins: true,
  waterways: true,
  waterBodies: true,
};

export function useHydrologyAnalysis(
  coordinates: Coordinates,
  isActiveModule: boolean
) {
  const [state, setState] = useState<HydrologyAnalysisState>({
    referenceYear: 2023,
    hydroSourceMode: 'user_vectors',
    basinStatus: 'idle',
    basinMatch: null,
    basinError: null,
    datasetMeta: null,
    networkStatus: 'idle',
    networkData: null,
    networkError: null,
    networkDiagnostics: null,
    retryingCategory: null,
    searchRadiusKm: 8,
    dischargeData: INITIAL_DISCHARGE,
    overlayConfig: INITIAL_OVERLAY,
    userVectorLayers: {},
    userVectorLayerVisibility: INITIAL_USER_LAYER_VISIBILITY,
    importedLayer: null,
    sourceDatasets: {},
    manifestEntries: DEFAULT_STATIC_MANIFEST_ENTRIES,
    importError: null,
  });

  const [fitBoundsRequest, setFitBoundsRequest] = useState<MapFitBoundsRequest | null>(null);
  const fitReqCounterRef = useRef<number>(10_000);
  const lastBasinGlofasKeyRef = useRef<string>('');
  const mainAbortControllerRef = useRef<AbortController | null>(null);
  const mainRequestSeqRef = useRef<number>(0);

  const datasetRef = useRef<ConaguaBasinsDataset | null>(null);
  const referenceYearRef = useRef<ConaguaReferenceYear>(2023);
  const coordinatesRef = useRef<Coordinates>(coordinates);
  const userVectorLayersRef = useRef<UserHydroVectorLayersMap>({});

  coordinatesRef.current = coordinates;
  userVectorLayersRef.current = state.userVectorLayers;

  // Abortar consultas pendientes al cambiar de módulo
  useEffect(() => {
    if (!isActiveModule) {
      mainAbortControllerRef.current?.abort();
    }
  }, [isActiveModule]);

  const runBasinAndGlofasQuery = useCallback(
    async (coords: Coordinates, refYear: ConaguaReferenceYear, forceRefresh = false) => {
      const key = `${coords.lat.toFixed(5)},${coords.lng.toFixed(5)}`;
      if (!forceRefresh && lastBasinGlofasKeyRef.current === key) return;
      lastBasinGlofasKeyRef.current = key;

      if (mainAbortControllerRef.current) {
        mainAbortControllerRef.current.abort();
      }
      const ac = new AbortController();
      mainAbortControllerRef.current = ac;
      const reqId = ++mainRequestSeqRef.current;

      setState((prev) => ({
        ...prev,
        basinStatus: 'loading',
        basinMatch: null,
        basinError: null,
        dischargeData: { ...INITIAL_DISCHARGE, status: 'loading', queryCoordinates: coords },
      }));

      // 1. Identificación oficial CONAGUA (DOF 2023 + 2020)
      try {
        const { loadConaguaBasinsDataset, findConaguaBasinAtPoint } = await import(
          '../utils/hydrology/hydrologyService'
        );
        const dataset = await loadConaguaBasinsDataset();
        datasetRef.current = dataset;
        if (ac.signal.aborted || mainRequestSeqRef.current !== reqId) return;
        const match = findConaguaBasinAtPoint(coords, dataset, refYear);
        const availableYears = (dataset.availableYears || [2023, 2020]).filter(
          (y): y is ConaguaReferenceYear => y === 2023 || y === 2020
        );
        setState((prev) => ({
          ...prev,
          basinStatus: match ? 'success' : 'outside_mexico',
          basinMatch: match,
          basinError: null,
          datasetMeta: {
            source: dataset.source,
            sourceUrl: dataset.sourceUrl,
            dofDate: dataset.dofDate,
            featureCount: dataset.featureCount,
            availableYears,
            topologyAudit: dataset.topologyAudit ?? null,
          },
        }));
      } catch (err) {
        if (ac.signal.aborted || mainRequestSeqRef.current !== reqId) return;
        setState((prev) => ({
          ...prev,
          basinStatus: 'error',
          basinMatch: null,
          basinError:
            err instanceof Error
              ? err.message
              : 'Error al consultar la base de cuencas CONAGUA.',
        }));
      }

      // 2. Caudal modelado GloFAS v4
      try {
        const { fetchGlofasRiverDischarge } = await import(
          '../utils/hydrology/hydrologyService'
        );
        const dischargeData = await fetchGlofasRiverDischarge(coords, ac.signal, forceRefresh);
        if (ac.signal.aborted || mainRequestSeqRef.current !== reqId) return;
        setState((prev) => ({
          ...prev,
          dischargeData,
        }));
      } catch {
        // AbortError esperado al cambiar coordenadas
      }
    },
    []
  );

  // Ejecutar análisis CONAGUA y GloFAS v4 cuando el módulo está activo o cambian coordenadas
  useEffect(() => {
    if (!isActiveModule) return;
    void runBasinAndGlofasQuery(coordinates, referenceYearRef.current, false);
  }, [isActiveModule, coordinates.lat, coordinates.lng, runBasinAndGlofasQuery]);

  // Cambiar año de referencia (DOF 2023 vs DOF 2020) instantáneamente
  const setReferenceYear = useCallback(
    (year: ConaguaReferenceYear) => {
      referenceYearRef.current = year;
      if (!datasetRef.current) {
        setState((prev) => ({ ...prev, referenceYear: year }));
        return;
      }
      const ds = datasetRef.current;
      void import('../utils/hydrology/hydrologyService').then(({ findConaguaBasinAtPoint }) => {
        const updatedMatch = findConaguaBasinAtPoint(coordinates, ds, year);
        setState((prev) => ({
          ...prev,
          referenceYear: year,
          basinMatch: updatedMatch,
          basinStatus: updatedMatch ? 'success' : 'outside_mexico',
        }));
      });
    },
    [coordinates]
  );

  useEffect(() => {
    return () => {
      mainAbortControllerRef.current?.abort();
    };
  }, []);

  const refreshAnalysis = useCallback(() => {
    lastBasinGlofasKeyRef.current = '';
    void runBasinAndGlofasQuery(coordinatesRef.current, referenceYearRef.current, true);
  }, [runBasinAndGlofasQuery]);

  const toggleWmsLayer = useCallback((layerId: HydroWmsLayerId) => {
    setState((prev) => {
      const exists = prev.overlayConfig.activeWmsLayers.includes(layerId);
      return {
        ...prev,
        overlayConfig: {
          ...prev.overlayConfig,
          activeWmsLayers: exists
            ? prev.overlayConfig.activeWmsLayers.filter((id) => id !== layerId)
            : [...prev.overlayConfig.activeWmsLayers, layerId],
        },
      };
    });
  }, []);

  const updateOverlayConfig = useCallback((patch: Partial<HydroOverlayConfig>) => {
    setState((prev) => ({
      ...prev,
      overlayConfig: {
        ...prev.overlayConfig,
        ...patch,
      },
    }));
  }, []);

  const requestFitToBounds = useCallback(
    (
      bounds: { north: number; south: number; east: number; west: number },
      reason: 'manual-fit' | 'vector-import' = 'manual-fit'
    ) => {
      fitReqCounterRef.current += 1;
      setFitBoundsRequest({
        bounds,
        requestId: fitReqCounterRef.current,
        reason,
      });
      const el = document.getElementById(MAIN_MAP_CONTAINER_ID);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    },
    []
  );

  const handleFitToBasin = useCallback(() => {
    if (!state.basinMatch) return;
    setState((prev) => ({
      ...prev,
      overlayConfig: { ...prev.overlayConfig, showBasinPolygon: true },
    }));
    requestFitToBounds(state.basinMatch.bounds, 'manual-fit');
  }, [state.basinMatch, requestFitToBounds]);

  // Subir archivo vectorial propio del usuario (Cuencas, Subcuencas, Red hídrica o Cuerpos de agua)
  const handleImportUserVectorLayer = useCallback(
    async (category: UserHydroLayerCategory, file: File) => {
      setState((prev) => ({ ...prev, importError: null }));
      try {
        const { parseUserHydroVectorFile } = await import(
          '../utils/hydrology/hydrologyService'
        );
        const imported = await parseUserHydroVectorFile(file, 'user_vectors');
        const categorizedLayer = { ...imported, category };

        setState((prev) => ({
          ...prev,
          userVectorLayers: {
            ...prev.userVectorLayers,
            [category]: categorizedLayer,
          },
          userVectorLayerVisibility: {
            ...prev.userVectorLayerVisibility,
            [category]: true,
          },
          importedLayer: categorizedLayer,
          importError: null,
        }));
        requestFitToBounds(categorizedLayer.bounds, 'vector-import');
      } catch (err) {
        setState((prev) => ({
          ...prev,
          importError:
            err instanceof Error ? err.message : 'No fue posible importar la capa vectorial.',
        }));
      }
    },
    [requestFitToBounds]
  );

  const handleToggleUserLayerVisibility = useCallback(
    (category: UserHydroLayerCategory, visible: boolean) => {
      setState((prev) => ({
        ...prev,
        userVectorLayerVisibility: {
          ...prev.userVectorLayerVisibility,
          [category]: visible,
        },
      }));
    },
    []
  );

  const handleFitToUserLayer = useCallback(
    (category: UserHydroLayerCategory) => {
      const layer = userVectorLayersRef.current[category];
      if (!layer) return;
      setState((prev) => ({
        ...prev,
        userVectorLayerVisibility: {
          ...prev.userVectorLayerVisibility,
          [category]: true,
        },
      }));
      requestFitToBounds(layer.bounds, 'manual-fit');
    },
    [requestFitToBounds]
  );

  const handleClearUserVectorLayer = useCallback((category: UserHydroLayerCategory) => {
    setState((prev) => {
      const nextLayers = { ...prev.userVectorLayers };
      delete nextLayers[category];
      const remaining = Object.values(nextLayers).filter(Boolean);
      return {
        ...prev,
        userVectorLayers: nextLayers,
        importedLayer:
          prev.importedLayer?.category === category
            ? (remaining[remaining.length - 1] ?? null)
            : prev.importedLayer,
        importError: null,
      };
    });
  }, []);

  const handleClearAllUserVectorLayers = useCallback(() => {
    setState((prev) => ({
      ...prev,
      userVectorLayers: {},
      importedLayer: null,
      importError: null,
    }));
  }, []);

  return {
    state,
    fitBoundsRequest,
    setReferenceYear,
    refreshAnalysis,
    toggleWmsLayer,
    updateOverlayConfig,
    handleFitToBasin,
    handleImportUserVectorLayer,
    handleToggleUserLayerVisibility,
    handleFitToUserLayer,
    handleClearUserVectorLayer,
    handleClearAllUserVectorLayers,
  };
}
