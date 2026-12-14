import React, { useState, useEffect } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  FileDown,
  Loader2,
  MapPin,
  Mountain,
} from 'lucide-react';
import { LocationReport, NearbyLocality, OpenBasemapId } from '../../types';
import { AppModuleId } from '../../config/modules';
import { getBasemapDefinition } from '../../config/basemaps';
import type { MapViewportSnapshot } from '../../utils/exportMapPng';
import { ClimatePanel } from '../ClimatePanel';

interface ClimateModuleProps {
  report: LocationReport;
  onOpenModule: (moduleId: AppModuleId) => void;
  activeBasemap: OpenBasemapId;
  getMapViewport: () => MapViewportSnapshot;
  selectedLocality?: NearbyLocality | null;
}

export const ClimateModule: React.FC<ClimateModuleProps> = ({
  report,
  onOpenModule,
  activeBasemap,
  getMapViewport,
  selectedLocality,
}) => {
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<{
    message: string;
    alternatives?: OpenBasemapId[];
  } | null>(null);

  useEffect(() => {
    setPdfError(null);
  }, [report.coordinates.lat, report.coordinates.lng]);

  const isClimateLoading = report.climate.status === 'loading';

  const handleExportClimatePdf = async (overrideBasemap?: OpenBasemapId | null) => {
    if (isClimateLoading || isExportingPdf) return;
    setIsExportingPdf(true);
    setPdfError(null);

    try {
      const [{ exportClimateModuleToPdf300Dpi }, { MapExportError }] = await Promise.all([
        import('../../utils/climatePdfExport'),
        import('../../utils/exportMapPng'),
      ]);

      try {
        if (overrideBasemap === null) {
          await exportClimateModuleToPdf300Dpi(report);
        } else {
          await exportClimateModuleToPdf300Dpi(report, {
            viewport: getMapViewport(),
            mapType: overrideBasemap ?? activeBasemap,
            selectedLocality,
          });
        }
      } catch (err) {
        if (err instanceof MapExportError) {
          setPdfError({
            message: err.message,
            alternatives: err.alternatives,
          });
        } else {
          const message =
            err instanceof Error
              ? err.message
              : 'No fue posible generar el PDF climatológico a 300 DPI.';
          setPdfError({ message });
        }
      }
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'No fue posible cargar el módulo de exportación PDF.';
      setPdfError({ message });
    } finally {
      setIsExportingPdf(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Barra de contexto espacial del punto analizado y exportación PDF 300 DPI */}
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

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto shrink-0">
          <button
            type="button"
            disabled={isClimateLoading || isExportingPdf}
            onClick={() => void handleExportClimatePdf()}
            title="Descarga un informe PDF a 300 DPI con mapa cartográfico, clasificación Köppen-García, climograma, estacionalidad, tabla de 12 meses y doble verificación"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed shadow-sm transition cursor-pointer"
          >
            {isExportingPdf ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Generando PDF 300 DPI...</span>
              </>
            ) : (
              <>
                <FileDown className="w-3.5 h-3.5" />
                <span>Descargar PDF Climático (300 DPI)</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => onOpenModule('territorial')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 transition cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Volver a Territorial</span>
          </button>
        </div>
      </div>

      {/* Aviso de compatibilidad CORS o error de exportación PDF */}
      {pdfError && (
        <div
          className={`p-3 rounded-xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
            pdfError.alternatives && pdfError.alternatives.length > 0
              ? 'bg-amber-50 border-amber-300 text-amber-900'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
            <span>{pdfError.message}</span>
          </div>
          <div className="flex items-center flex-wrap gap-1.5 shrink-0">
            {pdfError.alternatives?.map((altId) => {
              const def = getBasemapDefinition(altId);
              return (
                <button
                  key={altId}
                  type="button"
                  disabled={isExportingPdf}
                  onClick={() => void handleExportClimatePdf(altId)}
                  className="px-2.5 py-1 rounded-md bg-white border border-amber-300 hover:bg-amber-100 text-amber-900 font-semibold text-[11px] transition cursor-pointer"
                >
                  PDF con {def.label}
                </button>
              );
            })}
            <button
              type="button"
              disabled={isExportingPdf}
              onClick={() => void handleExportClimatePdf(null)}
              className="px-2.5 py-1 rounded-md bg-amber-100 hover:bg-amber-200 text-amber-900 font-medium text-[11px] transition cursor-pointer"
            >
              PDF sin mapa
            </button>
            <button
              type="button"
              onClick={() => setPdfError(null)}
              className="text-amber-700 hover:text-amber-950 font-bold px-1.5 cursor-pointer"
              aria-label="Cerrar aviso"
            >
              ×
            </button>
          </div>
        </div>
      )}

      {/* Módulo Climatológico completo a ancho completo */}
      <ClimatePanel
        climate={report.climate}
        localityName={report.localityName || report.administrativeArea}
      />
    </div>
  );
};

