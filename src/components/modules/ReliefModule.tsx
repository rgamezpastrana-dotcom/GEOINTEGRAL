import { ModuleControls } from '../ModuleControls';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  AreaChart,
  BookOpen,
  Box,
  CheckCircle2,
  Circle,
  Compass,
  Crosshair,
  Download,
  FileDown,
  FileJson,
  FileSpreadsheet,
  FileText,
  FolderUp,
  Image as ImageIcon,
  Layers,
  Loader2,
  MapPin,
  Mountain,
  Pentagon,
  RefreshCw,
  Ruler,
  Square,
  Tag,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { Coordinates, OpenBasemapId } from '../../types';
import type {
  AnalysisResolutionZoom,
  ElevationSourceType,
  PointMorphometryResult,
  ProfileAnalysisMode,
  ProfileSamplePoint,
  ReliefStatusFeedback,
  RoughnessVariant,
  SurfaceAnalysisResult,
  SurfaceGeometrySelection,
  Terrain3DConfig,
  TerrainInteractionTool,
  TerrainLayerConfig,
  TerrainLayerId,
  TerrainMapViewMode,
  TerrainPaletteId,
  TerrainSourceMetadata,
  TopographicProfileResult,
  TpiWindowRadius,
} from '../../types/terrain';
import { MAIN_MAP_CONTAINER_ID } from '../../hooks/useReliefAnalysis';
import type { ExportPngDpi, MapViewportSnapshot } from '../../utils/exportMapPng';
import type { LocalDemDataset } from '../../utils/terrain/geotiffLoader';
import {
  buildPaletteCssGradient,
  getTerrainLayerDefinition,
  TERRAIN_LAYER_DEFINITIONS,
  TERRAIN_PALETTES,
} from '../../utils/terrain/palettes';
import {
  exportContoursGeoJson,
  exportGeoJsonObject,
  exportPointMorphometryCsv,
  exportProfileChartPng,
  exportProfileCsv,
  exportProfileReportPdf,
  exportReliefMapToPng300Dpi,
  exportSurfaceRasterToGeoTiff,
  exportSurfaceReportPdf,
  exportSurfaceStatsCsv,
} from '../../utils/terrain/terrainExports';
import {
  extractContoursForBounds,
  MAX_SURFACE_AREA_KM2,
  MAX_SURFACE_PIXELS,
} from '../../utils/terrain/terrainService';
import { ProfileChart } from '../terrain/ProfileChart';
import { SurfaceAnalysisCharts } from '../terrain/SurfaceAnalysisCharts';

type ReliefSubTab = 'layers' | 'point' | 'surface' | 'profile' | 'methodology';

interface ReliefModuleProps {
  coordinates: Coordinates;
  viewport: MapViewportSnapshot;
  mapType: OpenBasemapId;
  sourceType: ElevationSourceType;
  onSourceTypeChange: (source: ElevationSourceType) => void;
  sourceMetadata: TerrainSourceMetadata;
  localDem: LocalDemDataset | null;
  isLoadingGeoTiff: boolean;
  geoTiffProgress: number;
  geoTiffError: string | null;
  demCenterStatus: ReliefStatusFeedback | null;
  thematicLayerStatus: ReliefStatusFeedback | null;
  onUploadGeoTiff: (file: File) => Promise<void>;
  onLoadCogUrl: (url: string) => Promise<void>;
  onFitToLocalDem: () => void;
  layerConfig: TerrainLayerConfig;
  onLayerConfigChange: (patch: Partial<TerrainLayerConfig>) => void;
  onSelectLayer: (layerId: TerrainLayerId) => void;
  analysisZoom: AnalysisResolutionZoom;
  onAnalysisZoomChange: (zoom: AnalysisResolutionZoom) => void;
  profileMode: ProfileAnalysisMode;
  onProfileModeChange: (mode: ProfileAnalysisMode) => void;
  profileIntervalM: number | null;
  onProfileIntervalMChange: (intervalM: number | null) => void;
  viewMode: TerrainMapViewMode;
  onViewModeChange: (mode: TerrainMapViewMode) => void;
  terrain3DConfig: Terrain3DConfig;
  onTerrain3DConfigChange: (patch: Partial<Terrain3DConfig>) => void;
  activeTool: TerrainInteractionTool;
  onActiveToolChange: (tool: TerrainInteractionTool) => void;
  circleRadiusM: number;
  onCircleRadiusChange: (radiusM: number) => void;
  onApplyCircleAtCenter: () => void;
  onImportVectorFile: (file: File) => Promise<void>;
  vectorImportError: string | null;
  pointResult: PointMorphometryResult | null;
  onRefreshPoint: () => void;
  surfaceSelection: SurfaceGeometrySelection | null;
  surfaceResult: SurfaceAnalysisResult | null;
  isAnalyzingSurface: boolean;
  surfaceProgress: number;
  onRerunSurface: () => void;
  onCancelSurface: () => void;
  onClearSurface: () => void;
  profileVertices: Coordinates[];
  profileResult: TopographicProfileResult | null;
  isComputingProfile: boolean;
  profileProgress: number;
  onRerunProfile: () => void;
  onCancelProfile: () => void;
  onClearProfile: () => void;
  onHoverProfileSample: (sample: ProfileSamplePoint | null) => void;
  labelsConfig?: import('../../types/labels').GeographicLabelsConfig;
  onToggleLabelsOverlay?: (next: boolean) => void;
  onLabelsWarning?: (message: string) => void;
  activeAoi?: import('../../types/aoi').StudyAreaAoi | null;
  aoiStyle?: import('../../types/aoi').AoiStyleConfig;
  onAnalyzeActiveAoi?: () => void;
}

const fmt = (val: number | null | undefined, digits = 2, suffix = ''): string => {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'N/D';
  return `${val.toFixed(digits)}${suffix}`;
};

export const ReliefModule: React.FC<ReliefModuleProps> = ({
  coordinates,
  viewport,
  mapType,
  labelsConfig,
  onToggleLabelsOverlay,
  onLabelsWarning,
  sourceType,
  onSourceTypeChange,
  sourceMetadata,
  localDem,
  isLoadingGeoTiff,
  geoTiffProgress,
  geoTiffError,
  demCenterStatus,
  thematicLayerStatus,
  onUploadGeoTiff,
  onLoadCogUrl,
  onFitToLocalDem,
  layerConfig,
  onLayerConfigChange,
  onSelectLayer,
  analysisZoom,
  onAnalysisZoomChange,
  profileMode,
  onProfileModeChange,
  profileIntervalM,
  onProfileIntervalMChange,
  viewMode,
  onViewModeChange,
  terrain3DConfig,
  onTerrain3DConfigChange,
  activeTool,
  onActiveToolChange,
  circleRadiusM,
  onCircleRadiusChange,
  onApplyCircleAtCenter,
  onImportVectorFile,
  vectorImportError,
  pointResult,
  onRefreshPoint,
  surfaceSelection,
  surfaceResult,
  isAnalyzingSurface,
  surfaceProgress,
  onRerunSurface,
  onCancelSurface,
  onClearSurface,
  profileVertices,
  profileResult,
  isComputingProfile,
  profileProgress,
  onRerunProfile,
  onCancelProfile,
  onClearProfile,
  onHoverProfileSample,
  activeAoi,
  aoiStyle,
  onAnalyzeActiveAoi,
}) => {
  const [subTab, setSubTab] = useState<ReliefSubTab>('layers');
  const [cogUrlInput, setCogUrlInput] = useState('');
  const [breaksInput, setBreaksInput] = useState(
    layerConfig.customBreaks.join(', ')
  );
  const [isExportingContours, setIsExportingContours] = useState(false);
  const [isExportingGeoTiff, setIsExportingGeoTiff] = useState(false);
  const [isExportingSurfacePdf, setIsExportingSurfacePdf] = useState(false);
  const [isExportingPng, setIsExportingPng] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [pngExportLayer, setPngExportLayer] = useState<Exclude<TerrainLayerId, 'none'>>(
    layerConfig.activeLayer !== 'none' ? layerConfig.activeLayer : 'elevation'
  );
  const [pngIncludeBasemap, setPngIncludeBasemap] = useState(true);
  const [pngShowGrid, setPngShowGrid] = useState(true);
  const [pngGridFormat, setPngGridFormat] = useState<'dms' | 'dd'>('dms');
  const [pngShowCompass, setPngShowCompass] = useState(true);
  const [pngShowScaleMetadata, setPngShowScaleMetadata] = useState(true);
  const [pngIncludeOverlays, setPngIncludeOverlays] = useState(true);
  const [pngExtentMode, setPngExtentMode] = useState<'viewport' | 'local-dem'>('viewport');
  const [pngDpi, setPngDpi] = useState<ExportPngDpi>(300);

  const geoTiffFileRef = useRef<HTMLInputElement | null>(null);
  const vectorFileRef = useRef<HTMLInputElement | null>(null);
  const pngExportSectionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (layerConfig.activeLayer !== 'none') {
      setPngExportLayer(layerConfig.activeLayer);
    }
  }, [layerConfig.activeLayer]);

  const activeLayerDef = useMemo(
    () => getTerrainLayerDefinition(layerConfig.activeLayer),
    [layerConfig.activeLayer]
  );

  const pngExportLayerDef = useMemo(
    () => getTerrainLayerDefinition(pngExportLayer),
    [pngExportLayer]
  );

  const handleApplyBreaks = () => {
    const parsed = breaksInput
      .split(/[,;\s]+/)
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n))
      .sort((a, b) => a - b);
    if (parsed.length >= 2) {
      onLayerConfigChange({
        classificationMode: 'custom_intervals',
        customBreaks: parsed,
      });
    }
  };

  const handleExportContours = async () => {
    setIsExportingContours(true);
    setExportError(null);
    try {
      const contours = await extractContoursForBounds(
        viewport.bounds,
        layerConfig.contourIntervalM,
        layerConfig.majorContourMultiple,
        sourceType,
        localDem
      );
      if (contours.length > 0) {
        exportContoursGeoJson(
          contours,
          sourceMetadata.name,
          layerConfig.contourIntervalM
        );
      } else {
        setExportError(
          'No se encontraron curvas de nivel válidas dentro del encuadre visible actual para la equidistancia seleccionada.'
        );
      }
    } catch (err) {
      setExportError(
        err instanceof Error
          ? err.message
          : 'No fue posible exportar las curvas de nivel GeoJSON.'
      );
    } finally {
      setIsExportingContours(false);
    }
  };

  const handleExportSurfaceGeoTiff = async (reprojectToWgs84 = false) => {
    if (!surfaceResult?.rasterSnapshot) return;
    setIsExportingGeoTiff(true);
    setExportError(null);
    try {
      await exportSurfaceRasterToGeoTiff(surfaceResult.rasterSnapshot, {
        reprojectToWgs84,
      });
    } catch (err) {
      setExportError(
        err instanceof Error
          ? err.message
          : 'No fue posible exportar el archivo GeoTIFF.'
      );
    } finally {
      setIsExportingGeoTiff(false);
    }
  };

  const handleExportSurfacePdf = async () => {
    if (!surfaceResult || surfaceResult.status !== 'success') return;
    setIsExportingSurfacePdf(true);
    setExportError(null);
    try {
      await exportSurfaceReportPdf(surfaceResult, {
        surfaceSelection,
        mapType,
        sourceType,
        localDem,
        layerConfig,
        labelsConfig,
      });
    } catch (err) {
      setExportError(
        err instanceof Error
          ? err.message
          : 'No fue posible generar el reporte PDF del análisis de superficie.'
      );
    } finally {
      setIsExportingSurfacePdf(false);
    }
  };

  const handleExportThematicPng300Dpi = async () => {
    setIsExportingPng(true);
    setExportError(null);
    try {
      const targetDef = getTerrainLayerDefinition(pngExportLayer);
      const exportConfig: TerrainLayerConfig =
        layerConfig.activeLayer === pngExportLayer
          ? layerConfig
          : {
              ...layerConfig,
              activeLayer: pngExportLayer,
              paletteId: targetDef?.defaultPalette ?? layerConfig.paletteId,
              classificationMode: 'continuous',
              customBreaks: targetDef?.defaultBreaks ?? layerConfig.customBreaks,
              domainMin: targetDef?.defaultDomain[0] ?? null,
              domainMax: targetDef?.defaultDomain[1] ?? null,
            };

      const res = await exportReliefMapToPng300Dpi({
        viewport,
        selectedPoint: coordinates,
        mapType,
        sourceType,
        localDem,
        layerConfig: exportConfig,
        surfaceSelection,
        profileVertices,
        showGrid: pngShowGrid,
        showCompassRose: pngShowCompass,
        showScaleAndMetadata: pngShowScaleMetadata,
        gridFormat: pngGridFormat,
        includeBasemap: pngIncludeBasemap,
        extentMode:
          sourceType === 'local-geotiff' && localDem ? pngExtentMode : 'viewport',
        includeStudyOverlays: pngIncludeOverlays,
        dpi: pngDpi,
        labelsConfig,
        aoi: activeAoi ?? null,
        aoiStyle,
      });
      if (res?.labelsWarning) {
        onLabelsWarning?.(res.labelsWarning);
      }
    } catch (err) {
      setExportError(
        err instanceof Error
          ? err.message
          : `No fue posible generar la imagen PNG de ${pngDpi} DPI para la capa temática seleccionada.`
      );
    } finally {
      setIsExportingPng(false);
    }
  };

  const handleJumpToPngExport = () => {
    setSubTab('layers');
    window.setTimeout(() => {
      pngExportSectionRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }, 60);
  };

  const subTabs: Array<{
    id: ReliefSubTab;
    label: string;
    icon: React.ReactNode;
  }> = [
    { id: 'layers', label: 'Fuentes y Capas', icon: <Layers className="w-3.5 h-3.5" /> },
    { id: 'point', label: 'Consulta Puntual', icon: <Crosshair className="w-3.5 h-3.5" /> },
    { id: 'surface', label: 'Análisis de Superficies', icon: <AreaChart className="w-3.5 h-3.5" /> },
    { id: 'profile', label: 'Perfiles Topográficos', icon: <Activity className="w-3.5 h-3.5" /> },
    { id: 'methodology', label: 'Metodología y Rigor', icon: <BookOpen className="w-3.5 h-3.5" /> },
  ];

  return (
    <section className="space-y-4">
      {exportError && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl px-4 py-2.5 text-xs flex items-start justify-between gap-3">
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span className="break-words">{exportError}</span>
          </div>
          <button
            type="button"
            onClick={() => setExportError(null)}
            className="text-rose-700 hover:text-rose-950 font-bold shrink-0 px-1"
            aria-label="Cerrar aviso de exportación"
          >
            ×
          </button>
        </div>
      )}

      {/* Cabecera compacta del módulo + sub-navegación */}
      <ModuleControls>
        {activeAoi && onAnalyzeActiveAoi && (
          <div className="bg-teal-50/80 border border-teal-200 rounded-xl p-3 mb-3 text-xs text-teal-950 space-y-2">
            <div className="min-w-0">
              <div className="text-[10px] font-bold uppercase tracking-wide text-teal-700">
                Área de estudio compartida (AOI)
              </div>
              <div className="font-semibold text-slate-900 truncate">{activeAoi.name}</div>
              <div className="text-[10px] font-mono tabular-nums text-teal-800">
                {activeAoi.areaKm2.toLocaleString('es-MX', { maximumFractionDigits: 2 })} km² ·{' '}
                {activeAoi.sourceName}
              </div>
            </div>
            <button
              id="relief-run-aoi-surface-btn"
              type="button"
              disabled={isAnalyzingSurface}
              onClick={() => {
                setSubTab('surface');
                onAnalyzeActiveAoi();
              }}
              className="w-full py-1.5 px-3 rounded-lg bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white text-[11px] font-semibold flex items-center justify-center gap-1.5 transition"
            >
              {isAnalyzingSurface ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <AreaChart className="w-3.5 h-3.5" />
              )}
              <span>Analizar relieve superficial del AOI activo</span>
            </button>
          </div>
        )}
<div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Mountain className="w-4 h-4 text-emerald-600" />
              <span>Relieve y Análisis Topográfico (MDE)</span>
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {sourceMetadata.name} · {sourceMetadata.crsCode} · Resolución espacial:{' '}
              <span className="font-mono tabular-nums">
                {sourceMetadata.approxResolutionMeters
                  ? `~${sourceMetadata.approxResolutionMeters.toFixed(1)} m/px`
                  : 'N/D'}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={handleJumpToPngExport}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center gap-1.5 transition"
              title="Descargar lámina cartográfica PNG a 300 o 600 DPI de cualquier capa temática de relieve"
            >
              <ImageIcon className="w-3.5 h-3.5 text-emerald-600" />
              <span>PNG {pngDpi} DPI</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const nextMode = viewMode === '2d' ? '3d' : '2d';
                onViewModeChange(nextMode);
                if (nextMode === '3d') {
                  const el = document.getElementById(MAIN_MAP_CONTAINER_ID);
                  el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
              }}
              className={`px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition ${
                viewMode === '3d'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <Box className="w-3.5 h-3.5 text-emerald-500" />
              <span>{viewMode === '3d' ? 'Vista 3D Activa' : 'Abrir Terreno 3D'}</span>
            </button>
          </div>
        </div>

        <nav
          aria-label="Herramientas de Relieve y Análisis Topográfico"
          className="px-3 py-2 bg-slate-50 flex flex-wrap items-center gap-1.5"
        >
          {subTabs.map((t) => {
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/70'
                }`}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
</ModuleControls>

      {/* ===================================================================== */}
      {/* SUB-PESTAÑA 1: FUENTES DE ELEVACIÓN Y CARTOGRAFÍA TEMÁTICA (12 CAPAS) */}
      {/* ===================================================================== */}
      {subTab === 'layers' && (
        <div className="space-y-4">
          <ModuleControls>
          {/* Fuentes MDE y metadatos */}
          <div className="space-y-4">
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                  1. Fuente de Elevaciones (MDE)
                </h3>
                <span className="text-[11px] font-mono text-slate-500">
                  Sin claves API
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onSourceTypeChange('aws-terrarium')}
                  className={`p-2.5 rounded-lg border text-left transition ${
                    sourceType === 'aws-terrarium'
                      ? 'border-emerald-600 bg-emerald-50/70 text-slate-900'
                      : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <div className="text-xs font-bold">AWS Terrain Tiles</div>
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    Cobertura mundial · Terrarium RGB
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => onSourceTypeChange('local-geotiff')}
                  className={`p-2.5 rounded-lg border text-left transition ${
                    sourceType === 'local-geotiff'
                      ? 'border-emerald-600 bg-emerald-50/70 text-slate-900'
                      : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <div className="text-xs font-bold">GeoTIFF / COG Local</div>
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    {localDem
                      ? localDem.metadata.fileName
                      : 'INEGI CEM, LiDAR, ALOS (GeoTIFF.js)'}
                  </div>
                </button>
              </div>

              {/* Panel exclusivo según fuente activa (separación total PNG Terrarium vs GeoTIFF/COG) */}
              {sourceType === 'aws-terrarium' ? (
                <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-600 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800">
                      Motor activo: PNG Terrarium (Canvas / ImageBitmap)
                    </span>
                    <span className="font-mono text-[10px] text-emerald-700">
                      Z = R×256 + G + B/256 − 32768
                    </span>
                  </div>
                  <p className="text-[10.5px] text-slate-500 leading-relaxed">
                    Servicio público sin claves API (<code>s3.amazonaws.com/elevation-tiles-prod/terrarium</code>). Para cargar MDE del INEGI o archivos GeoTIFF/COG propios, seleccione <strong>GeoTIFF / COG Local</strong>.
                  </p>
                </div>
              ) : (
                <div className="pt-2 border-t border-slate-100 space-y-2">
                  <input
                    ref={geoTiffFileRef}
                    type="file"
                    accept=".tif,.tiff,.geotiff"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void onUploadGeoTiff(file);
                      e.target.value = '';
                    }}
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isLoadingGeoTiff}
                      onClick={() => geoTiffFileRef.current?.click()}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-1.5 transition"
                    >
                      {isLoadingGeoTiff ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <FolderUp className="w-3.5 h-3.5 text-emerald-400" />
                      )}
                      <span>Importar GeoTIFF / MDE INEGI</span>
                    </button>
                    {localDem && (
                      <button
                        type="button"
                        onClick={onFitToLocalDem}
                        className="px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold flex items-center gap-1.5 transition"
                      >
                        <Crosshair className="w-3.5 h-3.5 text-emerald-700" />
                        <span>Centrar en MDE</span>
                      </button>
                    )}
                  </div>

                  {/* Carga opcional por URL COG pública CORS (exclusivamente .tif / GeoTIFF / COG) */}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (cogUrlInput.trim()) void onLoadCogUrl(cogUrlInput.trim());
                    }}
                    className="flex gap-1.5"
                  >
                    <input
                      type="url"
                      value={cogUrlInput}
                      onChange={(e) => setCogUrlInput(e.target.value)}
                      placeholder="o URL pública de Cloud Optimized GeoTIFF (.tif/.tiff)..."
                      className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 focus:outline-none focus:border-emerald-500"
                    />
                    <button
                      type="submit"
                      disabled={isLoadingGeoTiff || !cogUrlInput.trim()}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 disabled:opacity-50 text-xs font-semibold text-slate-700"
                    >
                      Cargar
                    </button>
                  </form>

                  {!localDem && !isLoadingGeoTiff && !geoTiffError && (
                    <p className="text-[10.5px] text-slate-500">
                      Motor exclusivo <strong>GeoTIFF.js</strong>: importe un archivo <code>.tif/.tiff</code> local (p. ej. CEM del INEGI) o una URL COG con soporte CORS. La resolución espacial nativa se conserva íntegramente.
                    </p>
                  )}

                  {isLoadingGeoTiff && (
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] text-slate-600">
                        <span>Validando firma binaria y leyendo GeoTIFF...</span>
                        <span className="font-mono tabular-nums">{geoTiffProgress}%</span>
                      </div>
                      <div className="w-full h-1.5 bg-slate-100 rounded overflow-hidden">
                        <div
                          className="h-full bg-emerald-600 transition-all"
                          style={{ width: `${geoTiffProgress}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {geoTiffError && (
                    <div className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5 flex items-start gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span className="break-words">{geoTiffError}</span>
                    </div>
                  )}

                  {(demCenterStatus || thematicLayerStatus) && (
                    <div className="space-y-1.5">
                      {demCenterStatus && (
                        <div
                          className={`text-[11px] rounded-lg px-2.5 py-2 border flex items-start gap-2 ${
                            demCenterStatus.kind === 'error'
                              ? 'bg-rose-50 border-rose-200 text-rose-800'
                              : demCenterStatus.kind === 'success'
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                                : 'bg-slate-50 border-slate-200 text-slate-700'
                          }`}
                        >
                          {demCenterStatus.kind === 'loading' ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600 shrink-0 mt-0.5" />
                          ) : demCenterStatus.kind === 'error' ? (
                            <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                          )}
                          <span className="break-words">{demCenterStatus.message}</span>
                        </div>
                      )}
                      {thematicLayerStatus && (
                        <div
                          className={`text-[11px] rounded-lg px-2.5 py-2 border flex items-start gap-2 ${
                            thematicLayerStatus.kind === 'error'
                              ? 'bg-rose-50 border-rose-200 text-rose-800'
                              : thematicLayerStatus.kind === 'success'
                                ? 'bg-teal-50 border-teal-200 text-teal-900'
                                : 'bg-slate-50 border-slate-200 text-slate-700'
                          }`}
                        >
                          {thematicLayerStatus.kind === 'loading' ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-600 shrink-0 mt-0.5" />
                          ) : thematicLayerStatus.kind === 'error' ? (
                            <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5 text-teal-600 shrink-0 mt-0.5" />
                          )}
                          <span className="break-words">{thematicLayerStatus.message}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Selector de resolución de análisis (desacoplado del zoom de visualización) */}
              {sourceType === 'aws-terrarium' && (
                <div className="pt-2 border-t border-slate-200 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="relief-analysis-zoom-select"
                      className="text-[11px] font-bold text-slate-700 uppercase tracking-wide"
                    >
                      Resolución de análisis morfométrico
                    </label>
                    <span className="text-[10px] font-mono text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5">
                      Independiente del zoom del mapa
                    </span>
                  </div>
                  <select
                    id="relief-analysis-zoom-select"
                    value={String(analysisZoom)}
                    onChange={(e) => {
                      const raw = e.target.value;
                      onAnalysisZoomChange(
                        raw === 'auto'
                          ? 'auto'
                          : (Number(raw) as AnalysisResolutionZoom)
                      );
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-800"
                  >
                    <option value="auto">
                      Automática (z12 puntual · adaptativa al área en superficies y perfiles)
                    </option>
                    <option value="11">Nivel z11 (~76 m en el ecuador · menor detalle)</option>
                    <option value="12">Nivel z12 (~38 m en el ecuador · estándar regional)</option>
                    <option value="13">Nivel z13 (~19 m en el ecuador · detalle medio)</option>
                    <option value="14">Nivel z14 (~9.5 m en el ecuador · alto detalle)</option>
                    <option value="15">Nivel z15 (~4.8 m en el ecuador · máximo disponible)</option>
                  </select>
                  <p className="text-[10.5px] text-slate-500 leading-relaxed">
                    El acercamiento o alejamiento del visor no modifica la resolución de cálculo. En MDE globales (~30 m nativos), elegir z14–z15 remuestrea la tesela sin aumentar el detalle físico del sensor original.
                  </p>
                </div>
              )}

              {/* Ficha técnica de la fuente activa */}
              <div className="pt-2 border-t border-slate-200">
                <h4 className="text-[11px] font-bold text-slate-700 uppercase tracking-wide mb-2">
                  Metadatos de la Fuente Activa
                </h4>
                <dl className="grid grid-cols-1 gap-y-1.5 text-[11px]">
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500">Sistema de referencia:</dt>
                    <dd className="font-mono text-slate-900 text-right">
                      {sourceMetadata.crsCode} · {sourceMetadata.crsName}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500">Resolución nativa:</dt>
                    <dd className="font-mono text-slate-900 text-right">
                      {sourceMetadata.nativeResolutionText}
                    </dd>
                  </div>
                  {sourceMetadata.effectiveSamplingText && (
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">Muestreo efectivo:</dt>
                      <dd className="font-mono text-emerald-800 text-right">
                        {sourceMetadata.effectiveSamplingText}
                      </dd>
                    </div>
                  )}
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500">Extensión (WGS84):</dt>
                    <dd className="font-mono tabular-nums text-slate-800 text-right">
                      {sourceMetadata.bounds.south.toFixed(3)}° a{' '}
                      {sourceMetadata.bounds.north.toFixed(3)}° N ·{' '}
                      {sourceMetadata.bounds.west.toFixed(3)}° a{' '}
                      {sourceMetadata.bounds.east.toFixed(3)}° E
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500">Unidades / NoData:</dt>
                    <dd className="text-slate-800 text-right">
                      {sourceMetadata.elevationUnits} · NoData:{' '}
                      <span className="font-mono">
                        {sourceMetadata.noDataValue !== null
                          ? sourceMetadata.noDataValue
                          : 'Transparente / NaN'}
                      </span>
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500">Referencia vertical:</dt>
                    <dd className="text-slate-800 text-right">
                      {sourceMetadata.verticalDatum}
                    </dd>
                  </div>
                </dl>
                <p className="mt-2.5 text-[10.5px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md p-2 leading-relaxed">
                  <strong>Exactitud vertical (≠ resolución horizontal):</strong>{' '}
                  {sourceMetadata.verticalAccuracyNote}
                </p>
              </div>
            </div>
          </div>

          {/* Columna derecha: Selector de 12 capas temáticas + simbología */}
          <div className="space-y-4">
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                  2. Cartografía Temática del Relieve (12 Capas)
                </h3>
                <button
                  type="button"
                  onClick={() => onSelectLayer('none')}
                  className={`px-2.5 py-1 rounded text-[11px] font-semibold border transition ${
                    layerConfig.activeLayer === 'none'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  Ocultar capa temática
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {TERRAIN_LAYER_DEFINITIONS.map((def) => {
                  const isActive = layerConfig.activeLayer === def.id;
                  return (
                    <button
                      key={def.id}
                      type="button"
                      onClick={() => {
                        onSelectLayer(def.id);
                        setBreaksInput(def.defaultBreaks.join(', '));
                      }}
                      className={`p-2.5 rounded-lg border text-left transition ${
                        isActive
                          ? 'border-emerald-600 bg-emerald-50 text-slate-900 shadow-2xs'
                          : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <div className="text-xs font-semibold leading-tight">
                        {def.shortLabel}
                      </div>
                      <div className="text-[10px] text-slate-500 mt-0.5 font-mono">
                        {def.unit || 'Relieve 2.5D'}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Controles de simbología para la capa activa */}
              {layerConfig.activeLayer !== 'none' && activeLayerDef && (
                <div className="pt-3 border-t border-slate-200 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    {/* Transparencia */}
                    <div>
                      <div className="flex justify-between mb-1">
                        <label className="font-medium text-slate-700">
                          Opacidad de capa
                        </label>
                        <span className="font-mono tabular-nums text-slate-800">
                          {Math.round(layerConfig.opacity * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.1}
                        max={1}
                        step={0.05}
                        value={layerConfig.opacity}
                        onChange={(e) =>
                          onLayerConfigChange({ opacity: Number(e.target.value) })
                        }
                        className="w-full accent-emerald-600"
                      />
                    </div>

                    {/* Paleta de color (excepto curvas de nivel) */}
                    {layerConfig.activeLayer !== 'contours' && (
                      <div>
                        <label className="block font-medium text-slate-700 mb-1">
                          Paleta de colores
                        </label>
                        <select
                          value={layerConfig.paletteId}
                          onChange={(e) =>
                            onLayerConfigChange({
                              paletteId: e.target.value as TerrainPaletteId,
                            })
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-800"
                        >
                          {Object.values(TERRAIN_PALETTES).map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.label}
                            </option>
                          ))}
                        </select>
                        <div
                          className="mt-1.5 h-2 rounded-xs border border-slate-300"
                          style={{
                            background: buildPaletteCssGradient(layerConfig.paletteId),
                          }}
                        />
                      </div>
                    )}
                  </div>

                  {/* Opciones específicas de Curvas de Nivel */}
                  {layerConfig.activeLayer === 'contours' && (
                    <div className="bg-slate-50 rounded-lg border border-slate-200 p-3 space-y-2.5 text-xs">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">
                            Equidistancia (m)
                          </label>
                          <select
                            value={layerConfig.contourIntervalM}
                            onChange={(e) =>
                              onLayerConfigChange({
                                contourIntervalM: Number(e.target.value),
                              })
                            }
                            className="w-full px-2 py-1.5 rounded border border-slate-300 bg-white font-mono text-xs"
                          >
                            {[5, 10, 20, 25, 50, 100, 200, 250, 500].map((v) => (
                              <option key={v} value={v}>
                                {v} m
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">
                            Curva maestra cada
                          </label>
                          <select
                            value={layerConfig.majorContourMultiple}
                            onChange={(e) =>
                              onLayerConfigChange({
                                majorContourMultiple: Number(e.target.value),
                              })
                            }
                            className="w-full px-2 py-1.5 rounded border border-slate-300 bg-white font-mono text-xs"
                          >
                            {[4, 5, 10].map((v) => (
                              <option key={v} value={v}>
                                {v} curvas ({v * layerConfig.contourIntervalM} m)
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="flex items-end">
                          <label className="flex items-center gap-2 cursor-pointer text-slate-700 font-medium py-1.5">
                            <input
                              type="checkbox"
                              checked={layerConfig.showContourLabels}
                              onChange={(e) =>
                                onLayerConfigChange({
                                  showContourLabels: e.target.checked,
                                })
                              }
                              className="rounded border-slate-300 text-emerald-600"
                            />
                            <span>Etiquetas de altitud</span>
                          </label>
                        </div>
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={isExportingContours}
                          onClick={() => void handleExportContours()}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-[11px] font-semibold flex items-center gap-1.5"
                        >
                          {isExportingContours ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <FileJson className="w-3.5 h-3.5 text-emerald-600" />
                          )}
                          <span>Exportar curvas visibles (GeoJSON)</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Opciones solares para Sombreado */}
                  {layerConfig.activeLayer === 'hillshade' && (
                    <div className="bg-slate-50 rounded-lg border border-slate-200 p-3 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div>
                        <div className="flex justify-between mb-1">
                          <span className="text-slate-700 font-medium">Azimut solar</span>
                          <span className="font-mono tabular-nums">
                            {layerConfig.hillshadeAzimuth}°
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={360}
                          step={5}
                          value={layerConfig.hillshadeAzimuth}
                          onChange={(e) =>
                            onLayerConfigChange({
                              hillshadeAzimuth: Number(e.target.value),
                            })
                          }
                          className="w-full accent-slate-700"
                        />
                      </div>
                      <div>
                        <div className="flex justify-between mb-1">
                          <span className="text-slate-700 font-medium">Elevación solar</span>
                          <span className="font-mono tabular-nums">
                            {layerConfig.hillshadeAltitude}°
                          </span>
                        </div>
                        <input
                          type="range"
                          min={5}
                          max={85}
                          step={5}
                          value={layerConfig.hillshadeAltitude}
                          onChange={(e) =>
                            onLayerConfigChange({
                              hillshadeAltitude: Number(e.target.value),
                            })
                          }
                          className="w-full accent-slate-700"
                        />
                      </div>
                    </div>
                  )}

                  {/* Variantes de Rugosidad (TRI de Riley vs Rugosidad RMS) */}
                  {layerConfig.activeLayer === 'tri' && (
                    <div className="bg-slate-50 rounded-lg border border-slate-200 p-3 space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-700">
                          Variante del índice de rugosidad (ventana 3×3)
                        </span>
                        <div className="flex rounded-md bg-slate-200/80 p-0.5 text-[11px] font-medium">
                          {(
                            [
                              { id: 'tri_riley', label: 'TRI de Riley (1999)' },
                              { id: 'tri_rms', label: 'Rugosidad RMS' },
                            ] as { id: RoughnessVariant; label: string }[]
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() =>
                                onLayerConfigChange({ roughnessVariant: opt.id })
                              }
                              className={`px-2.5 py-0.5 rounded ${
                                layerConfig.roughnessVariant === opt.id
                                  ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                                  : 'text-slate-600'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <p className="text-[10.5px] text-slate-600 font-mono">
                        {layerConfig.roughnessVariant === 'tri_riley'
                          ? 'TRI_Riley = √[Σ(z_i − z_c)²] sobre los 8 vecinos (equivalente a gdaldem TRI -alg Riley).'
                          : 'RMS = √[(1/n) · Σ(z_i − z_c)²] = TRI_Riley / √8 cuando la ventana 3×3 está completa.'}
                      </p>
                    </div>
                  )}

                  {/* Opciones de TPI multiescala */}
                  {layerConfig.activeLayer === 'tpi' && (
                    <div className="bg-slate-50 rounded-lg border border-slate-200 p-3 space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-700">
                          Escala de vecindad TPI (Weiss, 2001)
                        </span>
                        <div className="flex flex-wrap rounded-md bg-slate-200/80 p-0.5 text-[11px] font-medium gap-0.5">
                          {([1, 2, 3, 5, 10] as TpiWindowRadius[]).map((r) => (
                            <button
                              key={r}
                              type="button"
                              onClick={() =>
                                onLayerConfigChange({ tpiRadiusCells: r })
                              }
                              className={`px-2 py-0.5 rounded font-mono ${
                                layerConfig.tpiRadiusCells === r
                                  ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                                  : 'text-slate-600'
                              }`}
                            >
                              {2 * r + 1}×{2 * r + 1} (r={r})
                            </button>
                          ))}
                        </div>
                      </div>
                      <p className="text-[10.5px] text-slate-600">
                        TPI = z_c − z̄(r) en ventana cuadrada de{' '}
                        <strong>
                          {2 * layerConfig.tpiRadiusCells + 1}×
                          {2 * layerConfig.tpiRadiusCells + 1}
                        </strong>{' '}
                        celdas (radios pequeños detectan microformas; radios de 5–10 celdas detectan crestas y valles amplios).
                      </p>
                    </div>
                  )}

                  {/* Clasificación continua o intervalos personalizados */}
                  {layerConfig.activeLayer !== 'contours' &&
                    layerConfig.activeLayer !== 'hillshade' &&
                    layerConfig.activeLayer !== 'multidirectional_hillshade' && (
                      <div className="bg-slate-50 rounded-lg border border-slate-200 p-3 space-y-2.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-slate-700">
                            Clasificación y rango ({activeLayerDef.unit})
                          </span>
                          <div className="flex rounded-md bg-slate-200/80 p-0.5 text-[11px] font-medium">
                            <button
                              type="button"
                              onClick={() =>
                                onLayerConfigChange({
                                  classificationMode: 'continuous',
                                })
                              }
                              className={`px-2 py-0.5 rounded ${
                                layerConfig.classificationMode === 'continuous'
                                  ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                                  : 'text-slate-600'
                              }`}
                            >
                              Continua
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onLayerConfigChange({
                                  classificationMode: 'custom_intervals',
                                })
                              }
                              className={`px-2 py-0.5 rounded ${
                                layerConfig.classificationMode === 'custom_intervals'
                                  ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                                  : 'text-slate-600'
                              }`}
                            >
                              Intervalos personalizados
                            </button>
                          </div>
                        </div>

                        {layerConfig.classificationMode === 'continuous' ? (
                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <label className="block text-[11px] text-slate-500 mb-1">
                                Valor mínimo
                              </label>
                              <input
                                type="number"
                                step="any"
                                value={
                                  layerConfig.domainMin ?? activeLayerDef.defaultDomain[0]
                                }
                                onChange={(e) =>
                                  onLayerConfigChange({
                                    domainMin: Number(e.target.value),
                                  })
                                }
                                className="w-full px-2.5 py-1 rounded border border-slate-300 bg-white font-mono text-xs"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] text-slate-500 mb-1">
                                Valor máximo
                              </label>
                              <input
                                type="number"
                                step="any"
                                value={
                                  layerConfig.domainMax ?? activeLayerDef.defaultDomain[1]
                                }
                                onChange={(e) =>
                                  onLayerConfigChange({
                                    domainMax: Number(e.target.value),
                                  })
                                }
                                className="w-full px-2.5 py-1 rounded border border-slate-300 bg-white font-mono text-xs"
                              />
                            </div>
                          </div>
                        ) : (
                          <div className="flex gap-2">
                            <input
                              type="text"
                              value={breaksInput}
                              onChange={(e) => setBreaksInput(e.target.value)}
                              placeholder="Ej.: 0, 5, 15, 30, 45"
                              className="flex-1 px-2.5 py-1.5 rounded border border-slate-300 bg-white font-mono text-xs"
                            />
                            <button
                              type="button"
                              onClick={handleApplyBreaks}
                              className="px-3 py-1.5 rounded bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold"
                            >
                              Aplicar cortes
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                  {/* Exageración 3D rápida si el usuario está en modo 3D */}
                  {viewMode === '3d' && (
                    <div className="bg-slate-900 text-white rounded-lg p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                      <div>
                        <span className="font-semibold">Exageración vertical 3D: </span>
                        <span className="font-mono text-emerald-400">
                          {terrain3DConfig.exaggeration.toFixed(1)}×
                        </span>
                        <span className="text-[10px] text-slate-400 ml-2">
                          (solo visual; no altera los cálculos morfométricos)
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.5}
                        max={3}
                        step={0.1}
                        value={terrain3DConfig.exaggeration}
                        onChange={(e) =>
                          onTerrain3DConfigChange({
                            exaggeration: Number(e.target.value),
                          })
                        }
                        className="w-40 accent-emerald-400"
                      />
                    </div>
                  )}

                  {/* Opción de capa de etiquetas encima de la capa temática generada */}
                  {onToggleLabelsOverlay && (
                    <label className="flex items-center justify-between gap-3 bg-emerald-50/70 border border-emerald-200 rounded-lg px-3 py-2 cursor-pointer text-xs">
                      <div className="flex items-start gap-2 min-w-0">
                        <Tag className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                        <div>
                          <span className="font-semibold text-slate-900 block">
                            Superponer capa de etiquetas (localidades, vías y toponimia)
                          </span>
                          <span className="text-[10.5px] text-slate-600">
                            Se dibuja encima de la capa temática generada en 2D, 3D y en las láminas PNG para reconocer fácilmente la zona.
                          </span>
                        </div>
                      </div>
                      <input
                        id="relief-labels-overlay-checkbox"
                        type="checkbox"
                        checked={Boolean(labelsConfig?.enabled)}
                        onChange={(e) => onToggleLabelsOverlay(e.target.checked)}
                        className="rounded border-emerald-400 text-emerald-600 focus:ring-emerald-500 shrink-0"
                      />
                    </label>
                  )}

                  {/* Referencia breve del algoritmo activo */}
                  <div className="text-[11px] text-slate-600 pt-1">
                    <span className="font-semibold text-slate-800">Algoritmo: </span>
                    {activeLayerDef.algorithm} —{' '}
                    <span className="font-mono text-slate-700">
                      {activeLayerDef.formulaText}
                    </span>
                  </div>
                </div>
              )}
            </div>

          </div>
          </ModuleControls>
          <div className="space-y-4">
            {/* 3. Descarga de lámina cartográfica PNG 300 / 600 DPI de la capa temática de interés */}
            <div
              ref={pngExportSectionRef}
              className="bg-white rounded-xl border border-slate-200 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide flex items-center gap-1.5">
                    <ImageIcon className="w-3.5 h-3.5 text-emerald-600" />
                    <span>3. Descargar Lámina PNG (300 / 600 DPI)</span>
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Genera una imagen PNG lista para impresión con metadato real de 300 o 600 DPI, leyenda temática dinámica, escala gráfica, SRC y atribución.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label
                    htmlFor="relief-png-layer-select"
                    className="block font-medium text-slate-700 mb-1"
                  >
                    Capa temática de relieve a descargar
                  </label>
                  <select
                    id="relief-png-layer-select"
                    value={pngExportLayer}
                    onChange={(e) =>
                      setPngExportLayer(
                        e.target.value as Exclude<TerrainLayerId, 'none'>
                      )
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-800 focus:outline-none focus:border-emerald-500"
                  >
                    {TERRAIN_LAYER_DEFINITIONS.map((def) => (
                      <option key={def.id} value={def.id}>
                        {def.label}
                        {def.unit ? ` (${def.unit})` : ''}
                      </option>
                    ))}
                  </select>
                  <p className="text-[10.5px] text-slate-500 mt-1">
                    {layerConfig.activeLayer === pngExportLayer
                      ? 'Usa la simbología, paleta y rangos configurados actualmente.'
                      : `Usará la simbología cartográfica estándar de ${pngExportLayerDef?.shortLabel ?? 'la capa'}.`}
                  </p>
                </div>

                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-700">
                      Resolución de impresión
                    </span>
                    <div
                      className="flex rounded-md bg-slate-100 border border-slate-200 p-0.5 text-[11px] font-medium"
                      role="group"
                      aria-label="Resolución de exportación PNG en DPI"
                    >
                      <button
                        type="button"
                        aria-pressed={pngDpi === 300}
                        onClick={() => setPngDpi(300)}
                        className={`px-2.5 py-0.5 rounded transition ${
                          pngDpi === 300
                            ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        300 DPI
                      </button>
                      <button
                        type="button"
                        aria-pressed={pngDpi === 600}
                        onClick={() => setPngDpi(600)}
                        className={`px-2.5 py-0.5 rounded transition ${
                          pngDpi === 600
                            ? 'bg-emerald-600 text-white shadow-2xs font-semibold'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        600 DPI
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-700">
                      Formato de cuadrícula
                    </span>
                    <div className="flex rounded-md bg-slate-100 border border-slate-200 p-0.5 text-[11px] font-medium">
                      <button
                        type="button"
                        onClick={() => setPngGridFormat('dms')}
                        className={`px-2 py-0.5 rounded ${
                          pngGridFormat === 'dms'
                            ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                            : 'text-slate-600'
                        }`}
                      >
                        GMS
                      </button>
                      <button
                        type="button"
                        onClick={() => setPngGridFormat('dd')}
                        className={`px-2 py-0.5 rounded ${
                          pngGridFormat === 'dd'
                            ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                            : 'text-slate-600'
                        }`}
                      >
                        DD
                      </button>
                    </div>
                  </div>

                  {sourceType === 'local-geotiff' && localDem && (
                    <div>
                      <label
                        htmlFor="relief-png-extent-select"
                        className="block font-medium text-slate-700 mb-1"
                      >
                        Encuadre de exportación
                      </label>
                      <select
                        id="relief-png-extent-select"
                        value={pngExtentMode}
                        onChange={(e) =>
                          setPngExtentMode(
                            e.target.value as 'viewport' | 'local-dem'
                          )
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-800"
                      >
                        <option value="viewport">Encuadre visible actual del mapa</option>
                        <option value="local-dem">
                          Extensión completa del GeoTIFF ({localDem.metadata.fileName})
                        </option>
                      </select>
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1 text-[11.5px] text-slate-700">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pngIncludeBasemap}
                    onChange={(e) => setPngIncludeBasemap(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600"
                  />
                  <span>Incluir mapa base</span>
                </label>
                {onToggleLabelsOverlay && (
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(labelsConfig?.enabled)}
                      onChange={(e) => onToggleLabelsOverlay(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600"
                    />
                    <span>Capa de etiquetas (toponimia)</span>
                  </label>
                )}
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pngShowGrid}
                    onChange={(e) => setPngShowGrid(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600"
                  />
                  <span>Cuadrícula geográfica</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pngShowCompass}
                    onChange={(e) => setPngShowCompass(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600"
                  />
                  <span>Rosa de los vientos</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pngShowScaleMetadata}
                    onChange={(e) => setPngShowScaleMetadata(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600"
                  />
                  <span>Escala y metadatos</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pngIncludeOverlays}
                    onChange={(e) => setPngIncludeOverlays(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600"
                  />
                  <span>Punto / área / perfil</span>
                </label>
              </div>

              <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500">
                  Fuente: <strong className="text-slate-700">{sourceMetadata.name}</strong>
                  {!pngIncludeBasemap && ' · Lienzo limpio sin mapa base'}
                  {pngDpi === 600 && ' · Ultra alta definición (puede tardar unos segundos adicionales)'}
                </span>
                <button
                  type="button"
                  disabled={
                    isExportingPng ||
                    (sourceType === 'local-geotiff' && !localDem)
                  }
                  onClick={() => void handleExportThematicPng300Dpi()}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2 shadow-2xs transition"
                >
                  {isExportingPng ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Generando PNG ({pngDpi} DPI)...</span>
                    </>
                  ) : (
                    <>
                      <Download className="w-3.5 h-3.5" />
                      <span>Descargar PNG ({pngDpi} DPI)</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB-PESTAÑA 2: CONSULTA PUNTUAL MORFOMÉTRICA                          */}
      {/* ===================================================================== */}
      {subTab === 'point' && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-4">
          <ModuleControls>
          <div className="bg-white rounded-xl border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-emerald-600" />
                <span>Ficha Morfométrica Puntual</span>
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Haz clic en cualquier punto del mapa (2D o 3D) para consultar los parámetros topográficos derivados en metros reales.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {activeTool !== 'point' && (
                <button
                  type="button"
                  onClick={() => onActiveToolChange('point')}
                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
                >
                  Activar puntero puntual
                </button>
              )}
              <button
                type="button"
                onClick={onRefreshPoint}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Recalcular</span>
              </button>
              {pointResult && pointResult.status === 'success' && (
                <button
                  type="button"
                  onClick={() => exportPointMorphometryCsv(pointResult)}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
                  <span>CSV</span>
                </button>
              )}
            </div>
          </div>

          </ModuleControls>
          {!pointResult || pointResult.status === 'loading' ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
              <span>Calculando variables topográficas en la vecindad 3×3...</span>
            </div>
          ) : pointResult.status === 'nodata' || pointResult.status === 'error' ? (
            <div
              className={`p-4 rounded-lg border text-xs flex items-start gap-2.5 ${
                pointResult.status === 'error'
                  ? 'bg-rose-50 border-rose-200 text-rose-900'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              <AlertTriangle
                className={`w-4 h-4 shrink-0 mt-0.5 ${
                  pointResult.status === 'error' ? 'text-rose-600' : 'text-amber-600'
                }`}
              />
              <div className="min-w-0">
                <div className="font-bold">
                  {pointResult.status === 'error'
                    ? 'Error de diagnóstico al consultar el MDE'
                    : 'Sin datos disponibles (NoData)'}
                </div>
                <p
                  className={`mt-0.5 break-words ${
                    pointResult.status === 'error' ? 'text-rose-800' : 'text-amber-800'
                  }`}
                >
                  {pointResult.errorMessage ||
                    'El modelo de elevación no contiene datos válidos en esta coordenada. No se generan estimaciones ficticias.'}
                </p>
              </div>
            </div>
          ) : (
            <>
              {/* Coordenadas geográficas y UTM */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 rounded-lg border border-slate-200 p-3 text-xs">
                <div>
                  <div className="text-[10px] font-semibold uppercase text-slate-500">
                    Geográficas (WGS84 DD)
                  </div>
                  <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                    {pointResult.coordinates.lat.toFixed(6)}°,{' '}
                    {pointResult.coordinates.lng.toFixed(6)}°
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold uppercase text-slate-500">
                    Grados, Minutos y Segundos
                  </div>
                  <div className="font-mono tabular-nums text-slate-800 mt-0.5">
                    {pointResult.dms.lat.formatted} · {pointResult.dms.lng.formatted}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold uppercase text-slate-500">
                    UTM Zona {pointResult.utm.zone}
                    {pointResult.utm.hemisphere}
                  </div>
                  <div className="font-mono tabular-nums text-slate-800 mt-0.5">
                    E {pointResult.utm.easting.toFixed(1)} m · N{' '}
                    {pointResult.utm.northing.toFixed(1)} m
                  </div>
                </div>
              </div>

              {/* Rejilla de variables morfométricas */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-lg border border-slate-200 p-3">
                  <div className="text-[11px] font-semibold text-slate-500">Altitud</div>
                  <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {fmt(pointResult.elevationM, 1, ' m')}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    m s.n.m. (MDE activo)
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 p-3">
                  <div className="text-[11px] font-semibold text-slate-500">Pendiente</div>
                  <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {fmt(pointResult.slopeDeg, 2, '°')}
                    <span className="text-xs font-normal text-slate-500 ml-1.5">
                      ({fmt(pointResult.slopePct, 1, '%')})
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 mt-0.5">
                    {pointResult.slopeClass}
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 p-3">
                  <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                    <Compass className="w-3 h-3 text-slate-400" />
                    <span>Orientación de Ladera</span>
                  </div>
                  <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {pointResult.aspectDeg !== null
                      ? `${pointResult.aspectDeg.toFixed(1)}°`
                      : 'Plano'}
                  </div>
                  <div className="text-[11px] text-slate-600 mt-0.5">
                    {pointResult.aspectCompass}
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 p-3">
                  <div className="text-[11px] font-semibold text-slate-500">
                    Rugosidad (TRI Riley / RMS)
                  </div>
                  <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {fmt(pointResult.triRiley ?? pointResult.tri, 2, ' m')}
                    <span className="text-xs font-normal text-slate-500 ml-1">
                      Riley
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-700 mt-0.5">
                    RMS: {fmt(pointResult.triRms, 2, ' m')}
                  </div>
                  <div className="text-[10.5px] text-slate-600 mt-0.5">
                    {pointResult.triClass}
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 p-3 sm:col-span-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[11px] font-semibold text-slate-500">
                      Posición Topográfica (TPI multiescala)
                    </div>
                    <span className="text-[10px] font-mono text-slate-600 bg-slate-100 rounded px-1.5 py-0.5">
                      Ventana {2 * (pointResult.tpiRadiusCells ?? 1) + 1}×
                      {2 * (pointResult.tpiRadiusCells ?? 1) + 1}
                      {pointResult.tpiWindowMeters
                        ? ` (~${Math.round(pointResult.tpiWindowMeters)} m)`
                        : ''}
                    </span>
                  </div>
                  <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {pointResult.tpi !== null
                      ? `${pointResult.tpi >= 0 ? '+' : ''}${pointResult.tpi.toFixed(2)} m`
                      : 'N/D'}
                  </div>
                  <div className="text-[11px] text-slate-600 mt-0.5">
                    {pointResult.tpiClass}
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 p-3 sm:col-span-2">
                  <div className="text-[11px] font-semibold text-slate-500">
                    Curvaturas (100/m) — Zevenbergen &amp; Thorne (1987)
                  </div>
                  <div className="flex flex-wrap gap-4 font-mono tabular-nums text-xs text-slate-900 mt-1">
                    <span>
                      General: <strong>{fmt(pointResult.curvatureGeneral, 3)}</strong>
                    </span>
                    <span>
                      Perfil: <strong>{fmt(pointResult.curvatureProfile, 3)}</strong>
                    </span>
                    <span>
                      Planta: <strong>{fmt(pointResult.curvaturePlan, 3)}</strong>
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 mt-1">
                    {pointResult.curvatureClass}
                  </div>
                </div>
              </div>

              {/* Completitud de ventana 3x3 y separación resolución nativa vs efectiva vs exactitud */}
              <div className="text-[11px] text-slate-600 border-t border-slate-100 pt-2.5 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Fuente: <strong className="text-slate-800">{pointResult.sourceName}</strong> ·{' '}
                    <span className="font-mono">{pointResult.crsLabel}</span>
                  </span>
                  <span
                    className={`font-mono px-2 py-0.5 rounded border text-[10.5px] ${
                      pointResult.windowCompleteness === 'complete_3x3'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-amber-50 border-amber-200 text-amber-800'
                    }`}
                  >
                    {pointResult.windowCompleteness === 'complete_3x3'
                      ? `Ventana completa 3×3 (${pointResult.validNeighborsCount ?? 8}/8 vecinos)`
                      : pointResult.windowCompleteness === 'partial_edge'
                        ? `Diferencias parciales en borde (${pointResult.validNeighborsCount ?? 0}/8 vecinos)`
                        : 'Sin vecinos válidos'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10.5px] text-slate-500">
                  <span>
                    Resolución nativa:{' '}
                    <strong className="font-mono text-slate-700">
                      {pointResult.nativeResolutionLabel || sourceMetadata.nativeResolutionText}
                    </strong>
                  </span>
                  <span>
                    Muestreo efectivo:{' '}
                    <strong className="font-mono text-slate-700">
                      {pointResult.spatialResolutionM
                        ? `~${pointResult.spatialResolutionM.toFixed(1)} m/píxel`
                        : 'N/D'}
                      {pointResult.analysisZoomUsed !== undefined
                        ? ` (z${pointResult.analysisZoomUsed})`
                        : ''}
                    </strong>
                  </span>
                  <span>
                    Exactitud vertical:{' '}
                    <strong className="text-slate-700">
                      {pointResult.verticalAccuracyNote || sourceMetadata.verticalAccuracyNote}
                    </strong>
                  </span>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB-PESTAÑA 3: ANÁLISIS DE SUPERFICIES                                */}
      {/* ===================================================================== */}
      {subTab === 'surface' && (
        <div className="space-y-4">
          <ModuleControls>
          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                  Delimitación del Área de Estudio
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Delimita sobre el mapa mediante círculo geodésico (elipsoide WGS84), rectángulo, polígono libre o importa GeoJSON/KML (preserva anillos interiores/huecos y evita doble conteo de áreas superpuestas). Límite operativo: {MAX_SURFACE_AREA_KM2.toLocaleString('es-MX')} km².
                </p>
              </div>
              <div className="flex items-center gap-2">
                {surfaceSelection && (
                  <>
                    <button
                      type="button"
                      onClick={onRerunSurface}
                      disabled={isAnalyzingSurface}
                      className="px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold flex items-center gap-1"
                      title="Recalcular con la resolución de análisis, variante TRI y escala TPI activas"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Recalcular</span>
                    </button>
                    <button
                      type="button"
                      onClick={onClearSurface}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Limpiar área</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onActiveToolChange('circle')}
                className={`px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition ${
                  activeTool === 'circle'
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                <Circle className="w-3.5 h-3.5" />
                <span>Círculo</span>
              </button>

              <button
                type="button"
                onClick={() => onActiveToolChange('rectangle')}
                className={`px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition ${
                  activeTool === 'rectangle'
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                <Square className="w-3.5 h-3.5" />
                <span>Rectángulo</span>
              </button>

              <button
                type="button"
                onClick={() => onActiveToolChange('polygon')}
                className={`px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition ${
                  activeTool === 'polygon'
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                <Pentagon className="w-3.5 h-3.5" />
                <span>Polígono</span>
              </button>

              <input
                ref={vectorFileRef}
                type="file"
                accept=".geojson,.json,.kml"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void onImportVectorFile(file);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => vectorFileRef.current?.click()}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-semibold flex items-center gap-1.5"
              >
                <FolderUp className="w-3.5 h-3.5 text-emerald-600" />
                <span>Importar GeoJSON / KML</span>
              </button>
            </div>

            {/* Control de radio rápido para círculo */}
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-xs">
              <span className="text-slate-600 font-medium">Radio del círculo (m):</span>
              <input
                type="number"
                min={100}
                max={25000}
                step={100}
                value={circleRadiusM}
                onChange={(e) => onCircleRadiusChange(Number(e.target.value))}
                className="w-24 px-2 py-1 rounded border border-slate-300 font-mono text-xs"
              />
              {[500, 1000, 2500, 5000].map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => onCircleRadiusChange(r)}
                  className="px-2 py-1 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-mono text-slate-700"
                >
                  {r >= 1000 ? `${r / 1000} km` : `${r} m`}
                </button>
              ))}
              <button
                type="button"
                onClick={onApplyCircleAtCenter}
                className="px-3 py-1 rounded bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold"
              >
                Analizar alrededor de ({coordinates.lat.toFixed(3)}, {coordinates.lng.toFixed(3)})
              </button>
            </div>

            {vectorImportError && (
              <div className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">
                {vectorImportError}
              </div>
            )}

            {/* Progreso y cancelación en Web Worker */}
            {isAnalyzingSurface && (
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-800 flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
                    <span>Procesando superficie en Web Worker...</span>
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono tabular-nums text-slate-700">
                      {surfaceProgress}%
                    </span>
                    <button
                      type="button"
                      onClick={onCancelSurface}
                      className="px-2 py-0.5 rounded border border-rose-300 bg-white text-rose-700 hover:bg-rose-50 text-[11px] font-semibold flex items-center gap-1"
                    >
                      <XCircle className="w-3 h-3" />
                      Cancelar
                    </button>
                  </div>
                </div>
                <div className="w-full h-2 bg-slate-200 rounded overflow-hidden">
                  <div
                    className="h-full bg-emerald-600 transition-all"
                    style={{ width: `${surfaceProgress}%` }}
                  />
                </div>
              </div>
            )}

            {surfaceResult && surfaceResult.status === 'error' && (
              <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-3 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{surfaceResult.errorMessage}</span>
              </div>
            )}
          </div>

          </ModuleControls>
          {!surfaceResult && <p className="geo-empty-result">Delimita un área de estudio en los controles para consultar sus resultados.</p>}
          {/* Resultados y gráficas del Análisis de Superficies */}
          {surfaceResult && surfaceResult.status === 'success' && (
            <>
              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
                  <div>
                    <h4 className="text-xs font-bold text-slate-900">
                      {surfaceResult.geometryLabel}
                    </h4>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {surfaceResult.sourceName} · CRS cálculo:{' '}
                      <span className="font-mono text-slate-700">
                        {surfaceResult.crsCode || 'EPSG:3857'}
                      </span>{' '}
                      · Muestreo efectivo: ~
                      {surfaceResult.cellSizeMeters.toFixed(1)} m/píxel · Píxeles válidos:{' '}
                      <span className="font-mono tabular-nums">
                        {surfaceResult.validPixels.toLocaleString('es-MX')}
                      </span>{' '}
                      (NoData excluidos: {surfaceResult.noDataPixels.toLocaleString('es-MX')})
                      {surfaceResult.holeCount && surfaceResult.holeCount > 0
                        ? ` · ${surfaceResult.holeCount} hueco(s) excluido(s)`
                        : ''}
                    </p>
                  </div>

                  {/* Exportaciones de superficie */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => exportSurfaceStatsCsv(surfaceResult)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center gap-1"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                      <span>CSV</span>
                    </button>
                    <button
                      type="button"
                      disabled={isExportingSurfacePdf}
                      onClick={() => void handleExportSurfacePdf()}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-1"
                      title="Descargar reporte PDF completo con mapa de la zona delimitada, estadísticas y los 4 gráficos analíticos"
                    >
                      {isExportingSurfacePdf ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                      ) : (
                        <FileText className="w-3.5 h-3.5 text-emerald-400" />
                      )}
                      <span>{isExportingSurfacePdf ? 'Generando PDF...' : 'PDF Completo'}</span>
                    </button>
                    {surfaceResult.rasterSnapshot && (
                      <>
                        <button
                          type="button"
                          disabled={isExportingGeoTiff}
                          onClick={() => void handleExportSurfaceGeoTiff(false)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center gap-1"
                          title={`Descargar ráster Float32 en su CRS nativo (${surfaceResult.rasterSnapshot.crsCode || 'EPSG:3857'}) sin deformación`}
                        >
                          {isExportingGeoTiff ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5 text-emerald-600" />
                          )}
                          <span>
                            GeoTIFF ({surfaceResult.rasterSnapshot.crsCode || 'Nativo'})
                          </span>
                        </button>
                        {surfaceResult.rasterSnapshot.crsCode === 'EPSG:3857' && (
                          <button
                            type="button"
                            disabled={isExportingGeoTiff}
                            onClick={() => void handleExportSurfaceGeoTiff(true)}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center gap-1"
                            title="Reproyectar y remuestrear efectivamente a EPSG:4326 (WGS84 geográfico) antes de exportar GeoTIFF"
                          >
                            <Download className="w-3.5 h-3.5 text-sky-600" />
                            <span>GeoTIFF (WGS84)</span>
                          </button>
                        )}
                      </>
                    )}
                    {surfaceResult.geoJsonFeature && (
                      <button
                        type="button"
                        onClick={() =>
                          exportGeoJsonObject(
                            surfaceResult.geoJsonFeature!,
                            'superficie_analisis_relieve'
                          )
                        }
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center gap-1"
                      >
                        <FileJson className="w-3.5 h-3.5 text-emerald-600" />
                        <span>GeoJSON</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Desglose de superficies y cobertura válida */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs bg-emerald-50/40 border border-emerald-200/70 rounded-lg p-2.5">
                  <div>
                    <div className="text-[10px] text-slate-500 uppercase font-semibold">
                      Superficie geométrica (unión)
                    </div>
                    <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                      {surfaceResult.areaKm2.toFixed(3)} km²
                    </div>
                    <div className="text-[10px] font-mono text-slate-500">
                      {surfaceResult.areaHa.toFixed(1)} ha
                      {surfaceResult.polygonCount && surfaceResult.polygonCount > 1
                        ? ` · ${surfaceResult.polygonCount} políg.`
                        : ''}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 uppercase font-semibold">
                      Con cobertura ráster
                    </div>
                    <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                      {fmt(surfaceResult.rasterCoveredAreaKm2, 3, ' km²')}
                    </div>
                    <div className="text-[10px] font-mono text-slate-500">
                      {surfaceResult.rasterCoveredPixels !== undefined
                        ? `${surfaceResult.rasterCoveredPixels.toLocaleString('es-MX')} px`
                        : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 uppercase font-semibold">
                      Con datos válidos (sin NoData)
                    </div>
                    <div className="font-mono tabular-nums font-bold text-emerald-800 mt-0.5">
                      {fmt(surfaceResult.validDataAreaKm2, 3, ' km²')}
                    </div>
                    <div className="text-[10px] font-mono text-slate-500">
                      {surfaceResult.validPixels.toLocaleString('es-MX')} px válidos
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 uppercase font-semibold">
                      Cobertura válida / Ventanas 3×3
                    </div>
                    <div className="font-mono tabular-nums font-bold text-emerald-700 mt-0.5">
                      {fmt(surfaceResult.validCoveragePercent, 1, '%')}
                    </div>
                    <div className="text-[10px] font-mono text-slate-500">
                      3×3 compl.: {(surfaceResult.completeWindowPixels ?? 0).toLocaleString('es-MX')} · bordes:{' '}
                      {(surfaceResult.partialEdgePixels ?? 0).toLocaleString('es-MX')}
                    </div>
                  </div>
                </div>

                {/* KPIs resumidos */}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
                  <div className="rounded-lg border border-slate-200 p-2.5 bg-slate-50/70">
                    <div className="text-[10px] text-slate-500 uppercase font-semibold">
                      Altitud Media
                    </div>
                    <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                      {fmt(surfaceResult.elevationStats?.mean, 1, ' m')}
                    </div>
                    <div className="text-[10px] font-mono text-slate-500">
                      ±{fmt(surfaceResult.elevationStats?.stdDev, 1, ' m')}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-2.5 bg-slate-50/70">
                    <div className="text-[10px] text-slate-500 uppercase font-semibold">
                      Desnivel (Rango)
                    </div>
                    <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                      {fmt(surfaceResult.elevationStats?.range, 0, ' m')}
                    </div>
                    <div className="text-[10px] font-mono text-slate-500">
                      {fmt(surfaceResult.elevationStats?.min, 0)}–
                      {fmt(surfaceResult.elevationStats?.max, 0)} m
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-2.5 bg-slate-50/70">
                    <div className="text-[10px] text-slate-500 uppercase font-semibold">
                      Pendiente Media
                    </div>
                    <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                      {fmt(surfaceResult.slopeDegStats?.mean, 1, '°')}
                    </div>
                    <div className="text-[10px] font-mono text-slate-500">
                      {fmt(surfaceResult.slopePctMean, 1, '%')} · máx{' '}
                      {fmt(surfaceResult.slopeDegStats?.max, 1, '°')}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-2.5 bg-slate-50/70">
                    <div className="text-[10px] text-slate-500 uppercase font-semibold">
                      TRI Riley (1999)
                    </div>
                    <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                      {fmt((surfaceResult.triRileyStats ?? surfaceResult.triStats)?.mean, 2, ' m')}
                    </div>
                    <div className="text-[10px] font-mono text-slate-500">
                      RMS: {fmt(surfaceResult.triRmsStats?.mean, 2, ' m')}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-2.5 bg-slate-50/70">
                    <div className="text-[10px] text-slate-500 uppercase font-semibold">
                      TPI (r={surfaceResult.tpiRadiusCells ?? 1})
                    </div>
                    <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                      {fmt(surfaceResult.tpiStats?.mean, 2, ' m')}
                    </div>
                    <div className="text-[10px] font-mono text-slate-500">
                      ±{fmt(surfaceResult.tpiStats?.stdDev, 2, ' m')}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-2.5 bg-slate-50/70">
                    <div className="text-[10px] text-slate-500 uppercase font-semibold">
                      Integral Hipsom.
                    </div>
                    <div className="font-mono tabular-nums font-bold text-emerald-700 mt-0.5">
                      {fmt(surfaceResult.hypsometricIntegral, 3)}
                    </div>
                    <div className="text-[10px] text-slate-500">Strahler (0–1)</div>
                  </div>
                </div>
              </div>

              <SurfaceAnalysisCharts analysis={surfaceResult} />
            </>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB-PESTAÑA 4: PERFILES TOPOGRÁFICOS                                  */}
      {/* ===================================================================== */}
      {subTab === 'profile' && (
        <div className="space-y-4">
          <ModuleControls>
          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide flex items-center gap-1.5">
                  <Ruler className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Generador de Perfiles Topográficos</span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Traza una línea o trayectoria multi-vértice sobre el mapa para obtener distancias 2D/3D, desniveles acumulados y pendientes por tramo.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onActiveToolChange('profile')}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition ${
                    activeTool === 'profile'
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-slate-900 text-white border-slate-900 hover:bg-slate-800'
                  }`}
                >
                  <Activity className="w-3.5 h-3.5" />
                  <span>Trazar trayectoria en mapa</span>
                </button>

                {profileVertices.length >= 2 && (
                  <button
                    type="button"
                    onClick={onRerunProfile}
                    disabled={isComputingProfile}
                    className="px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold flex items-center gap-1"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Recalcular</span>
                  </button>
                )}

                {profileVertices.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearProfile}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium flex items-center gap-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Limpiar</span>
                  </button>
                )}
              </div>
            </div>

            {/* Controles de modalidad (Rápido / Detallado) e intervalo de muestreo (m) */}
            <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100 text-xs">
              <div className="flex items-center gap-2">
                <span className="text-slate-600 font-medium">Modalidad:</span>
                <div className="flex rounded-md bg-slate-100 border border-slate-200 p-0.5 text-[11px] font-medium">
                  {(
                    [
                      { id: 'fast', label: 'Rápido (≤ 250 mtr.)' },
                      { id: 'detailed', label: 'Detallado (≤ 1200 mtr.)' },
                    ] as { id: ProfileAnalysisMode; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onProfileModeChange(opt.id)}
                      className={`px-2.5 py-0.5 rounded transition ${
                        profileMode === opt.id
                          ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-slate-600 font-medium">Intervalo (m):</span>
                <button
                  type="button"
                  onClick={() => onProfileIntervalMChange(null)}
                  className={`px-2 py-1 rounded border text-[11px] font-medium ${
                    profileIntervalM === null
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  Automático
                </button>
                {[10, 25, 50, 100, 250, 500].map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onProfileIntervalMChange(m)}
                    className={`px-2 py-1 rounded border text-[11px] font-mono ${
                      profileIntervalM === m
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {m} m
                  </button>
                ))}
                <input
                  type="number"
                  min={1}
                  max={5000}
                  step={5}
                  placeholder="Custom m"
                  value={profileIntervalM ?? ''}
                  onChange={(e) => {
                    const v = e.target.value.trim();
                    if (!v) {
                      onProfileIntervalMChange(null);
                    } else {
                      const n = Number(v);
                      if (Number.isFinite(n) && n > 0) onProfileIntervalMChange(n);
                    }
                  }}
                  className="w-20 px-2 py-1 rounded border border-slate-300 font-mono text-[11px]"
                />
              </div>
            </div>

            {isComputingProfile && (
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-800 flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
                    <span>Extrayendo cotas y calculando perfil...</span>
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono tabular-nums">{profileProgress}%</span>
                    <button
                      type="button"
                      onClick={onCancelProfile}
                      className="px-2 py-0.5 rounded border border-rose-300 bg-white text-rose-700 text-[11px] font-semibold"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
                <div className="w-full h-2 bg-slate-200 rounded overflow-hidden">
                  <div
                    className="h-full bg-emerald-600 transition-all"
                    style={{ width: `${profileProgress}%` }}
                  />
                </div>
              </div>
            )}

            {profileResult && profileResult.status === 'error' && (
              <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-3">
                {profileResult.errorMessage}
              </div>
            )}
          </div>

          </ModuleControls>
          {!profileResult && <p className="geo-empty-result">Traza un perfil en el mapa para consultar las gráficas y estadísticas.</p>}
          {profileResult && profileResult.status === 'success' && (
            <>
              {/* KPIs + barra de exportación */}
              <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                  <div className="text-[11px] text-slate-500 space-y-0.5">
                    <div>
                      {profileResult.sourceName} · Muestreo efectivo ~
                      {profileResult.cellSizeMeters.toFixed(1)} m/píxel · Modalidad:{' '}
                      <strong className="text-slate-700">
                        {profileResult.analysisMode === 'detailed' ? 'Detallado' : 'Rápido'}
                      </strong>
                    </div>
                    <div className="font-mono text-[10.5px] text-slate-600">
                      Muestras reales: {profileResult.totalSamplesCount ?? profileResult.samples.length}{' '}
                      ({profileResult.validSamplesCount} válidas · {profileResult.noDataSamplesCount} NoData) ·
                      Separación real: ~
                      {(profileResult.actualSpacingM ?? 0).toFixed(1)} m
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => exportProfileCsv(profileResult)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center gap-1"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                      <span>CSV</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => exportProfileChartPng(profileResult)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center gap-1"
                    >
                      <ImageIcon className="w-3.5 h-3.5 text-emerald-600" />
                      <span>PNG</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => exportProfileReportPdf(profileResult)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1"
                    >
                      <FileDown className="w-3.5 h-3.5 text-emerald-400" />
                      <span>PDF</span>
                    </button>
                    {profileResult.geoJsonFeature && (
                      <button
                        type="button"
                        onClick={() =>
                          exportGeoJsonObject(
                            profileResult.geoJsonFeature!,
                            'perfil_topografico'
                          )
                        }
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center gap-1"
                      >
                        <FileJson className="w-3.5 h-3.5 text-emerald-600" />
                        <span>GeoJSON</span>
                      </button>
                    )}
                  </div>
                </div>

                {profileResult.missingElevationHorizontalM !== undefined &&
                  profileResult.missingElevationHorizontalM > 0 && (
                    <div className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 flex items-start gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                      <span>
                        <strong>Segmentos con información altimétrica faltante:</strong>{' '}
                        {profileResult.missingElevationHorizontalM >= 1000
                          ? `${(profileResult.missingElevationHorizontalM / 1000).toFixed(2)} km`
                          : `${Math.round(profileResult.missingElevationHorizontalM)} m`}{' '}
                        ({profileResult.missingElevationSegmentsCount ?? 0} subtramo(s) con NoData) se excluyen del cálculo de distancia 3D para no mezclar longitudes planas con 3D.
                      </span>
                    </div>
                  )}

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
                  <div className="rounded-lg border border-slate-200 p-2.5 bg-slate-50/70">
                    <div className="text-[10px] text-slate-500 uppercase font-semibold">
                      Dist. Horizontal
                    </div>
                    <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                      {profileResult.totalHorizontalM >= 1000
                        ? `${(profileResult.totalHorizontalM / 1000).toFixed(2)} km`
                        : `${Math.round(profileResult.totalHorizontalM)} m`}
                    </div>
                    <div className="text-[10px] font-mono text-slate-500">
                      WGS84 geodésica
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-2.5 bg-slate-50/70">
                    <div className="text-[10px] text-slate-500 uppercase font-semibold">
                      Dist. 3D (con datos)
                    </div>
                    <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                      {profileResult.total3DM >= 1000
                        ? `${(profileResult.total3DM / 1000).toFixed(2)} km`
                        : `${Math.round(profileResult.total3DM)} m`}
                    </div>
                    <div className="text-[10px] font-mono text-slate-500">
                      Sin datos:{' '}
                      {Math.round(profileResult.missingElevationHorizontalM ?? 0)} m
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-2.5 bg-slate-50/70">
                    <div className="text-[10px] text-slate-500 uppercase font-semibold">
                      Mín / Máx
                    </div>
                    <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                      {fmt(profileResult.minElevationM, 0)} /{' '}
                      {fmt(profileResult.maxElevationM, 0, ' m')}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-2.5 bg-slate-50/70">
                    <div className="text-[10px] text-slate-500 uppercase font-semibold">
                      Ascenso Acum.
                    </div>
                    <div className="font-mono tabular-nums font-bold text-emerald-700 mt-0.5">
                      +{profileResult.elevationGainM.toFixed(0)} m
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-2.5 bg-slate-50/70">
                    <div className="text-[10px] text-slate-500 uppercase font-semibold">
                      Descenso Acum.
                    </div>
                    <div className="font-mono tabular-nums font-bold text-rose-700 mt-0.5">
                      −{profileResult.elevationLossM.toFixed(0)} m
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-2.5 bg-slate-50/70">
                    <div className="text-[10px] text-slate-500 uppercase font-semibold">
                      Pend. Media / Máx
                    </div>
                    <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                      {fmt(profileResult.meanSlopeDeg, 1, '°')} /{' '}
                      {fmt(profileResult.maxSlopeDeg, 1, '°')}
                    </div>
                  </div>
                </div>
              </div>

              <ProfileChart
                profile={profileResult}
                onHoverSample={onHoverProfileSample}
              />

              {/* Tabla de pendiente por segmentos */}
              <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
                <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50">
                  <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                    Pendiente por Segmentos de la Trayectoria
                  </h4>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600 uppercase">
                      <tr>
                        <th className="px-3 py-2">Tramo</th>
                        <th className="px-3 py-2 text-right">Desde – Hasta</th>
                        <th className="px-3 py-2 text-right">Long. Horiz.</th>
                        <th className="px-3 py-2 text-right">Long. 3D (válida)</th>
                        <th className="px-3 py-2 text-right">Sin cota (2D)</th>
                        <th className="px-3 py-2 text-right">Desnivel (ΔZ)</th>
                        <th className="px-3 py-2 text-right">Pendiente</th>
                        <th className="px-3 py-2">Tendencia</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono tabular-nums text-[11px]">
                      {profileResult.segments.map((seg) => (
                        <tr key={seg.index} className="hover:bg-slate-50">
                          <td className="px-3 py-2 font-bold text-slate-800">
                            #{seg.index}
                          </td>
                          <td className="px-3 py-2 text-right text-slate-600">
                            {Math.round(seg.fromDistanceM)} –{' '}
                            {Math.round(seg.toDistanceM)} m
                          </td>
                          <td className="px-3 py-2 text-right text-slate-800">
                            {Math.round(seg.horizontalLengthM)} m
                          </td>
                          <td className="px-3 py-2 text-right text-slate-800">
                            {seg.surfaceLength3DM !== null
                              ? `${Math.round(seg.surfaceLength3DM)} m`
                              : 'N/D'}
                          </td>
                          <td
                            className={`px-3 py-2 text-right ${
                              (seg.missingElevationHorizontalM ?? 0) > 0
                                ? 'text-amber-700 font-semibold'
                                : 'text-slate-400'
                            }`}
                          >
                            {(seg.missingElevationHorizontalM ?? 0) > 0
                              ? `${Math.round(seg.missingElevationHorizontalM!)} m`
                              : '0 m'}
                          </td>
                          <td
                            className={`px-3 py-2 text-right font-semibold ${
                              seg.deltaElevationM === null
                                ? 'text-slate-400'
                                : seg.deltaElevationM >= 0
                                  ? 'text-emerald-700'
                                  : 'text-rose-700'
                            }`}
                          >
                            {seg.deltaElevationM !== null
                              ? `${seg.deltaElevationM >= 0 ? '+' : ''}${seg.deltaElevationM.toFixed(1)} m`
                              : 'N/D'}
                          </td>
                          <td className="px-3 py-2 text-right text-slate-900">
                            {seg.slopeDeg !== null
                              ? `${seg.slopeDeg.toFixed(1)}° (${seg.slopePct?.toFixed(1)}%)`
                              : 'N/D'}
                          </td>
                          <td className="px-3 py-2 font-sans capitalize text-slate-700">
                            {seg.direction.replace('_', ' ')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB-PESTAÑA 5: METODOLOGÍA, ALGORITMOS Y RIGOR CIENTÍFICO             */}
      {/* ===================================================================== */}
      {subTab === 'methodology' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3 text-xs text-slate-700">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              Principios de Rigor Científico y Control de Rendimiento
            </h3>
            <ul className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11.5px] leading-relaxed">
              <li className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <strong className="text-slate-900 block mb-0.5">
                  Resolución de análisis desacoplada y CRS proyectado nativo
                </strong>
                La resolución de cálculo se configura de forma independiente al zoom del visor. Para GeoTIFFs proyectados (p. ej., UTM), el análisis de superficies conserva la malla proyectada nativa en metros reales sin reproyectar previamente a WGS84; en exportación GeoTIFF se conservan las claves EPSG reales (p. ej., EPSG:3857 o UTM) con opción explícita de reproyección efectiva a EPSG:4326.
              </li>
              <li className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <strong className="text-slate-900 block mb-0.5">
                  Geodesia WGS84, anillos interiores y unión sin doble conteo
                </strong>
                Los círculos se construyen mediante geodesia sobre el elipsoide WGS84 (Vincenty directo). GeoJSON y KML preservan huecos interiores y las áreas de polígonos superpuestos se calculan como unión efectiva diferenciando superficie geométrica, superficie con cobertura ráster y superficie con datos válidos (% de cobertura válida).
              </li>
              <li className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <strong className="text-slate-900 block mb-0.5">
                  Ventanas 3×3 completas vs diferencias parciales y exclusión de NoData
                </strong>
                Los valores GDAL_NODATA o transparentes se codifican como NaN y nunca se sustituyen por cero. Cada cálculo reporta si proviene de una ventana completa de 3×3 (8/8 vecinos) o de diferencias parciales en borde. En perfiles topográficos, los tramos con altitud faltante se separan explícitamente de la distancia 3D calculada.
              </li>
              <li className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                <strong className="text-slate-900 block mb-0.5">
                  Resolución nativa ≠ Muestreo efectivo ≠ Exactitud vertical
                </strong>
                Se distinguen expresamente la resolución nativa del sensor, la resolución efectiva de muestreo y el error vertical (RMSEz). La exageración vertical del visor 3D (0.5×–3.0×) es exclusivamente gráfica y nunca interviene en los cálculos morfométricos.
              </li>
              <li className="p-3 rounded-lg bg-slate-50 border border-slate-200 md:col-span-2">
                <strong className="text-slate-900 block mb-0.5">
                  Procesamiento asíncrono, variantes de rugosidad/TPI y límites operativos
                </strong>
                Se ofrecen dos variantes explícitas de rugosidad (TRI de Riley 1999 y rugosidad RMS) y TPI multiescala (radios 1 a 10 celdas). Los cálculos se ejecutan en Web Workers con cancelación inmediata y límites de seguridad ({MAX_SURFACE_AREA_KM2.toLocaleString('es-MX')} km² y {MAX_SURFACE_PIXELS.toLocaleString('es-MX')} píxeles).
              </li>
            </ul>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50">
              <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                Documentación de Variables Topográficas (Algoritmos, Unidades y Limitaciones)
              </h4>
            </div>
            <div className="divide-y divide-slate-200">
              {TERRAIN_LAYER_DEFINITIONS.map((def) => (
                <div key={def.id} className="p-3.5 text-xs space-y-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-bold text-slate-900">{def.label}</span>
                    <span className="font-mono text-[11px] text-slate-600">
                      Unidad: {def.unit || 'Adimensional'} · Ref.: {def.reference}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-700">
                    <strong>Algoritmo:</strong> {def.algorithm} ·{' '}
                    <span className="font-mono text-emerald-800">{def.formulaText}</span>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    <strong>Limitaciones:</strong> {def.limitations}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
