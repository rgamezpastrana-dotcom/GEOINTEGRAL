import React, { useState } from 'react';
import { Download, FileSpreadsheet, MapPin, Share2, Check, Loader2, PanelLeft, PanelRight, Home } from 'lucide-react';
import { LocationReport, NearbyLocality, OpenBasemapId } from '../types';
import { VisitCounterBadge } from './VisitCounterBadge';
import type { MapViewportSnapshot } from '../utils/exportMapPng';
import type { GeographicLabelsConfig } from '../types/labels';

interface HeaderProps {
  controlsOpen: boolean;
  resultsOpen: boolean;
  onToggleControls: () => void;
  onToggleResults: () => void;
  report: LocationReport | null;
  isLoading: boolean;
  visitCount: number | null;
  activeBasemap: OpenBasemapId;
  getMapViewport: () => MapViewportSnapshot;
  selectedLocality: NearbyLocality | null;
  labelsConfig?: GeographicLabelsConfig;
  onLabelsWarning?: (message: string) => void;
  onPdfExportError?: (info: { message: string; alternatives: OpenBasemapId[] } | null) => void;
  onOpenWelcome?: () => void;
  activeAoi?: import('../types/aoi').StudyAreaAoi | null;
  aoiStyle?: import('../types/aoi').AoiStyleConfig;
}

export const Header: React.FC<HeaderProps> = ({
  controlsOpen,
  resultsOpen,
  onToggleControls,
  onToggleResults,
  report,
  isLoading,
  visitCount,
  activeBasemap,
  getMapViewport,
  selectedLocality,
  labelsConfig,
  onLabelsWarning,
  onPdfExportError,
  onOpenWelcome,
  activeAoi,
  aoiStyle,
}) => {
  const [copied, setCopied] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);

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
    if (!report || isExportingPdf) return;
    setIsExportingPdf(true);
    onPdfExportError?.(null);
    try {
      const { exportToPDF } = await import('../utils/exportReport');
      const res = await exportToPDF(report, {
        viewport: getMapViewport(),
        mapType: activeBasemap,
        selectedLocality,
        labelsConfig,
        aoi: activeAoi ?? null,
        aoiStyle,
      });
      if (res?.labelsWarning) {
        onLabelsWarning?.(res.labelsWarning);
      }
    } catch (err: unknown) {
      console.error('Error al exportar informe PDF:', err);
      const { MapExportError } = await import('../utils/exportMapPng');
      if (err instanceof MapExportError) {
        onPdfExportError?.({
          message: `No se pudo incluir el mapa "${activeBasemap}" en el PDF: ${err.message}`,
          alternatives: err.alternatives,
        });
      } else {
        onPdfExportError?.({
          message: 'No fue posible renderizar el mapa activo para el PDF. Puedes generarlo con una capa compatible.',
          alternatives: activeBasemap === 'osm' ? ['topo', 'positron'] : ['osm', 'topo'],
        });
      }
    } finally {
      setIsExportingPdf(false);
    }
  };

  return (
    <header className="bg-slate-900 border-b border-slate-800 text-white px-3 sm:px-4 py-2 z-30 shadow-sm shrink-0">
      <div className="w-full flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center space-x-3">
          <div className="bg-emerald-500/20 p-2 rounded-xl text-emerald-400 border border-emerald-500/30">
            <MapPin className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center space-x-2 flex-wrap gap-y-1">
              <h1 className="text-lg font-bold tracking-tight text-white leading-tight">
                GeoATLAS
              </h1>
              <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                WGS84 & UTM
              </span>
              <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium not-italic bg-emerald-950 text-emerald-300 border border-emerald-500/30">
                R. Gámez-Pastrana • Universidad Veracruzana
              </span>
            </div>
            <p className="text-xs font-medium text-emerald-300/90 leading-tight mt-0.5">
              Plataforma de análisis territorial
            </p>
            <p className="text-[11px] text-slate-400 leading-tight mt-0.5">
              {report ? (
                <span>
                  {report.localityName ? `${report.localityName}, ` : ''}
                  {report.administrativeArea || report.country || 'Punto seleccionado'}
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

        <div className="flex items-center gap-1.5 flex-wrap items-center">
          {onOpenWelcome && (
            <button
              id="header-home-btn"
              type="button"
              onClick={onOpenWelcome}
              className="flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-300 bg-slate-800/80 hover:bg-slate-700 hover:text-white border border-slate-700/80 transition whitespace-nowrap shrink-0"
              title="Regresar a la portada sin perder el análisis actual"
            >
              <Home className="w-3.5 h-3.5 text-slate-400" />
              <span>Inicio</span>
            </button>
          )}
          <button type="button" aria-pressed={controlsOpen} aria-controls="geo-controls-panel"
            className={`geo-header-toggle ${controlsOpen ? 'is-active' : ''}`} onClick={onToggleControls}>
            <PanelLeft size={16} /><span>Controles</span>
          </button>
          <button type="button" aria-pressed={resultsOpen} aria-controls="geo-results-panel"
            className={`geo-header-toggle ${resultsOpen ? 'is-active' : ''}`} onClick={onToggleResults}>
            <PanelRight size={16} /><span>Resultados</span>
          </button>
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
            disabled={!report || isLoading || isExportingPdf}
            className="flex items-center space-x-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed transition shadow-sm font-semibold"
            title="Generar informe técnico en PDF con mapa cartográfico y atribuciones"
          >
            {isExportingPdf ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>{isExportingPdf ? 'Generando PDF...' : 'Exportar PDF'}</span>
          </button>
        </div>
      </div>
    </header>
  );
};
