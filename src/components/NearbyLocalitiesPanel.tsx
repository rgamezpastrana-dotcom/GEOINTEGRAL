import React from 'react';
import {
  Navigation,
  Compass,
  Car,
  Clock,
  Milestone,
  AlertTriangle,
  CheckCircle,
  X,
  Layers
} from 'lucide-react';
import { NearbyLocality, TerrestrialRoute } from '../types';

interface NearbyLocalitiesPanelProps {
  localities: NearbyLocality[];
  selectedLocalityId: string | null;
  onSelectLocality: (locality: NearbyLocality | null) => void;
  terrestrialRoute?: TerrestrialRoute | null;
  onCalculateRoute: (locality: NearbyLocality) => void;
  onClearRoute: () => void;
  isLoadingRoute: boolean;
  isLoading: boolean;
}

export const NearbyLocalitiesPanel: React.FC<NearbyLocalitiesPanelProps> = ({
  localities,
  selectedLocalityId,
  onSelectLocality,
  terrestrialRoute,
  onCalculateRoute,
  onClearRoute,
  isLoadingRoute,
  isLoading,
}) => {
  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5">
      {/* Encabezado */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b border-slate-100 mb-4 gap-2">
        <div className="flex items-center space-x-2.5">
          <div className="p-2 bg-indigo-500/10 text-indigo-600 rounded-xl border border-indigo-500/20">
            <Compass className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center space-x-2">
              <h2 className="text-sm font-bold text-slate-800 uppercase tracking-wide">
                Localidades Cercanas y Rutas
              </h2>
              <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">
                Geodesia & Tránsito Terrestre
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Distancia geodésica, rumbo (azimut) y ruta de desplazamiento por carretera
            </p>
          </div>
        </div>

        <span className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-800 border border-indigo-100 self-start sm:self-auto">
          {localities.length} {localities.length === 1 ? 'Localidad identificada' : 'Localidades identificadas'}
        </span>
      </div>

      {/* TARJETA DE RUTA TERRESTRE ACTIVA (Si está calculada o en proceso) */}
      {terrestrialRoute && (
        <div className="mb-4 p-3.5 rounded-xl border transition-all shadow-xs bg-gradient-to-r from-emerald-50/90 via-teal-50/40 to-slate-50 border-emerald-300">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center space-x-2">
              <div className="p-1.5 bg-emerald-600 text-white rounded-lg shadow-xs">
                <Car className="w-4 h-4" />
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-800 block">
                  Ruta de Desplazamiento por Vía Terrestre
                </span>
                <span className="text-xs font-bold text-slate-900">
                  Hacia {terrestrialRoute.destinationName}
                </span>
              </div>
            </div>

            <button
              onClick={onClearRoute}
              className="text-slate-400 hover:text-slate-600 p-1 rounded-md hover:bg-slate-200/60 transition"
              title="Cerrar cálculo de ruta terrestre"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {isLoadingRoute ? (
            <div className="py-3 text-xs text-emerald-800 flex items-center space-x-2 animate-pulse">
              <span className="w-2 h-2 rounded-full bg-emerald-600 animate-ping"></span>
              <span>Calculando itinerario de carretera y evaluando conectividad vial...</span>
            </div>
          ) : terrestrialRoute.status === 'success' ? (
            <div className="mt-2.5 pt-2.5 border-t border-emerald-200/80">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="bg-white/80 p-2 rounded-lg border border-emerald-200/60">
                  <span className="text-[10px] text-slate-500 block">Distancia Vial</span>
                  <span className="text-sm font-bold font-mono text-emerald-900">
                    {terrestrialRoute.distanceKm} km
                  </span>
                </div>

                <div className="bg-white/80 p-2 rounded-lg border border-emerald-200/60">
                  <span className="text-[10px] text-slate-500 block">Tiempo Estimado</span>
                  <span className="text-sm font-bold font-mono text-slate-900">
                    {terrestrialRoute.durationText}
                  </span>
                </div>

                <div className="bg-white/80 p-2 rounded-lg border border-emerald-200/60">
                  <span className="text-[10px] text-slate-500 block">Factor Sinuosidad</span>
                  <span className="text-sm font-bold font-mono text-indigo-900" title="Relación Distancia por Carretera / Distancia en Línea Recta">
                    {terrestrialRoute.sinuosityFactor}x
                  </span>
                </div>

                <div className="bg-white/80 p-2 rounded-lg border border-emerald-200/60">
                  <span className="text-[10px] text-slate-500 block">Vías de Enlace</span>
                  <span className="text-[11px] font-medium text-slate-700 truncate block" title={terrestrialRoute.summaryRoads}>
                    {terrestrialRoute.summaryRoads}
                  </span>
                </div>
              </div>
              <div className="mt-2 text-[11px] text-emerald-800 flex items-center space-x-1.5">
                <CheckCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>Ruta terrestre activa visualizada en color esmeralda sobre el mapa.</span>
              </div>
            </div>
          ) : terrestrialRoute.status === 'no_route' ? (
            <div className="mt-2.5 pt-2.5 border-t border-amber-300 text-xs text-amber-900 bg-amber-50/90 p-2.5 rounded-lg">
              <div className="flex items-start space-x-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <strong className="font-semibold text-amber-950">Sin Conectividad Vial Terrestre:</strong>
                  <p className="mt-0.5 text-amber-900 text-[11px] leading-relaxed">
                    {terrestrialRoute.errorMessage || 'No existe ruta de desplazamiento por vía terrestre vehicular comunicada entre estos puntos. Se mantiene el vector geodésico directo.'}
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-2.5 pt-2.5 border-t border-red-200 text-xs text-red-700">
              {terrestrialRoute.errorMessage || 'Ocurrió un error al calcular la ruta terrestre.'}
            </div>
          )}
        </div>
      )}

      {/* Lista / Tabla de Localidades */}
      {isLoading ? (
        <div className="py-8 text-center text-xs text-slate-400 animate-pulse">
          Identificando poblaciones circundantes y calculando rumbos...
        </div>
      ) : localities.length === 0 ? (
        <div className="py-8 text-center text-xs text-slate-500">
          No se detectaron núcleos de población en el radio inmediato de búsqueda.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] font-bold text-slate-500 uppercase tracking-wider bg-slate-50/70">
                <th className="py-2.5 px-3">Localidad</th>
                <th className="py-2.5 px-2">Categoría</th>
                <th className="py-2.5 px-3 text-right">Dist. Geodésica</th>
                <th className="py-2.5 px-3 text-center">Rumbo / Azimut</th>
                <th className="py-2.5 px-3">Rumbo Cuadrantal</th>
                <th className="py-2.5 px-2 text-right">Opciones de Ruta</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
              {localities.map((loc) => {
                const isSelected = selectedLocalityId === loc.id;
                const isRouteDest = terrestrialRoute?.destinationId === loc.id;

                return (
                  <tr
                    key={loc.id}
                    onClick={() => onSelectLocality(isSelected ? null : loc)}
                    className={`cursor-pointer transition-colors ${
                      isRouteDest
                        ? 'bg-emerald-50/80 font-medium text-emerald-950'
                        : isSelected
                        ? 'bg-indigo-50/90 font-medium text-indigo-950'
                        : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="py-2.5 px-3 font-medium text-slate-900 flex items-center space-x-2">
                      <span
                        className={`w-2 h-2 rounded-full ${
                          isRouteDest
                            ? 'bg-emerald-600 ring-2 ring-emerald-300'
                            : isSelected
                            ? 'bg-indigo-600 ring-2 ring-indigo-300'
                            : 'bg-slate-300'
                        }`}
                      ></span>
                      <span className="font-semibold text-slate-900">{loc.name}</span>
                    </td>
                    <td className="py-2.5 px-2 text-slate-500 text-[11px]">
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200">
                        {loc.type}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-800">
                      {loc.distanceKm.toFixed(2)} km
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <div className="inline-flex items-center space-x-1 font-mono">
                        <span
                          style={{
                            display: 'inline-block',
                            transform: `rotate(${loc.bearingDeg}deg)`,
                          }}
                          className="text-indigo-600 transition-transform font-bold"
                          title={`Azimut ${loc.bearingDeg}°`}
                        >
                          ↑
                        </span>
                        <span className="font-semibold text-slate-800">
                          {loc.bearingDeg.toFixed(1)}°
                        </span>
                        <span className="text-[11px] text-slate-400 font-sans">
                          ({loc.bearingCompass.split(' ')[0]})
                        </span>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-indigo-700 font-semibold">
                      {loc.bearingQuadrant}
                    </td>
                    <td className="py-2.5 px-2 text-right">
                      <div className="inline-flex items-center space-x-1.5">
                        {/* Botón Ruta Terrestre */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onCalculateRoute(loc);
                          }}
                          disabled={isLoadingRoute}
                          className={`px-2 py-1 rounded text-[11px] font-medium transition flex items-center space-x-1 ${
                            isRouteDest
                              ? 'bg-emerald-600 text-white shadow-xs font-semibold'
                              : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200'
                          }`}
                          title="Calcular ruta de desplazamiento terrestre por carreteras"
                        >
                          <Car className="w-3 h-3" />
                          <span>Ruta terrestre</span>
                        </button>

                        {/* Botón Vector Geodésico */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectLocality(isSelected ? null : loc);
                          }}
                          className={`px-2 py-1 rounded text-[11px] font-medium transition ${
                            isSelected
                              ? 'bg-indigo-600 text-white shadow-xs'
                              : 'bg-slate-100 text-slate-700 hover:bg-indigo-50 hover:text-indigo-600'
                          }`}
                          title="Trazar vector geodésico directo"
                        >
                          {isSelected ? 'Ocultar vector' : 'Vector rumbo'}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <div className="mt-3 text-[11px] text-slate-400 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-1 px-1">
            <span>Ruta Terrestre: Trazo de carreteras con tiempo de viaje y factor de sinuosidad</span>
            <span>Rumbo Cuadrantal: Notación topográfica de cuadrante (N/S [Ángulo] E/O)</span>
          </div>
        </div>
      )}
    </div>
  );
};
