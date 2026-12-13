import React from 'react';
import { Download, FileSpreadsheet, MapPin, Share2, Check } from 'lucide-react';
import { LocationReport } from '../types';
import { VisitCounterBadge } from './VisitCounterBadge';

interface HeaderProps {
  report: LocationReport | null;
  isLoading: boolean;
  visitCount: number | null;
}

export const Header: React.FC<HeaderProps> = ({ report, isLoading, visitCount }) => {
  const [copied, setCopied] = React.useState(false);

  const handleCopySummary = () => {
    if (!report) return;
    const summary = `Ubicación: ${report.localityName || report.address}
Coordenadas DD: ${report.coordinates.lat.toFixed(6)}, ${report.coordinates.lng.toFixed(6)}
Coordenadas DMS: ${report.dms.fullFormatted}
Coordenadas UTM: ${report.utm.formatted}
Altitud: ${report.elevation.elevationMeters !== null ? `${report.elevation.elevationMeters} msnm` : 'N/D'}
Clima: ${report.climate.annualMeanTemp}°C promedio, ${report.climate.annualPrecipitation} mm/año`;

    navigator.clipboard.writeText(summary);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleExportCSV = async () => {
    if (!report) return;
    const { exportToCSV } = await import('../utils/exportReport');
    exportToCSV(report);
  };

  const handleExportPDF = async () => {
    if (!report) return;
    const { exportToPDF } = await import('../utils/exportReport');
    exportToPDF(report);
  };

  return (
    <header className="bg-slate-900 border-b border-slate-800 text-white px-4 sm:px-6 py-3.5 sticky top-0 z-30 shadow-md">
      <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div className="flex items-center space-x-3">
          <div className="bg-emerald-500/20 p-2 rounded-xl text-emerald-400 border border-emerald-500/30">
            <MapPin className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center space-x-2 flex-wrap gap-y-1">
              <h1 className="text-lg font-bold tracking-tight text-white">
                Coordenadas y Análisis Territorial
              </h1>
              <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                WGS84 & UTM
              </span>
              <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-950 text-emerald-300 border border-emerald-500/30">
                R. Gámez-Pastrana • Universidad Veracruzana
              </span>
            </div>
            <p className="text-xs text-slate-400">
              {report ? (
                <span>
                  {report.localityName ? `${report.localityName}, ` : ''}{report.administrativeArea || report.country || 'Punto seleccionado'}
                  <span className="mx-1.5 text-slate-600">•</span>
                  <span className="font-mono text-slate-300">
                    {report.coordinates.lat.toFixed(5)}°, {report.coordinates.lng.toFixed(5)}°
                  </span>
                </span>
              ) : (
                'Explora el mapa, busca una localidad o usa tu ubicación actual'
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center space-x-2 w-full sm:w-auto justify-end flex-wrap gap-y-2">
          <VisitCounterBadge count={visitCount} variant="header" />

          <button
            id="copy-summary-btn"
            onClick={handleCopySummary}
            disabled={!report || isLoading}
            className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed border border-slate-700 transition"
            title="Copiar resumen al portapapeles"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Share2 className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copiado' : 'Copiar'}</span>
          </button>

          <button
            id="export-csv-btn"
            onClick={() => void handleExportCSV()}
            disabled={!report || isLoading}
            className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed border border-slate-700 transition shadow-sm"
            title="Exportar datos a formato CSV para Excel/SIG"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
            <span>CSV</span>
          </button>

          <button
            id="export-pdf-btn"
            onClick={() => void handleExportPDF()}
            disabled={!report || isLoading}
            className="flex items-center space-x-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed transition shadow-sm font-semibold"
            title="Generar informe técnico en PDF"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Exportar PDF</span>
          </button>
        </div>
      </div>
    </header>
  );
};
