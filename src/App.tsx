import React, { Suspense, lazy, useState, useEffect, useCallback, useRef } from 'react';
import { Header } from './components/Header';
import { WelcomeScreen } from './components/WelcomeScreen';
import { SearchBar } from './components/SearchBar';
import { MapSection } from './components/MapSection';
import { ModuleNavBar } from './components/ModuleNavBar';
import { TerritorialModule } from './components/modules/TerritorialModule';
import { AoiModule } from './components/modules/AoiModule';
import { useAoiState } from './hooks/useAoiState';
import {
  aoiToSurfaceGeometrySelection,
  aoiToWorldClimZonalPolygon,
} from './utils/aoi/aoiGeodesy';
import { useReliefAnalysis } from './hooks/useReliefAnalysis';
import { useHydrologyAnalysis } from './hooks/useHydrologyAnalysis';
import { useWorldClimAnalysis } from './hooks/useWorldClimAnalysis';
import { formatWorldClimValue } from './data/worldclimVariables';
import { Coordinates, LocationReport, NearbyLocality, OpenBasemapId, TerrestrialRoute } from './types';

const ClimateModule = lazy(() =>
  import('./components/modules/ClimateModule').then((m) => ({ default: m.ClimateModule }))
);
const ReliefModule = lazy(() =>
  import('./components/modules/ReliefModule').then((m) => ({ default: m.ReliefModule }))
);
const HydrologyModule = lazy(() =>
  import('./components/modules/HydrologyModule').then((m) => ({ default: m.HydrologyModule }))
);
const WorldClimModule = lazy(() =>
  import('./components/modules/WorldClimModule').then((m) => ({ default: m.WorldClimModule }))
);
import { DEFAULT_BASEMAP_ID, getBasemapDefinition } from './config/basemaps';
import { APP_MODULES, AppModuleId } from './config/modules';
import { ModuleControlsContext } from './components/ModuleControls';
import type { MapViewportSnapshot } from './utils/exportMapPng';
import { getFullDMS, toUTM } from './utils/geo';
import { getClimateData, getElevation, getNearbyLocalities } from './utils/climateAndElevation';
import { calculateTerrestrialRoute } from './utils/routing';
import { VisitCounterBadge } from './components/VisitCounterBadge';
import { AlertTriangle, Loader2, PanelLeftClose, PanelRightClose, Maximize2, Minimize2 } from 'lucide-react';
import {
  GeographicLabelsConfig,
  clampLabelsConfig,
  createDefaultGeographicLabelsConfig,
} from './types/labels';

// Punto de inicio representativo (Zócalo de Ciudad de México)
const INITIAL_COORDS: Coordinates = {
  lat: 19.432608,
  lng: -99.133209,
};

function createBaseReport(coords: Coordinates, customName?: string): LocationReport {
  return {
    coordinates: coords,
    address: 'Consultando ubicación...',
    country: 'Consultando...',
    administrativeArea: 'Zona geográfica',
    localityName: customName || 'Punto Territorial',
    dms: getFullDMS(coords.lat, coords.lng),
    utm: toUTM(coords.lat, coords.lng),
    elevation: {
      elevationMeters: null,
      resolutionMeters: null,
      source: 'open-meteo',
      status: 'loading',
    },
    climate: {
      annualMeanTemp: 0,
      annualMaxTemp: 0,
      annualMinTemp: 0,
      annualPrecipitation: 0,
      avgHumidity: null,
      climateType: 'Consultando normales climatológicas...',
      description: '',
      monthly: [],
      stationNote: '',
      status: 'loading',
    },
    nearbyLocalities: [],
    terrestrialRoute: null,
    timestamp: new Date().toLocaleString('es-ES', {
      dateStyle: 'long',
      timeStyle: 'medium',
    }),
  };
}

async function reverseGeocodeSafe(
  coords: Coordinates,
  customName?: string
): Promise<{
  localityName: string;
  address: string;
  administrativeArea: string;
  country: string;
}> {
  let localityName = customName || '';
  let address = '';
  let administrativeArea = '';
  let country = '';

  // 1. Geocodificación inversa abierta de alta disponibilidad: ArcGIS World Geocoder (timeout 4s)
  if (!localityName || !country) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const res = await fetch(
        `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/reverseGeocode?f=json&location=${coords.lng.toFixed(6)},${coords.lat.toFixed(6)}&langCode=es`,
        { signal: controller.signal }
      );
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        const addr = data?.address;
        if (addr) {
          if (!localityName) {
            localityName = addr.City || addr.Neighborhood || addr.Subregion || addr.PlaceName || '';
          }
          if (!address) {
            address = addr.LongLabel || addr.Match_addr || '';
          }
          if (!administrativeArea) {
            administrativeArea = addr.Region || addr.Subregion || '';
          }
          if (!country) {
            country = addr.CntryName || addr.CountryCode || '';
          }
        }
      }
    } catch {
      clearTimeout(timer);
    }
  }

  // 2. Respaldo abierto Nominatim / OpenStreetMap (con timeout estricto de 3.5s)
  if (!localityName || !country) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?lat=${coords.lat}&lon=${coords.lng}&format=json`,
        {
          headers: { 'Accept-Language': 'es' },
          signal: controller.signal,
        }
      );
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        if (!localityName) {
          localityName =
            data.address?.city ||
            data.address?.town ||
            data.address?.village ||
            data.address?.municipality ||
            data.address?.county ||
            data.name ||
            'Punto Territorial';
        }
        if (!address) address = data.display_name || '';
        if (!administrativeArea) administrativeArea = data.address?.state || '';
        if (!country) country = data.address?.country || '';
      }
    } catch {
      clearTimeout(timer);
    }
  }

  return {
    localityName: localityName || 'Localidad de interés',
    address: address || 'Sin dirección urbana asignada',
    administrativeArea: administrativeArea || 'Zona geográfica',
    country: country || 'Internacional',
  };
}

export default function App() {
  const [coordinates, setCoordinates] = useState<Coordinates>(INITIAL_COORDS);
  const [report, setReport] = useState<LocationReport | null>(() =>
    createBaseReport(INITIAL_COORDS, 'Ciudad de México')
  );
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isLocating, setIsLocating] = useState<boolean>(false);
  const [selectedLocality, setSelectedLocality] = useState<NearbyLocality | null>(null);
  const [terrestrialRoute, setTerrestrialRoute] = useState<TerrestrialRoute | null>(null);
  const [isLoadingRoute, setIsLoadingRoute] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [visitCount, setVisitCount] = useState<number | null>(null);
  const [activeBasemap, setActiveBasemap] = useState<OpenBasemapId>(DEFAULT_BASEMAP_ID);
  const [labelsConfig, setLabelsConfig] = useState<GeographicLabelsConfig>(() =>
    createDefaultGeographicLabelsConfig(false)
  );
  const [labelsNotice, setLabelsNotice] = useState<string | null>(null);
  const [showWelcome, setShowWelcome] = useState<boolean>(true);
  const [hasEnteredWorkspace, setHasEnteredWorkspace] = useState<boolean>(false);
  const [activeModule, setActiveModule] = useState<AppModuleId>('aoi');
  const [controlsOpen, setControlsOpen] = useState(true);
  const [resultsOpen, setResultsOpen] = useState(true);
  const [resultsExpanded, setResultsExpanded] = useState(false);
  const [controlsHost, setControlsHost] = useState<HTMLDivElement | null>(null);
  const resultsScrollRef = useRef<HTMLDivElement>(null);
  const controlsScrollRef = useRef<HTMLDivElement>(null);

  const handleEnterWorkspace = useCallback(() => {
    setHasEnteredWorkspace(true);
    setShowWelcome(false);
    // Ajustar dimensiones del mapa 2D/3D tras ocultar la portada sin recargar la página
    window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event('resize'));
    });
    window.setTimeout(() => {
      window.dispatchEvent(new Event('resize'));
    }, 180);
    window.setTimeout(() => {
      window.dispatchEvent(new Event('resize'));
    }, 520);
  }, []);

  const handleOpenWelcome = useCallback(() => {
    setShowWelcome(true);
  }, []);
  const activeModuleDefinition = APP_MODULES.find(module => module.id === activeModule)!;
  useEffect(() => {
    if (resultsScrollRef.current) resultsScrollRef.current.scrollTop = 0;
    if (controlsScrollRef.current) controlsScrollRef.current.scrollTop = 0;
  }, [activeModule]);
  const [pdfExportError, setPdfExportError] = useState<{
    message: string;
    alternatives: OpenBasemapId[];
  } | null>(null);
  const [isRetryingPdf, setIsRetryingPdf] = useState(false);
  const viewportRef = useRef<MapViewportSnapshot>({
    center: INITIAL_COORDS,
    zoom: 11,
    bounds: {
      north: INITIAL_COORDS.lat + 0.12,
      south: INITIAL_COORDS.lat - 0.12,
      east: INITIAL_COORDS.lng + 0.18,
      west: INITIAL_COORDS.lng - 0.18,
    },
  });
  const [mapViewport, setMapViewport] = useState<MapViewportSnapshot>(viewportRef.current);
  const analysisRequestIdRef = useRef<number>(0);

  // Realiza el análisis integral de una coordenada geográfica de forma progresiva y con timeouts
  const performGeographicAnalysis = useCallback(
    async (coords: Coordinates, customName?: string) => {
      const requestId = ++analysisRequestIdRef.current;

      setIsLoading(true);
      setErrorMessage(null);
      setSelectedLocality(null);
      setTerrestrialRoute(null);

      // Mostrar inmediatamente las coordenadas exactas (DD, DMS, UTM) sin bloquear la herramienta
      const baseReport = createBaseReport(coords, customName);
      setReport(baseReport);

      try {
        // 1. Ejecutar en paralelo geocodificación inversa, altitud y localidades cercanas
        const [geoInfo, elevation, nearbyLocalities] = await Promise.all([
          reverseGeocodeSafe(coords, customName),
          getElevation(coords.lat, coords.lng),
          getNearbyLocalities(coords.lat, coords.lng, customName),
        ]);

        if (analysisRequestIdRef.current !== requestId) return;

        // Actualizar de inmediato toponimia, altitud y localidades mientras se resuelve el clima
        setReport((prev) =>
          prev
            ? {
                ...prev,
                address: geoInfo.address,
                country: geoInfo.country,
                administrativeArea: geoInfo.administrativeArea,
                localityName: geoInfo.localityName,
                elevation,
                nearbyLocalities,
              }
            : null
        );

        // 2. Consultar datos climáticos y comparación con estación de referencia usando altitud y país
        const climate = await getClimateData(
          coords.lat,
          coords.lng,
          elevation.elevationMeters,
          geoInfo.localityName || geoInfo.address,
          geoInfo.country
        );

        if (analysisRequestIdRef.current !== requestId) return;

        setReport((prev) =>
          prev
            ? {
                ...prev,
                climate,
                timestamp: new Date().toLocaleString('es-ES', {
                  dateStyle: 'long',
                  timeStyle: 'medium',
                }),
              }
            : null
        );
      } catch (err) {
        console.error('Error durante el análisis:', err);
        if (analysisRequestIdRef.current === requestId) {
          setErrorMessage('Ocurrió un inconveniente al recopilar algunos datos del sitio.');
        }
      } finally {
        if (analysisRequestIdRef.current === requestId) {
          setIsLoading(false);
        }
      }
    },
    []
  );

  // Ejecución inicial al montar el componente
  useEffect(() => {
    void performGeographicAnalysis(INITIAL_COORDS, 'Ciudad de México');
  }, [performGeographicAnalysis]);

  // Carga diferida y no bloqueante del marcador global de visitas en Firestore
  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;

    const timer = window.setTimeout(() => {
      import('./utils/visitCounter')
        .then(({ registerAndSubscribeVisits }) => {
          if (!active) return;
          unsubscribe = registerAndSubscribeVisits((count) => {
            if (active) setVisitCount(count);
          });
        })
        .catch((err) => {
          console.warn('No fue posible inicializar el contador de visitas:', err);
        });
    }, 1200);

    return () => {
      active = false;
      window.clearTimeout(timer);
      if (unsubscribe) unsubscribe();
    };
  }, []);

  // Manejador de cambio de coordenadas desde el mapa (memoizado para evitar re-centrados innecesarios)
  const handleCoordinatesChange = useCallback(
    (coords: Coordinates) => {
      setCoordinates(coords);
      void performGeographicAnalysis(coords);
    },
    [performGeographicAnalysis]
  );

  const aoiState = useAoiState();

  const relief = useReliefAnalysis(
    coordinates,
    activeModule === 'relief',
    mapViewport,
    handleCoordinatesChange
  );

  const hydrology = useHydrologyAnalysis(coordinates, activeModule === 'hydrology');

  const worldclim = useWorldClimAnalysis(
    coordinates,
    activeModule === 'worldclim',
    mapViewport,
    report?.localityName || 'Sitio de estudio'
  );

  const handleAnalyzeAoiInRelief = useCallback(() => {
    if (!aoiState.aoi) return;
    const selection = aoiToSurfaceGeometrySelection(aoiState.aoi);
    setActiveModule('relief');
    void relief.executeSurfaceAnalysis(selection);
  }, [aoiState.aoi, relief]);

  const handleAnalyzeAoiInWorldClim = useCallback(() => {
    if (!aoiState.aoi) return;
    const polygon = aoiToWorldClimZonalPolygon(aoiState.aoi);
    setActiveModule('worldclim');
    void worldclim.runZonalForPolygon(polygon);
  }, [aoiState.aoi, worldclim]);

  const handleOpenAoiInHydrology = useCallback(() => {
    if (!aoiState.aoi) return;
    setCoordinates(aoiState.aoi.centroid);
    void performGeographicAnalysis(aoiState.aoi.centroid, aoiState.aoi.name);
    setActiveModule('hydrology');
  }, [aoiState.aoi, performGeographicAnalysis]);

  const handleUseAoiCentroid = useCallback(
    (coords: Coordinates, label?: string) => {
      setCoordinates(coords);
      void performGeographicAnalysis(coords, label);
    },
    [performGeographicAnalysis]
  );

  // Manejador de cálculo de ruta terrestre para una localidad específica
  const handleCalculateRoute = async (locality: NearbyLocality) => {
    setIsLoadingRoute(true);
    setSelectedLocality(locality);

    // Feedback inmediato en estado de carga
    setTerrestrialRoute({
      status: 'loading',
      destinationId: locality.id,
      destinationName: locality.name,
      destinationCoords: { lat: locality.lat, lng: locality.lng },
      distanceKm: 0,
      durationText: 'Calculando...',
      durationMinutes: 0,
      sinuosityFactor: 1,
      summaryRoads: 'Consultando red vial...',
      path: [],
    });

    try {
      const result = await calculateTerrestrialRoute(
        coordinates,
        { lat: locality.lat, lng: locality.lng },
        locality.id,
        locality.name
      );

      setTerrestrialRoute(result);

      // Actualizar el reporte activo para que las exportaciones a PDF y CSV incluyan la ruta
      setReport((prev) => (prev ? { ...prev, terrestrialRoute: result } : null));
    } catch (err) {
      console.error('Error al calcular ruta terrestre:', err);
      const errorRoute: TerrestrialRoute = {
        status: 'error',
        destinationId: locality.id,
        destinationName: locality.name,
        destinationCoords: { lat: locality.lat, lng: locality.lng },
        distanceKm: 0,
        durationText: 'Error',
        durationMinutes: 0,
        sinuosityFactor: 1,
        summaryRoads: 'No disponible',
        path: [],
        errorMessage: 'Error en la conexión con los servidores de enrutamiento vial.',
      };
      setTerrestrialRoute(errorRoute);
      setReport((prev) => (prev ? { ...prev, terrestrialRoute: errorRoute } : null));
    } finally {
      setIsLoadingRoute(false);
    }
  };

  const handleClearRoute = () => {
    setTerrestrialRoute(null);
    setReport((prev) => (prev ? { ...prev, terrestrialRoute: null } : null));
  };

  // Manejador de selección de ubicación desde la barra de búsqueda (cuando se selecciona de las coincidencias)
  const handleSelectLocation = (coords: Coordinates, name: string) => {
    setCoordinates(coords);
    performGeographicAnalysis(coords, name);
  };

  // Manejador de geolocalización actual del usuario
  const handleCurrentLocation = () => {
    if (!navigator.geolocation) {
      setErrorMessage('La geolocalización no está soportada por tu navegador.');
      return;
    }

    setIsLocating(true);
    setErrorMessage(null);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        setIsLocating(false);
        const newCoords: Coordinates = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
        };
        setCoordinates(newCoords);
        performGeographicAnalysis(newCoords, 'Mi Ubicación Actual');
      },
      (error) => {
        setIsLocating(false);
        let msg = 'No fue posible acceder a tu ubicación.';
        if (error.code === error.PERMISSION_DENIED) {
          msg = 'Permiso de ubicación denegado por el usuario o navegador.';
        } else if (error.code === error.POSITION_UNAVAILABLE) {
          msg = 'Información de ubicación no disponible.';
        } else if (error.code === error.TIMEOUT) {
          msg = 'Tiempo de espera agotado al consultar GPS.';
        }
        setErrorMessage(msg);
      },
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 0,
      }
    );
  };

  const handleSelectPreset = (coords: Coordinates, name: string) => {
    setCoordinates(coords);
    performGeographicAnalysis(coords, name);
  };

  const getMapViewport = useCallback(() => viewportRef.current, []);

  const handleToggleLabelsOverlay = useCallback((next: boolean) => {
    if (next) setLabelsNotice(null);
    setLabelsConfig((prev) => ({ ...prev, enabled: next }));
  }, []);

  const handleUpdateLabelsConfig = useCallback(
    (updater: (prev: GeographicLabelsConfig) => GeographicLabelsConfig) => {
      setLabelsNotice(null);
      setLabelsConfig((prev) => clampLabelsConfig(updater(prev)));
    },
    []
  );

  const handleResetLabelsConfig = useCallback(() => {
    setLabelsNotice(null);
    setLabelsConfig((prev) => createDefaultGeographicLabelsConfig(prev.enabled));
  }, []);

  const handleLabelsError = useCallback((message: string) => {
    setLabelsConfig((prev) => ({ ...prev, enabled: false }));
    setLabelsNotice(message);
  }, []);

  const handleRetryPdfWithAlternative = async (altBasemap: OpenBasemapId | null) => {
    if (!report || isRetryingPdf) return;
    setIsRetryingPdf(true);
    try {
      const { exportToPDF } = await import('./utils/exportReport');
      if (altBasemap) {
        const res = await exportToPDF(report, {
          viewport: viewportRef.current,
          mapType: altBasemap,
          selectedLocality,
          labelsConfig,
          aoi: aoiState.aoi,
          aoiStyle: aoiState.style,
        });
        if (res?.labelsWarning) {
          setLabelsNotice(res.labelsWarning);
        }
      } else {
        await exportToPDF(report);
      }
      setPdfExportError(null);
    } catch (err) {
      console.error('Error al reintentar exportación PDF:', err);
      setErrorMessage('No fue posible generar el PDF con la capa alternativa. Intenta exportar con OSM o generar el PDF sin mapa.');
    } finally {
      setIsRetryingPdf(false);
    }
  };

  return (
    <>
      <WelcomeScreen
        isOpen={showWelcome}
        onEnter={handleEnterWorkspace}
        hasEnteredBefore={hasEnteredWorkspace}
      />
      <div
        className="geo-workspace bg-slate-100 text-slate-900 flex flex-col font-sans"
        aria-hidden={showWelcome}
      >
        <Header
          report={report}
          isLoading={isLoading}
          visitCount={visitCount}
          activeBasemap={activeBasemap}
          getMapViewport={getMapViewport}
          selectedLocality={selectedLocality}
          labelsConfig={labelsConfig}
          onLabelsWarning={setLabelsNotice}
          onPdfExportError={setPdfExportError}
          onOpenWelcome={handleOpenWelcome}
          activeAoi={aoiState.aoi}
          aoiStyle={aoiState.style}
          controlsOpen={controlsOpen}
          resultsOpen={resultsOpen}
          onToggleControls={() => setControlsOpen(v => !v)}
          onToggleResults={() => setResultsOpen(v => !v)}
        />

      <main className="geo-main flex-1 min-h-0 flex flex-col">
        {/* Aviso de compatibilidad en exportación PDF con alternativas compatibles */}
        {pdfExportError && (
          <div className="mb-4 p-3 bg-amber-50 border border-amber-300 rounded-xl text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-start space-x-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>{pdfExportError.message}</span>
            </div>
            <div className="flex items-center flex-wrap gap-1.5 shrink-0">
              {pdfExportError.alternatives.map((altId) => {
                const def = getBasemapDefinition(altId);
                return (
                  <button
                    key={altId}
                    type="button"
                    disabled={isRetryingPdf}
                    onClick={() => void handleRetryPdfWithAlternative(altId)}
                    className="px-2.5 py-1 rounded-md bg-white border border-amber-300 hover:bg-amber-100 text-amber-900 font-semibold text-[11px] transition"
                  >
                    PDF con {def.label}
                  </button>
                );
              })}
              <button
                type="button"
                disabled={isRetryingPdf}
                onClick={() => void handleRetryPdfWithAlternative(null)}
                className="px-2.5 py-1 rounded-md bg-amber-100 hover:bg-amber-200 text-amber-900 font-medium text-[11px] transition"
              >
                PDF sin mapa
              </button>
              <button
                type="button"
                onClick={() => setPdfExportError(null)}
                className="text-amber-700 hover:text-amber-950 font-bold px-1.5"
                aria-label="Cerrar aviso"
              >
                ×
              </button>
            </div>
          </div>
        )}

        {/* Notificación de Error si ocurre */}
        {errorMessage && (
          <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 flex items-center justify-between">
            <div className="flex items-center space-x-2">
              <AlertTriangle className="w-4 h-4 text-red-500 shrink-0" />
              <span>{errorMessage}</span>
            </div>
            <button
              onClick={() => setErrorMessage(null)}
              className="text-red-500 hover:text-red-800 font-bold px-1"
            >
              ×
            </button>
          </div>
        )}

        <div className="geo-layout">
          <aside id="geo-controls-panel" className="geo-sidebar geo-controls" hidden={!controlsOpen} aria-label="Controles y módulos">
            <div className="geo-panel-heading">
              <h2>Controles y módulos</h2>
              <button type="button" className="geo-icon-button" onClick={() => setControlsOpen(false)} title="Ocultar controles" aria-label="Ocultar controles">
                <PanelLeftClose size={17} />
              </button>
            </div>
            <div className="geo-panel-scroll" ref={controlsScrollRef}>
        {/* Barra de navegación modular extensible (Territorial, Climatología, Relieve, Hidrología y WorldClim 2.1) */}
        <ModuleNavBar
          activeModule={activeModule}
          onSelectModule={setActiveModule}
          report={report}
          isLoading={isLoading}
          aoiBadge={
            aoiState.aoi
              ? `${aoiState.aoi.areaKm2.toLocaleString('es-MX', {
                  maximumFractionDigits: aoiState.aoi.areaKm2 < 10 ? 2 : 1,
                })} km²`
              : null
          }
          hydrologyBadge={
            hydrology.state.basinMatch
              ? hydrology.state.basinMatch.region.code
              : null
          }
          worldclimBadge={
            worldclim.pointResult?.status === 'ok'
              ? `BIO1 ${formatWorldClimValue('BIO1', worldclim.pointResult.readings.BIO1.value)}°C`
              : null
          }
        />

        {/* Barra de Búsqueda y Ubicación Actual */}
        <SearchBar
          onSelectLocation={handleSelectLocation}
          onCurrentLocation={handleCurrentLocation}
          isLocating={isLocating}
          onSelectPreset={handleSelectPreset}
          onError={(msg) => setErrorMessage(msg)}
        />


              <div ref={setControlsHost} className="space-y-3" />
            </div>
          </aside>
          <section className="geo-map-column" aria-label="Mapa interactivo">
        {/* Mapa Interactivo con Cartografía Abierta y Capas de Relieve 2D/3D */}
        <MapSection
          center={coordinates}
          onCoordinatesChange={handleCoordinatesChange}
          selectedLocality={selectedLocality}
          terrestrialRoute={terrestrialRoute}
          report={report}
          mapType={activeBasemap}
          onMapTypeChange={setActiveBasemap}
          labelsConfig={labelsConfig}
          onToggleLabelsOverlay={handleToggleLabelsOverlay}
          onChangeLabelsConfig={handleUpdateLabelsConfig}
          onResetLabelsConfig={handleResetLabelsConfig}
          labelsNotice={labelsNotice}
          onDismissLabelsNotice={() => setLabelsNotice(null)}
          onLabelsError={handleLabelsError}
          viewportRef={viewportRef}
          onViewportChange={setMapViewport}
          reliefProps={{
            isReliefModuleActive: activeModule === 'relief',
            sourceType: relief.sourceType,
            localDem: relief.localDem,
            layerConfig: relief.layerConfig,
            viewMode: relief.viewMode,
            onViewModeChange: relief.setViewMode,
            terrain3DConfig: relief.terrain3DConfig,
            onTerrain3DConfigChange: relief.handleTerrain3DConfigChange,
            activeTool: relief.activeTool,
            surfaceSelection: relief.surfaceSelection,
            profileVertices: relief.profileVertices,
            draftVertices: relief.draftVertices,
            profileHoverCoord: relief.profileHoverCoord,
            fitBoundsTarget: relief.fitBoundsTarget,
            demCenterStatus: relief.demCenterStatus,
            thematicLayerStatus: relief.thematicLayerStatus,
            onFitBoundsCompleted: relief.handleFitBoundsCompleted,
            onFitBoundsError: relief.handleFitBoundsError,
            onThematicStatusChange: relief.handleThematicStatusChange,
            onReliefMapClick: relief.handleReliefMapClick,
            onReliefMapDoubleClick: relief.handleFinishDrawing,
            onFinishDrawing: relief.handleFinishDrawing,
            onUndoDraftVertex: relief.handleUndoDraftVertex,
            onCancelDrawing: relief.handleCancelDrawing,
          }}
          hydrologyProps={{
            isHydrologyModuleActive: activeModule === 'hydrology',
            basinMatch: hydrology.state.basinMatch,
            networkData: hydrology.state.networkData,
            dischargeData: hydrology.state.dischargeData,
            searchRadiusKm: hydrology.state.searchRadiusKm,
            overlayConfig: hydrology.state.overlayConfig,
            userVectorLayers: hydrology.state.userVectorLayers,
            userVectorLayerVisibility: hydrology.state.userVectorLayerVisibility,
            importedLayer: hydrology.state.importedLayer,
            fitBoundsTarget: hydrology.fitBoundsRequest,
          }}
          worldclimProps={{
            isWorldClimModuleActive: activeModule === 'worldclim',
            overlayConfig: worldclim.overlayConfig,
            renderedLayer: worldclim.renderedLayer,
            isRenderingLayer: worldclim.isRenderingLayer,
            pointResult: worldclim.pointResult,
            isDrawingPolygon: worldclim.isDrawingPolygon,
            draftVertices: worldclim.draftVertices,
            activePolygon: worldclim.activePolygon,
            batchResult: worldclim.batchResult,
            fitBoundsTarget: worldclim.fitBoundsRequest,
            onMapDrawClick: worldclim.handleMapDrawClick,
            onMapDrawDoubleClick: worldclim.handleFinishDrawing,
            onFinishDrawing: worldclim.handleFinishDrawing,
            onUndoDraftVertex: worldclim.handleUndoDraftVertex,
            onCancelDrawing: worldclim.handleCancelDrawing,
          }}
          aoiProps={{
            aoi: aoiState.aoi,
            style: aoiState.style,
            drawDraft: aoiState.drawDraft,
            isPickingSiteOnMap: aoiState.isPickingSiteOnMap,
            siteDraftCenter: aoiState.siteDraftCenter,
            fitBoundsRequest: aoiState.fitBoundsRequest,
            onMapClickForAoi: aoiState.handleMapClickForAoi,
            onFinishDraw: aoiState.finishDraw,
            onUndoDrawVertex: aoiState.undoDrawVertex,
            onCancelDraw: aoiState.cancelDraw,
            onMoveEditVertex: aoiState.moveEditVertex,
            onDeleteEditVertex: aoiState.deleteEditVertex,
          }}
        />

          </section>
          <aside id="geo-results-panel" className={`geo-sidebar geo-results ${resultsExpanded ? 'geo-results-expanded' : ''}`} hidden={!resultsOpen} aria-label="Panel de resultados">
            <div className="geo-panel-heading">
              <div className="min-w-0">
                <h2>Panel de resultados</h2>
                <p className="text-[11px] font-normal text-slate-500 break-words">{activeModuleDefinition.label}</p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button type="button" className="geo-icon-button" onClick={() => setResultsExpanded(v => !v)} title={resultsExpanded ? 'Reducir panel' : 'Ampliar panel'} aria-label={resultsExpanded ? 'Reducir panel de resultados' : 'Ampliar panel de resultados'} aria-pressed={resultsExpanded}>
                  {resultsExpanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                </button>
                <button type="button" className="geo-icon-button" onClick={() => setResultsOpen(false)} title="Ocultar resultados" aria-label="Ocultar resultados">
                  <PanelRightClose size={17} />
                </button>
              </div>
            </div>
            <div className="geo-panel-scroll" ref={resultsScrollRef}>
              <ModuleControlsContext.Provider value={controlsHost}>
        {/* Estado de Carga Global */}
        {isLoading &&
          activeModule !== 'aoi' &&
          activeModule !== 'relief' &&
          activeModule !== 'hydrology' &&
          activeModule !== 'worldclim' && (
          <div className="mb-4 flex items-center justify-center space-x-2 p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs font-medium animate-pulse">
            <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
            <span>Calculando coordenadas UTM, altitud msnm, clima según Enriqueta García y rumbos...</span>
          </div>
        )}

        {/* Módulo 1: Área de estudio (AOI) centralizada */}
        {activeModule === 'aoi' && (
          <AoiModule
            aoiState={aoiState}
            currentCoordinates={coordinates}
            onMovePointToCentroid={(coords) => handleUseAoiCentroid(coords)}
            onLaunchReliefAnalysis={handleAnalyzeAoiInRelief}
            onLaunchWorldClimZonal={handleAnalyzeAoiInWorldClim}
            onLaunchHydrologyView={handleOpenAoiInHydrology}
            onOpenTerritorialAtCentroid={() => {
              if (aoiState.aoi) {
                handleUseAoiCentroid(aoiState.aoi.centroid, `Centroide: ${aoiState.aoi.name}`);
              }
              setActiveModule('territorial');
            }}
            onOpenClimateAtCentroid={() => {
              if (aoiState.aoi) {
                handleUseAoiCentroid(aoiState.aoi.centroid, `Centroide: ${aoiState.aoi.name}`);
              }
              setActiveModule('climate');
            }}
          />
        )}

        {/* Renderizado del módulo temático seleccionado */}
        {report && activeModule === 'territorial' && (
          <TerritorialModule
            report={report}
            selectedLocality={selectedLocality}
            onSelectLocality={(loc) => setSelectedLocality(loc)}
            terrestrialRoute={terrestrialRoute}
            onCalculateRoute={handleCalculateRoute}
            onClearRoute={handleClearRoute}
            isLoadingRoute={isLoadingRoute}
            isLoading={isLoading}
            onOpenModule={setActiveModule}
            activeAoi={aoiState.aoi}
            onUseAoiCentroid={handleUseAoiCentroid}
          />
        )}

        <Suspense
          fallback={
            <div className="mb-4 flex items-center justify-center space-x-2 p-6 bg-white border border-slate-200 rounded-xl text-slate-600 text-xs font-medium shadow-xs">
              <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
              <span>Cargando módulo temático...</span>
            </div>
          }
        >
        {report && activeModule === 'climate' && (
          <ClimateModule
            report={report}
            onOpenModule={setActiveModule}
            activeBasemap={activeBasemap}
            getMapViewport={getMapViewport}
            selectedLocality={selectedLocality}
            labelsConfig={labelsConfig}
            onLabelsWarning={setLabelsNotice}
            activeAoi={aoiState.aoi}
            aoiStyle={aoiState.style}
            onUseAoiCentroid={handleUseAoiCentroid}
          />
        )}

        {activeModule === 'relief' && (
          <ReliefModule
            coordinates={coordinates}
            viewport={mapViewport}
            mapType={activeBasemap}
            labelsConfig={labelsConfig}
            onToggleLabelsOverlay={handleToggleLabelsOverlay}
            onLabelsWarning={setLabelsNotice}
            sourceType={relief.sourceType}
            onSourceTypeChange={relief.setSourceType}
            sourceMetadata={relief.sourceMetadata}
            localDem={relief.localDem}
            isLoadingGeoTiff={relief.isLoadingGeoTiff}
            geoTiffProgress={relief.geoTiffProgress}
            geoTiffError={relief.geoTiffError}
            demCenterStatus={relief.demCenterStatus}
            thematicLayerStatus={relief.thematicLayerStatus}
            onUploadGeoTiff={relief.handleUploadGeoTiff}
            onLoadCogUrl={relief.handleLoadCogUrl}
            onFitToLocalDem={relief.handleFitToLocalDem}
            layerConfig={relief.layerConfig}
            onLayerConfigChange={relief.handleLayerConfigChange}
            onSelectLayer={relief.handleSelectLayer}
            analysisZoom={relief.analysisZoom}
            onAnalysisZoomChange={relief.setAnalysisZoom}
            profileMode={relief.profileMode}
            onProfileModeChange={relief.setProfileMode}
            profileIntervalM={relief.profileIntervalM}
            onProfileIntervalMChange={relief.setProfileIntervalM}
            viewMode={relief.viewMode}
            onViewModeChange={relief.setViewMode}
            terrain3DConfig={relief.terrain3DConfig}
            onTerrain3DConfigChange={relief.handleTerrain3DConfigChange}
            activeTool={relief.activeTool}
            onActiveToolChange={relief.handleActiveToolChange}
            circleRadiusM={relief.circleRadiusM}
            onCircleRadiusChange={relief.setCircleRadiusM}
            onApplyCircleAtCenter={relief.handleApplyCircleAtCenter}
            onImportVectorFile={relief.handleImportVectorFile}
            vectorImportError={relief.vectorImportError}
            pointResult={relief.pointResult}
            onRefreshPoint={() => void relief.refreshPointQuery()}
            surfaceSelection={relief.surfaceSelection}
            surfaceResult={relief.surfaceResult}
            isAnalyzingSurface={relief.isAnalyzingSurface}
            surfaceProgress={relief.surfaceProgress}
            onRerunSurface={relief.rerunSurfaceAnalysis}
            onCancelSurface={relief.cancelSurfaceAnalysis}
            onClearSurface={relief.clearSurfaceAnalysis}
            profileVertices={relief.profileVertices}
            profileResult={relief.profileResult}
            isComputingProfile={relief.isComputingProfile}
            profileProgress={relief.profileProgress}
            onRerunProfile={relief.rerunProfileAnalysis}
            onCancelProfile={relief.cancelProfileAnalysis}
            onClearProfile={relief.clearProfileAnalysis}
            onHoverProfileSample={relief.handleHoverProfileSample}
            activeAoi={aoiState.aoi}
            aoiStyle={aoiState.style}
            onAnalyzeActiveAoi={handleAnalyzeAoiInRelief}
          />
        )}

        {activeModule === 'hydrology' && (
          <HydrologyModule
            coordinates={coordinates}
            report={report}
            state={hydrology.state}
            activeBasemap={activeBasemap}
            getMapViewport={getMapViewport}
            labelsConfig={labelsConfig}
            activeAoi={aoiState.aoi}
            aoiStyle={aoiState.style}
            onReferenceYearChange={hydrology.setReferenceYear}
            onRefresh={hydrology.refreshAnalysis}
            onToggleWmsLayer={hydrology.toggleWmsLayer}
            onUpdateOverlayConfig={hydrology.updateOverlayConfig}
            onFitToBasin={hydrology.handleFitToBasin}
            onSelectCoordinates={handleSelectLocation}
            onImportUserVectorLayer={hydrology.handleImportUserVectorLayer}
            onToggleUserLayerVisibility={hydrology.handleToggleUserLayerVisibility}
            onFitToUserLayer={hydrology.handleFitToUserLayer}
            onClearUserVectorLayer={hydrology.handleClearUserVectorLayer}
            onClearAllUserVectorLayers={hydrology.handleClearAllUserVectorLayers}
          />
        )}

        {activeModule === 'worldclim' && (
          <WorldClimModule
            coordinates={coordinates}
            report={report}
            activeBasemap={activeBasemap}
            getMapViewport={getMapViewport}
            conaguaBasinMatch={hydrology.state.basinMatch}
            tileIndex={worldclim.tileIndex}
            indexError={worldclim.indexError}
            sourceMode={worldclim.sourceMode}
            customSource={worldclim.customSource}
            customSourceError={worldclim.customSourceError}
            isLoadingCustomSource={worldclim.isLoadingCustomSource}
            pointResult={worldclim.pointResult}
            isLoadingPoint={worldclim.isLoadingPoint}
            sessionPoints={worldclim.sessionPoints}
            overlayConfig={worldclim.overlayConfig}
            renderedLayer={worldclim.renderedLayer}
            isRenderingLayer={worldclim.isRenderingLayer}
            layerRenderError={worldclim.layerRenderError}
            isDrawingPolygon={worldclim.isDrawingPolygon}
            draftVertices={worldclim.draftVertices}
            activePolygon={worldclim.activePolygon}
            uploadedFeatureOptions={worldclim.uploadedFeatureOptions}
            uploadedFileName={worldclim.uploadedFileName}
            zonalResult={worldclim.zonalResult}
            isComputingZonal={worldclim.isComputingZonal}
            zonalProgress={worldclim.zonalProgress}
            zonalError={worldclim.zonalError}
            csvPreview={worldclim.csvPreview}
            batchResult={worldclim.batchResult}
            isProcessingBatch={worldclim.isProcessingBatch}
            batchProgress={worldclim.batchProgress}
            batchError={worldclim.batchError}
            cacheStats={worldclim.cacheStats}
            onRefreshPoint={() => void worldclim.runPointQuery(coordinates, true)}
            onSelectCoordinates={handleSelectLocation}
            onSelectMapVariable={worldclim.selectMapVariable}
            onUpdateOverlayConfig={worldclim.updateOverlayConfig}
            onLoadLocalGeoTiff={worldclim.handleLoadLocalGeoTiff}
            onLoadCustomUrl={worldclim.handleLoadCustomUrl}
            onUseStaticTiles={worldclim.handleUseStaticTiles}
            onStartDrawingPolygon={worldclim.startDrawingPolygon}
            onCancelDrawingPolygon={worldclim.handleCancelDrawing}
            onUploadZonalGeoJson={worldclim.handleUploadZonalGeoJson}
            onSelectUploadedFeature={worldclim.handleSelectUploadedFeature}
            onAnalyzeConaguaBasin={worldclim.handleAnalyzeConaguaBasin}
            onCancelZonal={worldclim.handleCancelZonal}
            onClearZonal={worldclim.handleClearZonal}
            onSelectBatchFile={worldclim.handleSelectBatchFile}
            onRunCsvWithColumns={worldclim.handleRunCsvWithColumns}
            onClearBatch={worldclim.handleClearBatch}
            onClearSessionPoints={worldclim.handleClearSessionPoints}
            onFitToBounds={worldclim.requestFitToBounds}
            activeAoi={aoiState.aoi}
            onAnalyzeActiveAoi={handleAnalyzeAoiInWorldClim}
          />
        )}
        </Suspense>
              </ModuleControlsContext.Provider>
            </div>
          </aside>
        </div>
      </main>

      <footer className="geo-footer bg-slate-900 border-t border-slate-800 text-slate-400 text-xs py-1.5 px-4 text-center">
        <div className="w-full flex flex-col sm:flex-row items-center justify-between gap-1.5">
          <div className="flex flex-col sm:flex-row items-center gap-1.5 sm:gap-2">
            <span className="font-normal not-italic text-emerald-400">
              Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)
            </span>
            <span className="hidden sm:inline text-slate-600">•</span>
            <span className="text-slate-300">
              Plataforma de análisis territorial (UTM WGS84 / Enriqueta García)
            </span>
          </div>
          <div className="flex flex-col sm:flex-row items-center gap-2.5">
            <VisitCounterBadge count={visitCount} variant="footer" />
            <span className="text-slate-500 text-[11px]">
              OpenFreeMap / OpenStreetMap / OpenTopoMap / Sentinel-2 EOX • ERA5-Land &amp; NASA POWER • Datos Geoespaciales Abiertos
            </span>
          </div>
        </div>
      </footer>
      </div>
    </>
  );
}
