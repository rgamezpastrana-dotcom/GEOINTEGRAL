import React, { Suspense, lazy, useEffect, useState, useCallback, useRef } from 'react';
import {
  Layers,
  MapPin,
  Navigation,
  Crosshair,
  Car,
  AlertTriangle,
  Globe2,
  ImageDown,
  Loader2,
  Compass,
  Grid3x3,
  SlidersHorizontal,
  X
} from 'lucide-react';
import { Coordinates, LocationReport, NearbyLocality, TerrestrialRoute } from '../types';
import { LeafletMap } from './LeafletMap';
import type { MapViewportSnapshot } from '../utils/exportMapPng';

const LazyGoogleMapsView = lazy(() => import('./GoogleMapsView'));

interface MapSectionProps {
  apiKey: string;
  center: Coordinates;
  onCoordinatesChange: (coords: Coordinates) => void;
  selectedLocality: NearbyLocality | null;
  terrestrialRoute?: TerrestrialRoute | null;
  report?: LocationReport | null;
  onMapLoaded?: (map: google.maps.Map) => void;
}

type MapType = 'roadmap' | 'satellite' | 'hybrid' | 'terrain';
type MapEngine = 'google' | 'leaflet';

export const MapSection: React.FC<MapSectionProps> = ({
  apiKey,
  center,
  onCoordinatesChange,
  selectedLocality,
  terrestrialRoute,
  report,
  onMapLoaded,
}) => {
  const [mapType, setMapType] = useState<MapType>('roadmap');
  const [mapEngine, setMapEngine] = useState<MapEngine>('leaflet');
  const [isCrosshairActive, setIsCrosshairActive] = useState(true);
  const [googleQuotaExceeded, setGoogleQuotaExceeded] = useState(false);

  // Estado y configuración de exportación PNG a 300 DPI
  const [showExportPanel, setShowExportPanel] = useState(false);
  const [isExportingPng, setIsExportingPng] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportGrid, setExportGrid] = useState(true);
  const [exportCompass, setExportCompass] = useState(true);
  const [exportMetadata, setExportMetadata] = useState(true);
  const [exportGridFormat, setExportGridFormat] = useState<'dms' | 'dd'>('dms');

  const viewportRef = useRef<MapViewportSnapshot>({
    center,
    zoom: 11,
  });

  const handleViewChange = useCallback((view: MapViewportSnapshot) => {
    viewportRef.current = view;
  }, []);

  const handleExportPng300Dpi = async () => {
    setIsExportingPng(true);
    setExportError(null);
    try {
      const { exportMapToPng300Dpi } = await import('../utils/exportMapPng');
      await exportMapToPng300Dpi({
        viewport: viewportRef.current,
        selectedPoint: center,
        mapType,
        report,
        selectedLocality,
        terrestrialRoute,
        showGrid: exportGrid,
        showCompassRose: exportCompass,
        showScaleAndMetadata: exportMetadata,
        gridFormat: exportGridFormat,
      });
      setShowExportPanel(false);
    } catch (err) {
      console.error('Error al exportar mapa PNG 300 DPI:', err);
      setExportError('No fue posible generar la imagen PNG. Intenta nuevamente.');
    } finally {
      setIsExportingPng(false);
    }
  };

  // Detectar y capturar de forma preventiva fallos de cuota o autenticación en Google Maps
  useEffect(() => {
    const previousAuthFailure = (window as any).gm_authFailure;

    (window as any).gm_authFailure = () => {
      console.warn('Google Maps gm_authFailure detectado (cuota excedida o sin cuenta de facturación). Activando visor geoespacial de respaldo.');
      setGoogleQuotaExceeded(true);
      setMapEngine('leaflet');
      if (typeof previousAuthFailure === 'function') {
        try {
          previousAuthFailure();
        } catch (e) {
          // ignore
        }
      }
    };

    // Escuchar mensajes de error de cuota en el contexto de ventana
    const handleWindowError = (e: ErrorEvent) => {
      const msg = (e.message || '').toLowerCase();
      if (
        msg.includes('daily request quota') ||
        msg.includes('maps-no-account') ||
        msg.includes('over_query_limit')
      ) {
        console.warn('Cuota de Google Maps excedida detectada en evento global.');
        setGoogleQuotaExceeded(true);
        setMapEngine('leaflet');
      }
    };

    window.addEventListener('error', handleWindowError);

    return () => {
      window.removeEventListener('error', handleWindowError);
      (window as any).gm_authFailure = previousAuthFailure;
    };
  }, []);

  const handleMapClick = useCallback(
    (e: any) => {
      if (e.detail?.latLng) {
        const lat =
          typeof e.detail.latLng.lat === 'function' ? e.detail.latLng.lat() : e.detail.latLng.lat;
        const lng =
          typeof e.detail.latLng.lng === 'function' ? e.detail.latLng.lng() : e.detail.latLng.lng;
        onCoordinatesChange({ lat, lng });
      }
    },
    [onCoordinatesChange]
  );

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col mb-4">
      {/* Alerta informativa si la cuota de Google Maps está alcanzada */}
      {googleQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-amber-900">
          <div className="flex items-center space-x-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              <strong>Límite de cuota diaria de Google Maps alcanzado:</strong> Se ha activado de forma automática el <strong>visor geoespacial continuo de alta disponibilidad (OpenStreetMap / Esri Satélite)</strong> para que puedas seguir explorando coordenadas, altitud, clima y rutas terrestres sin interrupciones.
            </span>
          </div>
          <button
            onClick={() => setGoogleQuotaExceeded(false)}
            className="text-amber-700 hover:text-amber-950 font-bold px-2 py-0.5 rounded text-sm hover:bg-amber-100 transition shrink-0"
            title="Descartar aviso"
          >
            ×
          </button>
        </div>
      )}

      {/* Barra de control superior del mapa */}
      <div className="relative z-[1050] bg-slate-50 border-b border-slate-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center space-x-2">
          <span className="font-semibold text-slate-700 flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse"></span>
            Navegación en Mapa
          </span>
          <span className="text-slate-400">|</span>
          <span className="text-slate-500 hidden sm:inline">
            Haz clic o arrastra el marcador para fijar coordenadas y analizar el territorio
          </span>
        </div>

        <div className="flex items-center space-x-2">
          {/* Conmutador de Motor de Mapa */}
          <div className="flex rounded-lg bg-slate-200/80 p-0.5 font-medium text-[11px]">
            <button
              onClick={() => setMapEngine('leaflet')}
              className={`px-2 py-1 rounded-md transition flex items-center gap-1 ${
                mapEngine === 'leaflet'
                  ? 'bg-emerald-600 text-white shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="Visor cartográfico interactivo de alta disponibilidad sin límites de cuota"
            >
              <Globe2 className="w-3 h-3" />
              <span>Cartografía Abierta</span>
            </button>
            <button
              onClick={() => {
                setMapEngine('google');
              }}
              className={`px-2 py-1 rounded-md transition flex items-center gap-1 ${
                mapEngine === 'google'
                  ? 'bg-white text-slate-900 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="Google Maps JavaScript API"
            >
              <span>Google Maps</span>
            </button>
          </div>

          {/* Selector de capa / vista */}
          <div className="flex rounded-lg bg-slate-200/80 p-0.5 font-medium">
            <button
              onClick={() => setMapType('roadmap')}
              className={`px-2 py-1 rounded-md transition ${
                mapType === 'roadmap'
                  ? 'bg-white text-slate-900 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Calles
            </button>
            <button
              onClick={() => setMapType('terrain')}
              className={`px-2 py-1 rounded-md transition ${
                mapType === 'terrain'
                  ? 'bg-white text-slate-900 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Relieve
            </button>
            <button
              onClick={() => setMapType('hybrid')}
              className={`px-2 py-1 rounded-md transition ${
                mapType === 'hybrid' || mapType === 'satellite'
                  ? 'bg-white text-slate-900 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Satélite
            </button>
          </div>

          <button
            onClick={() => setIsCrosshairActive(!isCrosshairActive)}
            className={`p-1.5 rounded-lg border transition ${
              isCrosshairActive
                ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
            title="Alternar retícula central de precisión"
          >
            <Crosshair className="w-3.5 h-3.5" />
          </button>

          {/* Botón de Exportación Cartográfica PNG a 300 DPI */}
          <div className="relative">
            <button
              id="export-map-png-btn"
              type="button"
              onClick={() => {
                setExportError(null);
                setShowExportPanel((prev) => !prev);
              }}
              disabled={isExportingPng}
              className="flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 border border-slate-700 transition shadow-xs"
              title="Exportar el mapa visible en PNG de alta resolución (300 DPI) con estrella de orientación y cuadrícula de coordenadas"
            >
              {isExportingPng ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
              ) : (
                <ImageDown className="w-3.5 h-3.5 text-emerald-400" />
              )}
              <span>{isExportingPng ? 'Exportando...' : 'PNG 300 DPI'}</span>
            </button>

            {showExportPanel && (
              <div className="absolute right-0 mt-2 w-80 bg-white rounded-xl border border-slate-200 shadow-xl p-4 z-40 text-xs text-slate-700">
                <div className="flex items-center justify-between pb-2.5 mb-3 border-b border-slate-100">
                  <div>
                    <h3 className="font-bold text-slate-900 flex items-center gap-1.5">
                      <SlidersHorizontal className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Exportar Mapa Cartográfico</span>
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      PNG de impresión • 300 DPI reales (3000 × 2100 px)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowExportPanel(false)}
                    className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
                    aria-label="Cerrar opciones de exportación"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="space-y-2.5">
                  <label className="flex items-center justify-between cursor-pointer select-none">
                    <span className="flex items-center gap-2 text-slate-700 font-medium">
                      <Grid3x3 className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Cuadrícula de coordenadas</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={exportGrid}
                      onChange={(e) => setExportGrid(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                  </label>

                  {exportGrid && (
                    <div className="pl-5 flex items-center justify-between text-[11px]">
                      <span className="text-slate-500">Formato de grilla:</span>
                      <div className="flex rounded-md bg-slate-100 p-0.5 font-medium">
                        <button
                          type="button"
                          onClick={() => setExportGridFormat('dms')}
                          className={`px-2 py-0.5 rounded transition ${
                            exportGridFormat === 'dms'
                              ? 'bg-white text-slate-900 shadow-xs font-semibold'
                              : 'text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          GMS (° &apos; &quot;)
                        </button>
                        <button
                          type="button"
                          onClick={() => setExportGridFormat('dd')}
                          className={`px-2 py-0.5 rounded transition ${
                            exportGridFormat === 'dd'
                              ? 'bg-white text-slate-900 shadow-xs font-semibold'
                              : 'text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          Decimales (°)
                        </button>
                      </div>
                    </div>
                  )}

                  <label className="flex items-center justify-between cursor-pointer select-none">
                    <span className="flex items-center gap-2 text-slate-700 font-medium">
                      <Compass className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Estrella de orientación (N/S/E/O)</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={exportCompass}
                      onChange={(e) => setExportCompass(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                  </label>

                  <label className="flex items-center justify-between cursor-pointer select-none">
                    <span className="flex items-center gap-2 text-slate-700 font-medium">
                      <Layers className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Escala gráfica y ficha técnica</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={exportMetadata}
                      onChange={(e) => setExportMetadata(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                  </label>
                </div>

                {exportError && (
                  <p className="mt-3 text-[11px] text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
                    {exportError}
                  </p>
                )}

                <button
                  id="confirm-export-png-btn"
                  type="button"
                  onClick={handleExportPng300Dpi}
                  disabled={isExportingPng}
                  className="mt-4 w-full py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-semibold flex items-center justify-center space-x-2 transition shadow-xs"
                >
                  {isExportingPng ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Renderizando teselas a 300 DPI...</span>
                    </>
                  ) : (
                    <>
                      <ImageDown className="w-4 h-4" />
                      <span>Descargar PNG (300 DPI)</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Contenedor del Mapa */}
      <div className="relative w-full h-[430px] sm:h-[490px] bg-slate-100">
        {mapEngine === 'google' ? (
          <Suspense
            fallback={
              <div className="w-full h-full flex items-center justify-center bg-slate-100 text-xs text-slate-600 gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
                <span>Cargando visor Google Maps...</span>
              </div>
            }
          >
            <LazyGoogleMapsView
              apiKey={apiKey}
              center={center}
              mapType={mapType}
              selectedLocality={selectedLocality}
              terrestrialRoute={terrestrialRoute}
              onMapClick={handleMapClick}
              onCoordinatesChange={onCoordinatesChange}
              onMapLoaded={onMapLoaded}
              onViewChange={handleViewChange}
              onApiError={(err) => {
                console.warn('Google Maps APIProvider error capturado:', err);
                setGoogleQuotaExceeded(true);
                setMapEngine('leaflet');
              }}
            />
          </Suspense>
        ) : (
          <LeafletMap
            center={center}
            onCoordinatesChange={onCoordinatesChange}
            selectedLocality={selectedLocality}
            terrestrialRoute={terrestrialRoute}
            mapType={mapType === 'hybrid' ? 'satellite' : (mapType as 'roadmap' | 'satellite' | 'terrain')}
            onViewChange={handleViewChange}
          />
        )}

        {/* Retícula visual central opcional para fijar puntos exactos */}
        {isCrosshairActive && (
          <div className="absolute inset-0 pointer-events-none flex items-center justify-center opacity-40 z-10">
            <div className="relative w-8 h-8">
              <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-[1px] bg-red-600"></div>
              <div className="absolute inset-y-0 left-1/2 -translate-x-1/2 w-[1px] bg-red-600"></div>
              <div className="absolute inset-0 border border-red-600 rounded-full"></div>
            </div>
          </div>
        )}

        {/* Banner flotante de coordenadas actuales */}
        <div className="absolute bottom-4 left-4 z-10 bg-slate-900/90 backdrop-blur-xs text-white px-3 py-1.5 rounded-lg border border-slate-700 text-xs font-mono shadow-lg flex items-center space-x-2">
          <MapPin className="w-3.5 h-3.5 text-emerald-400" />
          <span>
            {center.lat >= 0 ? '+' : ''}{center.lat.toFixed(5)}°, {center.lng >= 0 ? '+' : ''}{center.lng.toFixed(5)}°
          </span>
          <span className="text-[10px] text-slate-400 border-l border-slate-700 pl-2">
            {mapEngine === 'google' ? 'Google Maps' : 'Cartografía Satelital / Abierta'}
          </span>
        </div>

        {/* Banner flotante de Ruta Terrestre activa */}
        {terrestrialRoute && terrestrialRoute.status === 'success' && (
          <div className="absolute top-4 left-4 z-10 bg-emerald-950/95 backdrop-blur-xs text-white px-3.5 py-2.5 rounded-xl border border-emerald-600/80 text-xs shadow-xl max-w-sm">
            <div className="flex items-center space-x-2 font-bold text-emerald-300">
              <Car className="w-4 h-4 text-emerald-400" />
              <span>Ruta Terrestre: {terrestrialRoute.destinationName}</span>
            </div>
            <div className="mt-1.5 text-[11px] text-emerald-100 flex flex-wrap items-center gap-3 font-mono">
              <span>Carretera: <strong>{terrestrialRoute.distanceKm} km</strong></span>
              <span>Tiempo: <strong>{terrestrialRoute.durationText}</strong></span>
              <span>Sinuosidad: <strong>{terrestrialRoute.sinuosityFactor}x</strong></span>
            </div>
            {terrestrialRoute.summaryRoads && (
              <div className="mt-1 text-[10px] text-emerald-200/80 truncate">
                Vía: {terrestrialRoute.summaryRoads}
              </div>
            )}
          </div>
        )}

        {/* Banner flotante de No ruta si no hay conectividad vial */}
        {terrestrialRoute && terrestrialRoute.status === 'no_route' && (
          <div className="absolute top-4 left-4 z-10 bg-amber-950/95 backdrop-blur-xs text-amber-100 px-3.5 py-2 rounded-xl border border-amber-500/80 text-xs shadow-xl max-w-sm flex items-start space-x-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold text-amber-200 block text-[11px]">Sin Conexión Vial Terrestre</span>
              <p className="text-[10px] text-amber-300/90 leading-tight mt-0.5">
                No existe ruta carretera transitable para vehículos hacia {terrestrialRoute.destinationName}.
              </p>
            </div>
          </div>
        )}

        {/* Banner flotante de vector geodésico (si no hay ruta terrestre activa para esa localidad) */}
        {selectedLocality && (!terrestrialRoute || terrestrialRoute.destinationId !== selectedLocality.id) && (
          <div className="absolute top-4 left-4 z-10 bg-indigo-900/90 backdrop-blur-xs text-white px-3 py-2 rounded-lg border border-indigo-700 text-xs shadow-lg max-w-xs">
            <div className="flex items-center space-x-1.5 font-bold text-indigo-200">
              <Navigation className="w-3.5 h-3.5 text-indigo-300" />
              <span>Vector hacia {selectedLocality.name}</span>
            </div>
            <div className="mt-1 text-[11px] text-indigo-100 flex justify-between gap-4 font-mono">
              <span>Dist: {selectedLocality.distanceKm.toFixed(2)} km</span>
              <span>Rumbo: {selectedLocality.bearingDeg.toFixed(1)}° ({selectedLocality.bearingQuadrant})</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
