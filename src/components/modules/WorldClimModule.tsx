import { ModuleControls } from '../ModuleControls';
import React, { useState, useRef } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  ExternalLink,
  FileJson,
  FileSpreadsheet,
  FileText,
  Globe2,
  Grid3x3,
  ImageDown,
  Info,
  Layers,
  Loader2,
  MapPin,
  Pentagon,
  RefreshCw,
  SlidersHorizontal,
  Thermometer,
  Trash2,
  Upload,
  Waves,
  X,
  Droplets,
} from 'lucide-react';
import type { Coordinates, LocationReport, OpenBasemapId } from '../../types';
import type { GeoBounds } from '../../types/terrain';
import type { ConaguaBasinMatch } from '../../types/hydrology';
import type {
  WorldClimBatchResult,
  WorldClimBioCode,
  WorldClimMapOverlayConfig,
  WorldClimPointResult,
  WorldClimRenderedLayer,
  WorldClimSessionPoint,
  WorldClimSourceMode,
  WorldClimTileIndex,
  WorldClimUploadedFeatureOption,
  WorldClimVariableDefinition,
  WorldClimZonalPolygon,
  WorldClimZonalStatsResult,
} from '../../types/worldclim';
import {
  WORLDCLIM_OFFICIAL_URLS,
  WORLDCLIM_PRECIP_VARIABLES,
  WORLDCLIM_TEMP_VARIABLES,
  WORLDCLIM_VARIABLE_MAP,
  WORLDCLIM_VARIABLES,
  formatWorldClimValue,
} from '../../data/worldclimVariables';
import { buildWorldClimCssGradient } from '../../utils/worldclim/worldclimPalettes';
import type { CustomWorldClimGeoTiffSource } from '../../utils/worldclim/worldclimService';
import type { ParsedCsvPreview } from '../../utils/worldclim/worldclimBatch';
import type { MapViewportSnapshot } from '../../utils/exportMapPng';

interface WorldClimModuleProps {
  coordinates: Coordinates;
  report: LocationReport | null;
  activeBasemap: OpenBasemapId;
  getMapViewport: () => MapViewportSnapshot;
  conaguaBasinMatch: ConaguaBasinMatch | null;
  tileIndex: WorldClimTileIndex | null;
  indexError: string | null;
  sourceMode: WorldClimSourceMode;
  customSource: CustomWorldClimGeoTiffSource | null;
  customSourceError: string | null;
  isLoadingCustomSource: boolean;
  pointResult: WorldClimPointResult | null;
  isLoadingPoint: boolean;
  sessionPoints: WorldClimSessionPoint[];
  overlayConfig: WorldClimMapOverlayConfig;
  renderedLayer: WorldClimRenderedLayer | null;
  isRenderingLayer: boolean;
  layerRenderError: string | null;
  isDrawingPolygon: boolean;
  draftVertices: Coordinates[];
  activePolygon: WorldClimZonalPolygon | null;
  uploadedFeatureOptions: WorldClimUploadedFeatureOption[];
  uploadedFileName: string | null;
  zonalResult: WorldClimZonalStatsResult | null;
  isComputingZonal: boolean;
  zonalProgress: { pct: number; message: string } | null;
  zonalError: string | null;
  csvPreview: { fileName: string; preview: ParsedCsvPreview } | null;
  batchResult: WorldClimBatchResult | null;
  isProcessingBatch: boolean;
  batchProgress: { pct: number; message: string } | null;
  batchError: string | null;
  cacheStats: { cachedTiles: number; maxTiles: number; cachedTileIds: string[] };
  onRefreshPoint: () => void;
  onSelectCoordinates: (coords: Coordinates, name: string) => void;
  onSelectMapVariable: (code: WorldClimBioCode | 'none') => void;
  onUpdateOverlayConfig: (patch: Partial<WorldClimMapOverlayConfig>) => void;
  onLoadLocalGeoTiff: (file: File) => Promise<void>;
  onLoadCustomUrl: (url: string) => Promise<void>;
  onUseStaticTiles: () => void;
  onStartDrawingPolygon: () => void;
  onCancelDrawingPolygon: () => void;
  onUploadZonalGeoJson: (file: File) => Promise<void>;
  onSelectUploadedFeature: (index: number) => void;
  onAnalyzeConaguaBasin: (basin: ConaguaBasinMatch | null) => Promise<void>;
  onCancelZonal: () => void;
  onClearZonal: () => void;
  onSelectBatchFile: (file: File) => Promise<void>;
  onRunCsvWithColumns: (latCol: string, lngCol: string, idCol: string | null) => Promise<void>;
  onClearBatch: () => void;
  onClearSessionPoints: () => void;
  onFitToBounds: (bounds: GeoBounds) => void;
  activeAoi?: import('../../types/aoi').StudyAreaAoi | null;
  onAnalyzeActiveAoi?: () => void;
}

export const WorldClimModule: React.FC<WorldClimModuleProps> = ({
  coordinates,
  report,
  activeBasemap,
  getMapViewport,
  conaguaBasinMatch,
  tileIndex,
  indexError,
  sourceMode,
  customSource,
  customSourceError,
  isLoadingCustomSource,
  pointResult,
  isLoadingPoint,
  sessionPoints,
  overlayConfig,
  renderedLayer,
  isRenderingLayer,
  layerRenderError,
  isDrawingPolygon,
  draftVertices,
  activePolygon,
  uploadedFeatureOptions,
  uploadedFileName,
  zonalResult,
  isComputingZonal,
  zonalProgress,
  zonalError,
  csvPreview,
  batchResult,
  isProcessingBatch,
  batchProgress,
  batchError,
  cacheStats,
  onRefreshPoint,
  onSelectCoordinates,
  onSelectMapVariable,
  onUpdateOverlayConfig,
  onLoadLocalGeoTiff,
  onLoadCustomUrl,
  onUseStaticTiles,
  onStartDrawingPolygon,
  onCancelDrawingPolygon,
  onUploadZonalGeoJson,
  onSelectUploadedFeature,
  onAnalyzeConaguaBasin,
  onCancelZonal,
  onClearZonal,
  onSelectBatchFile,
  onRunCsvWithColumns,
  onClearBatch,
  onClearSessionPoints,
  onFitToBounds,
  activeAoi,
  onAnalyzeActiveAoi,
}) => {
  const [exportBusy, setExportBusy] = useState<string | null>(null);
  const [exportMessage, setExportMessage] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);
  const [customUrlInput, setCustomUrlInput] = useState('');
  const [csvLatCol, setCsvLatCol] = useState('');
  const [csvLngCol, setCsvLngCol] = useState('');
  const [csvIdCol, setCsvIdCol] = useState('');
  const [geotiffClipTarget, setGeotiffClipTarget] = useState<WorldClimBioCode>('BIO1');
  const [showAdvancedSource, setShowAdvancedSource] = useState(false);

  const zonalFileRef = useRef<HTMLInputElement | null>(null);
  const batchFileRef = useRef<HTMLInputElement | null>(null);
  const localTifRef = useRef<HTMLInputElement | null>(null);

  const localityName = report?.localityName || 'Sitio de estudio';
  const activeVarDef =
    overlayConfig.activeVariable !== 'none'
      ? WORLDCLIM_VARIABLE_MAP[overlayConfig.activeVariable]
      : null;

  const effectiveClipCode: WorldClimBioCode =
    overlayConfig.activeVariable !== 'none' ? overlayConfig.activeVariable : geotiffClipTarget;

  // ======================== HANDLERS DE EXPORTACIÓN ========================
  const runExport = async (key: string, task: () => Promise<string | void>) => {
    setExportBusy(key);
    setExportMessage(null);
    try {
      const msg = await task();
      if (msg) setExportMessage({ kind: 'ok', text: msg });
    } catch (err) {
      setExportMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Error durante la exportación.',
      });
    } finally {
      setExportBusy(null);
    }
  };

  const handleExportPointCsv = () => {
    if (!pointResult) return;
    void runExport('csv', async () => {
      const { exportWorldClimPointCsv } = await import('../../utils/worldclim/worldclimExports');
      exportWorldClimPointCsv(pointResult, localityName);
      return 'Tabla de 19 variables exportada en CSV.';
    });
  };

  const handleExportPointPdf = () => {
    if (!pointResult) return;
    void runExport('pdf', async () => {
      const { exportWorldClimPointPdf } = await import('../../utils/worldclim/worldclimExports');
      await exportWorldClimPointPdf({
        result: pointResult,
        localityName,
        zonalResult,
        mapParams: renderedLayer
          ? {
              coordinates,
              localityName,
              viewport: getMapViewport(),
              activeBasemap,
              overlayConfig,
              renderedLayer,
              pointResult,
              zonalPolygon: activePolygon,
            }
          : null,
      });
      return 'Ficha bioclimática WorldClim 2.1 exportada en PDF.';
    });
  };

  const handleExportMapPng = () => {
    void runExport('map-png', async () => {
      const { exportWorldClimThematicMapPng300Dpi } = await import(
        '../../utils/worldclim/worldclimExports'
      );
      await exportWorldClimThematicMapPng300Dpi({
        coordinates,
        localityName,
        viewport: getMapViewport(),
        activeBasemap,
        overlayConfig,
        renderedLayer,
        pointResult,
        zonalPolygon: activePolygon,
      });
      return 'Mapa temático exportado en PNG a 300 DPI.';
    });
  };

  const handleExportMapPdf = () => {
    void runExport('map-pdf', async () => {
      const { exportWorldClimThematicMapPdf } = await import(
        '../../utils/worldclim/worldclimExports'
      );
      await exportWorldClimThematicMapPdf({
        coordinates,
        localityName,
        viewport: getMapViewport(),
        activeBasemap,
        overlayConfig,
        renderedLayer,
        pointResult,
        zonalPolygon: activePolygon,
      });
      return 'Mapa temático exportado en PDF.';
    });
  };

  const handleExportGeoJsonPoints = () => {
    void runExport('geojson', async () => {
      const { exportWorldClimPointsGeoJson } = await import(
        '../../utils/worldclim/worldclimExports'
      );
      exportWorldClimPointsGeoJson(sessionPoints, pointResult, localityName);
      return `Puntos consultados exportados en GeoJSON (${Math.max(1, sessionPoints.length)} registro(s)).`;
    });
  };

  const handleExportClippedGeoTiff = (useActivePolygon: boolean) => {
    void runExport(useActivePolygon ? 'tif-poly' : 'tif-view', async () => {
      const { exportWorldClimClippedGeoTiff } = await import(
        '../../utils/worldclim/worldclimExports'
      );
      const vp = getMapViewport();
      const targetBounds: GeoBounds =
        useActivePolygon && activePolygon
          ? activePolygon.bounds
          : vp.bounds ?? {
              west: coordinates.lng - 0.5,
              east: coordinates.lng + 0.5,
              south: coordinates.lat - 0.4,
              north: coordinates.lat + 0.4,
            };

      const res = await exportWorldClimClippedGeoTiff({
        code: effectiveClipCode,
        clipBounds: targetBounds,
        clipPolygon: useActivePolygon ? activePolygon : null,
        clipLabel: useActivePolygon && activePolygon ? activePolygon.name : localityName,
        sourceMode,
        customSource,
      });
      return `GeoTIFF ${effectiveClipCode} exportado (${res.width}×${res.height} px, ${res.validPixels.toLocaleString('es-MX')} px válidos, ${(res.fileSizeBytes / 1024).toFixed(0)} KB).`;
    });
  };

  const handleExportZonalCsv = () => {
    if (!zonalResult) return;
    void runExport('zonal-csv', async () => {
      const { exportWorldClimZonalCsv } = await import('../../utils/worldclim/worldclimExports');
      exportWorldClimZonalCsv(zonalResult);
      return 'Estadísticas zonales exportadas en CSV.';
    });
  };

  const handleExportBatch = (format: 'standard_qgis_r' | 'maxent_swd' | 'geojson') => {
    if (!batchResult) return;
    void runExport(`batch-${format}`, async () => {
      const { exportWorldClimBatchCsv, exportWorldClimBatchGeoJson } = await import(
        '../../utils/worldclim/worldclimExports'
      );
      if (format === 'geojson') {
        exportWorldClimBatchGeoJson(batchResult);
        return 'Resultados masivos exportados en GeoJSON.';
      }
      exportWorldClimBatchCsv(batchResult, format);
      return `Resultados masivos exportados en CSV (${format === 'maxent_swd' ? 'MaxEnt SWD' : 'QGIS / R'}).`;
    });
  };

  const renderVariableRows = (vars: readonly WorldClimVariableDefinition[]) => {
    return vars.map((def) => {
      const reading = pointResult?.readings[def.code];
      const isSelectedOnMap = overlayConfig.activeVariable === def.code;
      const valueDisplay =
        !reading || isLoadingPoint
          ? '…'
          : reading.state === 'valid' || reading.state === 'zero'
            ? formatWorldClimValue(def.code, reading.value)
            : reading.state === 'nodata'
              ? 'NoData'
              : reading.state === 'outside_coverage'
                ? 'Fuera de cobertura'
                : 'Error';

      return (
        <tr
          key={def.code}
          className={`border-b border-slate-100 hover:bg-slate-50/90 transition ${
            isSelectedOnMap ? 'bg-indigo-50/50' : ''
          }`}
        >
          <td className="py-2 px-2.5 align-top whitespace-nowrap">
            <button
              type="button"
              onClick={() => onSelectMapVariable(isSelectedOnMap ? 'none' : def.code)}
              title={
                isSelectedOnMap
                  ? `Ocultar ${def.code} en el mapa`
                  : `Visualizar ${def.code} (${def.nameEs}) en el mapa`
              }
              className={`font-mono text-xs font-bold px-2 py-0.5 rounded border transition ${
                isSelectedOnMap
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : def.group === 'temperature'
                    ? 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                    : 'bg-sky-50 text-sky-800 border-sky-200 hover:bg-sky-100'
              }`}
            >
              {def.code}
            </button>
          </td>
          <td className="py-2 px-2.5 align-top">
            <div className="font-semibold text-slate-800 text-xs">{def.nameEs}</div>
            <div className="text-[10px] text-slate-400">{def.nameEn}</div>
          </td>
          <td className="py-2 px-2.5 align-top text-right whitespace-nowrap">
            <span
              className={`font-mono text-xs font-bold tabular-nums ${
                reading?.state === 'valid' || reading?.state === 'zero'
                  ? 'text-slate-900'
                  : reading?.state === 'nodata'
                    ? 'text-amber-700'
                    : reading?.state === 'error'
                      ? 'text-rose-700'
                      : 'text-slate-500'
              }`}
            >
              {valueDisplay}
            </span>
            {reading?.state === 'zero' && (
              <span className="block text-[9px] font-medium text-emerald-700">
                Valor cero real (0)
              </span>
            )}
            {reading?.state === 'nodata' && (
              <span className="block text-[9px] font-medium text-amber-600">
                NaN (sin dato)
              </span>
            )}
          </td>
          <td className="py-2 px-2.5 align-top text-xs font-mono text-slate-600 whitespace-nowrap">
            {def.unit}
          </td>
          <td className="py-2 px-2.5 align-top text-[11px] text-slate-600 leading-snug max-w-md">
            {def.descriptionEs}
          </td>
        </tr>
      );
    });
  };

  return (
    <section
      aria-label="Módulo Caracterización bioclimática – WorldClim 2.1"
      className="space-y-5"
    >
      {/* ===================================================================== */}
      {/* ENCABEZADO DEL MÓDULO, ESTADO DE COBERTURA Y EXPORTACIÓN RÁPIDA       */}
      {/* ===================================================================== */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="bg-gradient-to-r from-indigo-950 via-slate-900 to-indigo-900 text-white px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <Layers className="w-5 h-5 text-indigo-300 shrink-0" />
              <h2 className="text-base sm:text-lg font-bold tracking-tight">
                Caracterización bioclimática – WorldClim 2.1
              </h2>
              <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded bg-indigo-500/30 border border-indigo-400/40 text-indigo-100">
                1970–2000 · 30&quot; (~1 km) · EPSG:4326
              </span>
            </div>
            <p className="text-xs text-slate-300 mt-1">
              Extracción exacta en píxel nativo de las 19 variables bioclimáticas (BIO1–BIO19) desde{' '}
              <span className="font-mono text-indigo-200">MEX_wc2.1_30s_bio.tif</span> (Float32, sin
              remuestreo ni estimación por IA).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={onRefreshPoint}
              disabled={isLoadingPoint}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white border border-white/15 text-xs font-semibold transition disabled:opacity-50"
              title="Reconsultar píxel nativo"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingPoint ? 'animate-spin' : ''}`} />
              <span>Actualizar</span>
            </button>
            <button
              type="button"
              onClick={handleExportPointCsv}
              disabled={!pointResult || Boolean(exportBusy)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition disabled:opacity-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
            <button
              type="button"
              onClick={handleExportPointPdf}
              disabled={!pointResult || Boolean(exportBusy)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition disabled:opacity-50"
            >
              {exportBusy === 'pdf' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileText className="w-3.5 h-3.5" />
              )}
              <span>Ficha PDF</span>
            </button>
            <button
              type="button"
              onClick={handleExportGeoJsonPoints}
              disabled={!pointResult || Boolean(exportBusy)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-white text-xs font-semibold transition disabled:opacity-50"
            >
              <FileJson className="w-3.5 h-3.5" />
              <span>GeoJSON</span>
            </button>
            <button
              type="button"
              onClick={handleExportMapPng}
              disabled={Boolean(exportBusy)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white border border-slate-600 text-xs font-semibold transition disabled:opacity-50"
            >
              {exportBusy === 'map-png' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ImageDown className="w-3.5 h-3.5" />
              )}
              <span>Mapa PNG</span>
            </button>
            <button
              type="button"
              onClick={handleExportMapPdf}
              disabled={Boolean(exportBusy)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white border border-slate-600 text-xs font-semibold transition disabled:opacity-50"
            >
              {exportBusy === 'map-pdf' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>Mapa PDF</span>
            </button>
          </div>
        </div>

        {/* Estado de la consulta por punto y trazabilidad del píxel */}
        <div className="p-4 bg-slate-50 border-b border-slate-200 space-y-2.5">
          {indexError && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <strong>Error al cargar el índice espacial WorldClim 2.1:</strong> {indexError}
              </div>
            </div>
          )}

          {exportMessage && (
            <div
              className={`p-2.5 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                exportMessage.kind === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              <span>{exportMessage.text}</span>
              <button
                type="button"
                onClick={() => setExportMessage(null)}
                className="p-0.5 hover:opacity-75"
                aria-label="Cerrar notificación"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {isLoadingPoint ? (
            <div className="flex items-center gap-2 text-xs text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-2.5">
              <Loader2 className="w-4 h-4 animate-spin text-indigo-600 shrink-0" />
              <span>
                Extrayendo píxel nativo (30&quot;) de WorldClim 2.1 para{' '}
                <strong className="font-mono">
                  {coordinates.lat.toFixed(5)}°, {coordinates.lng.toFixed(5)}°
                </strong>
                ...
              </span>
            </div>
          ) : pointResult?.status === 'ok' ? (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-emerald-50/80 border border-emerald-200 rounded-lg px-3 py-2 text-xs text-emerald-950">
              <div className="flex items-center gap-2 flex-wrap">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="font-semibold">
                  {pointResult.validBandCount}/19 variables recuperadas
                </span>
                <span className="text-emerald-700">·</span>
                <span className="font-mono text-[11px] text-emerald-800">
                  Bloque {pointResult.tileId} · Col {pointResult.pixelCol}, Fila{' '}
                  {pointResult.pixelRow}
                </span>
                {pointResult.fromCache && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-medium">
                    Desde caché local
                  </span>
                )}
              </div>
              {pointResult.pixelBounds && (
                <span className="font-mono text-[10px] text-emerald-800">
                  Celda píxel: [{pointResult.pixelBounds.west.toFixed(5)}°,{' '}
                  {pointResult.pixelBounds.south.toFixed(5)}°] – [
                  {pointResult.pixelBounds.east.toFixed(5)}°,{' '}
                  {pointResult.pixelBounds.north.toFixed(5)}°]
                </span>
              )}
            </div>
          ) : pointResult?.status === 'nodata' ? (
            <div className="flex items-start gap-2 bg-amber-50 border border-amber-300 rounded-lg px-3 py-2.5 text-xs text-amber-900">
              <Waves className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <strong>Píxel sin datos (NoData = NaN):</strong> Las coordenadas (
                {coordinates.lat.toFixed(5)}°, {coordinates.lng.toFixed(5)}°) se encuentran dentro
                del recuadro de México, pero corresponden a mar, océano o cuerpo de agua sin dato
                terrestre en WorldClim 2.1. No se sustituyen por ceros ni valores estimados.
              </div>
            </div>
          ) : pointResult?.status === 'outside_coverage' ? (
            <div className="flex items-start gap-2 bg-slate-100 border border-slate-300 rounded-lg px-3 py-2.5 text-xs text-slate-800">
              <Globe2 className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" />
              <div>
                <strong>Punto fuera de cobertura nacional:</strong> Las coordenadas (
                {coordinates.lat.toFixed(5)}°, {coordinates.lng.toFixed(5)}°) quedan fuera de la
                extensión de <span className="font-mono">MEX_wc2.1_30s_bio.tif</span> (−118.5° a
                −86.5° E; 14.5° a 33.0° N). Puedes cargar otro GeoTIFF WorldClim 2.1 local en la
                sección de fuente avanzada para analizar sitios fuera de México.
              </div>
            </div>
          ) : pointResult?.status === 'error' ? (
            <div className="flex items-start gap-2 bg-rose-50 border border-rose-300 rounded-lg px-3 py-2.5 text-xs text-rose-800">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <strong>Error de lectura o conexión:</strong>{' '}
                {pointResult.errorMessage ||
                  'No fue posible recuperar el bloque GeoTIFF. Los errores nunca se convierten en ceros.'}
              </div>
            </div>
          ) : null}

          {/* Resumen rápido de 4 indicadores clave */}
          {pointResult?.status === 'ok' && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
              <div className="bg-white rounded-lg border border-amber-200/80 px-3 py-2">
                <div className="text-[10px] font-semibold uppercase text-amber-700">
                  BIO1 · Temp. Media Anual
                </div>
                <div className="text-lg font-bold font-mono text-slate-900 tabular-nums">
                  {formatWorldClimValue('BIO1', pointResult.readings.BIO1.value)}{' '}
                  <span className="text-xs font-normal text-slate-500">°C</span>
                </div>
                <div className="text-[10px] text-slate-500">
                  Máx {formatWorldClimValue('BIO5', pointResult.readings.BIO5.value)}° / Mín{' '}
                  {formatWorldClimValue('BIO6', pointResult.readings.BIO6.value)}°
                </div>
              </div>
              <div className="bg-white rounded-lg border border-sky-200/80 px-3 py-2">
                <div className="text-[10px] font-semibold uppercase text-sky-700">
                  BIO12 · Precip. Anual
                </div>
                <div className="text-lg font-bold font-mono text-slate-900 tabular-nums">
                  {formatWorldClimValue('BIO12', pointResult.readings.BIO12.value)}{' '}
                  <span className="text-xs font-normal text-slate-500">mm</span>
                </div>
                <div className="text-[10px] text-slate-500">
                  Mes húmedo {formatWorldClimValue('BIO13', pointResult.readings.BIO13.value)} / seco{' '}
                  {formatWorldClimValue('BIO14', pointResult.readings.BIO14.value)} mm
                </div>
              </div>
              <div className="bg-white rounded-lg border border-indigo-200/80 px-3 py-2">
                <div className="text-[10px] font-semibold uppercase text-indigo-700">
                  BIO4 · Estac. Térmica
                </div>
                <div className="text-lg font-bold font-mono text-slate-900 tabular-nums">
                  {formatWorldClimValue('BIO4', pointResult.readings.BIO4.value)}
                </div>
                <div className="text-[10px] text-slate-500">
                  Isotermalidad BIO3: {formatWorldClimValue('BIO3', pointResult.readings.BIO3.value)}%
                </div>
              </div>
              <div className="bg-white rounded-lg border border-teal-200/80 px-3 py-2">
                <div className="text-[10px] font-semibold uppercase text-teal-700">
                  BIO15 · Estac. Pluvial
                </div>
                <div className="text-lg font-bold font-mono text-slate-900 tabular-nums">
                  {formatWorldClimValue('BIO15', pointResult.readings.BIO15.value)}{' '}
                  <span className="text-xs font-normal text-slate-500">% CV</span>
                </div>
                <div className="text-[10px] text-slate-500">
                  Trim. seco BIO17: {formatWorldClimValue('BIO17', pointResult.readings.BIO17.value)} mm
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ===================================================================== */}
      {/* 1. VISUALIZACIÓN CARTOGRÁFICA DE LAS 19 VARIABLES                     */}
      {/* ===================================================================== */}
      <ModuleControls>
        {activeAoi && onAnalyzeActiveAoi && (
          <div className="bg-indigo-50/80 border border-indigo-200 rounded-xl p-3 mb-3 text-xs text-indigo-950 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[10px] font-bold uppercase tracking-wide text-indigo-700">
                  Área de estudio compartida (AOI)
                </div>
                <div className="font-semibold text-slate-900 truncate">{activeAoi.name}</div>
                <div className="text-[10px] font-mono tabular-nums text-indigo-800">
                  {activeAoi.areaKm2.toLocaleString('es-MX', { maximumFractionDigits: 2 })} km² ·{' '}
                  {activeAoi.sourceName}
                </div>
              </div>
            </div>
            <button
              id="worldclim-run-aoi-zonal-btn"
              type="button"
              disabled={isComputingZonal}
              onClick={onAnalyzeActiveAoi}
              className="w-full py-1.5 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-[11px] font-semibold flex items-center justify-center gap-1.5 transition"
            >
              {isComputingZonal ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Pentagon className="w-3.5 h-3.5" />
              )}
              <span>Calcular estadísticas zonales (19 BIO) del AOI activo</span>
            </button>
          </div>
        )}
<div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-indigo-600" />
              <span>1. Visualización Cartográfica (BIO1 – BIO19 en resolución original 30&quot;)</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Selecciona cualquier variable para proyectarla sobre el mapa superior. Puedes hacer
              clic libremente en el mapa para consultar nuevos puntos mientras visualizas las capas.
            </p>
          </div>
          {overlayConfig.activeVariable !== 'none' && (
            <button
              type="button"
              onClick={() => onSelectMapVariable('none')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 self-start sm:self-auto"
            >
              <X className="w-3.5 h-3.5" />
              <span>Ocultar capa</span>
            </button>
          )}
        </div>

        {/* Selector rápido de las 19 variables agrupado */}
        <div className="space-y-3">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-800 mb-1.5 flex items-center gap-1.5">
              <Thermometer className="w-3.5 h-3.5 text-amber-600" />
              <span>Temperatura (BIO1 – BIO11)</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {WORLDCLIM_TEMP_VARIABLES.map((v) => {
                const active = overlayConfig.activeVariable === v.code;
                return (
                  <button
                    key={v.code}
                    type="button"
                    onClick={() => onSelectMapVariable(active ? 'none' : v.code)}
                    title={`${v.code}: ${v.nameEs} (${v.unit})`}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition flex items-center gap-1.5 ${
                      active
                        ? 'bg-amber-600 text-white border-amber-700 shadow-xs'
                        : 'bg-amber-50/50 text-slate-700 border-amber-200/80 hover:bg-amber-100/70'
                    }`}
                  >
                    <span className="font-mono">{v.code}</span>
                    <span className="text-[10px] font-normal hidden md:inline opacity-85">
                      {v.shortNameEs}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-sky-800 mb-1.5 flex items-center gap-1.5">
              <Droplets className="w-3.5 h-3.5 text-sky-600" />
              <span>Precipitación (BIO12 – BIO19)</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {WORLDCLIM_PRECIP_VARIABLES.map((v) => {
                const active = overlayConfig.activeVariable === v.code;
                return (
                  <button
                    key={v.code}
                    type="button"
                    onClick={() => onSelectMapVariable(active ? 'none' : v.code)}
                    title={`${v.code}: ${v.nameEs} (${v.unit})`}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition flex items-center gap-1.5 ${
                      active
                        ? 'bg-sky-600 text-white border-sky-700 shadow-xs'
                        : 'bg-sky-50/50 text-slate-700 border-sky-200/80 hover:bg-sky-100/70'
                    }`}
                  >
                    <span className="font-mono">{v.code}</span>
                    <span className="text-[10px] font-normal hidden md:inline opacity-85">
                      {v.shortNameEs}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Controles de opacidad, escala cromática, píxel y exportación GeoTIFF recortado */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
          <div className="bg-slate-50 rounded-lg border border-slate-200 p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-700">Opacidad de capa</span>
              <span className="font-mono text-slate-600">
                {Math.round(overlayConfig.opacity * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={15}
              max={100}
              step={5}
              value={Math.round(overlayConfig.opacity * 100)}
              onChange={(e) => onUpdateOverlayConfig({ opacity: Number(e.target.value) / 100 })}
              className="w-full accent-indigo-600"
            />
            <label className="flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer select-none pt-0.5">
              <input
                type="checkbox"
                checked={overlayConfig.showPixelCell}
                onChange={(e) => onUpdateOverlayConfig({ showPixelCell: e.target.checked })}
                className="rounded border-slate-300 text-indigo-600"
              />
              <span>Resaltar celda del píxel nativo (30&quot; ≈ 1 km)</span>
            </label>
          </div>

          <div className="bg-slate-50 rounded-lg border border-slate-200 p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-700">Rango de rampa cromática</span>
              {isRenderingLayer && <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600" />}
            </div>
            <div className="flex rounded-lg bg-slate-200/80 p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => onUpdateOverlayConfig({ scaleMode: 'national' })}
                className={`flex-1 py-1 rounded-md transition ${
                  overlayConfig.scaleMode === 'national'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Nacional (México)
              </button>
              <button
                type="button"
                onClick={() => onUpdateOverlayConfig({ scaleMode: 'viewport' })}
                className={`flex-1 py-1 rounded-md transition ${
                  overlayConfig.scaleMode === 'viewport'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Encuadre visible
              </button>
            </div>
            {activeVarDef && (
              <div className="pt-1">
                <div
                  className="w-full h-2.5 rounded border border-slate-300"
                  style={{ background: buildWorldClimCssGradient(activeVarDef.code) }}
                />
                <div className="flex justify-between text-[10px] font-mono text-slate-600 mt-0.5">
                  <span>
                    {formatWorldClimValue(
                      activeVarDef.code,
                      overlayConfig.scaleMode === 'national' || !renderedLayer
                        ? activeVarDef.nationalMin
                        : renderedLayer.minValue
                    )}
                  </span>
                  <span className="font-sans text-slate-500">{activeVarDef.unit}</span>
                  <span>
                    {formatWorldClimValue(
                      activeVarDef.code,
                      overlayConfig.scaleMode === 'national' || !renderedLayer
                        ? activeVarDef.nationalMax
                        : renderedLayer.maxValue
                    )}
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="bg-slate-50 rounded-lg border border-slate-200 p-3 space-y-2">
            <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
              <Grid3x3 className="w-3.5 h-3.5 text-indigo-600" />
              <span>Exportar recorte GeoTIFF (30&quot;, Float32)</span>
            </div>
            <div className="flex items-center gap-1.5">
              <select
                value={effectiveClipCode}
                onChange={(e) => {
                  const val = e.target.value as WorldClimBioCode;
                  setGeotiffClipTarget(val);
                  if (overlayConfig.activeVariable !== 'none') onSelectMapVariable(val);
                }}
                className="flex-1 text-xs rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-slate-800"
              >
                {WORLDCLIM_VARIABLES.map((v) => (
                  <option key={v.code} value={v.code}>
                    {v.code} — {v.shortNameEs}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => handleExportClippedGeoTiff(false)}
                disabled={Boolean(exportBusy)}
                className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold transition disabled:opacity-50"
              >
                {exportBusy === 'tif-view' ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Download className="w-3 h-3" />
                )}
                <span>Recorte vista (.tif)</span>
              </button>
              {activePolygon && (
                <button
                  type="button"
                  onClick={() => handleExportClippedGeoTiff(true)}
                  disabled={Boolean(exportBusy)}
                  className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-[11px] font-semibold transition disabled:opacity-50"
                >
                  {exportBusy === 'tif-poly' ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Download className="w-3 h-3" />
                  )}
                  <span>Recorte polígono</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {layerRenderError && (
          <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{layerRenderError}</span>
          </div>
        )}
      </div>

</ModuleControls>
      {/* ===================================================================== */}
      {/* 2. CONSULTA POR PUNTO — TABLAS ORGANIZADAS EN DOS GRUPOS              */}
      {/* ===================================================================== */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <MapPin className="w-4 h-4 text-emerald-600" />
              <span>2. Consulta por Punto — Las 19 Variables Bioclimáticas ({localityName})</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Haz clic sobre cualquier código <span className="font-mono font-semibold">BIO</span>{' '}
              para activar o desactivar su mapa temático. Se muestran valores exactos del píxel sin
              interpolación.
            </p>
          </div>
          <span className="font-mono text-[11px] text-slate-600 bg-slate-100 px-2.5 py-1 rounded-lg border border-slate-200 self-start">
            {coordinates.lat.toFixed(6)}°, {coordinates.lng.toFixed(6)}°
          </span>
        </div>

        {/* Grupo 1: Temperatura (BIO1 - BIO11) */}
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wider text-amber-900 bg-amber-50 border border-amber-200/80 rounded-t-lg px-3 py-2 flex items-center gap-1.5">
            <Thermometer className="w-3.5 h-3.5 text-amber-600" />
            <span>Temperatura (BIO1 a BIO11)</span>
          </h4>
          <div className="overflow-x-auto border-x border-b border-slate-200 rounded-b-lg">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                  <th className="py-2 px-2.5 font-semibold">Código</th>
                  <th className="py-2 px-2.5 font-semibold">Variable</th>
                  <th className="py-2 px-2.5 font-semibold text-right">Valor</th>
                  <th className="py-2 px-2.5 font-semibold">Unidad</th>
                  <th className="py-2 px-2.5 font-semibold">Descripción</th>
                </tr>
              </thead>
              <tbody>{renderVariableRows(WORLDCLIM_TEMP_VARIABLES)}</tbody>
            </table>
          </div>
        </div>

        {/* Grupo 2: Precipitación (BIO12 - BIO19) */}
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wider text-sky-900 bg-sky-50 border border-sky-200/80 rounded-t-lg px-3 py-2 flex items-center gap-1.5">
            <Droplets className="w-3.5 h-3.5 text-sky-600" />
            <span>Precipitación (BIO12 a BIO19)</span>
          </h4>
          <div className="overflow-x-auto border-x border-b border-slate-200 rounded-b-lg">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                  <th className="py-2 px-2.5 font-semibold">Código</th>
                  <th className="py-2 px-2.5 font-semibold">Variable</th>
                  <th className="py-2 px-2.5 font-semibold text-right">Valor</th>
                  <th className="py-2 px-2.5 font-semibold">Unidad</th>
                  <th className="py-2 px-2.5 font-semibold">Descripción</th>
                </tr>
              </thead>
              <tbody>{renderVariableRows(WORLDCLIM_PRECIP_VARIABLES)}</tbody>
            </table>
          </div>
        </div>

        {/* Historial de puntos consultados en la sesión (para GeoJSON multipunto) */}
        {sessionPoints.length > 1 && (
          <div className="bg-slate-50 rounded-lg border border-slate-200 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <span className="text-xs font-semibold text-slate-700">
                Puntos consultados en esta sesión ({sessionPoints.length})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportGeoJsonPoints}
                  className="text-[11px] font-semibold text-indigo-700 hover:text-indigo-900 flex items-center gap-1"
                >
                  <FileJson className="w-3.5 h-3.5" />
                  <span>Exportar todos (GeoJSON)</span>
                </button>
                <button
                  type="button"
                  onClick={onClearSessionPoints}
                  className="text-[11px] text-slate-500 hover:text-rose-700 flex items-center gap-1"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Limpiar</span>
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {sessionPoints.map((pt) => (
                <button
                  key={pt.id}
                  type="button"
                  onClick={() => onSelectCoordinates(pt.coordinates, pt.label)}
                  className="px-2 py-1 rounded bg-white border border-slate-200 hover:border-indigo-300 text-[11px] text-slate-700 flex items-center gap-1.5 transition"
                >
                  <span className="font-mono font-semibold text-indigo-700">{pt.id}</span>
                  <span className="truncate max-w-[140px]">{pt.label}</span>
                  {pt.result.status === 'ok' && (
                    <span className="font-mono text-[10px] text-slate-500">
                      {formatWorldClimValue('BIO1', pt.result.readings.BIO1.value)}°C
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* ===================================================================== */}
      {/* 3. ESTADÍSTICAS ZONALES (POLÍGONOS, MUNICIPIOS, CUENCAS Y ANP)        */}
      {/* ===================================================================== */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Pentagon className="w-4 h-4 text-indigo-600" />
              <span>3. Estadísticas Zonales de las 19 Variables (Ponderadas por Superficie)</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Calcula media ponderada por área real de píxel (cos φ), media simple, mínimo, máximo,
              mediana, desviación estándar y % de cobertura para polígonos dibujados, municipios,
              Áreas Naturales Protegidas (GeoJSON) o la cuenca oficial CONAGUA del sitio.
            </p>
          </div>
          {activePolygon && (
            <button
              type="button"
              onClick={onClearZonal}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-rose-50 hover:text-rose-700 text-slate-600 self-start"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Limpiar zona</span>
            </button>
          )}
        </div>

        <ModuleControls>
        <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-3">
          <h3 className="text-xs font-bold text-slate-900">Seleccionar área de análisis</h3>
{/* Botones de selección de polígono zonal */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={isDrawingPolygon ? onCancelDrawingPolygon : onStartDrawingPolygon}
            disabled={isComputingZonal}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border transition ${
              isDrawingPolygon
                ? 'bg-indigo-600 text-white border-indigo-700'
                : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border-indigo-200'
            }`}
          >
            <Pentagon className="w-3.5 h-3.5" />
            <span>
              {isDrawingPolygon
                ? `Dibujando en el mapa (${draftVertices.length} vért.)`
                : 'Dibujar polígono en el mapa'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => zonalFileRef.current?.click()}
            disabled={isComputingZonal}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 transition"
          >
            <Upload className="w-3.5 h-3.5 text-indigo-600" />
            <span>Subir GeoJSON (Municipio / ANP / Cuenca)</span>
          </button>
          <input
            ref={zonalFileRef}
            type="file"
            accept=".geojson,.json,application/geo+json,application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onUploadZonalGeoJson(f);
              e.target.value = '';
            }}
          />

          <button
            type="button"
            onClick={() => void onAnalyzeConaguaBasin(conaguaBasinMatch)}
            disabled={isComputingZonal}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-200 transition"
          >
            <Droplets className="w-3.5 h-3.5 text-sky-600" />
            <span>
              {conaguaBasinMatch
                ? `Usar Cuenca CONAGUA: ${conaguaBasinMatch.basin.nom}`
                : 'Usar Cuenca CONAGUA del punto'}
            </span>
          </button>
        </div>

        {/* Selector de entidad si el GeoJSON cargado contiene varios polígonos */}
        {uploadedFeatureOptions.length > 1 && (
          <div className="bg-indigo-50/60 border border-indigo-200 rounded-lg p-3 flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-indigo-900">
              Entidad seleccionada ({uploadedFileName}):
            </span>
            <select
              onChange={(e) => onSelectUploadedFeature(Number(e.target.value))}
              className="rounded-lg border border-indigo-300 bg-white px-2.5 py-1 text-xs text-slate-800"
            >
              {uploadedFeatureOptions.map((opt) => (
                <option key={opt.index} value={opt.index}>
                  {opt.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Progreso o error de estadísticas zonales */}
        {isComputingZonal && zonalProgress && (
          <div className="bg-indigo-50 border border-indigo-200 rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between text-xs text-indigo-900">
              <span className="flex items-center gap-2 font-medium">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600" />
                {zonalProgress.message}
              </span>
              <div className="flex items-center gap-2">
                <span className="font-mono font-bold">{zonalProgress.pct}%</span>
                <button
                  type="button"
                  onClick={onCancelZonal}
                  className="text-rose-700 hover:underline font-semibold"
                >
                  Cancelar
                </button>
              </div>
            </div>
            <div className="w-full h-2 rounded-full bg-indigo-200/70 overflow-hidden">
              <div
                className="h-full bg-indigo-600 transition-all"
                style={{ width: `${zonalProgress.pct}%` }}
              />
            </div>
          </div>
        )}

        {zonalError && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{zonalError}</span>
          </div>
        )}

                </div>
        </ModuleControls>
        {!zonalResult && !isComputingZonal && <p className="geo-empty-result">Selecciona o dibuja un polígono para consultar las estadísticas zonales.</p>}
        {/* Resultados zonales */}
        {zonalResult && !isComputingZonal && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              <div className="bg-slate-50 rounded-lg border border-slate-200 p-2.5 col-span-2 sm:col-span-2">
                <div className="text-[10px] font-semibold uppercase text-slate-500">
                  Polígono analizado
                </div>
                <div className="text-xs font-bold text-slate-900 truncate" title={zonalResult.polygon.name}>
                  {zonalResult.polygon.name}
                </div>
                <div className="text-[10px] text-slate-500 truncate">
                  {zonalResult.polygon.sourceDetail}
                </div>
              </div>
              <div className="bg-slate-50 rounded-lg border border-slate-200 p-2.5">
                <div className="text-[10px] font-semibold uppercase text-slate-500">
                  Píxeles válidos
                </div>
                <div className="text-sm font-bold font-mono text-slate-900">
                  {zonalResult.validPixelsBio1.toLocaleString('es-MX')}
                </div>
                <div className="text-[10px] text-slate-500">
                  de {zonalResult.totalPixelsInPolygon.toLocaleString('es-MX')} totales
                </div>
              </div>
              <div className="bg-slate-50 rounded-lg border border-slate-200 p-2.5">
                <div className="text-[10px] font-semibold uppercase text-slate-500">Cobertura</div>
                <div className="text-sm font-bold font-mono text-emerald-700">
                  {zonalResult.coveragePct}%
                </div>
                <div className="text-[10px] text-slate-500">
                  {zonalResult.tileIds.length} bloque(s) 2°×2°
                </div>
              </div>
              <div className="bg-slate-50 rounded-lg border border-slate-200 p-2.5">
                <div className="text-[10px] font-semibold uppercase text-slate-500">
                  Superficie válida
                </div>
                <div className="text-sm font-bold font-mono text-indigo-800">
                  {zonalResult.validAreaKm2.toLocaleString('es-MX')} km²
                </div>
                <div className="text-[10px] text-slate-500">Ponderación cos(φ)</div>
              </div>
            </div>

            {zonalResult.status === 'success' ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onFitToBounds(zonalResult.polygon.bounds)}
                    className="text-xs font-semibold text-indigo-700 hover:text-indigo-900 underline"
                  >
                    Centrar mapa en el polígono
                  </button>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={handleExportZonalCsv}
                      disabled={Boolean(exportBusy)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>Descargar CSV Zonal</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportClippedGeoTiff(true)}
                      disabled={Boolean(exportBusy)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Recortar {effectiveClipCode} (.tif)</span>
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                        <th className="py-2 px-2.5 font-semibold">Código</th>
                        <th className="py-2 px-2.5 font-semibold">Variable</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Media pond.</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Media simple</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Mín</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Mediana</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Máx</th>
                        <th className="py-2 px-2.5 font-semibold text-right">DE pond.</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Píxeles</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Cob.</th>
                        <th className="py-2 px-2.5 font-semibold">Unidad</th>
                      </tr>
                    </thead>
                    <tbody>
                      {WORLDCLIM_VARIABLES.map((v) => {
                        const s = zonalResult.stats[v.code];
                        return (
                          <tr key={v.code} className="border-b border-slate-100 hover:bg-slate-50">
                            <td className="py-1.5 px-2.5 font-mono font-bold text-indigo-800">
                              {v.code}
                            </td>
                            <td className="py-1.5 px-2.5 text-slate-700">{v.shortNameEs}</td>
                            <td className="py-1.5 px-2.5 font-mono font-bold text-right text-slate-900 tabular-nums">
                              {formatWorldClimValue(v.code, s.weightedMean)}
                            </td>
                            <td className="py-1.5 px-2.5 font-mono text-right text-slate-600 tabular-nums">
                              {formatWorldClimValue(v.code, s.unweightedMean)}
                            </td>
                            <td className="py-1.5 px-2.5 font-mono text-right text-slate-700 tabular-nums">
                              {formatWorldClimValue(v.code, s.min)}
                            </td>
                            <td className="py-1.5 px-2.5 font-mono text-right text-slate-700 tabular-nums">
                              {formatWorldClimValue(v.code, s.median)}
                            </td>
                            <td className="py-1.5 px-2.5 font-mono text-right text-slate-700 tabular-nums">
                              {formatWorldClimValue(v.code, s.max)}
                            </td>
                            <td className="py-1.5 px-2.5 font-mono text-right text-slate-600 tabular-nums">
                              {formatWorldClimValue(v.code, s.weightedStdDev)}
                            </td>
                            <td className="py-1.5 px-2.5 font-mono text-right text-slate-600 tabular-nums">
                              {s.validPixels.toLocaleString('es-MX')}
                            </td>
                            <td className="py-1.5 px-2.5 font-mono text-right text-emerald-700 tabular-nums">
                              {s.coveragePct}%
                            </td>
                            <td className="py-1.5 px-2.5 font-mono text-[11px] text-slate-500">
                              {v.unit}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                {zonalResult.status === 'outside_coverage'
                  ? 'El polígono se encuentra fuera de la cobertura geográfica de MEX_wc2.1_30s_bio.tif.'
                  : 'El polígono no intersecta ningún píxel terrestre válido (solo área NoData / océano o polígono menor a un píxel de 30").'}
              </div>
            )}
          </div>
        )}
      </div>

      {/* ===================================================================== */}
      {/* 4. EXTRACCIÓN MASIVA (CSV Y GEOJSON DE PUNTOS PARA QGIS, R Y MAXENT)  */}
      {/* ===================================================================== */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
              <span>4. Extracción Masiva (CSV de Coordenadas y GeoJSON de Puntos)</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Carga un listado de localidades para extraer BIO1–BIO19 conservando todos los
              identificadores y atributos originales. Descarga lista para QGIS, R y MaxEnt (SWD).
            </p>
          </div>
          {batchResult && (
            <button
              type="button"
              onClick={onClearBatch}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-rose-50 hover:text-rose-700 text-slate-600 self-start"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Limpiar lote</span>
            </button>
          )}
        </div>

        <ModuleControls>
        <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-3">
          <h3 className="text-xs font-bold text-slate-900">Extracción masiva de puntos</h3>
<div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => batchFileRef.current?.click()}
            disabled={isProcessingBatch}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition disabled:opacity-50"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Cargar archivo CSV o GeoJSON de puntos</span>
          </button>
          <input
            ref={batchFileRef}
            type="file"
            accept=".csv,.txt,.geojson,.json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onSelectBatchFile(f);
              e.target.value = '';
            }}
          />
          <span className="text-[11px] text-slate-500">
            Agrupa automáticamente las localidades por bloque 2°×2° para minimizar descargas.
          </span>
        </div>

        {/* Selector manual de columnas CSV si no se autodetectaron o el usuario desea ajustarlas */}
        {csvPreview && !isProcessingBatch && (
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2.5 text-xs">
            <div className="font-semibold text-slate-800">
              Columnas CSV ({csvPreview.fileName} · {csvPreview.preview.rawRows.length} filas)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <label className="space-y-1">
                <span className="text-[11px] text-slate-600 block">Columna Latitud (Y)</span>
                <select
                  value={csvLatCol || csvPreview.preview.detectedLatColumn || ''}
                  onChange={(e) => setCsvLatCol(e.target.value)}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                >
                  <option value="">Seleccionar...</option>
                  {csvPreview.preview.headers.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-600 block">Columna Longitud (X)</span>
                <select
                  value={csvLngCol || csvPreview.preview.detectedLngColumn || ''}
                  onChange={(e) => setCsvLngCol(e.target.value)}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                >
                  <option value="">Seleccionar...</option>
                  {csvPreview.preview.headers.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-600 block">ID / Especie (opcional)</span>
                <select
                  value={csvIdCol || csvPreview.preview.detectedIdColumn || ''}
                  onChange={(e) => setCsvIdCol(e.target.value)}
                  className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                >
                  <option value="">Automático (PT_0001...)</option>
                  {csvPreview.preview.headers.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={() => {
                    const latC = csvLatCol || csvPreview.preview.detectedLatColumn || '';
                    const lngC = csvLngCol || csvPreview.preview.detectedLngColumn || '';
                    const idC = csvIdCol || csvPreview.preview.detectedIdColumn || null;
                    if (latC && lngC) void onRunCsvWithColumns(latC, lngC, idC);
                  }}
                  className="w-full py-1.5 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs transition"
                >
                  Extraer BIO1–BIO19
                </button>
              </div>
            </div>
          </div>
        )}

        {isProcessingBatch && batchProgress && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 space-y-2">
            <div className="flex items-center justify-between text-xs text-emerald-900">
              <span className="flex items-center gap-2 font-medium">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
                {batchProgress.message}
              </span>
              <span className="font-mono font-bold">{batchProgress.pct}%</span>
            </div>
            <div className="w-full h-2 rounded-full bg-emerald-200/70 overflow-hidden">
              <div
                className="h-full bg-emerald-600 transition-all"
                style={{ width: `${batchProgress.pct}%` }}
              />
            </div>
          </div>
        )}

        {batchError && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{batchError}</span>
          </div>
        )}

                </div>
        </ModuleControls>
        {!batchResult && !isProcessingBatch && <p className="geo-empty-result">Carga un archivo de coordenadas desde los controles para extraer las variables.</p>}
        {batchResult && !isProcessingBatch && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-xs">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-2">
                <div className="text-[10px] text-slate-500 uppercase">Total puntos</div>
                <div className="font-mono font-bold text-slate-900">{batchResult.totalRows}</div>
              </div>
              <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-2">
                <div className="text-[10px] text-emerald-700 uppercase">Válidos</div>
                <div className="font-mono font-bold text-emerald-800">{batchResult.validRows}</div>
              </div>
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-2">
                <div className="text-[10px] text-amber-700 uppercase">NoData</div>
                <div className="font-mono font-bold text-amber-800">{batchResult.noDataRows}</div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-2">
                <div className="text-[10px] text-slate-500 uppercase">Fuera cob.</div>
                <div className="font-mono font-bold text-slate-700">
                  {batchResult.outsideCoverageRows}
                </div>
              </div>
              <div className="bg-rose-50 border border-rose-200 rounded-lg p-2">
                <div className="text-[10px] text-rose-700 uppercase">Errores</div>
                <div className="font-mono font-bold text-rose-800">{batchResult.errorRows}</div>
              </div>
              <div className="bg-indigo-50 border border-indigo-200 rounded-lg p-2">
                <div className="text-[10px] text-indigo-700 uppercase">Bloques 2°×2°</div>
                <div className="font-mono font-bold text-indigo-900">
                  {batchResult.tilesFetched}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleExportBatch('standard_qgis_r')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Descargar CSV (QGIS / R)</span>
              </button>
              <button
                type="button"
                onClick={() => handleExportBatch('maxent_swd')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Descargar CSV (MaxEnt SWD)</span>
              </button>
              <button
                type="button"
                onClick={() => handleExportBatch('geojson')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold transition"
              >
                <FileJson className="w-3.5 h-3.5" />
                <span>Descargar GeoJSON</span>
              </button>
            </div>

            {/* Vista previa de las primeras 15 filas */}
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                    <th className="py-1.5 px-2.5 font-semibold">ID / Localidad</th>
                    <th className="py-1.5 px-2.5 font-semibold">Lat / Lon</th>
                    <th className="py-1.5 px-2.5 font-semibold text-right">BIO1 (°C)</th>
                    <th className="py-1.5 px-2.5 font-semibold text-right">BIO5 (°C)</th>
                    <th className="py-1.5 px-2.5 font-semibold text-right">BIO6 (°C)</th>
                    <th className="py-1.5 px-2.5 font-semibold text-right">BIO12 (mm)</th>
                    <th className="py-1.5 px-2.5 font-semibold text-right">BIO14 (mm)</th>
                    <th className="py-1.5 px-2.5 font-semibold">Bloque</th>
                    <th className="py-1.5 px-2.5 font-semibold">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {batchResult.rows.slice(0, 15).map((r) => (
                    <tr key={`${r.rowIndex}-${r.id}`} className="border-b border-slate-100">
                      <td className="py-1.5 px-2.5 font-medium text-slate-800">{r.id}</td>
                      <td className="py-1.5 px-2.5 font-mono text-[11px] text-slate-600">
                        {r.lat.toFixed(4)}, {r.lng.toFixed(4)}
                      </td>
                      <td className="py-1.5 px-2.5 font-mono text-right">
                        {formatWorldClimValue('BIO1', r.values.BIO1)}
                      </td>
                      <td className="py-1.5 px-2.5 font-mono text-right">
                        {formatWorldClimValue('BIO5', r.values.BIO5)}
                      </td>
                      <td className="py-1.5 px-2.5 font-mono text-right">
                        {formatWorldClimValue('BIO6', r.values.BIO6)}
                      </td>
                      <td className="py-1.5 px-2.5 font-mono text-right">
                        {formatWorldClimValue('BIO12', r.values.BIO12)}
                      </td>
                      <td className="py-1.5 px-2.5 font-mono text-right">
                        {formatWorldClimValue('BIO14', r.values.BIO14)}
                      </td>
                      <td className="py-1.5 px-2.5 font-mono text-[11px] text-slate-500">
                        {r.tileId || '—'}
                      </td>
                      <td className="py-1.5 px-2.5 text-[11px]">
                        <span
                          className={`px-1.5 py-0.5 rounded font-semibold ${
                            r.status === 'ok'
                              ? 'bg-emerald-50 text-emerald-700'
                              : r.status === 'nodata'
                                ? 'bg-amber-50 text-amber-700'
                                : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          {r.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {batchResult.rows.length > 15 && (
                <div className="px-3 py-1.5 bg-slate-50 text-[11px] text-slate-500 border-t border-slate-200">
                  Mostrando 15 de {batchResult.rows.length} registros. Descarga el archivo CSV o
                  GeoJSON para obtener las 19 variables completas de todos los puntos.
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ===================================================================== */}
      {/* 5. METADATOS, TRANSPARENCIA GITHUB PAGES Y FUENTE ALTERNATIVA         */}
      {/* ===================================================================== */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Database className="w-4 h-4 text-slate-600" />
            <span>5. Procedencia Científica, Metadatos y Arquitectura GitHub Pages</span>
          </h3>
          
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs text-slate-700">
          <div className="bg-slate-50 rounded-lg border border-slate-200 p-3 space-y-1.5">
            <div className="font-bold text-slate-900 flex items-center gap-1.5">
              <Info className="w-3.5 h-3.5 text-indigo-600" />
              <span>Especificación verificada de MEX_wc2.1_30s_bio.tif</span>
            </div>
            <ul className="space-y-1 text-[11px] text-slate-600">
              <li>
                <strong>CRS / Proyección:</strong> EPSG:4326 (WGS 84, PixelIsArea)
              </li>
              <li>
                <strong>Resolución nativa:</strong> 30&quot; (0.008333333° ≈ 927 m en el ecuador) ·
                3,840 × 2,220 px
              </li>
              <li>
                <strong>Extensión México:</strong> −118.5° a −86.5° E; 14.5° a 33.0° N
              </li>
              <li>
                <strong>Bandas y tipo de dato:</strong> 19 bandas (BIO1–BIO19), Float32, factor de
                escala = 1, NoData = <span className="font-mono">NaN</span>
              </li>
              <li>
                <strong>Periodo climático:</strong> Normales 1970–2000 (Fick &amp; Hijmans, 2017)
              </li>
            </ul>
            <div className="flex flex-wrap gap-3 pt-1 text-[11px]">
              <a
                href={WORLDCLIM_OFFICIAL_URLS.worldclim21Docs}
                target="_blank"
                rel="noopener noreferrer"
                className="text-indigo-700 hover:underline inline-flex items-center gap-1 font-medium"
              >
                <span>WorldClim 2.1</span>
                <ExternalLink className="w-3 h-3" />
              </a>
              <a
                href={WORLDCLIM_OFFICIAL_URLS.bioclimDocs}
                target="_blank"
                rel="noopener noreferrer"
                className="text-indigo-700 hover:underline inline-flex items-center gap-1 font-medium"
              >
                <span>Variables Bioclimáticas</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>

          <div className="bg-slate-50 rounded-lg border border-slate-200 p-3 space-y-1.5">
            <div className="font-bold text-slate-900">
              Optimización estática (sin servidor Node.js ni CORS bloqueado)
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              La verificación técnica determinó que{' '}
              <span className="font-mono">geodata.ucdavis.edu</span> admite solicitudes HTTP Range
              (206), pero <strong>no expone cabeceras CORS</strong> (
              <span className="font-mono">Access-Control-Allow-Origin</span>) para acceso directo
              desde navegadores en GitHub Pages. Por ello, GeoATLAS utiliza bloques GeoTIFF
              multibanda sin pérdida de <strong>2° × 2°</strong> (DEFLATE + Predictor=3,
              INTERLEAVE=BAND) con índice espacial JSON y carga bajo demanda + caché local.
            </p>
            {tileIndex && (
              <div className="text-[11px] font-mono text-slate-700 bg-white border border-slate-200 rounded p-2">
                Bloques publicados: <strong>{tileIndex.summary.tileCount}</strong> (57 oceánicos
                omitidos) · Total: <strong>{tileIndex.summary.totalSizeMB} MB</strong> · Bloque máx:{' '}
                <strong>{tileIndex.summary.maxTileSizeMB} MB</strong> · En caché:{' '}
                <strong>{cacheStats.cachedTiles}</strong>
              </div>
            )}
          </div>
        </div>

        <ModuleControls>
        <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-3">
        <h3 className="text-xs font-bold text-slate-900">Fuente de datos WorldClim</h3>
        <button
            type="button"
            onClick={() => setShowAdvancedSource((p) => !p)}
            className="text-xs font-semibold text-indigo-700 hover:text-indigo-900"
          >
            {showAdvancedSource ? 'Ocultar fuente personalizada' : 'Cargar otro GeoTIFF / URL CORS'}
          </button>
        {showAdvancedSource && (
          <div className="bg-indigo-50/50 border border-indigo-200 rounded-lg p-3.5 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-indigo-950">
                Fuente ráster activa:{' '}
                {sourceMode === 'tiles_static'
                  ? 'Bloques estáticos 2° × 2° de México (recomendado GitHub Pages)'
                  : customSource?.label}
              </span>
              {sourceMode !== 'tiles_static' && (
                <button
                  type="button"
                  onClick={onUseStaticTiles}
                  className="px-2.5 py-1 rounded bg-white border border-indigo-300 text-indigo-800 font-semibold hover:bg-indigo-100"
                >
                  Volver a bloques México (GitHub Pages)
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <button
                  type="button"
                  onClick={() => localTifRef.current?.click()}
                  disabled={isLoadingCustomSource}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 font-semibold"
                >
                  <Upload className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Abrir GeoTIFF local WorldClim 2.1 (19 bandas)</span>
                </button>
                <input
                  ref={localTifRef}
                  type="file"
                  accept=".tif,.tiff"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void onLoadLocalGeoTiff(f);
                    e.target.value = '';
                  }}
                />
              </div>

              <div className="flex items-center gap-1.5">
                <input
                  type="url"
                  value={customUrlInput}
                  onChange={(e) => setCustomUrlInput(e.target.value)}
                  placeholder="URL GeoTIFF/COG con CORS habilitado (https://...)"
                  className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  disabled={isLoadingCustomSource || !customUrlInput.trim()}
                  onClick={() => void onLoadCustomUrl(customUrlInput)}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-50"
                >
                  Cargar URL
                </button>
              </div>
            </div>

            {customSourceError && (
              <div className="text-rose-700 bg-rose-50 border border-rose-200 rounded p-2">
                {customSourceError}
              </div>
            )}
          </div>
        )}
        </div>
        </ModuleControls>
      </div>
    </section>
  );
};
