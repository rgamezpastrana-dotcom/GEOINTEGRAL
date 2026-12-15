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
} from '../types/hydrology';
import {
  fetchGlofasRiverDischarge,
  fetchLocalHydroNetwork,
  findConaguaBasinAtPoint,
  loadConaguaBasinsDataset,
  OverpassFetchError,
  parseUserHydroVectorFile,
} from '../utils/hydrology/hydrologyService';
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
  showOsmWaterways: true,
  showOsmWaterBodies: true,
  showSearchRadius: true,
  showGlofasCell: true,
  activeWmsLayers: [],
  wmsOpacity: 0.68,
};

export function useHydrologyAnalysis(
  coordinates: Coordinates,
  isActiveModule: boolean
) {
  const [state, setState] = useState<HydrologyAnalysisState>({
    referenceYear: 2023,
    basinStatus: 'idle',
    basinMatch: null,
    basinError: null,
    datasetMeta: null,
    networkStatus: 'idle',
    networkData: null,
    networkError: null,
    networkDiagnostics: null,
    searchRadiusKm: 8,
    dischargeData: INITIAL_DISCHARGE,
    overlayConfig: INITIAL_OVERLAY,
    importedLayer: null,
    importError: null,
  });

  const [fitBoundsRequest, setFitBoundsRequest] = useState<MapFitBoundsRequest | null>(null);
  const fitReqCounterRef = useRef<number>(10_000);
  const lastQueriedKeyRef = useRef<string>('');
  const abortControllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef<number>(0);
  const datasetRef = useRef<ConaguaBasinsDataset | null>(null);
  const referenceYearRef = useRef<ConaguaReferenceYear>(2023);

  const runHydrologyQuery = useCallback(
    async (
      coords: Coordinates,
      radiusKm: number,
      refYear: ConaguaReferenceYear,
      forceRefresh = false
    ) => {
      const key = `${coords.lat.toFixed(5)},${coords.lng.toFixed(5)}|r=${radiusKm}`;
      if (!forceRefresh && lastQueriedKeyRef.current === key) return;
      lastQueriedKeyRef.current = key;

      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      const ac = new AbortController();
      abortControllerRef.current = ac;
      const reqId = ++requestSeqRef.current;

      setState((prev) => ({
        ...prev,
        basinStatus: 'loading',
        basinMatch: null,
        basinError: null,
        networkStatus: 'loading',
        networkData: null,
        networkError: null,
        networkDiagnostics: null,
        dischargeData: { ...INITIAL_DISCHARGE, status: 'loading', queryCoordinates: coords },
      }));

      // 1. Identificación oficial CONAGUA (DOF 2023 + 2020)
      try {
        const dataset = await loadConaguaBasinsDataset();
        datasetRef.current = dataset;
        if (ac.signal.aborted || requestSeqRef.current !== reqId) return;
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
        if (ac.signal.aborted || requestSeqRef.current !== reqId) return;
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

      // 2. Consultas abiertas en paralelo con verificación estricta de requestSeqRef (evita datos de consultas previas)
      const networkPromise = fetchLocalHydroNetwork(coords, radiusKm, ac.signal, forceRefresh)
        .then((networkData) => {
          if (ac.signal.aborted || requestSeqRef.current !== reqId) return;
          setState((prev) => ({
            ...prev,
            networkStatus: networkData.queryStatus,
            networkData,
            networkDiagnostics: networkData.diagnostics,
            networkError:
              networkData.queryStatus === 'partial' && networkData.diagnostics.errors.length > 0
                ? networkData.diagnostics.errors.join(' | ')
                : null,
          }));
        })
        .catch((err) => {
          if (ac.signal.aborted || requestSeqRef.current !== reqId) return;
          if (err instanceof OverpassFetchError) {
            setState((prev) => ({
              ...prev,
              networkStatus: err.status,
              networkData: null,
              networkDiagnostics: err.diagnostics,
              networkError: err.message,
            }));
            return;
          }
          const msg =
            err instanceof Error
              ? err.message
              : 'No se pudo consultar la red hidrográfica local en Overpass API.';
          const fallbackUpdatedAt = new Date().toLocaleString('es-MX', {
            dateStyle: 'medium',
            timeStyle: 'medium',
          });
          setState((prev) => ({
            ...prev,
            networkStatus: 'connection_error',
            networkData: null,
            networkError: msg,
            networkDiagnostics: {
              status: 'connection_error',
              serverUsed: 'Ninguno',
              serversTried: [],
              queryCoordinates: coords,
              searchRadiusKm: radiusKm,
              totalResponseTimeMs: 0,
              rawElementsReceived: 0,
              processedGeometriesCount: 0,
              waterwaysQuery: {
                scope: 'waterways',
                status: 'error',
                endpointUsed: null,
                responseTimeMs: 0,
                elementsReceived: 0,
                processedGeometries: 0,
                attempts: 1,
                errorCategory: 'cors_or_network',
                errorMessage: msg,
              },
              waterBodiesQuery: {
                scope: 'waterBodies',
                status: 'error',
                endpointUsed: null,
                responseTimeMs: 0,
                elementsReceived: 0,
                processedGeometries: 0,
                attempts: 1,
                errorCategory: 'cors_or_network',
                errorMessage: msg,
              },
              errors: [msg],
              updatedAt: fallbackUpdatedAt,
              fromCache: false,
            },
          }));
        });

      const dischargePromise = fetchGlofasRiverDischarge(coords, ac.signal, forceRefresh)
        .then((dischargeData) => {
          if (ac.signal.aborted || requestSeqRef.current !== reqId) return;
          setState((prev) => ({
            ...prev,
            dischargeData,
          }));
        })
        .catch(() => {
          // AbortError esperado al cambiar coordenadas rápidamente
        });

      await Promise.allSettled([networkPromise, dischargePromise]);
    },
    []
  );

  // Ejecutar análisis hidrológico cuando el módulo está activo o cambian coordenadas / radio
  useEffect(() => {
    if (!isActiveModule) return;
    void runHydrologyQuery(coordinates, state.searchRadiusKm, referenceYearRef.current, false);
  }, [isActiveModule, coordinates.lat, coordinates.lng, state.searchRadiusKm, runHydrologyQuery]);

  // Cambiar año de referencia (DOF 2023 vs DOF 2020) instantáneamente sin repetir consultas de red
  const setReferenceYear = useCallback(
    (year: ConaguaReferenceYear) => {
      referenceYearRef.current = year;
      setState((prev) => {
        if (!datasetRef.current) {
          return { ...prev, referenceYear: year };
        }
        const updatedMatch = findConaguaBasinAtPoint(coordinates, datasetRef.current, year);
        return {
          ...prev,
          referenceYear: year,
          basinMatch: updatedMatch,
          basinStatus: updatedMatch ? 'success' : 'outside_mexico',
        };
      });
    },
    [coordinates]
  );

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const setSearchRadiusKm = useCallback((radiusKm: number) => {
    setState((prev) => ({ ...prev, searchRadiusKm: radiusKm }));
  }, []);

  const refreshAnalysis = useCallback(() => {
    void runHydrologyQuery(coordinates, state.searchRadiusKm, referenceYearRef.current, true);
  }, [coordinates, state.searchRadiusKm, runHydrologyQuery]);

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

  const handleImportHydroVector = useCallback(
    async (file: File) => {
      setState((prev) => ({ ...prev, importError: null }));
      try {
        const imported = await parseUserHydroVectorFile(file);
        setState((prev) => ({
          ...prev,
          importedLayer: imported,
          importError: null,
        }));
        requestFitToBounds(imported.bounds, 'vector-import');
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

  const handleClearImportedLayer = useCallback(() => {
    setState((prev) => ({ ...prev, importedLayer: null, importError: null }));
  }, []);

  return {
    state,
    fitBoundsRequest,
    setReferenceYear,
    setSearchRadiusKm,
    refreshAnalysis,
    toggleWmsLayer,
    updateOverlayConfig,
    handleFitToBasin,
    handleImportHydroVector,
    handleClearImportedLayer,
  };
}
