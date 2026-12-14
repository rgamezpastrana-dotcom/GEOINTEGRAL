import React, { useMemo, useRef, useState } from 'react';
import {
  Droplets,
  Waves,
  MapPin,
  Layers,
  RefreshCw,
  Download,
  FileSpreadsheet,
  FileJson,
  FileText,
  Upload,
  AlertTriangle,
  Info,
  Crosshair,
  Compass,
  CheckCircle2,
  XCircle,
  Loader2,
  ExternalLink,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
  Trash2,
} from 'lucide-react';
import type { Coordinates, LocationReport, OpenBasemapId } from '../../types';
import type {
  HydroOverlayConfig,
  HydroWmsLayerId,
  HydrologyAnalysisState,
} from '../../types/hydrology';
import { HYDRO_WMS_LAYERS } from '../../data/conaguaRegions';
import type { MapViewportSnapshot } from '../../utils/exportMapPng';
import {
  exportHydrologyCsv,
  exportHydrologyGeoJson,
} from '../../utils/hydrology/hydrologyService';
import { exportHydrologyPdf } from '../../utils/hydrology/exportHydrologyPdf';

interface HydrologyModuleProps {
  coordinates: Coordinates;
  report: LocationReport | null;
  state: HydrologyAnalysisState;
  activeBasemap: OpenBasemapId;
  getMapViewport: () => MapViewportSnapshot;
  onSearchRadiusChange: (radiusKm: number) => void;
  onRefresh: () => void;
  onToggleWmsLayer: (layerId: HydroWmsLayerId) => void;
  onUpdateOverlayConfig: (patch: Partial<HydroOverlayConfig>) => void;
  onFitToBasin: () => void;
  onSelectCoordinates: (coords: Coordinates, customName?: string) => void;
  onImportVectorFile: (file: File) => Promise<void>;
  onClearImportedLayer: () => void;
}

const RADIUS_OPTIONS = [3, 5, 8, 12, 15];

export const HydrologyModule: React.FC<HydrologyModuleProps> = ({
  coordinates,
  report,
  state,
  activeBasemap,
  getMapViewport,
  onSearchRadiusChange,
  onRefresh,
  onToggleWmsLayer,
  onUpdateOverlayConfig,
  onFitToBasin,
  onSelectCoordinates,
  onImportVectorFile,
  onClearImportedLayer,
}) => {
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [showRhBasinsList, setShowRhBasinsList] = useState(false);
  const [showSourcesPanel, setShowSourcesPanel] = useState(true);
  const [waterwayFilter, setWaterwayFilter] = useState<'all' | 'river' | 'stream' | 'canal'>('all');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const { basinMatch, networkData, dischargeData, overlayConfig, importedLayer } = state;

  const filteredWaterways = useMemo(() => {
    if (!networkData) return [];
    if (waterwayFilter === 'all') return networkData.waterways;
    if (waterwayFilter === 'canal') {
      return networkData.waterways.filter((w) => w.kind === 'canal' || w.kind === 'drain');
    }
    return networkData.waterways.filter((w) => w.kind === waterwayFilter);
  }, [networkData, waterwayFilter]);

  const handleExportPdf = async () => {
    setIsExportingPdf(true);
    setPdfError(null);
    try {
      await exportHydrologyPdf({
        coordinates,
        report,
        basinMatch,
        network: networkData,
        discharge: dischargeData,
        activeBasemap,
        viewport: getMapViewport(),
      });
    } catch (err) {
      setPdfError(
        err instanceof Error
          ? err.message
          : 'Ocurrió un error al generar el reporte hidrológico PDF.'
      );
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await onImportVectorFile(file);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Gráfica SVG simple de caudal modelado GloFAS
  const dischargeChart = useMemo(() => {
    const series = dischargeData.series;
    if (dischargeData.status !== 'success' || series.length < 2) return null;
    const valid = series
      .map((p) => p.dischargeM3s)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    if (valid.length < 2) return null;

    const w = 640;
    const h = 155;
    const pad = { top: 14, right: 16, bottom: 26, left: 46 };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;
    const maxV = Math.max(...valid, 0.1) * 1.15;

    const coordsPts: Array<{ x: number; y: number; date: string; val: number; isForecast: boolean }> = [];
    series.forEach((pt, idx) => {
      if (pt.dischargeM3s === null) return;
      const x = pad.left + (idx / (series.length - 1)) * plotW;
      const y = pad.top + plotH - (pt.dischargeM3s / maxV) * plotH;
      coordsPts.push({ x, y, date: pt.date, val: pt.dischargeM3s, isForecast: pt.isForecast });
    });

    const linePath = coordsPts
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(' ');
    const areaPath =
      coordsPts.length > 0
        ? `${linePath} L ${coordsPts[coordsPts.length - 1].x.toFixed(1)} ${(pad.top + plotH).toFixed(1)} L ${coordsPts[0].x.toFixed(1)} ${(pad.top + plotH).toFixed(1)} Z`
        : '';

    const forecastIdx = series.findIndex((s) => s.isForecast);
    const forecastX =
      forecastIdx >= 0 ? pad.left + (forecastIdx / (series.length - 1)) * plotW : null;

    return { w, h, pad, plotW, plotH, maxV, linePath, areaPath, forecastX, series };
  }, [dischargeData]);

  const localityName = report?.localityName || 'Sitio de estudio';
  const isAvailable = basinMatch?.basin.clasif.toLowerCase().includes('con disponibilidad');

  return (
    <div className="space-y-4">
      {/* Cabecera del Módulo Hidrológico */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-sky-50 border border-sky-200 text-sky-700 shrink-0">
              <Droplets className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900">
                Módulo Hidrológico — Regiones, Cuencas, Redes y Cuerpos de Agua
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Encuadre oficial CONAGUA (757 cuencas DOF 2020), capas WMS oficiales CONAFOR/INEGI, red hidrográfica y cuerpos de agua (OSM) y caudal modelado GloFAS v4.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Radio de búsqueda para red local */}
            <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs">
              <span className="text-slate-500 font-medium">Radio red local:</span>
              <select
                value={state.searchRadiusKm}
                onChange={(e) => onSearchRadiusChange(Number(e.target.value))}
                className="bg-transparent font-semibold text-slate-800 focus:outline-none cursor-pointer"
                aria-label="Radio de búsqueda de red hidrográfica en kilómetros"
              >
                {RADIUS_OPTIONS.map((km) => (
                  <option key={km} value={km}>
                    {km} km
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={onRefresh}
              disabled={state.networkStatus === 'loading'}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition disabled:opacity-60"
              title="Actualizar consulta hidrológica para el punto actual"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${state.networkStatus === 'loading' ? 'animate-spin text-sky-600' : ''}`}
              />
              <span>Actualizar</span>
            </button>

            {basinMatch && (
              <button
                type="button"
                onClick={onFitToBasin}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold transition shadow-xs"
                title="Encuadrar el mapa en la extensión completa de la cuenca CONAGUA"
              >
                <Crosshair className="w-3.5 h-3.5" />
                <span>Centrar en cuenca</span>
              </button>
            )}

            {/* Botones de exportación */}
            <div className="flex items-center gap-1 border-l border-slate-200 pl-2">
              <button
                type="button"
                onClick={() =>
                  exportHydrologyCsv(
                    coordinates,
                    localityName,
                    basinMatch,
                    networkData,
                    dischargeData
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition"
                title="Descargar ficha hidrológica y tablas en CSV"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                <span>CSV</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  exportHydrologyGeoJson(coordinates, localityName, basinMatch, networkData)
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition"
                title="Descargar cuenca, corrientes y cuerpos de agua en GeoJSON"
              >
                <FileJson className="w-3.5 h-3.5 text-sky-600" />
                <span>GeoJSON</span>
              </button>
              <button
                type="button"
                onClick={() => void handleExportPdf()}
                disabled={isExportingPdf}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition disabled:opacity-60"
                title="Exportar reporte técnico hidrológico en PDF a 300 DPI"
              >
                {isExportingPdf ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
                ) : (
                  <FileText className="w-3.5 h-3.5 text-sky-400" />
                )}
                <span>{isExportingPdf ? 'Generando...' : 'PDF 300 DPI'}</span>
              </button>
            </div>
          </div>
        </div>

        {pdfError && (
          <div className="mt-3 p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{pdfError}</span>
          </div>
        )}
      </div>

      {/* SECCIÓN 1: Encuadre Hidrológico Oficial CONAGUA (RH, RHA, Cuenca, Subcuenca, Disponibilidad DOF 2020) */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-4 border-b border-slate-100">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Compass className="w-4 h-4 text-sky-600" />
              <span>1. Delimitación Oficial CONAGUA — Región, Cuenca y Disponibilidad Superficial</span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Catálogo geoespacial oficial de 757 cuencas hidrológicas de México (Acuerdo DOF 21 de septiembre de 2020, publicado vía CONAFOR SNIGF / IDEFOR).
            </p>
          </div>
          {basinMatch && (
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold border ${
                isAvailable
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-rose-50 text-rose-800 border-rose-200'
              }`}
            >
              {isAvailable ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <XCircle className="w-3.5 h-3.5 text-rose-600" />
              )}
              <span>{basinMatch.basin.clasif}</span>
            </span>
          )}
        </div>

        {state.basinStatus === 'loading' && (
          <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-600">
            <Loader2 className="w-4 h-4 animate-spin text-sky-600" />
            <span>Identificando Región Hidrológica y Cuenca CONAGUA para la coordenada...</span>
          </div>
        )}

        {state.basinStatus === 'error' && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{state.basinError}</span>
          </div>
        )}

        {state.basinStatus === 'outside_mexico' && (
          <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
            <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">
                Coordenada fuera del territorio cubierto por las 757 cuencas oficiales de CONAGUA (México).
              </p>
              <p className="text-amber-800 mt-1">
                Las consultas internacionales de red hidrográfica local (OpenStreetMap), cuerpos de agua y caudal modelado (Copernicus GloFAS v4) continúan operando con normalidad más abajo.
              </p>
            </div>
          </div>
        )}

        {state.basinStatus === 'success' && basinMatch && (
          <div className="space-y-4">
            {/* Tarjetas jerárquicas: RH -> RHA -> Cuenca -> Subcuenca/Unidad */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="p-3.5 rounded-xl bg-sky-50/60 border border-sky-200/80">
                <div className="text-[10px] font-bold uppercase tracking-wider text-sky-700">
                  Región Hidrológica (RH)
                </div>
                <div className="text-base font-bold text-slate-900 mt-1">
                  {basinMatch.region.code} — {basinMatch.region.name}
                </div>
                <div className="text-[11px] text-slate-600 mt-1.5 flex items-center justify-between">
                  <span>Vertiente: <strong>{basinMatch.region.vertiente}</strong></span>
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  {basinMatch.sameRhBasinsCount} cuencas en esta RH (DOF 2020)
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Región Hidrológico-Administrativa
                </div>
                <div className="text-base font-bold text-slate-900 mt-1">
                  RHA {basinMatch.rha.roman}
                </div>
                <div className="text-xs font-semibold text-slate-700 mt-0.5">
                  {basinMatch.rha.name}
                </div>
                <div className="text-[10px] text-slate-500 mt-1">
                  Organismo de Cuenca CONAGUA
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-cyan-50/60 border border-cyan-200/80">
                <div className="text-[10px] font-bold uppercase tracking-wider text-cyan-800">
                  Cuenca Hidrológica Oficial
                </div>
                <div className="text-base font-bold text-slate-900 mt-1">
                  {basinMatch.basin.nom}
                </div>
                <div className="text-[11px] font-mono text-cyan-900 mt-1">
                  Clave CONAGUA: <strong>{basinMatch.basin.id}</strong>
                </div>
                <div className="text-[11px] text-slate-600 mt-0.5">
                  Área:{' '}
                  <strong>
                    {basinMatch.basin.areaKm2 !== null
                      ? `${basinMatch.basin.areaKm2.toLocaleString('es-MX')} km²`
                      : 'N/D'}
                  </strong>
                  {basinMatch.basin.perimKm !== null && (
                    <span> · Perím.: {basinMatch.basin.perimKm.toLocaleString('es-MX')} km</span>
                  )}
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Subcuenca / Unidad DOF 2020
                </div>
                <div className="text-sm font-bold text-slate-900 mt-1">
                  {basinMatch.basin.subNom || basinMatch.basin.nom}
                </div>
                <div className="text-[11px] font-mono text-slate-600 mt-0.5">
                  Clave unidad: {basinMatch.basin.subId}
                </div>
                <div className="text-[10px] text-slate-500 mt-1 leading-snug">
                  {basinMatch.hasDistinctSubbasin
                    ? 'Subunidad desagregada en el Acuerdo DOF 2020.'
                    : 'Sin subdivisión adicional en DOF 2020. Para subcuencas INEGI 1:50,000, importe un GeoJSON/KML SIATL abajo.'}
                </div>
              </div>
            </div>

            {/* Disponibilidad Superficial Oficial */}
            <div className="p-3.5 rounded-xl bg-slate-900 text-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-[10px] uppercase tracking-wider text-sky-300 font-semibold">
                  Disponibilidad Media Anual de Aguas Superficiales (CONAGUA — DOF {basinMatch.basin.fechaDof})
                </div>
                <div className="mt-1 flex flex-wrap items-baseline gap-3">
                  <span className="text-2xl font-mono font-bold text-white">
                    {basinMatch.basin.volDisp !== null
                      ? `${basinMatch.basin.volDisp.toLocaleString('es-MX', {
                          minimumFractionDigits: 3,
                          maximumFractionDigits: 3,
                        })} hm³/año`
                      : 'No reportado'}
                  </span>
                  <span className="text-xs text-slate-300">
                    (1 hm³ = 1 millón de m³ anuales)
                  </span>
                </div>
                {basinMatch.basin.nota && (
                  <p className="text-[11px] text-amber-300 mt-1">Nota DOF: {basinMatch.basin.nota}</p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowRhBasinsList((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 transition"
                >
                  <span>
                    Ver {basinMatch.sameRhBasinsCount} cuencas de {basinMatch.region.code}
                  </span>
                  {showRhBasinsList ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            {/* Lista desplegable de cuencas de la misma Región Hidrológica */}
            {showRhBasinsList && (
              <div className="rounded-xl border border-slate-200 overflow-hidden">
                <div className="bg-slate-50 px-3.5 py-2 border-b border-slate-200 flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700">
                    Cuencas de {basinMatch.region.code} — {basinMatch.region.name} ({basinMatch.sameRhBasinsCount})
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Haz clic en una cuenca para analizar su centroide
                  </span>
                </div>
                <div className="max-h-56 overflow-y-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-100/80 text-[11px] text-slate-600 sticky top-0">
                      <tr>
                        <th className="px-3 py-2">Clave</th>
                        <th className="px-3 py-2">Cuenca Hidrológica</th>
                        <th className="px-3 py-2 text-right">Área (km²)</th>
                        <th className="px-3 py-2 text-right">Disp. (hm³/año)</th>
                        <th className="px-3 py-2">Condición</th>
                        <th className="px-3 py-2 text-right">Acción</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {basinMatch.sameRhBasins.map((item) => {
                        const isCurrent = item.id === basinMatch.basin.id;
                        const ok = item.clasif.toLowerCase().includes('con disponibilidad');
                        return (
                          <tr
                            key={item.id}
                            className={isCurrent ? 'bg-sky-50/70 font-semibold' : 'hover:bg-slate-50'}
                          >
                            <td className="px-3 py-1.5 font-mono text-slate-600">{item.id}</td>
                            <td className="px-3 py-1.5 text-slate-900">
                              {item.nom}
                              {isCurrent && (
                                <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-sky-200/70 text-sky-900">
                                  Actual
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono text-slate-600">
                              {item.areaKm2 !== null ? item.areaKm2.toLocaleString('es-MX') : '—'}
                            </td>
                            <td className="px-3 py-1.5 text-right font-mono text-slate-800">
                              {item.volDisp !== null ? item.volDisp.toFixed(3) : '—'}
                            </td>
                            <td className="px-3 py-1.5">
                              <span
                                className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                                  ok
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : 'bg-rose-50 text-rose-700'
                                }`}
                              >
                                {item.clasif}
                              </span>
                            </td>
                            <td className="px-3 py-1.5 text-right">
                              <button
                                type="button"
                                onClick={() =>
                                  onSelectCoordinates(item.centroid, `Cuenca ${item.nom}`)
                                }
                                className="text-[11px] font-semibold text-sky-700 hover:text-sky-900 hover:underline"
                              >
                                Ir al sitio
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* SECCIÓN 2: Control de Capas Hidrológicas sobre el Mapa (Vectores + WMS Oficiales + Importación GeoJSON/KML) */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-100">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Layers className="w-4 h-4 text-sky-600" />
              <span>2. Capas Cartográficas Hidrológicas en el Visor (Mapa 2D)</span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Activa superposiciones vectoriales en tiempo real, capas oficiales OGC WMS verificadas o importa archivos GeoJSON/KML de CONAGUA/INEGI.
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-500">Opacidad WMS:</span>
            <input
              type="range"
              min={0.2}
              max={1}
              step={0.05}
              value={overlayConfig.wmsOpacity}
              onChange={(e) =>
                onUpdateOverlayConfig({ wmsOpacity: Number(e.target.value) })
              }
              className="w-24 accent-sky-600"
              aria-label="Opacidad de capas WMS hidrológicas"
            />
            <span className="font-mono text-[11px] text-slate-700 w-9 text-right">
              {Math.round(overlayConfig.wmsOpacity * 100)}%
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Vectores interactivos */}
          <div className="space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Capas Vectoriales Interactivas
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 bg-slate-50/70 cursor-pointer hover:bg-slate-50">
                <input
                  type="checkbox"
                  checked={overlayConfig.showBasinPolygon}
                  onChange={(e) =>
                    onUpdateOverlayConfig({ showBasinPolygon: e.target.checked })
                  }
                  className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                />
                <span className="w-3 h-3 rounded-xs bg-sky-500/30 border-2 border-sky-700 shrink-0" />
                <span className="font-medium text-slate-800">Polígono Cuenca CONAGUA</span>
              </label>

              <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 bg-slate-50/70 cursor-pointer hover:bg-slate-50">
                <input
                  type="checkbox"
                  checked={overlayConfig.showOsmWaterways}
                  onChange={(e) =>
                    onUpdateOverlayConfig({ showOsmWaterways: e.target.checked })
                  }
                  className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                />
                <span className="w-3 h-0.5 bg-blue-600 shrink-0" />
                <span className="font-medium text-slate-800">Red Hidrográfica Local (OSM)</span>
              </label>

              <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 bg-slate-50/70 cursor-pointer hover:bg-slate-50">
                <input
                  type="checkbox"
                  checked={overlayConfig.showOsmWaterBodies}
                  onChange={(e) =>
                    onUpdateOverlayConfig({ showOsmWaterBodies: e.target.checked })
                  }
                  className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                />
                <span className="w-3 h-3 rounded-full bg-cyan-500/40 border border-cyan-700 shrink-0" />
                <span className="font-medium text-slate-800">Cuerpos de Agua y Presas</span>
              </label>

              <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200 bg-slate-50/70 cursor-pointer hover:bg-slate-50">
                <input
                  type="checkbox"
                  checked={overlayConfig.showSearchRadius}
                  onChange={(e) =>
                    onUpdateOverlayConfig({ showSearchRadius: e.target.checked })
                  }
                  className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                />
                <span className="w-3 h-3 rounded-full border border-dashed border-sky-500 shrink-0" />
                <span className="font-medium text-slate-800">
                  Radio de búsqueda ({state.searchRadiusKm} km)
                </span>
              </label>
            </div>

            {/* Importación local GeoJSON/KML */}
            <div className="pt-2">
              <div className="p-3 rounded-lg border border-dashed border-slate-300 bg-slate-50/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-800">
                    Cargar capa oficial local (GeoJSON / KML)
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Útil para superponer Subcuencas SIATL 1:50,000, Acuíferos o Presas descargados de CONAGUA/INEGI.
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".geojson,.json,.kml"
                    onChange={(e) => void handleFileChange(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 font-semibold text-xs transition"
                  >
                    <Upload className="w-3.5 h-3.5 text-sky-600" />
                    <span>Importar</span>
                  </button>
                  {importedLayer && (
                    <button
                      type="button"
                      onClick={onClearImportedLayer}
                      className="p-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 transition"
                      title="Quitar capa importada"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
              {importedLayer && (
                <div className="mt-1.5 text-[11px] text-emerald-700 font-medium flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Capa cargada: <strong>{importedLayer.fileName}</strong> ({importedLayer.featureCount} elementos · {importedLayer.format.toUpperCase()})
                  </span>
                </div>
              )}
              {state.importError && (
                <div className="mt-1.5 text-[11px] text-rose-700 font-medium flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{state.importError}</span>
                </div>
              )}
            </div>
          </div>

          {/* Capas oficiales OGC WMS */}
          <div className="space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Capas Oficiales OGC WMS (Mapa 2D — Sin claves API)
            </div>
            <div className="space-y-2">
              {HYDRO_WMS_LAYERS.map((wms) => {
                const isOn = overlayConfig.activeWmsLayers.includes(wms.id);
                return (
                  <label
                    key={wms.id}
                    className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition text-xs ${
                      isOn
                        ? 'bg-sky-50/70 border-sky-300 text-slate-900'
                        : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isOn}
                      onChange={() => onToggleWmsLayer(wms.id)}
                      className="mt-0.5 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                    />
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 flex flex-wrap items-center gap-1.5">
                        <span>{wms.label}</span>
                        <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                          {wms.agency}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                        {wms.description}
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* SECCIÓN 3: Red Hidrográfica Local y Cuerpos de Agua (Overpass OSM) */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-4 border-b border-slate-100">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Waves className="w-4 h-4 text-blue-600" />
              <span>
                3. Red Hidrográfica y Cuerpos de Agua en Radio de {state.searchRadiusKm} km
              </span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Consulta vectorial en vivo (OpenStreetMap Overpass API). Los elementos se trazan directamente sobre el mapa interactivo.
            </p>
          </div>
          {networkData && (
            <span className="text-[11px] text-slate-500 font-mono">
              Actualizado: {networkData.queriedAt}
            </span>
          )}
        </div>

        {state.networkStatus === 'loading' && (
          <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-600">
            <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
            <span>
              Consultando ríos, arroyos, canales, lagos, lagunas y presas en un radio de {state.searchRadiusKm} km...
            </span>
          </div>
        )}

        {state.networkStatus === 'error' && (
          <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center justify-between gap-3">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                {state.networkError || 'Los servidores públicos de Overpass tardaron demasiado en responder.'}{' '}
                Puedes reducir el radio de búsqueda o reintentar.
              </span>
            </div>
            <button
              type="button"
              onClick={onRefresh}
              className="px-2.5 py-1 rounded-md bg-white border border-amber-300 text-amber-900 font-semibold text-xs hover:bg-amber-100 shrink-0"
            >
              Reintentar
            </button>
          </div>
        )}

        {networkData && state.networkStatus !== 'loading' && (
          <div className="space-y-4">
            {/* Indicadores resumen */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
              <div className="p-3 rounded-lg bg-blue-50/60 border border-blue-200/70">
                <div className="text-[10px] font-bold uppercase text-blue-800">Corrientes</div>
                <div className="text-lg font-mono font-bold text-slate-900 mt-0.5">
                  {networkData.waterways.length}
                </div>
                <div className="text-[10px] text-slate-600">
                  {networkData.riverCount} ríos · {networkData.streamCount} arroyos · {networkData.canalCount} canales
                </div>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-[10px] font-bold uppercase text-slate-500">Longitud cauces</div>
                <div className="text-lg font-mono font-bold text-slate-900 mt-0.5">
                  {networkData.totalWaterwayLengthKm} <span className="text-xs font-normal">km</span>
                </div>
                <div className="text-[10px] text-slate-500">
                  Área radio: {networkData.searchAreaKm2} km²
                </div>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-[10px] font-bold uppercase text-slate-500">Densidad (OSM)</div>
                <div className="text-lg font-mono font-bold text-slate-900 mt-0.5">
                  {networkData.estimatedDrainageDensityKmPerKm2}{' '}
                  <span className="text-[11px] font-normal">km/km²</span>
                </div>
                <div className="text-[10px] text-slate-500">Sobre red mapeada</div>
              </div>

              <div className="p-3 rounded-lg bg-cyan-50/60 border border-cyan-200/70">
                <div className="text-[10px] font-bold uppercase text-cyan-800">Cuerpos de agua</div>
                <div className="text-lg font-mono font-bold text-slate-900 mt-0.5">
                  {networkData.waterBodyCount}
                </div>
                <div className="text-[10px] text-slate-600">
                  {networkData.damOrReservoirCount} presas / embalses
                </div>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 col-span-2 sm:col-span-1">
                <div className="text-[10px] font-bold uppercase text-slate-500">Cauce más cercano</div>
                <div className="text-xs font-bold text-slate-900 mt-1 truncate" title={networkData.nearestWaterway?.name}>
                  {networkData.nearestWaterway ? networkData.nearestWaterway.name : 'Ninguno'}
                </div>
                <div className="text-[10px] font-mono text-slate-600 mt-0.5">
                  {networkData.nearestWaterway
                    ? `${networkData.nearestWaterway.distanceKm} km (${networkData.nearestWaterway.bearingCompass})`
                    : 'Sin registros'}
                </div>
              </div>
            </div>

            {/* Tablas lado a lado: Red Hidrográfica + Cuerpos de Agua */}
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              {/* Tabla de Corrientes */}
              <div className="rounded-xl border border-slate-200 overflow-hidden flex flex-col">
                <div className="bg-slate-50 px-3.5 py-2 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800">
                    Red Hidrográfica ({filteredWaterways.length})
                  </span>
                  <div className="flex items-center gap-1 text-[11px]">
                    {(
                      [
                        ['all', 'Todos'],
                        ['river', 'Ríos'],
                        ['stream', 'Arroyos'],
                        ['canal', 'Canales'],
                      ] as const
                    ).map(([id, lbl]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setWaterwayFilter(id)}
                        className={`px-2 py-0.5 rounded font-medium transition ${
                          waterwayFilter === id
                            ? 'bg-blue-600 text-white'
                            : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredWaterways.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    No se encontraron corrientes para el filtro seleccionado dentro del radio de {state.searchRadiusKm} km.
                  </div>
                ) : (
                  <div className="max-h-72 overflow-y-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-100/80 text-[11px] text-slate-600 sticky top-0">
                        <tr>
                          <th className="px-3 py-2">Nombre / Cauce</th>
                          <th className="px-2 py-2">Tipo</th>
                          <th className="px-2 py-2 text-right">Long.</th>
                          <th className="px-2 py-2 text-right">Dist.</th>
                          <th className="px-2 py-2 text-right">Ir</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredWaterways.slice(0, 60).map((w) => (
                          <tr key={w.id} className="hover:bg-blue-50/40">
                            <td className="px-3 py-1.5">
                              <div className={`font-medium ${w.hasOfficialName ? 'text-slate-900' : 'text-slate-500 italic'}`}>
                                {w.name}
                              </div>
                              {w.intermittent !== 'unknown' && (
                                <span className="text-[10px] text-slate-500">
                                  {w.intermittent === 'perennial' ? 'Perenne' : 'Intermitente'}
                                </span>
                              )}
                            </td>
                            <td className="px-2 py-1.5 text-[11px] text-slate-600 whitespace-nowrap">
                              {w.kindLabel}
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono text-slate-700 whitespace-nowrap">
                              {w.lengthKm} km
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono text-slate-700 whitespace-nowrap">
                              {w.distanceKm} km {w.bearingCompass}
                            </td>
                            <td className="px-2 py-1.5 text-right">
                              <button
                                type="button"
                                onClick={() => {
                                  const mid = w.geometry[Math.floor(w.geometry.length / 2)];
                                  if (mid) {
                                    onSelectCoordinates({ lat: mid[0], lng: mid[1] }, w.name);
                                  }
                                }}
                                className="text-blue-600 hover:text-blue-900 p-1"
                                title="Centrar análisis sobre este cauce"
                              >
                                <MapPin className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Tabla de Cuerpos de Agua y Presas */}
              <div className="rounded-xl border border-slate-200 overflow-hidden flex flex-col">
                <div className="bg-slate-50 px-3.5 py-2 border-b border-slate-200 flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800">
                    Cuerpos de Agua, Lagos, Lagunas y Presas ({networkData.waterBodies.length})
                  </span>
                </div>

                {networkData.waterBodies.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    No se detectaron cuerpos de agua o presas mapeados en OSM dentro del radio de {state.searchRadiusKm} km.
                  </div>
                ) : (
                  <div className="max-h-72 overflow-y-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-100/80 text-[11px] text-slate-600 sticky top-0">
                        <tr>
                          <th className="px-3 py-2">Nombre</th>
                          <th className="px-2 py-2">Categoría</th>
                          <th className="px-2 py-2 text-right">Área aprox.</th>
                          <th className="px-2 py-2 text-right">Dist.</th>
                          <th className="px-2 py-2 text-right">Ir</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {networkData.waterBodies.slice(0, 50).map((wb) => (
                          <tr key={wb.id} className="hover:bg-cyan-50/40">
                            <td className="px-3 py-1.5">
                              <span className={`font-medium ${wb.hasOfficialName ? 'text-slate-900' : 'text-slate-500 italic'}`}>
                                {wb.name}
                              </span>
                            </td>
                            <td className="px-2 py-1.5 text-[11px] text-slate-600 whitespace-nowrap">
                              <span
                                className={`px-1.5 py-0.5 rounded font-medium ${
                                  wb.kind === 'dam' || wb.kind === 'reservoir'
                                    ? 'bg-amber-50 text-amber-800'
                                    : 'bg-cyan-50 text-cyan-800'
                                }`}
                              >
                                {wb.kindLabel}
                              </span>
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono text-slate-700 whitespace-nowrap">
                              {wb.areaHa !== null
                                ? wb.areaHa >= 100
                                  ? `${(wb.areaHa / 100).toFixed(2)} km²`
                                  : `${wb.areaHa.toFixed(1)} ha`
                                : '—'}
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono text-slate-700 whitespace-nowrap">
                              {wb.distanceKm} km {wb.bearingCompass}
                            </td>
                            <td className="px-2 py-1.5 text-right">
                              <button
                                type="button"
                                onClick={() => onSelectCoordinates(wb.center, wb.name)}
                                className="text-cyan-700 hover:text-cyan-950 p-1"
                                title="Centrar análisis en este cuerpo de agua"
                              >
                                <MapPin className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* SECCIÓN 4: Caudal Fluvial Modelado — Copernicus EMS GloFAS v4 */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-100">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              4. Caudal Fluvial Diario Modelado — Copernicus EMS GloFAS v4
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {dischargeData.sourceLabel} (30 días recientes + 7 días de pronóstico).
            </p>
          </div>
          {dischargeData.gridLatitude !== null && dischargeData.gridLongitude !== null && (
            <span className="text-[11px] font-mono text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
              Celda GloFAS: {dischargeData.gridLatitude.toFixed(3)}°, {dischargeData.gridLongitude.toFixed(3)}°
            </span>
          )}
        </div>

        {dischargeData.status === 'loading' && (
          <div className="py-5 flex items-center justify-center gap-2 text-xs text-slate-600">
            <Loader2 className="w-4 h-4 animate-spin text-sky-600" />
            <span>Consultando caudal modelado GloFAS v4...</span>
          </div>
        )}

        {dischargeData.status === 'error' && (
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
            No fue posible recuperar el caudal modelado GloFAS: {dischargeData.errorMessage}
          </div>
        )}

        {dischargeData.status === 'success' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="p-3 rounded-lg bg-sky-50/60 border border-sky-200/70">
                <div className="text-[10px] font-bold uppercase text-sky-800">Último caudal diario</div>
                <div className="text-lg font-mono font-bold text-slate-900 mt-0.5">
                  {dischargeData.latestDischargeM3s !== null
                    ? `${dischargeData.latestDischargeM3s.toLocaleString('es-MX')} m³/s`
                    : 'N/D'}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-[10px] font-bold uppercase text-slate-500">Media últimos 30 días</div>
                <div className="text-lg font-mono font-bold text-slate-900 mt-0.5">
                  {dischargeData.mean30dM3s !== null
                    ? `${dischargeData.mean30dM3s.toLocaleString('es-MX')} m³/s`
                    : 'N/D'}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-[10px] font-bold uppercase text-slate-500">Máximo últimos 30 días</div>
                <div className="text-lg font-mono font-bold text-slate-900 mt-0.5">
                  {dischargeData.max30dM3s !== null
                    ? `${dischargeData.max30dM3s.toLocaleString('es-MX')} m³/s`
                    : 'N/D'}
                </div>
              </div>
            </div>

            {dischargeChart && (
              <div className="w-full overflow-x-auto bg-slate-50/70 rounded-xl border border-slate-200 p-2">
                <svg
                  viewBox={`0 0 ${dischargeChart.w} ${dischargeChart.h}`}
                  className="w-full h-36 sm:h-40"
                  role="img"
                  aria-label="Gráfica de caudal fluvial modelado GloFAS v4"
                >
                  {dischargeChart.forecastX !== null && (
                    <rect
                      x={dischargeChart.forecastX}
                      y={dischargeChart.pad.top}
                      width={
                        dischargeChart.pad.left + dischargeChart.plotW - dischargeChart.forecastX
                      }
                      height={dischargeChart.plotH}
                      fill="rgba(14, 165, 233, 0.09)"
                    />
                  )}
                  {[0, 0.5, 1].map((frac) => {
                    const y = dischargeChart.pad.top + dischargeChart.plotH * (1 - frac);
                    const v = dischargeChart.maxV * frac;
                    return (
                      <g key={frac}>
                        <line
                          x1={dischargeChart.pad.left}
                          y1={y}
                          x2={dischargeChart.pad.left + dischargeChart.plotW}
                          y2={y}
                          stroke="#e2e8f0"
                          strokeWidth="1"
                        />
                        <text
                          x={dischargeChart.pad.left - 6}
                          y={y + 3}
                          textAnchor="end"
                          className="fill-slate-500 text-[9px] font-mono"
                        >
                          {v.toFixed(1)}
                        </text>
                      </g>
                    );
                  })}
                  <path d={dischargeChart.areaPath} fill="rgba(2, 132, 199, 0.16)" />
                  <path
                    d={dischargeChart.linePath}
                    fill="none"
                    stroke="#0369a1"
                    strokeWidth="2.2"
                  />
                  {dischargeChart.forecastX !== null && (
                    <line
                      x1={dischargeChart.forecastX}
                      y1={dischargeChart.pad.top}
                      x2={dischargeChart.forecastX}
                      y2={dischargeChart.pad.top + dischargeChart.plotH}
                      stroke="#0284c7"
                      strokeDasharray="4 3"
                      strokeWidth="1.2"
                    />
                  )}
                  <text
                    x={dischargeChart.pad.left}
                    y={dischargeChart.h - 6}
                    className="fill-slate-500 text-[9px] font-mono"
                  >
                    {dischargeChart.series[0]?.date}
                  </text>
                  <text
                    x={dischargeChart.pad.left + dischargeChart.plotW}
                    y={dischargeChart.h - 6}
                    textAnchor="end"
                    className="fill-slate-500 text-[9px] font-mono"
                  >
                    {dischargeChart.series[dischargeChart.series.length - 1]?.date} (Pronóstico)
                  </text>
                </svg>
              </div>
            )}

            <p className="text-[11px] text-slate-500 flex items-start gap-1.5">
              <Info className="w-3.5 h-3.5 text-sky-600 shrink-0 mt-0.5" />
              <span>{dischargeData.disclaimer}</span>
            </p>
          </div>
        )}
      </div>

      {/* SECCIÓN 5: Fuentes de Información y Alcance Técnico (Transparencia CONAGUA / GitHub Pages) */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <button
          type="button"
          onClick={() => setShowSourcesPanel((prev) => !prev)}
          className="w-full px-4 sm:px-5 py-3 bg-slate-50 hover:bg-slate-100/80 flex items-center justify-between text-left transition"
        >
          <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
            <ShieldAlert className="w-4 h-4 text-sky-700" />
            <span>Fuentes Oficiales Utilizadas y Alcance Técnico de Servicios CONAGUA</span>
          </div>
          {showSourcesPanel ? (
            <ChevronUp className="w-4 h-4 text-slate-500" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-500" />
          )}
        </button>

        {showSourcesPanel && (
          <div className="p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div className="space-y-2">
              <div className="font-bold text-emerald-800 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>Implementado y Verificado (100% compatible con GitHub Pages)</span>
              </div>
              <ul className="space-y-1.5 text-[11px] text-slate-600 leading-relaxed list-disc pl-4">
                <li>
                  <strong>CONAGUA — 757 Cuencas Hidrológicas, 37 RH y 13 RHA (DOF 21 sep 2020):</strong>{' '}
                  polígonos y atributos oficiales de disponibilidad media anual superficial extraídos de{' '}
                  <a
                    href="https://idefor.cnf.gob.mx/geoserver/ows"
                    target="_blank"
                    rel="noreferrer"
                    className="text-sky-700 underline inline-flex items-center gap-0.5"
                  >
                    CONAFOR SNIGF IDEFOR
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>{' '}
                  (<code>geonode:cuencas_disp2020_ll</code>) e indexados localmente para consulta instantánea sin CORS.
                </li>
                <li>
                  <strong>Capas cartográficas OGC WMS oficiales (Mapa 2D):</strong> Cuencas CONAGUA 2020 y Red Hidrográfica Nacional 1:250,000 vía CONAFOR IDEFOR; Etiquetas de Áreas de Captación vía{' '}
                  <span className="font-medium text-slate-700">INEGI SIATL (Antares)</span>.
                </li>
                <li>
                  <strong>Red Hidrográfica Local y Cuerpos de Agua / Presas en vivo:</strong> consulta vectorial georreferenciada vía{' '}
                  <span className="font-medium text-slate-700">OpenStreetMap Overpass API</span> (CORS abierto).
                </li>
                <li>
                  <strong>Caudal fluvial diario modelado:</strong>{' '}
                  <span className="font-medium text-slate-700">Copernicus EMS GloFAS v4</span> vía Open-Meteo Flood API (malla ~5 km, CORS abierto).
                </li>
                <li>
                  <strong>Importación local GeoJSON / KML:</strong> permite cargar y visualizar subcuencas SIATL 1:50,000, acuíferos o presas descargadas oficialmente.
                </li>
              </ul>
            </div>

            <div className="space-y-2">
              <div className="font-bold text-amber-800 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-600" />
                <span>No Consultable en Vivo desde Navegador Estático (y Motivo Técnico)</span>
              </div>
              <ul className="space-y-1.5 text-[11px] text-slate-600 leading-relaxed list-disc pl-4">
                <li>
                  <strong>Portales directos de CONAGUA</strong> (<code>sigagis.conagua.gob.mx</code>,{' '}
                  <code>sina.conagua.gob.mx</code>, <code>sinav30.conagua.gob.mx</code>): protegidos por firewall{' '}
                  <strong>Imperva Incapsula WAF</strong> (HTTP 403 / desafío JavaScript) y sin cabeceras{' '}
                  <code>Access-Control-Allow-Origin</code>. Por ello, una app estática en GitHub Pages no puede leer en vivo el monitoreo diario de presas SINA, estaciones hidrométricas BANDAS ni el registro REPDA sin un servidor proxy intermedio.
                </li>
                <li>
                  <strong>Subcuencas completas 1:50,000 SIATL en consulta atributiva (WFS/GetFeatureInfo):</strong>{' '}
                  los GeoServer de INEGI y CONAFOR no exponen CORS para peticiones <code>fetch()</code> desde otros dominios, y el dataset vectorial 1:50,000 nacional excede decenas de megabytes. Se resuelve mediante las capas WMS visuales + importación local GeoJSON/KML.
                </li>
                <li>
                  <strong>Geoportal CONABIO:</strong> presenta errores de negociación TLS heredada en navegadores modernos.
                </li>
              </ul>
              <div className="pt-1 flex items-center gap-2 text-[11px]">
                <Download className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                <span className="text-slate-600">
                  Portal oficial para descarga de shapefiles/GeoJSON:{' '}
                  <a
                    href="https://sina.conagua.gob.mx/sina/"
                    target="_blank"
                    rel="noreferrer"
                    className="text-sky-700 font-semibold underline"
                  >
                    SINA CONAGUA
                  </a>{' '}
                  y{' '}
                  <a
                    href="https://antares.inegi.org.mx/analisis/red_hidro/siatl/"
                    target="_blank"
                    rel="noreferrer"
                    className="text-sky-700 font-semibold underline"
                  >
                    INEGI SIATL
                  </a>
                  .
                </span>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
