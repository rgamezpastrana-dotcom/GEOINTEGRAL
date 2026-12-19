import React, { useState, useEffect } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  FileDown,
  FileSpreadsheet,
  Info,
  Loader2,
  MapPin,
  Mountain,
} from 'lucide-react';
import { Coordinates, LocationReport, NearbyLocality, OpenBasemapId } from '../../types';
import type { AoiStyleConfig, StudyAreaAoi } from '../../types/aoi';
import type { Et0Method, GlobalAridityV3Sample } from '../../types/bioclimate';
import { AppModuleId } from '../../config/modules';
import { getBasemapDefinition } from '../../config/basemaps';
import type { MapViewportSnapshot } from '../../utils/exportMapPng';
import { downloadBioclimateCsv } from '../../utils/bioclimate/bioclimateExports';
import { ClimatePanel } from '../ClimatePanel';

interface ClimateModuleProps {
  report: LocationReport;
  onOpenModule: (moduleId: AppModuleId) => void;
  activeBasemap: OpenBasemapId;
  getMapViewport: () => MapViewportSnapshot;
  selectedLocality?: NearbyLocality | null;
  labelsConfig?: import('../../types/labels').GeographicLabelsConfig;
  onLabelsWarning?: (message: string) => void;
  activeAoi?: StudyAreaAoi | null;
  aoiStyle?: AoiStyleConfig;
  onUseAoiCentroid?: (coords: Coordinates, label?: string) => void;
}

export const ClimateModule: React.FC<ClimateModuleProps> = ({
  report,
  onOpenModule,
  activeBasemap,
  getMapViewport,
  selectedLocality,
  labelsConfig,
  onLabelsWarning,
  activeAoi,
  aoiStyle,
  onUseAoiCentroid,
}) => {
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<{
    message: string;
    alternatives?: OpenBasemapId[];
  } | null>(null);
  const [selectedEt0Method, setSelectedEt0Method] = useState<Et0Method>('open_meteo_fao');
  const [globalAriditySample, setGlobalAriditySample] = useState<GlobalAridityV3Sample | null>(
    null
  );

  useEffect(() => {
    setPdfError(null);
    setGlobalAriditySample(null);
  }, [report.coordinates.lat, report.coordinates.lng]);

  const isClimateLoading = report.climate.status === 'loading';
  const hasMonthlyData = report.climate.monthly.length === 12;

  const handleExportBioclimateCsv = () => {
    if (isClimateLoading || !hasMonthlyData) return;
    downloadBioclimateCsv(report, {
      selectedEt0Method,
      globalAriditySample,
    });
  };

  const handleExportClimatePdf = async (overrideBasemap?: OpenBasemapId | null) => {
    if (isClimateLoading || isExportingPdf) return;
    setIsExportingPdf(true);
    setPdfError(null);

    try {
      const [{ exportClimateModuleToPdf300Dpi }, { MapExportError }] = await Promise.all([
        import('../../utils/climatePdfExport'),
        import('../../utils/exportMapPng'),
      ]);

      const bioclimateContext = {
        selectedEt0Method,
        globalAriditySample,
      };

      try {
        if (overrideBasemap === null) {
          await exportClimateModuleToPdf300Dpi(report, undefined, bioclimateContext);
        } else {
          const res = await exportClimateModuleToPdf300Dpi(
            report,
            {
              viewport: getMapViewport(),
              mapType: overrideBasemap ?? activeBasemap,
              selectedLocality,
              labelsConfig,
              aoi: activeAoi ?? null,
              aoiStyle,
            },
            bioclimateContext
          );
          if (res?.labelsWarning) {
            onLabelsWarning?.(res.labelsWarning);
          }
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
              : 'No fue posible generar el PDF climatológico y bioclimático a 300 DPI.';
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
      {activeAoi && (
        <div className="bg-amber-50/80 border border-amber-200 rounded-xl px-4 py-2.5 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-start gap-2 min-w-0">
            <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div className="min-w-0 leading-snug">
              <span className="font-semibold">AOI activo: {activeAoi.name}</span>{' '}
              <span className="font-mono text-[11px] text-amber-800">
                ({activeAoi.areaKm2.toLocaleString('es-MX', { maximumFractionDigits: 2 })} km²)
              </span>
              . El módulo de <strong>Climatología</strong> consulta normales puntuales (no calcula
              estadísticas zonales del AOI; para estadísticas zonales bioclimáticas use{' '}
              <strong>WorldClim 2.1</strong>).
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {onUseAoiCentroid && (
              <button
                type="button"
                onClick={() => onUseAoiCentroid(activeAoi.centroid, `Centroide: ${activeAoi.name}`)}
                className="px-2.5 py-1 rounded-md bg-white hover:bg-amber-100 border border-amber-300 text-amber-900 text-[11px] font-semibold transition"
              >
                Consultar centroide
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenModule('worldclim')}
              className="px-2 py-1 rounded-md bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold transition"
            >
              Ir a WorldClim zonal
            </button>
          </div>
        </div>
      )}

      {/* Barra de contexto espacial del punto analizado y exportación PDF 300 DPI / CSV */}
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
            disabled={isClimateLoading || !hasMonthlyData}
            onClick={handleExportBioclimateCsv}
            title="Descarga tabla CSV estructurada con metadatos, Köppen-Geiger, Enriqueta García, indicadores ombrotérmicos, índices de aridez, métodos de ET₀ y balance hídrico mensual"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 disabled:opacity-50 disabled:cursor-not-allowed transition cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>CSV Bioclimático</span>
          </button>

          <button
            type="button"
            disabled={isClimateLoading || isExportingPdf}
            onClick={() => void handleExportClimatePdf()}
            title="Descarga un informe PDF a 300 DPI con mapa cartográfico, Köppen-Geiger, Enriqueta García, climograma, diagramas ombrotérmicos Bagnouls-Gaussen y Walter-Lieth, aridez, balance hídrico, tabla de 12 meses y estación de referencia"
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
                <span>PDF Bioclimático (300 DPI)</span>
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

      {/* Módulo Climatológico y Bioclimático completo a ancho completo */}
      <ClimatePanel
        climate={report.climate}
        localityName={report.localityName || report.administrativeArea}
        coordinates={report.coordinates}
        elevationMeters={report.elevation.elevationMeters}
        selectedEt0Method={selectedEt0Method}
        onSelectEt0Method={setSelectedEt0Method}
        globalAriditySample={globalAriditySample}
        onUpdateGlobalAriditySample={setGlobalAriditySample}
      />
    </div>
  );
};

