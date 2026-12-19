import { ModuleControls } from '../ModuleControls';
import React, { useMemo, useRef, useState } from 'react';
import {
  Droplets,
  Layers,
  RefreshCw,
  Download,
  FileSpreadsheet,
  FileJson,
  FileText,
  ImageDown,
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
  Calendar,
  Eye,
  EyeOff,
} from 'lucide-react';
import type { Coordinates, LocationReport, OpenBasemapId } from '../../types';
import type {
  ConaguaReferenceYear,
  HydroOverlayConfig,
  HydroWmsLayerId,
  HydrologyAnalysisState,
  UserHydroLayerCategory,
} from '../../types/hydrology';
import { HYDRO_WMS_LAYERS } from '../../data/conaguaRegions';
import type { MapViewportSnapshot } from '../../utils/exportMapPng';
import {
  exportHydrologyCsv,
  exportHydrologyGeoJson,
} from '../../utils/hydrology/hydrologyService';
import { exportHydrologyPdf } from '../../utils/hydrology/exportHydrologyPdf';
import { exportHydrologyMapPng300Dpi } from '../../utils/hydrology/exportHydrologyMap';

interface HydrologyModuleProps {
  coordinates: Coordinates;
  report: LocationReport | null;
  state: HydrologyAnalysisState;
  activeBasemap: OpenBasemapId;
  getMapViewport: () => MapViewportSnapshot;
  onReferenceYearChange: (year: ConaguaReferenceYear) => void;
  onRefresh: () => void;
  onToggleWmsLayer: (layerId: HydroWmsLayerId) => void;
  onUpdateOverlayConfig: (patch: Partial<HydroOverlayConfig>) => void;
  onFitToBasin: () => void;
  onSelectCoordinates: (coords: Coordinates, customName?: string) => void;
  onImportUserVectorLayer: (category: UserHydroLayerCategory, file: File) => Promise<void>;
  onToggleUserLayerVisibility: (category: UserHydroLayerCategory, visible: boolean) => void;
  onFitToUserLayer: (category: UserHydroLayerCategory) => void;
  onClearUserVectorLayer: (category: UserHydroLayerCategory) => void;
  onClearAllUserVectorLayers: () => void;
  labelsConfig?: import('../../types/labels').GeographicLabelsConfig;
  activeAoi?: import('../../types/aoi').StudyAreaAoi | null;
  aoiStyle?: import('../../types/aoi').AoiStyleConfig;
}

interface UserLayerCategoryMeta {
  id: UserHydroLayerCategory;
  label: string;
  hint: string;
  swatchClass: string;
  badgeClass: string;
}

const USER_LAYER_CATEGORIES: UserLayerCategoryMeta[] = [
  {
    id: 'basins',
    label: 'Cuencas',
    hint: 'Polígonos de cuencas hidrográficas (CONAGUA, HydroBASINS o delimitación propia)',
    swatchClass: 'w-3 h-3 rounded-xs bg-indigo-500/20 border-2 border-indigo-700 shrink-0',
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  },
  {
    id: 'subbasins',
    label: 'Subcuencas',
    hint: 'Subcuencas o microcuencas de detalle (p. ej. INEGI SIATL 1:50,000)',
    swatchClass: 'w-3 h-3 rounded-xs bg-violet-500/20 border-2 border-dashed border-violet-600 shrink-0',
    badgeClass: 'bg-violet-50 text-violet-800 border-violet-200',
  },
  {
    id: 'waterways',
    label: 'Red hídrica',
    hint: 'Corrientes superficiales, ríos, arroyos y canales (INEGI, HydroRIVERS o propio)',
    swatchClass: 'w-3.5 h-0.5 bg-blue-700 rounded-full shrink-0',
    badgeClass: 'bg-blue-50 text-blue-800 border-blue-200',
  },
  {
    id: 'waterBodies',
    label: 'Cuerpos de agua',
    hint: 'Lagos, lagunas, presas, embalses y humedales (INEGI, HydroLAKES o propio)',
    swatchClass: 'w-3 h-3 rounded-full bg-cyan-500/35 border border-cyan-700 shrink-0',
    badgeClass: 'bg-cyan-50 text-cyan-800 border-cyan-200',
  },
];

export const HydrologyModule: React.FC<HydrologyModuleProps> = ({
  coordinates,
  report,
  state,
  activeBasemap,
  getMapViewport,
  onReferenceYearChange,
  onRefresh,
  onToggleWmsLayer,
  onUpdateOverlayConfig,
  onFitToBasin,
  onSelectCoordinates,
  onImportUserVectorLayer,
  onToggleUserLayerVisibility,
  onFitToUserLayer,
  onClearUserVectorLayer,
  onClearAllUserVectorLayers,
  labelsConfig,
  activeAoi,
  aoiStyle,
}) => {
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [isExportingMapPng, setIsExportingMapPng] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [showRhBasinsList, setShowRhBasinsList] = useState(false);
  const [showSourcesPanel, setShowSourcesPanel] = useState(true);
  const [uploadingCategory, setUploadingCategory] = useState<UserHydroLayerCategory | null>(null);

  const fileInputRefs = useRef<Record<UserHydroLayerCategory, HTMLInputElement | null>>({
    basins: null,
    subbasins: null,
    waterways: null,
    waterBodies: null,
  });

  const {
    basinMatch,
    dischargeData,
    overlayConfig,
    userVectorLayers,
    userVectorLayerVisibility,
    importedLayer,
    referenceYear,
  } = state;

  const loadedUserLayersCount = useMemo(
    () => USER_LAYER_CATEGORIES.filter((cat) => Boolean(userVectorLayers[cat.id])).length,
    [userVectorLayers]
  );

  const localityName = report?.localityName || 'Sitio de estudio';

  const handleExportMapPng = async () => {
    setIsExportingMapPng(true);
    setExportError(null);
    setExportNotice(null);
    try {
      const { wmsCorsNotice, labelsWarning } = await exportHydrologyMapPng300Dpi({
        coordinates,
        localityName,
        viewport: getMapViewport(),
        activeBasemap,
        basinMatch,
        network: null,
        discharge: dischargeData,
        overlayConfig,
        importedLayer,
        userVectorLayers,
        userVectorLayerVisibility,
        labelsConfig,
        aoi: activeAoi ?? null,
        aoiStyle,
      });
      const combinedNotice = [wmsCorsNotice, labelsWarning].filter(Boolean).join(' ');
      if (combinedNotice) setExportNotice(combinedNotice);
    } catch (err) {
      setExportError(
        err instanceof Error
          ? err.message
          : 'Ocurrió un error al generar el mapa hidrológico PNG a 300 DPI.'
      );
    } finally {
      setIsExportingMapPng(false);
    }
  };

  const handleExportPdf = async () => {
    setIsExportingPdf(true);
    setExportError(null);
    setExportNotice(null);
    try {
      const { wmsCorsNotice } = await exportHydrologyPdf({
        coordinates,
        report,
        labelsConfig,
        basinMatch,
        network: null,
        discharge: dischargeData,
        overlayConfig,
        importedLayer,
        userVectorLayers,
        userVectorLayerVisibility,
        activeBasemap,
        viewport: getMapViewport(),
        aoi: activeAoi ?? null,
        aoiStyle,
      });
      if (wmsCorsNotice) setExportNotice(wmsCorsNotice);
    } catch (err) {
      setExportError(
        err instanceof Error
          ? err.message
          : 'Ocurrió un error al generar el reporte hidrológico PDF.'
      );
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleCategoryFileChange = async (
    category: UserHydroLayerCategory,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingCategory(category);
    try {
      await onImportUserVectorLayer(category, file);
    } finally {
      setUploadingCategory(null);
      const inputEl = fileInputRefs.current[category];
      if (inputEl) inputEl.value = '';
    }
  };

  // Gráfica SVG de caudal modelado GloFAS v4 con banda de incertidumbre P25–P75 y separación histórico/pronóstico
  const dischargeChart = useMemo(() => {
    const series = dischargeData.series;
    if (dischargeData.status !== 'success' || series.length < 2) return null;
    const allVals = series
      .flatMap((p) => [p.dischargeM3s, p.p75M3s, p.p25M3s])
      .filter((v): v is number => v !== null && Number.isFinite(v));
    if (allVals.length < 2) return null;

    const w = 640;
    const h = 165;
    const pad = { top: 16, right: 16, bottom: 26, left: 48 };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;
    const maxV = Math.max(...allVals, 0.1) * 1.15;

    const xForIdx = (idx: number) => pad.left + (idx / (series.length - 1)) * plotW;
    const yForVal = (v: number) => pad.top + plotH - (v / maxV) * plotH;

    const pastPts: Array<{ x: number; y: number }> = [];
    const forecastPts: Array<{ x: number; y: number }> = [];
    const bandUpper: Array<{ x: number; y: number }> = [];
    const bandLower: Array<{ x: number; y: number }> = [];

    series.forEach((pt, idx) => {
      const x = xForIdx(idx);
      if (pt.dischargeM3s !== null) {
        const y = yForVal(pt.dischargeM3s);
        if (pt.isForecast) forecastPts.push({ x, y });
        else pastPts.push({ x, y });
      }
      if (pt.p25M3s !== null && pt.p75M3s !== null) {
        bandUpper.push({ x, y: yForVal(pt.p75M3s) });
        bandLower.push({ x, y: yForVal(pt.p25M3s) });
      }
    });

    const toLine = (pts: Array<{ x: number; y: number }>) =>
      pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');

    const pastLinePath = toLine(pastPts);
    const forecastConnected =
      pastPts.length > 0 && forecastPts.length > 0
        ? [pastPts[pastPts.length - 1], ...forecastPts]
        : forecastPts;
    const forecastLinePath = toLine(forecastConnected);

    const bandPath =
      bandUpper.length >= 2
        ? `${toLine(bandUpper)} ${[...bandLower]
            .reverse()
            .map((p) => `L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
            .join(' ')} Z`
        : '';

    const forecastIdx = series.findIndex((s) => s.isForecast);
    const forecastX = forecastIdx >= 0 ? xForIdx(forecastIdx) : null;

    return {
      w,
      h,
      pad,
      plotW,
      plotH,
      maxV,
      pastLinePath,
      forecastLinePath,
      bandPath,
      forecastX,
      series,
    };
  }, [dischargeData]);

  const activeAvail = basinMatch?.activeAvailability ?? null;
  const isAvailable = activeAvail?.clasif.toLowerCase().includes('con disponibilidad') ?? false;
  const topologyAudit = basinMatch?.topologyAudit ?? state.datasetMeta?.topologyAudit ?? null;
  const isRefreshing = state.basinStatus === 'loading' || dischargeData.status === 'loading';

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
                Módulo Hidrológico — Regiones, Cuencas, Capas Vectoriales y Caudal Modelado
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Encuadre oficial CONAGUA (757 cuencas: DOF 28 dic 2023 y referencia histórica DOF 21 sep 2020), capas WMS CONAFOR/INEGI, carga de archivos vectoriales del usuario (cuencas, subcuencas, red hídrica y cuerpos de agua) y caudal modelado GloFAS v4.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onRefresh}
              disabled={isRefreshing}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition disabled:opacity-60"
              title="Actualizar consulta hidrológica (CONAGUA y GloFAS v4)"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-sky-600' : ''}`}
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

            {/* Botones de exportación coherentes */}
            <div className="flex flex-wrap items-center gap-1 border-l border-slate-200 pl-2">
              <button
                type="button"
                onClick={() =>
                  exportHydrologyCsv(
                    coordinates,
                    localityName,
                    basinMatch,
                    null,
                    dischargeData,
                    userVectorLayers
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition"
                title="Descargar ficha hidrológica, capas vectoriales cargadas y caudal GloFAS en CSV"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                <span>CSV</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  exportHydrologyGeoJson(
                    coordinates,
                    localityName,
                    basinMatch,
                    null,
                    dischargeData,
                    userVectorLayers
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition"
                title="Descargar cuenca CONAGUA, celda GloFAS y capas vectoriales del usuario en GeoJSON RFC 7946"
              >
                <FileJson className="w-3.5 h-3.5 text-sky-600" />
                <span>GeoJSON</span>
              </button>
              <button
                type="button"
                onClick={() => void handleExportMapPng()}
                disabled={isExportingMapPng}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-900 text-xs font-semibold transition disabled:opacity-60"
                title="Exportar lámina cartográfica hidrológica dedicada en PNG a 300 DPI"
              >
                {isExportingMapPng ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600" />
                ) : (
                  <ImageDown className="w-3.5 h-3.5 text-sky-700" />
                )}
                <span>{isExportingMapPng ? 'Mapa...' : 'Mapa PNG 300 DPI'}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleExportPdf()}
                disabled={isExportingPdf}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition disabled:opacity-60"
                title="Exportar reporte técnico hidrológico en PDF a 300 DPI con mapa hidrológico dedicado"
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

        {exportNotice && (
          <div className="mt-3 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
            <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>{exportNotice}</span>
          </div>
        )}

        {exportError && (
          <div className="mt-3 p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{exportError}</span>
          </div>
        )}
      </div>

      {activeAoi && (
        <div className="bg-sky-50/80 border border-sky-200 rounded-xl px-4 py-2.5 text-xs text-sky-950 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-start gap-2 min-w-0">
            <Info className="w-4 h-4 text-sky-700 shrink-0 mt-0.5" />
            <div className="min-w-0 leading-snug">
              <span className="font-semibold">AOI activo en mapa: {activeAoi.name}</span>{' '}
              <span className="font-mono text-[11px] text-sky-800">
                ({activeAoi.areaKm2.toLocaleString('es-MX', { maximumFractionDigits: 2 })} km²)
              </span>
              . El contorno del AOI se mantiene visible como referencia y se incluye en el mapa e
              informe hidrológico PDF.
            </div>
          </div>
          <button
            type="button"
            onClick={() => onSelectCoordinates(activeAoi.centroid, `AOI: ${activeAoi.name}`)}
            className="px-2.5 py-1 rounded-md bg-white hover:bg-sky-100 border border-sky-300 text-sky-900 text-[11px] font-semibold transition shrink-0"
          >
            Identificar cuenca en centroide del AOI
          </button>
        </div>
      )}

      {/* SECCIÓN 1: Encuadre Hidrológico Oficial CONAGUA (DOF 2023 + Histórico 2020) */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-3 mb-4 border-b border-slate-100">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Compass className="w-4 h-4 text-sky-600" />
              <span>1. Delimitación Oficial CONAGUA — Región, Cuenca y Disponibilidad Superficial</span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Catálogo nacional de 757 cuencas (37 RH, 13 RHA) con disponibilidad oficial vigente <strong>DOF 28 dic 2023</strong> y referencia histórica <strong>DOF 21 sep 2020</strong>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Selector de año de referencia CONAGUA */}
            <ModuleControls>
<div
              className="inline-flex items-center rounded-lg bg-slate-100 border border-slate-200 p-0.5 text-[11px]"
              role="group"
              aria-label="Año de referencia de disponibilidad CONAGUA"
            >
              <span className="px-2 text-slate-500 font-medium inline-flex items-center gap-1">
                <Calendar className="w-3 h-3" />
                Ref.:
              </span>
              {([2023, 2020] as ConaguaReferenceYear[]).map((yr) => (
                <button
                  key={yr}
                  type="button"
                  aria-pressed={referenceYear === yr}
                  onClick={() => onReferenceYearChange(yr)}
                  className={`px-2.5 py-1 rounded-md font-semibold transition ${
                    referenceYear === yr
                      ? 'bg-sky-700 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {yr === 2023 ? 'DOF 2023 (Vigente)' : 'DOF 2020 (Hist.)'}
                </button>
              ))}
            </div>
</ModuleControls>

            {basinMatch && activeAvail && (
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
                <span>{activeAvail.clasif}</span>
              </span>
            )}
          </div>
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
                Sin pertenencia espacial a las 757 cuencas oficiales de CONAGUA (punto fuera de límites).
              </p>
              <p className="text-amber-800 mt-1">
                No se asigna ninguna cuenca aproximada a puntos alejados de la delimitación oficial. Puedes cargar tus propios archivos vectoriales (cuencas, subcuencas, red hídrica y cuerpos de agua) en la sección 2 y consultar el caudal modelado internacional (Copernicus GloFAS v4) en la sección 3.
              </p>
            </div>
          </div>
        )}

        {state.basinStatus === 'success' && basinMatch && activeAvail && (
          <div className="space-y-4">
            {/* Indicador explícito de calidad de identificación espacial */}
            <div
              className={`px-3.5 py-2.5 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
                basinMatch.isApproximateAssignment
                  ? 'bg-amber-50 border-amber-300 text-amber-900'
                  : 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
              }`}
            >
              <div className="flex items-start gap-2">
                {basinMatch.isApproximateAssignment ? (
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                )}
                <div>
                  <span className="font-bold">
                    Calidad de identificación espacial: {basinMatch.identificationQualityLabel}
                  </span>
                  {basinMatch.isApproximateAssignment ? (
                    <span className="ml-1.5 text-amber-800">
                      (El punto se localiza a {basinMatch.distanceToBoundaryKm.toFixed(3)} km fuera del contorno generalizado; asignado por proximidad costera/limítrofe ≤ 2 km — verificar con cartografía 1:50,000.)
                    </span>
                  ) : (
                    <span className="ml-1.5 text-emerald-800">
                      (El punto cae estrictamente dentro del polígono topológicamente validado de la cuenca.)
                    </span>
                  )}
                </div>
              </div>
              {topologyAudit && (
                <span className="text-[10px] font-mono text-slate-600 bg-white/80 px-2 py-0.5 rounded border border-slate-200">
                  Topología: {topologyAudit.invalidGeometriesCount}/{topologyAudit.validatedBasins} inválidas · tol. ~{topologyAudit.approxToleranceMeters} m (cartografía generalizada)
                </span>
              )}
            </div>

            {/* Tarjetas jerárquicas: RH -> RHA -> Cuenca -> Unidad DOF 2020 */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="p-3.5 rounded-xl bg-sky-50/60 border border-sky-200/80">
                <div className="text-[10px] font-bold uppercase tracking-wider text-sky-700">
                  Región Hidrológica (RH)
                </div>
                <div className="text-base font-bold text-slate-900 mt-1">
                  {basinMatch.region.code} — {basinMatch.region.name}
                </div>
                <div className="text-[11px] text-slate-600 mt-1.5">
                  Vertiente: <strong>{basinMatch.region.vertiente}</strong>
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  {basinMatch.sameRhBasinsCount} cuencas en esta RH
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
                  Área oficial:{' '}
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
                  Atributo Unidad DOF 2020 (No SIATL 1:50k)
                </div>
                <div className="text-sm font-bold text-slate-900 mt-1">
                  {basinMatch.basin.subNom || basinMatch.basin.nom}
                </div>
                <div className="text-[11px] font-mono text-slate-600 mt-0.5">
                  id_subcue (catálogo DOF): {basinMatch.basin.subId}
                </div>
                <div className="text-[10px] text-slate-500 mt-1 leading-snug">
                  Atributo administrativo del catálogo DOF 2020; <strong>no equivale</strong> a una delimitación independiente de subcuenca INEGI SIATL 1:50,000. Para subcuencas de detalle, sube tu archivo vectorial abajo.
                </div>
              </div>
            </div>

            {/* Disponibilidad Superficial Oficial con Comparativa Histórica 2023 vs 2020 */}
            <div className="p-4 rounded-xl bg-slate-900 text-slate-100 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-sky-300 font-semibold">
                    Disponibilidad Media Anual de Aguas Superficiales (CONAGUA — DOF {activeAvail.fechaDof})
                  </div>
                  <div className="mt-1 flex flex-wrap items-baseline gap-3">
                    <span className="text-2xl font-mono font-bold text-white">
                      {activeAvail.volDisp !== null
                        ? `${activeAvail.volDisp.toLocaleString('es-MX', {
                            minimumFractionDigits: 3,
                            maximumFractionDigits: 3,
                          })} hm³/año`
                        : 'No reportado'}
                    </span>
                    <span className="text-xs text-slate-300">
                      (1 hm³ = 1 millón de m³ anuales)
                    </span>
                  </div>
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

              {/* Comparativa 2023 vs 2020 y parámetros de balance NOM-011 */}
              <div className="pt-2.5 border-t border-slate-800 grid grid-cols-1 md:grid-cols-3 gap-2.5 text-[11px]">
                <div className="bg-slate-800/70 rounded-lg px-3 py-2">
                  <span className="text-slate-400 block text-[10px] uppercase">DOF 28 dic 2023 (Vigente)</span>
                  <span className="font-mono font-bold text-white">
                    {basinMatch.availability2023?.volDisp !== null &&
                    basinMatch.availability2023?.volDisp !== undefined
                      ? `${basinMatch.availability2023.volDisp.toFixed(3)} hm³/año`
                      : 'N/D'}
                  </span>
                  <span className="block text-[10px] text-slate-300">
                    {basinMatch.availability2023?.clasif ?? '—'}
                  </span>
                </div>

                <div className="bg-slate-800/70 rounded-lg px-3 py-2">
                  <span className="text-slate-400 block text-[10px] uppercase">DOF 21 sep 2020 (Histórico)</span>
                  <span className="font-mono font-bold text-slate-200">
                    {basinMatch.availability2020?.volDisp !== null &&
                    basinMatch.availability2020?.volDisp !== undefined
                      ? `${basinMatch.availability2020.volDisp.toFixed(3)} hm³/año`
                      : 'N/D'}
                  </span>
                  <span className="block text-[10px] text-slate-400">
                    {basinMatch.availability2020?.clasif ?? '—'}
                  </span>
                </div>

                <div className="bg-slate-800/70 rounded-lg px-3 py-2">
                  <span className="text-slate-400 block text-[10px] uppercase">Cambio 2023 vs. 2020 / Balance</span>
                  <span
                    className={`font-mono font-bold ${
                      basinMatch.deltaVolDisp2023vs2020 === null
                        ? 'text-slate-300'
                        : basinMatch.deltaVolDisp2023vs2020 >= 0
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                    }`}
                  >
                    {basinMatch.deltaVolDisp2023vs2020 !== null
                      ? `${basinMatch.deltaVolDisp2023vs2020 >= 0 ? '+' : ''}${basinMatch.deltaVolDisp2023vs2020.toFixed(3)} hm³/año`
                      : 'Sin cambio comparable'}
                  </span>
                  {activeAvail.cp !== undefined && activeAvail.cp !== null && (
                    <span className="block text-[10px] text-slate-400 font-mono">
                      Cp: {activeAvail.cp} · Ab: {activeAvail.ab ?? '—'} · Rxy: {activeAvail.rxy ?? '—'} hm³
                    </span>
                  )}
                </div>
              </div>

              {activeAvail.nota && (
                <p className="text-[11px] text-amber-300 leading-snug">
                  <strong>Nota DOF ({activeAvail.ano}):</strong> {activeAvail.nota}
                </p>
              )}
              {topologyAudit && (
                <p className="text-[10px] text-slate-400 leading-snug">
                  <strong>Escala cartográfica:</strong> {topologyAudit.cartographicUseNote}
                </p>
              )}
            </div>

            {/* Lista desplegable de cuencas de la misma Región Hidrológica */}
            {showRhBasinsList && (
              <div className="rounded-xl border border-slate-200 overflow-hidden">
                <div className="bg-slate-50 px-3.5 py-2 border-b border-slate-200 flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700">
                    Cuencas de {basinMatch.region.code} — {basinMatch.region.name} ({basinMatch.sameRhBasinsCount}) · Edición DOF {basinMatch.selectedYear}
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
                        <th className="px-3 py-2 text-right">Disp. {basinMatch.selectedYear} (hm³/año)</th>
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

      {/* SECCIÓN 2: Control de Capas Hidrológicas y Archivos Vectoriales del Usuario sobre el Mapa 2D */}
      <ModuleControls>
<div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-4 border-b border-slate-100">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Layers className="w-4 h-4 text-sky-600" />
              <span>2. Capas Cartográficas Hidrológicas y Archivos Vectoriales del Usuario (Mapa 2D)</span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Activa capas oficiales OGC WMS o sube tus propios archivos vectoriales (<code>.geojson</code>, <code>.json</code>, <code>.kml</code> o <code>.fgb</code> FlatGeobuf) de cuencas, subcuencas, red hídrica y cuerpos de agua para visualizarlos en el mapa y exportarlos.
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

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Columna izquierda: Capas base interactivas + Carga de archivos vectoriales del usuario */}
          <div className="lg:col-span-7 space-y-4">
            {/* Capas vectoriales integradas */}
            <div className="space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Capas Vectoriales de Referencia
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
                    checked={overlayConfig.showGlofasCell}
                    onChange={(e) =>
                      onUpdateOverlayConfig({ showGlofasCell: e.target.checked })
                    }
                    className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
                  />
                  <span className="w-3.5 h-3 rounded-xs bg-amber-400/25 border border-dashed border-amber-600 shrink-0" />
                  <span className="font-medium text-slate-800">
                    Celda efectiva GloFAS v4 (~5 km)
                  </span>
                </label>
              </div>
            </div>

            {/* Carga de archivos vectoriales del usuario por categoría */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Archivos Vectoriales del Usuario (Cuencas, Subcuencas, Red Hídrica y Cuerpos de Agua)
                </div>
                {loadedUserLayersCount > 0 && (
                  <button
                    type="button"
                    onClick={onClearAllUserVectorLayers}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-700 hover:text-rose-900"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Quitar todas ({loadedUserLayersCount})</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {USER_LAYER_CATEGORIES.map((cat) => {
                  const loaded = userVectorLayers[cat.id];
                  const isVisible = userVectorLayerVisibility[cat.id] !== false;
                  const isBusy = uploadingCategory === cat.id;

                  return (
                    <div
                      key={cat.id}
                      className={`p-3 rounded-xl border transition text-xs flex flex-col justify-between gap-2.5 ${
                        loaded
                          ? 'bg-white border-slate-300 shadow-2xs'
                          : 'bg-slate-50/70 border-dashed border-slate-300'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className={cat.swatchClass} />
                            <span className="font-bold text-slate-900">{cat.label}</span>
                          </div>
                          {loaded && (
                            <span
                              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${cat.badgeClass}`}
                            >
                              {loaded.format.toUpperCase()} · {loaded.featureCount.toLocaleString('es-MX')}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 leading-snug">{cat.hint}</p>

                        {loaded && (
                          <div className="pt-1 text-[11px] text-emerald-900 bg-emerald-50/70 border border-emerald-200 rounded-lg px-2 py-1 flex items-center gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                            <span className="truncate font-medium" title={loaded.fileName}>
                              {loaded.fileName}
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-slate-100">
                        <input
                          ref={(el) => {
                            fileInputRefs.current[cat.id] = el;
                          }}
                          type="file"
                          accept=".fgb,.geojson,.json,.kml"
                          onChange={(e) => void handleCategoryFileChange(cat.id, e)}
                          className="hidden"
                        />
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => fileInputRefs.current[cat.id]?.click()}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 font-semibold text-[11px] transition disabled:opacity-60"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600" />
                          ) : (
                            <Upload className="w-3.5 h-3.5 text-sky-600" />
                          )}
                          <span>{loaded ? 'Reemplazar' : 'Subir archivo'}</span>
                        </button>

                        {loaded && (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => onToggleUserLayerVisibility(cat.id, !isVisible)}
                              className={`p-1.5 rounded-lg border transition ${
                                isVisible
                                  ? 'border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100'
                                  : 'border-slate-200 bg-slate-100 text-slate-500 hover:bg-slate-200'
                              }`}
                              title={isVisible ? 'Ocultar capa en el mapa' : 'Mostrar capa en el mapa'}
                              aria-label={isVisible ? `Ocultar ${cat.label}` : `Mostrar ${cat.label}`}
                            >
                              {isVisible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                            </button>
                            <button
                              type="button"
                              onClick={() => onFitToUserLayer(cat.id)}
                              className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 transition"
                              title={`Centrar mapa en ${cat.label}`}
                              aria-label={`Centrar mapa en ${cat.label}`}
                            >
                              <Crosshair className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onClearUserVectorLayer(cat.id)}
                              className="p-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 transition"
                              title={`Eliminar archivo de ${cat.label}`}
                              aria-label={`Eliminar archivo de ${cat.label}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <p className="text-[10px] text-slate-500 leading-snug">
                Formatos admitidos: <strong>GeoJSON</strong> (<code>.geojson</code>, <code>.json</code>), <strong>KML</strong> (<code>.kml</code>, preservando anillos interiores/islas) y <strong>FlatGeobuf</strong> (<code>.fgb</code>) en coordenadas WGS84. Todo el procesamiento se realiza localmente en el navegador y las capas visibles se incluyen en el mapa 2D, PNG 300 DPI, PDF 300 DPI y GeoJSON.
              </p>

              {state.importError && (
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-[11px] text-rose-700 font-medium flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{state.importError}</span>
                </div>
              )}
            </div>
          </div>

          {/* Columna derecha: Capas oficiales OGC WMS */}
          <div className="lg:col-span-5 space-y-2">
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
            <p className="text-[10px] text-slate-500 leading-snug">
              Nota: Las capas WMS externas se visualizan en el mapa 2D pero bloquean lectura CORS en Canvas; las exportaciones PNG/PDF integran el polígono CONAGUA, la celda GloFAS y tus capas vectoriales cargadas localmente.
            </p>
          </div>
        </div>
      </div>

</ModuleControls>
      {/* SECCIÓN 3: Caudal Fluvial Modelado — Copernicus EMS GloFAS v4 */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-100">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              3. Caudal Fluvial Diario Modelado — Copernicus EMS GloFAS v4
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {dischargeData.sourceLabel} — <strong>Dato modelado</strong> (no estación hidrométrica BANDAS). Histórico modelado (30 d) separado de pronóstico (7 d) con banda intercuartil P25–P75.
            </p>
          </div>
          {dischargeData.gridLatitude !== null && dischargeData.gridLongitude !== null && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
              <span className="text-amber-900 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                Celda GloFAS: {dischargeData.gridLatitude.toFixed(3)}°, {dischargeData.gridLongitude.toFixed(3)}°
                {dischargeData.distanceToGridKm !== null && (
                  <>
                    {' '}
                    (a {dischargeData.distanceToGridKm} km {dischargeData.bearingToGridCompass})
                  </>
                )}
              </span>
            </div>
          )}
        </div>

        {dischargeData.status === 'loading' && (
          <div className="py-5 flex items-center justify-center gap-2 text-xs text-slate-600">
            <Loader2 className="w-4 h-4 animate-spin text-sky-600" />
            <span>Consultando caudal modelado GloFAS v4...</span>
          </div>
        )}

        {dischargeData.status === 'no_data' && (
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 flex items-center gap-2">
            <Info className="w-4 h-4 text-slate-500 shrink-0" />
            <span>
              {dischargeData.errorMessage ||
                'Sin días válidos de caudal modelado GloFAS para esta celda (no se muestran ceros ficticios).'}
            </span>
          </div>
        )}

        {dischargeData.status === 'error' && (
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
            No fue posible recuperar el caudal modelado GloFAS: {dischargeData.errorMessage}
          </div>
        )}

        {dischargeData.status === 'success' && (
          <div className="space-y-3">
            {/* Separación clara: Histórico modelado vs Incertidumbre ensamble vs Pronóstico */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="p-3 rounded-lg bg-sky-50/60 border border-sky-200/70">
                <div className="text-[10px] font-bold uppercase text-sky-800">
                  Último caudal modelado
                </div>
                <div className="text-lg font-mono font-bold text-slate-900 mt-0.5">
                  {dischargeData.latestDischargeM3s !== null
                    ? `${dischargeData.latestDischargeM3s.toLocaleString('es-MX')} m³/s`
                    : 'N/D'}
                </div>
                <div className="text-[10px] text-slate-600 font-mono">
                  Mediana: {dischargeData.latestMedianM3s ?? 'N/D'} m³/s
                </div>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-[10px] font-bold uppercase text-slate-500">
                  Incertidumbre ensamble (últ. día)
                </div>
                <div className="text-sm font-mono font-bold text-slate-900 mt-1">
                  P25–P75:{' '}
                  {dischargeData.latestP25M3s !== null && dischargeData.latestP75M3s !== null
                    ? `${dischargeData.latestP25M3s}–${dischargeData.latestP75M3s} m³/s`
                    : 'N/D'}
                </div>
                <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                  Min–Max:{' '}
                  {dischargeData.latestMinM3s !== null && dischargeData.latestMaxM3s !== null
                    ? `${dischargeData.latestMinM3s}–${dischargeData.latestMaxM3s} m³/s`
                    : 'N/D'}
                </div>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div className="text-[10px] font-bold uppercase text-slate-500">
                  Histórico modelado ({dischargeData.validPastDays}/{dischargeData.totalPastDays} d)
                </div>
                <div className="text-sm font-mono font-bold text-slate-900 mt-1">
                  Media: {dischargeData.mean30dM3s !== null ? `${dischargeData.mean30dM3s} m³/s` : 'N/D'}
                </div>
                <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                  Máx. 30 d: {dischargeData.max30dM3s !== null ? `${dischargeData.max30dM3s} m³/s` : 'N/D'}
                </div>
              </div>

              <div className="p-3 rounded-lg bg-indigo-50/50 border border-indigo-200/70">
                <div className="text-[10px] font-bold uppercase text-indigo-800">
                  Pronóstico modelado ({dischargeData.validForecastDays}/{dischargeData.totalForecastDays} d)
                </div>
                <div className="text-sm font-mono font-bold text-slate-900 mt-1">
                  Media: {dischargeData.forecastMeanM3s !== null ? `${dischargeData.forecastMeanM3s} m³/s` : 'N/D'}
                </div>
                <div className="text-[10px] text-slate-600 font-mono mt-0.5">
                  Máx. 7 d: {dischargeData.forecastMaxM3s !== null ? `${dischargeData.forecastMaxM3s} m³/s` : 'N/D'}
                </div>
              </div>
            </div>

            {dischargeChart && (
              <div className="w-full overflow-x-auto bg-slate-50/70 rounded-xl border border-slate-200 p-2">
                <div className="flex flex-wrap items-center gap-3 px-2 pb-1 text-[10px] text-slate-600">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-3 h-0.5 bg-sky-700 inline-block" /> Histórico modelado
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-3 h-0.5 border-t-2 border-dashed border-indigo-600 inline-block" /> Pronóstico (7 d)
                  </span>
                  {dischargeChart.bandPath && (
                    <span className="inline-flex items-center gap-1">
                      <span className="w-3 h-2 bg-sky-400/30 border border-sky-400/50 inline-block rounded-xs" /> Banda P25–P75
                    </span>
                  )}
                </div>
                <svg
                  viewBox={`0 0 ${dischargeChart.w} ${dischargeChart.h}`}
                  className="w-full h-36 sm:h-40"
                  role="img"
                  aria-label="Gráfica de caudal fluvial modelado GloFAS v4 con banda P25-P75"
                >
                  {dischargeChart.forecastX !== null && (
                    <rect
                      x={dischargeChart.forecastX}
                      y={dischargeChart.pad.top}
                      width={
                        dischargeChart.pad.left + dischargeChart.plotW - dischargeChart.forecastX
                      }
                      height={dischargeChart.plotH}
                      fill="rgba(99, 102, 241, 0.08)"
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
                  {dischargeChart.bandPath && (
                    <path d={dischargeChart.bandPath} fill="rgba(56, 189, 248, 0.25)" />
                  )}
                  {dischargeChart.pastLinePath && (
                    <path
                      d={dischargeChart.pastLinePath}
                      fill="none"
                      stroke="#0369a1"
                      strokeWidth="2.2"
                    />
                  )}
                  {dischargeChart.forecastLinePath && (
                    <path
                      d={dischargeChart.forecastLinePath}
                      fill="none"
                      stroke="#4f46e5"
                      strokeWidth="2.2"
                      strokeDasharray="5 3"
                    />
                  )}
                  {dischargeChart.forecastX !== null && (
                    <line
                      x1={dischargeChart.forecastX}
                      y1={dischargeChart.pad.top}
                      x2={dischargeChart.forecastX}
                      y2={dischargeChart.pad.top + dischargeChart.plotH}
                      stroke="#4f46e5"
                      strokeDasharray="4 3"
                      strokeWidth="1.2"
                    />
                  )}
                  <text
                    x={dischargeChart.pad.left}
                    y={dischargeChart.h - 6}
                    className="fill-slate-500 text-[9px] font-mono"
                  >
                    {dischargeChart.series[0]?.date} (Histórico modelado)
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

            <div className="space-y-1.5">
              <p className="text-[11px] text-slate-600 flex items-start gap-1.5">
                <Info className="w-3.5 h-3.5 text-sky-600 shrink-0 mt-0.5" />
                <span>{dischargeData.disclaimer}</span>
              </p>
              <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-2.5 flex items-start gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                <span>{dischargeData.floodRiskDisclaimer}</span>
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Fuentes Oficiales y Alcance Técnico */}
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
                  <strong>CONAGUA — 757 Cuencas Hidrológicas (DOF 28 dic 2023 + Histórico DOF 21 sep 2020):</strong>{' '}
                  disponibilidad oficial vigente extraída íntegra del{' '}
                  <a
                    href="https://www.dof.gob.mx/nota_detalle.php?codigo=5712948&fecha=28/12/2023"
                    target="_blank"
                    rel="noreferrer"
                    className="text-sky-700 underline inline-flex items-center gap-0.5"
                  >
                    Acuerdo DOF 28/12/2023
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>{' '}
                  (NOM-011-CONAGUA-2015) integrada sobre polígonos oficiales de{' '}
                  <a
                    href="https://idefor.cnf.gob.mx/geoserver/ows"
                    target="_blank"
                    rel="noreferrer"
                    className="text-sky-700 underline inline-flex items-center gap-0.5"
                  >
                    CONAFOR IDEFOR
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>{' '}
                  con topología validada (0/757 geometrías inválidas, tol. ~610 m para encuadre regional).
                </li>
                <li>
                  <strong>Capas cartográficas OGC WMS oficiales (Mapa 2D):</strong> Cuencas CONAGUA 2020 y Red Hidrográfica Nacional 1:250,000 vía CONAFOR IDEFOR; Etiquetas de Áreas de Captación vía{' '}
                  <span className="font-medium text-slate-700">INEGI SIATL (Antares)</span>.
                </li>
                <li>
                  <strong>Capas vectoriales propias del usuario (procesamiento local en navegador):</strong>{' '}
                  carga independiente de <strong>cuencas</strong>, <strong>subcuencas</strong>, <strong>red hídrica</strong> y <strong>cuerpos de agua</strong> en formato GeoJSON (<code>.geojson</code>, <code>.json</code>), KML (<code>.kml</code>) o FlatGeobuf (<code>.fgb</code>) con simbología diferenciada, control de visibilidad y popups de atributos.
                </li>
                <li>
                  <strong>Caudal fluvial diario modelado:</strong>{' '}
                  <span className="font-medium text-slate-700">Copernicus EMS GloFAS v4</span> vía Open-Meteo Flood API (malla ~0.05°, incertidumbre P25–P75 y Min–Max).
                </li>
                <li>
                  <strong>Exportación coherente 300 DPI:</strong> mapa hidrológico PNG 300 DPI, PDF 300 DPI, GeoJSON RFC 7946 y CSV integrando el encuadre CONAGUA, GloFAS v4 y las capas vectoriales subidas por el usuario.
                </li>
              </ul>
            </div>

            <div className="space-y-2">
              <div className="font-bold text-amber-800 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-600" />
                <span>Limitaciones Técnicas y Descarga de Cartografía Oficial</span>
              </div>
              <ul className="space-y-1.5 text-[11px] text-slate-600 leading-relaxed list-disc pl-4">
                <li>
                  <strong>Portales directos de CONAGUA</strong> (<code>sigagis.conagua.gob.mx</code>,{' '}
                  <code>sina.conagua.gob.mx</code>, <code>sinav30.conagua.gob.mx</code>): protegidos por{' '}
                  <strong>Imperva Incapsula WAF</strong> y sin cabeceras CORS. El monitoreo diario de presas SINA, estaciones hidrométricas BANDAS y padrón REPDA no puede consultarse en vivo desde una SPA estática sin proxy.
                </li>
                <li>
                  <strong>Subcuencas detalladas INEGI SIATL 1:50,000 y cartografía hidrográfica externa:</strong>{' '}
                  pueden descargarse de fuentes oficiales y cargarse directamente en la sección 2 en formato <code>.geojson</code>, <code>.kml</code> o <code>.fgb</code> (WGS84).
                </li>
                <li>
                  <strong>Cartografía generalizada vs. de detalle:</strong> la base de 757 cuencas embebida tiene tolerancia de simplificación ~610 m (apta para encuadre regional, no para deslindes prediales ni dictámenes legales).
                </li>
              </ul>
              <div className="pt-1 flex items-center gap-2 text-[11px]">
                <Download className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                <span className="text-slate-600">
                  Descarga oficial de cartografía vectorial:{' '}
                  <a
                    href="https://www.hydrosheds.org/products/hydrorivers"
                    target="_blank"
                    rel="noreferrer"
                    className="text-sky-700 font-semibold underline"
                  >
                    HydroSHEDS
                  </a>
                  ,{' '}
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
