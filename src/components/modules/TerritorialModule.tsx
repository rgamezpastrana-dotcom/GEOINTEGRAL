import React from 'react';
import { CloudSun, ArrowRight, MapPin, Globe2, Loader2, Info } from 'lucide-react';
import { Coordinates, LocationReport, NearbyLocality, TerrestrialRoute } from '../../types';
import type { StudyAreaAoi } from '../../types/aoi';
import { AppModuleId } from '../../config/modules';
import { CoordinatesPanel } from '../CoordinatesPanel';
import { ElevationPanel } from '../ElevationPanel';
import { NearbyLocalitiesPanel } from '../NearbyLocalitiesPanel';

interface TerritorialModuleProps {
  report: LocationReport;
  selectedLocality: NearbyLocality | null;
  onSelectLocality: (locality: NearbyLocality) => void;
  terrestrialRoute: TerrestrialRoute | null;
  onCalculateRoute: (locality: NearbyLocality) => void;
  onClearRoute: () => void;
  isLoadingRoute: boolean;
  isLoading: boolean;
  onOpenModule: (moduleId: AppModuleId) => void;
  activeAoi?: StudyAreaAoi | null;
  onUseAoiCentroid?: (coords: Coordinates, label?: string) => void;
}

export const TerritorialModule: React.FC<TerritorialModuleProps> = ({
  report,
  selectedLocality,
  onSelectLocality,
  terrestrialRoute,
  onCalculateRoute,
  onClearRoute,
  isLoadingRoute,
  isLoading,
  onOpenModule,
  activeAoi,
  onUseAoiCentroid,
}) => {
  const garcia = report.climate.garcia;

  return (
    <div className="space-y-4">
      {activeAoi && (
        <div className="bg-emerald-50/80 border border-emerald-200 rounded-xl px-4 py-2.5 text-xs text-emerald-950 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-start gap-2 min-w-0">
            <Info className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <div className="min-w-0 leading-snug">
              <span className="font-semibold">AOI activo: {activeAoi.name}</span>{' '}
              <span className="font-mono text-[11px] text-emerald-800">
                ({activeAoi.areaKm2.toLocaleString('es-MX', { maximumFractionDigits: 2 })} km²)
              </span>
              . Este módulo realiza <strong>consultas puntuales</strong> sobre el marcador
              seleccionado y no calcula estadísticas zonales del polígono completo.
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {onUseAoiCentroid && (
              <button
                type="button"
                onClick={() => onUseAoiCentroid(activeAoi.centroid, `Centroide: ${activeAoi.name}`)}
                className="px-2.5 py-1 rounded-md bg-white hover:bg-emerald-100 border border-emerald-300 text-emerald-900 text-[11px] font-semibold transition"
              >
                Consultar centroide del AOI
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenModule('aoi')}
              className="px-2 py-1 rounded-md bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold transition"
            >
              Ver ficha AOI
            </button>
          </div>
        </div>
      )}

      {/* 1. Panel de Sistemas de Coordenadas (DD, DMS, UTM) */}
      <CoordinatesPanel
        coordinates={report.coordinates}
        dms={report.dms}
        utm={report.utm}
      />

      {/* 2. Fila de Altitud y Ficha de Localización + Acceso Directo al Módulo Climatológico */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-1">
          <ElevationPanel elevation={report.elevation} />
        </div>

        <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 shadow-sm p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between pb-3 border-b border-slate-100 gap-3">
            <div className="flex items-center space-x-2.5">
              <div className="p-1.5 bg-emerald-50 text-emerald-600 rounded-lg">
                <Globe2 className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-800 uppercase tracking-wide">
                  Identificación Geográfica del Sitio
                </h2>
                <p className="text-xs text-slate-500">
                  Toponimia, referencia territorial y enlace a módulos temáticos
                </p>
              </div>
            </div>
            <span className="text-[11px] font-mono text-slate-500 bg-slate-50 border border-slate-200 px-2 py-0.5 rounded shrink-0">
              WGS84
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1 flex items-center gap-1">
                <MapPin className="w-3 h-3 text-emerald-600" />
                <span>Localidad / Sitio</span>
              </div>
              <div className="font-bold text-slate-800 text-sm">
                {report.localityName || 'Punto Territorial'}
              </div>
              <div className="text-slate-500 mt-0.5 leading-snug">
                {report.administrativeArea}
                {report.country ? ` · ${report.country}` : ''}
              </div>
            </div>

            <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                Dirección / Referencia
              </div>
              <div className="text-slate-700 leading-snug line-clamp-3">
                {report.address || 'Sin dirección urbana asignada'}
              </div>
            </div>
          </div>

          {/* Tarjeta resumen de acceso al Módulo Climatológico separado */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-amber-50/60 border border-amber-200/80">
            <div className="flex items-start gap-2.5">
              <div className="p-2 rounded-lg bg-amber-100 text-amber-700 shrink-0">
                <CloudSun className="w-4 h-4" />
              </div>
              <div className="text-xs">
                <div className="font-bold text-slate-800 flex items-center gap-2 flex-wrap">
                  <span>Módulo Climatológico</span>
                  {report.climate.status === 'loading' ? (
                    <span className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-700">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      Calculando normales...
                    </span>
                  ) : garcia?.formula ? (
                    <>
                      <span className="font-mono text-[11px] font-bold px-1.5 py-0.5 rounded bg-white text-amber-800 border border-amber-200">
                        {garcia.formula}
                      </span>
                      {(report.climate.isMexicoTerritory === false ||
                        report.climate.doubleVerification?.isMexicoTerritory === false) && (
                        <span className="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 border border-rose-300">
                          Fuera del territorio válido (E. García)
                        </span>
                      )}
                    </>
                  ) : null}
                </div>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  {report.climate.status === 'success'
                    ? `${garcia?.climateName || report.climate.climateType} · ${report.climate.annualMeanTemp}°C media anual · ${report.climate.annualPrecipitation} mm/año`
                    : 'Consulta clasificación Köppen-Enriqueta García, comparación con estación de referencia y climograma mensual.'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onOpenModule('climate')}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-500 text-white transition shadow-xs shrink-0"
            >
              <span>Abrir Climatología</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* 3. Panel de Localidades Cercanas con Distancia, Rumbo y Ruta Terrestre */}
      <NearbyLocalitiesPanel
        localities={report.nearbyLocalities}
        selectedLocalityId={selectedLocality?.id || null}
        onSelectLocality={onSelectLocality}
        terrestrialRoute={terrestrialRoute}
        onCalculateRoute={onCalculateRoute}
        onClearRoute={onClearRoute}
        isLoadingRoute={isLoadingRoute}
        isLoading={isLoading}
      />
    </div>
  );
};
