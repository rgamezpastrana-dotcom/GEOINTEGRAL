import { useState, useEffect, useCallback, useRef } from 'react';
import type { Coordinates } from '../types';
import type { MapFitBoundsRequest } from '../types/terrain';
import type {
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
  parseUserHydroVectorFile,
} from '../utils/hydrology/hydrologyService';
import { MAIN_MAP_CONTAINER_ID } from './useReliefAnalysis';

const INITIAL_DISCHARGE: GlofasDischargeData = {
  status: 'idle',
  gridLatitude: null,
  gridLongitude: null,
  latestDischargeM3s: null,
  mean30dM3s: null,
  max30dM3s: null,
  series: [],
  sourceLabel: 'Copernicus EMS GloFAS v4 (vía Open-Meteo Flood API)',
  disclaimer:
    'Estimación hidrológica modelada sobre malla satelital (~5 km). No sustituye mediciones hidrométricas directas de estaciones CONAGUA.',
};

const INITIAL_OVERLAY: HydroOverlayConfig = {
  showBasinPolygon: true,
  showOsmWaterways: true,
  showOsmWaterBodies: true,
  showSearchRadius: true,
  activeWmsLayers: [],
  wmsOpacity: 0.68,
};

export function useHydrologyAnalysis(
  coordinates: Coordinates,
  isActiveModule: boolean
) {
  const [state, setState] = useState<HydrologyAnalysisState>({
    basinStatus: 'idle',
    basinMatch: null,
    basinError: null,
    datasetMeta: null,
    networkStatus: 'idle',
    networkData: null,
    networkError: null,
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

  const runHydrologyQuery = useCallback(
    async (coords: Coordinates, radiusKm: number, forceRefresh = false) => {
      const key = `${coords.lat.toFixed(5)},${coords.lng.toFixed(5)}|r=${radiusKm}`;
      if (!forceRefresh && lastQueriedKeyRef.current === key) return;
      lastQueriedKeyRef.current = key;

      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      const ac = new AbortController();
      abortControllerRef.current = ac;

      setState((prev) => ({
        ...prev,
        basinStatus: 'loading',
        basinError: null,
        networkStatus: 'loading',
        networkError: null,
        dischargeData: { ...INITIAL_DISCHARGE, status: 'loading' },
      }));

      // 1. Identificación oficial CONAGUA (DOF 2020, 757 cuencas) — instantánea tras carga inicial
      try {
        const dataset = await loadConaguaBasinsDataset();
        if (ac.signal.aborted) return;
        const match = findConaguaBasinAtPoint(coords, dataset);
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
          },
        }));
      } catch (err) {
        if (ac.signal.aborted) return;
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

      // 2. Consultas abiertas en paralelo: Red/Cuerpos de agua (Overpass OSM) + Caudal modelado (GloFAS)
      const networkPromise = fetchLocalHydroNetwork(coords, radiusKm, ac.signal)
        .then((networkData) => {
          if (ac.signal.aborted) return;
          setState((prev) => ({
            ...prev,
            networkStatus: 'success',
            networkData,
            networkError: null,
          }));
        })
        .catch((err) => {
          if (ac.signal.aborted) return;
          setState((prev) => ({
            ...prev,
            networkStatus: 'error',
            networkError:
              err instanceof Error
                ? err.message
                : 'No se pudo consultar la red hidrográfica local en Overpass API.',
          }));
        });

      const dischargePromise = fetchGlofasRiverDischarge(coords, ac.signal)
        .then((dischargeData) => {
          if (ac.signal.aborted) return;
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
    void runHydrologyQuery(coordinates, state.searchRadiusKm, false);
  }, [isActiveModule, coordinates.lat, coordinates.lng, state.searchRadiusKm, runHydrologyQuery]);

  // Limpiar peticiones al desmontar
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const setSearchRadiusKm = useCallback((radiusKm: number) => {
    setState((prev) => ({ ...prev, searchRadiusKm: radiusKm }));
  }, []);

  const refreshAnalysis = useCallback(() => {
    void runHydrologyQuery(coordinates, state.searchRadiusKm, true);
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
    (bounds: { north: number; south: number; east: number; west: number }, reason: 'manual-fit' | 'vector-import' = 'manual-fit') => {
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
    setSearchRadiusKm,
    refreshAnalysis,
    toggleWmsLayer,
    updateOverlayConfig,
    handleFitToBasin,
    handleImportHydroVector,
    handleClearImportedLayer,
  };
}
