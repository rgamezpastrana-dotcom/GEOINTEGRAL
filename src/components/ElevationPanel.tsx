import React from 'react';
import { Mountain, TrendingUp, Info } from 'lucide-react';
import { ElevationData } from '../types';

interface ElevationPanelProps {
  elevation: ElevationData;
}

export const ElevationPanel: React.FC<ElevationPanelProps> = ({ elevation }) => {
  const meters = elevation.elevationMeters;
  const feet = meters !== null ? Math.round(meters * 3.28084) : null;

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 flex flex-col justify-between">
      <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-3">
        <div className="flex items-center space-x-2">
          <div className="p-1.5 bg-sky-50 text-sky-600 rounded-lg">
            <Mountain className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-800 uppercase tracking-wide">
              Altitud del Sitio
            </h2>
            <p className="text-xs text-slate-500">Cota sobre el Nivel Medio del Mar</p>
          </div>
        </div>
        <span className="text-xs font-semibold px-2 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-100">
          m.s.n.m.
        </span>
      </div>

      <div className="my-2 text-center py-3 bg-gradient-to-b from-sky-50/50 to-slate-50/50 rounded-xl border border-sky-100/60">
        {elevation.status === 'loading' ? (
          <div className="py-4 text-sm text-slate-400 animate-pulse">
            Consultando modelo altimétrico digital...
          </div>
        ) : meters !== null ? (
          <div>
            <div className="flex items-baseline justify-center space-x-2">
              <span className="text-4xl font-extrabold text-slate-800 tracking-tight font-mono">
                {meters.toLocaleString('es-ES')}
              </span>
              <span className="text-sm font-bold text-sky-700 uppercase">msnm</span>
            </div>
            <div className="text-xs text-slate-500 mt-1 font-mono">
              Equivalente a <span className="font-semibold text-slate-700">{feet?.toLocaleString('es-ES')} ft</span>
            </div>
          </div>
        ) : (
          <div className="text-xs text-slate-500 py-3">
            Altitud no disponible en esta coordenada
          </div>
        )}
      </div>

      <div className="mt-2 text-[11px] text-slate-400 flex items-center justify-between">
        <span className="flex items-center gap-1">
          <TrendingUp className="w-3.5 h-3.5 text-slate-400" />
          Fuente: {elevation.source === 'google' ? 'Google Maps Elevation API' : 'MDE SRTM / Copernicus'}
        </span>
        {elevation.resolutionMeters && (
          <span>Res: ~{elevation.resolutionMeters}m</span>
        )}
      </div>
    </div>
  );
};
