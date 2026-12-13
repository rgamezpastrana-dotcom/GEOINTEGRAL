import React, { useState } from 'react';
import { Copy, Check, Compass, Globe2, Layers, Info } from 'lucide-react';
import { Coordinates, DMSData, UTMData } from '../types';

interface CoordinatesPanelProps {
  coordinates: Coordinates;
  dms: DMSData;
  utm: UTMData;
}

export const CoordinatesPanel: React.FC<CoordinatesPanelProps> = ({
  coordinates,
  dms,
  utm,
}) => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const copyToClipboard = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
      <div className="flex items-center justify-between mb-4 pb-3 border-b border-slate-100">
        <div className="flex items-center space-x-2">
          <div className="p-1.5 bg-emerald-50 text-emerald-600 rounded-lg">
            <Globe2 className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-800 uppercase tracking-wide">
              Sistemas de Coordenadas
            </h2>
            <p className="text-xs text-slate-500">Datum Geodésico Mundial WGS84</p>
          </div>
        </div>
        <span className="text-xs font-mono bg-slate-100 text-slate-700 px-2 py-0.5 rounded">
          Precisión Milimétrica
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* 1. Grados Decimales */}
        <div className="bg-slate-50/80 rounded-xl p-3.5 border border-slate-200/80 flex flex-col justify-between hover:border-emerald-300 transition group">
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                Grados Decimales (DD)
              </span>
              <button
                id="copy-dd-btn"
                onClick={() =>
                  copyToClipboard(
                    `${coordinates.lat.toFixed(6)}, ${coordinates.lng.toFixed(6)}`,
                    'dd'
                  )
                }
                className="p-1 text-slate-400 hover:text-emerald-600 hover:bg-emerald-50 rounded transition"
                title="Copiar Grados Decimales"
              >
                {copiedKey === 'dd' ? (
                  <Check className="w-4 h-4 text-emerald-600" />
                ) : (
                  <Copy className="w-4 h-4" />
                )}
              </button>
            </div>
            <div className="space-y-1.5 font-mono">
              <div className="flex items-center justify-between text-xs bg-white p-2 rounded border border-slate-200">
                <span className="text-slate-500 font-sans">Latitud (Y):</span>
                <span className="font-semibold text-slate-800">
                  {coordinates.lat.toFixed(6)}°
                </span>
              </div>
              <div className="flex items-center justify-between text-xs bg-white p-2 rounded border border-slate-200">
                <span className="text-slate-500 font-sans">Longitud (X):</span>
                <span className="font-semibold text-slate-800">
                  {coordinates.lng.toFixed(6)}°
                </span>
              </div>
            </div>
          </div>
          <div className="mt-2 text-[11px] text-slate-400 font-sans">
            Formato estándar para GIS, GPS y web mapping.
          </div>
        </div>

        {/* 2. Grados, Minutos y Segundos (DMS) */}
        <div className="bg-slate-50/80 rounded-xl p-3.5 border border-slate-200/80 flex flex-col justify-between hover:border-emerald-300 transition group">
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-blue-500"></span>
                Sexagesimal (DMS)
              </span>
              <button
                id="copy-dms-btn"
                onClick={() => copyToClipboard(dms.fullFormatted, 'dms')}
                className="p-1 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded transition"
                title="Copiar Coordenadas DMS"
              >
                {copiedKey === 'dms' ? (
                  <Check className="w-4 h-4 text-blue-600" />
                ) : (
                  <Copy className="w-4 h-4" />
                )}
              </button>
            </div>
            <div className="space-y-1.5 font-mono">
              <div className="flex items-center justify-between text-xs bg-white p-2 rounded border border-slate-200">
                <span className="text-slate-500 font-sans">Latitud:</span>
                <span className="font-semibold text-slate-800 text-right">
                  {dms.lat.formatted}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs bg-white p-2 rounded border border-slate-200">
                <span className="text-slate-500 font-sans">Longitud:</span>
                <span className="font-semibold text-slate-800 text-right">
                  {dms.lng.formatted}
                </span>
              </div>
            </div>
          </div>
          <div className="mt-2 text-[11px] text-slate-400 font-sans">
            Navegación marítima, aeronáutica y cartas topográficas.
          </div>
        </div>

        {/* 3. Coordenadas UTM */}
        <div className="bg-slate-50/80 rounded-xl p-3.5 border border-slate-200/80 flex flex-col justify-between hover:border-emerald-300 transition group">
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                Coordenadas UTM
              </span>
              <button
                id="copy-utm-btn"
                onClick={() => copyToClipboard(utm.formatted, 'utm')}
                className="p-1 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded transition"
                title="Copiar Coordenadas UTM"
              >
                {copiedKey === 'utm' ? (
                  <Check className="w-4 h-4 text-amber-600" />
                ) : (
                  <Copy className="w-4 h-4" />
                )}
              </button>
            </div>
            <div className="space-y-1.5 font-mono">
              <div className="flex items-center justify-between text-xs bg-white p-2 rounded border border-slate-200">
                <span className="text-slate-500 font-sans">Zona / Huso:</span>
                <span className="font-bold text-amber-600 bg-amber-50 px-1.5 py-0.5 rounded text-[11px]">
                  Zona {utm.zone}{utm.hemisphere}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs bg-white p-2 rounded border border-slate-200">
                <span className="text-slate-500 font-sans">Este (X):</span>
                <span className="font-semibold text-slate-800">
                  {utm.easting.toLocaleString('es-ES', { minimumFractionDigits: 2 })} m
                </span>
              </div>
              <div className="flex items-center justify-between text-xs bg-white p-2 rounded border border-slate-200">
                <span className="text-slate-500 font-sans">Norte (Y):</span>
                <span className="font-semibold text-slate-800">
                  {utm.northing.toLocaleString('es-ES', { minimumFractionDigits: 2 })} m
                </span>
              </div>
            </div>
          </div>
          <div className="mt-2 text-[11px] text-slate-400 font-sans flex items-center justify-between">
            <span>MC: {utm.centralMeridian}°</span>
            <span>Conv: {utm.convergenceDeg}°</span>
            <span>k: {utm.scaleFactor}</span>
          </div>
        </div>
      </div>
    </div>
  );
};
