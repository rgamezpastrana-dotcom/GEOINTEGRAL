import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Header } from './components/Header';
import { SearchBar } from './components/SearchBar';
import { MapSection } from './components/MapSection';
import { ModuleNavBar } from './components/ModuleNavBar';
import { TerritorialModule } from './components/modules/TerritorialModule';
import { ClimateModule } from './components/modules/ClimateModule';
import { ReliefModule } from './components/modules/ReliefModule';
import { HydrologyModule } from './components/modules/HydrologyModule';
import { useReliefAnalysis } from './hooks/useReliefAnalysis';
import { useHydrologyAnalysis } from './hooks/useHydrologyAnalysis';
import { Coordinates, LocationReport, NearbyLocality, OpenBasemapId, TerrestrialRoute } from './types';
import { DEFAULT_BASEMAP_ID, getBasemapDefinition } from './config/basemaps';
import { AppModuleId } from './config/modules';
import type { MapViewportSnapshot } from './utils/exportMapPng';
import { getFullDMS, toUTM } from './utils/geo';
import { getClimateData, getElevation, getNearbyLocalities } from './utils/climateAndElevation';
import { calculateTerrestrialRoute } from './utils/routing';
import { VisitCounterBadge } from './components/VisitCounterBadge';
import { AlertTriangle, Loader2 } from 'lucide-react';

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
  const [activeModule, setActiveModule] = useState<AppModuleId>('territorial');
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

    return () => {
      active = false;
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

  const relief = useReliefAnalysis(
    coordinates,
    activeModule === 'relief',
    mapViewport,
    handleCoordinatesChange
  );

  const hydrology = useHydrologyAnalysis(coordinates, activeModule === 'hydrology');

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

  const handleRetryPdfWithAlternative = async (altBasemap: OpenBasemapId | null) => {
    if (!report || isRetryingPdf) return;
    setIsRetryingPdf(true);
    try {
      const { exportToPDF } = await import('./utils/exportReport');
      if (altBasemap) {
        await exportToPDF(report, {
          viewport: viewportRef.current,
          mapType: altBasemap,
          selectedLocality,
        });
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
    <div className="min-h-screen bg-slate-100 text-slate-900 flex flex-col font-sans">
      <Header
        report={report}
        isLoading={isLoading}
        visitCount={visitCount}
        activeBasemap={activeBasemap}
        getMapViewport={getMapViewport}
        selectedLocality={selectedLocality}
        onPdfExportError={setPdfExportError}
      />

      <main className="max-w-7xl w-full mx-auto p-4 sm:p-6 flex-1">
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

        {/* Barra de Búsqueda y Ubicación Actual */}
        <SearchBar
          onSelectLocation={handleSelectLocation}
          onCurrentLocation={handleCurrentLocation}
          isLocating={isLocating}
          onSelectPreset={handleSelectPreset}
          onError={(msg) => setErrorMessage(msg)}
        />

        {/* Mapa Interactivo con Cartografía Abierta y Capas de Relieve 2D/3D */}
        <MapSection
          center={coordinates}
          onCoordinatesChange={handleCoordinatesChange}
          selectedLocality={selectedLocality}
          terrestrialRoute={terrestrialRoute}
          report={report}
          mapType={activeBasemap}
          onMapTypeChange={setActiveBasemap}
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
        />

        {/* Barra de navegación modular extensible (Territorial, Climatología, Relieve e Hidrología) */}
        <ModuleNavBar
          activeModule={activeModule}
          onSelectModule={setActiveModule}
          report={report}
          isLoading={isLoading}
          hydrologyBadge={
            hydrology.state.basinMatch
              ? hydrology.state.basinMatch.region.code
              : null
          }
        />

        {/* Estado de Carga Global */}
        {isLoading && activeModule !== 'relief' && activeModule !== 'hydrology' && (
          <div className="mb-4 flex items-center justify-center space-x-2 p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs font-medium animate-pulse">
            <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
            <span>Calculando coordenadas UTM, altitud msnm, clima según Enriqueta García y rumbos...</span>
          </div>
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
          />
        )}

        {report && activeModule === 'climate' && (
          <ClimateModule
            report={report}
            onOpenModule={setActiveModule}
            activeBasemap={activeBasemap}
            getMapViewport={getMapViewport}
            selectedLocality={selectedLocality}
          />
        )}

        {activeModule === 'relief' && (
          <ReliefModule
            coordinates={coordinates}
            viewport={mapViewport}
            mapType={activeBasemap}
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
          />
        )}

        {activeModule === 'hydrology' && (
          <HydrologyModule
            coordinates={coordinates}
            report={report}
            state={hydrology.state}
            activeBasemap={activeBasemap}
            getMapViewport={getMapViewport}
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
      </main>

      <footer className="bg-slate-900 border-t border-slate-800 text-slate-400 text-xs py-4 px-4 text-center mt-auto">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2.5">
          <div className="flex flex-col sm:flex-row items-center gap-1.5 sm:gap-2">
            <span className="font-semibold text-emerald-400">
              Créditos: R. Gámez-Pastrana — Universidad Veracruzana
            </span>
            <span className="hidden sm:inline text-slate-600">•</span>
            <span className="text-slate-300">
              Análisis Territorial (UTM WGS84 / Enriqueta García)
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
  );
}
