import React from 'react';
import { ArrowLeft, MapPin, Mountain } from 'lucide-react';
import { LocationReport } from '../../types';
import { AppModuleId } from '../../config/modules';
import { ClimatePanel } from '../ClimatePanel';

interface ClimateModuleProps {
  report: LocationReport;
  onOpenModule: (moduleId: AppModuleId) => void;
}

export const ClimateModule: React.FC<ClimateModuleProps> = ({
  report,
  onOpenModule,
}) => {
  return (
    <div className="space-y-4">
      {/* Barra de contexto espacial del punto analizado */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-700">
          <span className="inline-flex items-center gap-1.5 font-bold text-slate-900">
            <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            {report.localityName || 'Punto Territorial'}
            {report.administrativeArea ? `, ${report.administrativeArea}` : ''}
          </span>
          <span className="font-mono text-[11px] text-slate-500">
            {report.coordinates.lat.toFixed(5)}°, {report.coordinates.lng.toFixed(5)}° · UTM {report.utm.zone}
            {report.utm.hemisphere}
          </span>
          {report.elevation.elevationMeters !== null && (
            <span className="inline-flex items-center gap-1 font-mono text-[11px] text-sky-700 bg-sky-50 border border-sky-200/70 px-2 py-0.5 rounded">
              <Mountain className="w-3 h-3" />
              {report.elevation.elevationMeters.toLocaleString('es-MX')} m s.n.m.
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => onOpenModule('territorial')}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 transition self-start sm:self-auto shrink-0"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Volver a Territorial</span>
        </button>
      </div>

      {/* Módulo Climatológico completo a ancho completo */}
      <ClimatePanel
        climate={report.climate}
        localityName={report.localityName || report.administrativeArea}
      />
    </div>
  );
};
