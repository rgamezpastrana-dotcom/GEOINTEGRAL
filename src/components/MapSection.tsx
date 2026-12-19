import React, { useState, useCallback, useEffect } from 'react';
import {
  Layers,
  MapPin,
  Navigation,
  Crosshair,
  Car,
  AlertTriangle,
  Globe2,
  ImageDown,
  Loader2,
  Compass,
  Grid3x3,
  SlidersHorizontal,
  X,
  Info,
  Box,
  Map as MapIcon,
  Maximize2,
  Check,
  Tag,
  Undo2,
  Settings2,
} from 'lucide-react';
import { Coordinates, LocationReport, NearbyLocality, OpenBasemapId, TerrestrialRoute } from '../types';
import {
  GeographicLabelsConfig,
  clampLabelsConfig,
  createDefaultGeographicLabelsConfig,
} from '../types/labels';
import { OPEN_BASEMAPS, getBasemapDefinition } from '../config/basemaps';
import { HYPSOMETRIC_CSS_GRADIENT } from '../utils/hypsometricRenderer';
import {
  LeafletMap,
  type LeafletAoiOverlayProps,
  type LeafletHydrologyOverlayProps,
  type LeafletReliefOverlayProps,
  type LeafletWorldClimOverlayProps,
} from './LeafletMap';
import { Terrain3DMap } from './terrain/Terrain3DMap';
import { LabelsSettingsPopover } from './LabelsSettingsPopover';
import type { MapViewportSnapshot } from '../utils/exportMapPng';
import { MAIN_MAP_CONTAINER_ID } from '../hooks/useReliefAnalysis';
import type {
  Terrain3DConfig,
  TerrainMapViewMode,
} from '../types/terrain';
import {
  buildPaletteCssGradient,
  getTerrainLayerDefinition,
} from '../utils/terrain/palettes';

export interface MapSectionReliefProps extends LeafletReliefOverlayProps {
  isReliefModuleActive: boolean;
  viewMode: TerrainMapViewMode;
  onViewModeChange: (mode: TerrainMapViewMode) => void;
  terrain3DConfig: Terrain3DConfig;
  onTerrain3DConfigChange: (next: Partial<Terrain3DConfig>) => void;
  onFinishDrawing?: () => void;
  onUndoDraftVertex?: () => void;
  onCancelDrawing?: () => void;
}

interface MapSectionProps {
  center: Coordinates;
  onCoordinatesChange: (coords: Coordinates) => void;
  selectedLocality: NearbyLocality | null;
  terrestrialRoute?: TerrestrialRoute | null;
  report?: LocationReport | null;
  mapType: OpenBasemapId;
  onMapTypeChange: (basemap: OpenBasemapId) => void;
  labelsConfig?: GeographicLabelsConfig;
  onToggleLabelsOverlay?: (next: boolean) => void;
  onChangeLabelsConfig?: (updater: (prev: GeographicLabelsConfig) => GeographicLabelsConfig) => void;
  onResetLabelsConfig?: () => void;
  labelsNotice?: string | null;
  onDismissLabelsNotice?: () => void;
  onLabelsError?: (message: string) => void;
  viewportRef: React.MutableRefObject<MapViewportSnapshot>;
  onViewportChange?: (view: MapViewportSnapshot) => void;
  reliefProps?: MapSectionReliefProps;
  hydrologyProps?: LeafletHydrologyOverlayProps;
  worldclimProps?: LeafletWorldClimOverlayProps;
  aoiProps?: LeafletAoiOverlayProps;
}

interface ExportCompatibilityErrorState {
  message: string;
  alternatives: OpenBasemapId[];
}

export const MapSection: React.FC<MapSectionProps> = ({
  center,
  onCoordinatesChange,
  selectedLocality,
  terrestrialRoute,
  report,
  mapType,
  onMapTypeChange,
  labelsConfig,
  onToggleLabelsOverlay,
  onChangeLabelsConfig,
  onResetLabelsConfig,
  labelsNotice,
  onDismissLabelsNotice,
  onLabelsError,
  viewportRef,
  onViewportChange,
  reliefProps,
  hydrologyProps,
  worldclimProps,
  aoiProps,
}) => {
  const [isCrosshairActive, setIsCrosshairActive] = useState(true);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
  const [internalLabelsConfig, setInternalLabelsConfig] = useState<GeographicLabelsConfig>(() =>
    createDefaultGeographicLabelsConfig(false)
  );
  const [internalLabelsNotice, setInternalLabelsNotice] = useState<string | null>(null);
  const [showLabelsSettings, setShowLabelsSettings] = useState(false);

  const activeLabelsConfig = labelsConfig ?? internalLabelsConfig;
  const labelsOverlayActive = activeLabelsConfig.enabled;
  const activeLabelsNotice = labelsNotice !== undefined ? labelsNotice : internalLabelsNotice;

  const setLabelsOverlayActive = useCallback(
    (next: boolean) => {
      if (onToggleLabelsOverlay) {
        onToggleLabelsOverlay(next);
      } else {
        if (next) setInternalLabelsNotice(null);
        setInternalLabelsConfig((prev) => ({ ...prev, enabled: next }));
      }
    },
    [onToggleLabelsOverlay]
  );

  const handleLabelsConfigChange = useCallback(
    (updater: (prev: GeographicLabelsConfig) => GeographicLabelsConfig) => {
      if (onChangeLabelsConfig) {
        onChangeLabelsConfig(updater);
      } else {
        setInternalLabelsNotice(null);
        setInternalLabelsConfig((prev) => clampLabelsConfig(updater(prev)));
      }
    },
    [onChangeLabelsConfig]
  );

  const handleResetLabels = useCallback(() => {
    if (onResetLabelsConfig) {
      onResetLabelsConfig();
    } else {
      setInternalLabelsNotice(null);
      setInternalLabelsConfig((prev) => createDefaultGeographicLabelsConfig(prev.enabled));
    }
  }, [onResetLabelsConfig]);

  const handleLabelsLoadError = useCallback(
    (msg: string) => {
      if (onLabelsError) {
        onLabelsError(msg);
      } else {
        setInternalLabelsConfig((prev) => ({ ...prev, enabled: false }));
        setInternalLabelsNotice(msg);
      }
    },
    [onLabelsError]
  );

  const dismissLabelsNotice = useCallback(() => {
    if (onDismissLabelsNotice) {
      onDismissLabelsNotice();
    } else {
      setInternalLabelsNotice(null);
    }
  }, [onDismissLabelsNotice]);

  // Estado y configuración de exportación PNG a 300 DPI
  const [showExportPanel, setShowExportPanel] = useState(false);
  const [isExportingPng, setIsExportingPng] = useState(false);
  const [exportError, setExportError] = useState<ExportCompatibilityErrorState | null>(null);
  const [exportGrid, setExportGrid] = useState(true);
  const [exportCompass, setExportCompass] = useState(true);
  const [exportMetadata, setExportMetadata] = useState(true);
  const [exportGridFormat, setExportGridFormat] = useState<'dms' | 'dd'>('dms');
  const [exportDpi, setExportDpi] = useState<300 | 600>(300);
  const [is3DFullscreen, setIs3DFullscreen] = useState(false);

  const is3DActive = Boolean(reliefProps && reliefProps.viewMode === '3d');

  useEffect(() => {
    if (!is3DActive && is3DFullscreen) {
      setIs3DFullscreen(false);
    }
  }, [is3DActive, is3DFullscreen]);

  const handleViewChange = useCallback(
    (view: MapViewportSnapshot) => {
      viewportRef.current = view;
      onViewportChange?.(view);
    },
    [viewportRef, onViewportChange]
  );

  const handleBasemapFallback = useCallback(
    (_failedId: OpenBasemapId, fallbackId: OpenBasemapId, reason: string) => {
      setFallbackNotice(reason);
      onMapTypeChange(fallbackId);
    },
    [onMapTypeChange]
  );

  const handleSelectBasemap = (id: OpenBasemapId) => {
    setFallbackNotice(null);
    setExportError(null);
    onMapTypeChange(id);
  };

  const runPngExport = async (targetBasemap: OpenBasemapId) => {
    setIsExportingPng(true);
    setExportError(null);
    try {
      const hasThematicRelief =
        Boolean(reliefProps) &&
        reliefProps!.layerConfig.activeLayer !== 'none';

      if (hasThematicRelief && reliefProps) {
        const { exportReliefMapToPng300Dpi } = await import('../utils/terrain/terrainExports');
        const reliefRes = await exportReliefMapToPng300Dpi({
          viewport: viewportRef.current,
          selectedPoint: center,
          mapType: targetBasemap,
          sourceType: reliefProps.sourceType,
          localDem: reliefProps.localDem,
          layerConfig: reliefProps.layerConfig,
          surfaceSelection: reliefProps.surfaceSelection,
          profileVertices: reliefProps.profileVertices,
          showGrid: exportGrid,
          showCompassRose: exportCompass,
          showScaleAndMetadata: exportMetadata,
          gridFormat: exportGridFormat,
          dpi: exportDpi,
          labelsConfig: activeLabelsConfig,
          aoi: aoiProps?.aoi ?? null,
          aoiStyle: aoiProps?.style,
        });
        if (reliefRes?.labelsWarning) {
          setFallbackNotice(reliefRes.labelsWarning);
        }
      } else if (hydrologyProps?.isHydrologyModuleActive) {
        const { exportHydrologyMapPng300Dpi } = await import('../utils/hydrology/exportHydrologyMap');
        const { wmsCorsNotice, labelsWarning } = await exportHydrologyMapPng300Dpi({
          coordinates: center,
          localityName: report?.localityName || 'Sitio de estudio',
          viewport: viewportRef.current,
          activeBasemap: targetBasemap,
          basinMatch: hydrologyProps.basinMatch,
          network: hydrologyProps.networkData,
          discharge: hydrologyProps.dischargeData,
          overlayConfig: hydrologyProps.overlayConfig,
          userVectorLayers: hydrologyProps.userVectorLayers,
          importedLayer: hydrologyProps.importedLayer,
          labelsConfig: activeLabelsConfig,
          aoi: aoiProps?.aoi ?? null,
          aoiStyle: aoiProps?.style,
        });
        const notice = [wmsCorsNotice, labelsWarning].filter(Boolean).join(' ');
        if (notice) {
          setFallbackNotice(notice);
        }
      } else {
        const { exportMapToPng300Dpi } = await import('../utils/exportMapPng');
        const mapRes = await exportMapToPng300Dpi({
          viewport: viewportRef.current,
          selectedPoint: center,
          mapType: targetBasemap,
          report,
          selectedLocality,
          terrestrialRoute,
          showGrid: exportGrid,
          showCompassRose: exportCompass,
          showScaleAndMetadata: exportMetadata,
          gridFormat: exportGridFormat,
          dpi: exportDpi,
          labelsConfig: activeLabelsConfig,
          aoi: aoiProps?.aoi ?? null,
          aoiStyle: aoiProps?.style,
        });
        if (mapRes?.labelsWarning) {
          setFallbackNotice(mapRes.labelsWarning);
        }
      }
      setShowExportPanel(false);
    } catch (err: unknown) {
      console.error('Error al exportar mapa PNG 300 DPI:', err);
      const { MapExportError } = await import('../utils/exportMapPng');
      if (err instanceof MapExportError) {
        setExportError({
          message: err.message,
          alternatives: err.alternatives,
        });
      } else {
        setExportError({
          message: 'No fue posible generar la imagen PNG con la capa actual. Puedes intentar con una capa alternativa compatible.',
          alternatives: targetBasemap === 'osm' ? ['topo', 'positron'] : ['osm', 'topo'],
        });
      }
    } finally {
      setIsExportingPng(false);
    }
  };

  const activeBasemap = getBasemapDefinition(mapType);

  return (
    <div className="geo-map-section bg-white flex flex-col min-h-0 flex-1">
      {/* Barra de control superior del mapa */}
      <div className="relative z-[1050] bg-slate-50 border-b border-slate-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center space-x-2">
          <span className="font-semibold text-slate-700 flex items-center gap-1.5">
            <Globe2 className="w-3.5 h-3.5 text-emerald-600" />
            Cartografía Abierta
          </span>
          <span className="text-slate-400">|</span>
          <span className="text-slate-500 hidden 2xl:inline">
            Haz clic o arrastra el marcador para fijar coordenadas y analizar el territorio
          </span>
        </div>

        <div className="flex items-center flex-wrap gap-2">
          {/* Selector compacto: mantiene todos los mapas de fondo y libera espacio central. */}
          <label className="flex items-center gap-1.5 text-[11px] text-slate-700 font-semibold min-w-0">
            <Layers className="w-3.5 h-3.5 shrink-0" />
            <span>Base</span>
            <select aria-label="Selector de mapas base" value={mapType}
              onChange={e => handleSelectBasemap(e.target.value as OpenBasemapId)}
              className="max-w-[180px] bg-white border border-slate-300 rounded-md px-2 py-1 text-[11px] font-medium text-slate-800">
              {OPEN_BASEMAPS.map(basemap => <option key={basemap.id} value={basemap.id}>{basemap.label}</option>)}
            </select>
          </label>

          {/* Selector de vista 2D (Leaflet) / 3D (MapLibre Terreno) y acceso directo a Visor 3D completo */}
          {reliefProps && (
            <div className="flex items-center gap-1.5">
              <div
                className="flex rounded-lg bg-slate-200/80 p-0.5 font-medium text-[11px] gap-0.5"
                role="group"
                aria-label="Modo de visualización del mapa"
              >
                <button
                  type="button"
                  onClick={() => {
                    setIs3DFullscreen(false);
                    reliefProps.onViewModeChange('2d');
                  }}
                  aria-pressed={reliefProps.viewMode === '2d'}
                  className={`px-2 py-1 rounded-md flex items-center gap-1 transition whitespace-nowrap ${
                    reliefProps.viewMode === '2d'
                      ? 'bg-white text-slate-900 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title="Vista cartográfica 2D (Leaflet)"
                >
                  <MapIcon className="w-3 h-3" />
                  <span>2D</span>
                </button>
                <button
                  type="button"
                  onClick={() => reliefProps.onViewModeChange('3d')}
                  aria-pressed={reliefProps.viewMode === '3d'}
                  className={`px-2 py-1 rounded-md flex items-center gap-1 transition whitespace-nowrap ${
                    reliefProps.viewMode === '3d'
                      ? 'bg-slate-900 text-white shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title="Visualización tridimensional del relieve (MapLibre GL JS)"
                >
                  <Box className="w-3 h-3" />
                  <span>3D</span>
                </button>
              </div>
              <button
                id="toolbar-open-3d-fullscreen-btn"
                type="button"
                onClick={() => {
                  if (reliefProps.viewMode !== '3d') {
                    reliefProps.onViewModeChange('3d');
                  }
                  setIs3DFullscreen(true);
                }}
                className="px-2 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-900 hover:text-white hover:border-slate-900 text-slate-700 text-[11px] font-semibold flex items-center gap-1 transition whitespace-nowrap"
                title="Abrir el visor 3D en pantalla completa con opción de descarga PNG"
              >
                <Maximize2 className="w-3 h-3 text-emerald-600" />
                <span>Visor 3D completo</span>
              </button>
            </div>
          )}

          {/* Botón para superponer capa vectorial de etiquetas OpenFreeMap y panel de configuración */}
          <div className="relative flex items-center">
            <button
              id="toggle-labels-overlay-btn"
              type="button"
              onClick={() => setLabelsOverlayActive(!labelsOverlayActive)}
              aria-pressed={labelsOverlayActive}
              className={`px-2 py-1 rounded-l-lg border text-[11px] font-semibold flex items-center gap-1 transition whitespace-nowrap ${
                labelsOverlayActive
                  ? 'bg-emerald-600 text-white border-emerald-700 shadow-xs'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
              title="Activar o desactivar la capa vectorial de etiquetas geográficas (OpenFreeMap) sobre todas las capas temáticas"
            >
              <Tag className="w-3 h-3" />
              <span>Etiquetas</span>
            </button>
            <button
              id="labels-settings-btn"
              type="button"
              data-labels-settings-trigger="true"
              onClick={() => {
                setShowExportPanel(false);
                setShowLabelsSettings((prev) => !prev);
              }}
              aria-expanded={showLabelsSettings}
              aria-haspopup="dialog"
              aria-label="Configurar capa de etiquetas geográficas"
              title="Configurar categorías, tamaño, opacidad, halo y contraste de las etiquetas"
              className={`px-1.5 py-1 rounded-r-lg border-y border-r text-[11px] transition flex items-center justify-center ${
                showLabelsSettings
                  ? 'bg-slate-900 text-white border-slate-900'
                  : labelsOverlayActive
                    ? 'bg-emerald-700 text-emerald-50 border-emerald-700 hover:bg-emerald-800'
                    : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Settings2 className="w-3.5 h-3.5" />
            </button>

            <LabelsSettingsPopover
              isOpen={showLabelsSettings}
              onClose={() => setShowLabelsSettings(false)}
              config={activeLabelsConfig}
              onChange={handleLabelsConfigChange}
              onReset={handleResetLabels}
              align="right"
            />
          </div>

          <button
            type="button"
            onClick={() => setIsCrosshairActive(!isCrosshairActive)}
            className={`p-1.5 rounded-lg border transition ${
              isCrosshairActive
                ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
            title="Alternar retícula central de precisión"
          >
            <Crosshair className="w-3.5 h-3.5" />
          </button>

          {/* Botón de Exportación Cartográfica PNG a 300 DPI */}
          <div className="relative">
            <button
              id="export-map-png-btn"
              type="button"
              onClick={() => {
                setExportError(null);
                setShowExportPanel((prev) => !prev);
              }}
              disabled={isExportingPng}
              className="flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 border border-slate-700 transition shadow-xs"
              title="Exportar el mapa visible en PNG de alta resolución (300 o 600 DPI) con estrella de orientación y cuadrícula de coordenadas"
            >
              {isExportingPng ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
              ) : (
                <ImageDown className="w-3.5 h-3.5 text-emerald-400" />
              )}
              <span>{isExportingPng ? 'Exportando...' : `PNG ${exportDpi} DPI`}</span>
            </button>

            {showExportPanel && (
              <div className="absolute right-0 mt-2 w-80 sm:w-88 bg-white rounded-xl border border-slate-200 shadow-xl p-4 z-40 text-xs text-slate-700">
                <div className="flex items-center justify-between pb-2.5 mb-3 border-b border-slate-100">
                  <div>
                    <h3 className="font-bold text-slate-900 flex items-center gap-1.5">
                      <SlidersHorizontal className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Exportar Mapa Cartográfico</span>
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Lámina PNG en alta resolución para impresión ({exportDpi} DPI)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowExportPanel(false)}
                    className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
                    aria-label="Cerrar opciones de exportación"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Resumen de la capa base activa y atribuciones */}
                <div className="mb-3 px-2.5 py-2 rounded-lg bg-slate-50 border border-slate-200 text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800">Capa activa: {activeBasemap.label}</span>
                    <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">
                      {activeBasemap.kind === 'vector'
                        ? 'Vectorial WebGL'
                        : activeBasemap.kind === 'hypsometric'
                        ? 'Hipsométrico MDE'
                        : 'Ráster abierto'}
                    </span>
                  </div>
                  {activeBasemap.licenseNote && (
                    <p className="mt-1 text-[10px] text-amber-700">
                      Licencia EOX Sentinel-2: {activeBasemap.licenseNote}
                    </p>
                  )}
                </div>

                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2 pb-1">
                    <span className="text-slate-700 font-medium">Resolución de impresión</span>
                    <div
                      className="flex rounded-md bg-slate-100 border border-slate-200 p-0.5 font-medium text-[11px]"
                      role="group"
                      aria-label="Resolución de exportación PNG en DPI"
                    >
                      <button
                        type="button"
                        aria-pressed={exportDpi === 300}
                        onClick={() => setExportDpi(300)}
                        className={`px-2 py-0.5 rounded transition ${
                          exportDpi === 300
                            ? 'bg-white text-slate-900 shadow-xs font-semibold'
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        300 DPI
                      </button>
                      <button
                        type="button"
                        aria-pressed={exportDpi === 600}
                        onClick={() => setExportDpi(600)}
                        className={`px-2 py-0.5 rounded transition ${
                          exportDpi === 600
                            ? 'bg-emerald-600 text-white shadow-xs font-semibold'
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        600 DPI
                      </button>
                    </div>
                  </div>

                  <label className="flex items-center justify-between cursor-pointer select-none">
                    <span className="flex items-center gap-2 text-slate-700 font-medium">
                      <Tag className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Capa de etiquetas (toponimia)</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={labelsOverlayActive}
                      onChange={(e) => setLabelsOverlayActive(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                  </label>

                  <label className="flex items-center justify-between cursor-pointer select-none">
                    <span className="flex items-center gap-2 text-slate-700 font-medium">
                      <Grid3x3 className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Cuadrícula de coordenadas</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={exportGrid}
                      onChange={(e) => setExportGrid(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                  </label>

                  {exportGrid && (
                    <div className="pl-5 flex items-center justify-between text-[11px]">
                      <span className="text-slate-500">Formato de grilla:</span>
                      <div className="flex rounded-md bg-slate-100 p-0.5 font-medium">
                        <button
                          type="button"
                          onClick={() => setExportGridFormat('dms')}
                          className={`px-2 py-0.5 rounded transition ${
                            exportGridFormat === 'dms'
                              ? 'bg-white text-slate-900 shadow-xs font-semibold'
                              : 'text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          GMS (° &apos; &quot;)
                        </button>
                        <button
                          type="button"
                          onClick={() => setExportGridFormat('dd')}
                          className={`px-2 py-0.5 rounded transition ${
                            exportGridFormat === 'dd'
                              ? 'bg-white text-slate-900 shadow-xs font-semibold'
                              : 'text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          Decimales (°)
                        </button>
                      </div>
                    </div>
                  )}

                  <label className="flex items-center justify-between cursor-pointer select-none">
                    <span className="flex items-center gap-2 text-slate-700 font-medium">
                      <Compass className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Estrella de orientación (N/S/E/O)</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={exportCompass}
                      onChange={(e) => setExportCompass(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                  </label>

                  <label className="flex items-center justify-between cursor-pointer select-none">
                    <span className="flex items-center gap-2 text-slate-700 font-medium">
                      <Layers className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Escala gráfica y ficha técnica</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={exportMetadata}
                      onChange={(e) => setExportMetadata(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                  </label>
                </div>

                {exportError && (
                  <div className="mt-3 text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5 space-y-2">
                    <p className="leading-snug">{exportError.message}</p>
                    {exportError.alternatives.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {exportError.alternatives.map((altId) => {
                          const altDef = getBasemapDefinition(altId);
                          return (
                            <button
                              key={altId}
                              type="button"
                              disabled={isExportingPng}
                              onClick={() => void runPngExport(altId)}
                              className="px-2 py-1 rounded bg-white border border-rose-300 text-rose-800 hover:bg-rose-100 font-semibold text-[10px] transition"
                            >
                              Exportar con {altDef.label}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                <button
                  id="confirm-export-png-btn"
                  type="button"
                  onClick={() => void runPngExport(mapType)}
                  disabled={isExportingPng}
                  className="mt-4 w-full py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-semibold flex items-center justify-center space-x-2 transition shadow-xs"
                >
                  {isExportingPng ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>
                        {activeBasemap.kind === 'vector'
                          ? 'Renderizando mapa vectorial...'
                          : 'Renderizando teselas...'}
                      </span>
                    </>
                  ) : (
                    <>
                      <ImageDown className="w-4 h-4" />
                      <span>Descargar PNG ({exportDpi} DPI)</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Aviso discreto si falla la carga de la capa de etiquetas OpenFreeMap */}
      {activeLabelsNotice && (
        <div
          role="status"
          className="bg-slate-100 border-b border-slate-200 px-4 py-2 text-[11px] text-slate-700 flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2">
            <Info className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <span>{activeLabelsNotice}</span>
          </div>
          <button
            type="button"
            onClick={dismissLabelsNotice}
            className="text-slate-500 hover:text-slate-900 font-bold px-1"
            aria-label="Cerrar aviso de etiquetas"
          >
            ×
          </button>
        </div>
      )}

      {/* Aviso no intrusivo de recuperación automática de mapa base */}
      {fallbackNotice && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-[11px] text-amber-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Info className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span>{fallbackNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setFallbackNotice(null)}
            className="text-amber-700 hover:text-amber-900 font-bold px-1"
            aria-label="Cerrar aviso"
          >
            ×
          </button>
        </div>
      )}

      {/* Barra contextual interactiva cuando el usuario dibuja, edita vértices o selecciona sitio para el AOI */}
      {aoiProps && (aoiProps.isPickingSiteOnMap || aoiProps.drawDraft.mode !== 'none') && (
        <div
          id="aoi-draw-hud-bar"
          className="bg-emerald-50 border-b border-emerald-200 px-4 py-2 text-xs text-emerald-950 flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-semibold text-emerald-900 whitespace-nowrap">
              {aoiProps.isPickingSiteOnMap
                ? 'Selección de sitio AOI:'
                : aoiProps.drawDraft.mode === 'circle'
                  ? 'Dibujo AOI (Círculo geodésico):'
                  : aoiProps.drawDraft.mode === 'rectangle'
                    ? 'Dibujo AOI (Rectángulo):'
                    : aoiProps.drawDraft.mode === 'polygon'
                      ? 'Dibujo AOI (Polígono):'
                      : 'Edición de vértices del AOI:'}
            </span>
            <span className="text-emerald-800 truncate">
              {aoiProps.isPickingSiteOnMap
                ? 'Haz clic sobre el mapa para fijar el centro del sitio.'
                : aoiProps.drawDraft.mode === 'circle'
                  ? aoiProps.drawDraft.vertices.length === 0
                    ? 'Haz clic para marcar el centro del círculo.'
                    : 'Mueve el cursor y haz clic para fijar el radio geodésico.'
                  : aoiProps.drawDraft.mode === 'rectangle'
                    ? aoiProps.drawDraft.vertices.length === 0
                      ? 'Haz clic en la primera esquina del rectángulo.'
                      : 'Haz clic en la esquina opuesta para completar el rectángulo.'
                    : aoiProps.drawDraft.mode === 'polygon'
                      ? `Haz clic para añadir vértices (${aoiProps.drawDraft.vertices.length} marcados; doble clic o «Finalizar» para cerrar).`
                      : 'Arrastra cualquier vértice para moverlo · Clic derecho sobre un vértice para eliminarlo.'}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {aoiProps.drawDraft.mode !== 'edit_vertices' && aoiProps.drawDraft.vertices.length > 0 && (
              <button
                type="button"
                onClick={aoiProps.onUndoDrawVertex}
                className="px-2 py-1 rounded border border-emerald-300 bg-white hover:bg-emerald-100 text-emerald-900 text-[11px] font-medium flex items-center gap-1"
              >
                <Undo2 className="w-3 h-3" />
                Deshacer
              </button>
            )}
            {((aoiProps.drawDraft.mode === 'polygon' && aoiProps.drawDraft.vertices.length >= 3) ||
              aoiProps.drawDraft.mode === 'edit_vertices') && (
              <button
                id="aoi-hud-finish-btn"
                type="button"
                onClick={aoiProps.onFinishDraw}
                className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold flex items-center gap-1"
              >
                <Check className="w-3 h-3" />
                {aoiProps.drawDraft.mode === 'edit_vertices' ? 'Guardar vértices' : 'Finalizar polígono'}
              </button>
            )}
            <button
              id="aoi-hud-cancel-btn"
              type="button"
              onClick={aoiProps.onCancelDraw}
              className="px-2 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-medium"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {/* Barra contextual de dibujo interactivo cuando hay una herramienta de relieve activa */}
      {reliefProps && reliefProps.isReliefModuleActive && reliefProps.activeTool !== 'point' && (
        <div className="bg-sky-50 border-b border-sky-200 px-4 py-2 text-xs text-sky-900 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-semibold">
              {reliefProps.activeTool === 'profile'
                ? 'Trazando perfil topográfico:'
                : reliefProps.activeTool === 'circle'
                  ? 'Delimitación circular:'
                  : reliefProps.activeTool === 'rectangle'
                    ? 'Delimitación rectangular:'
                    : 'Trazando polígono de estudio:'}
            </span>
            <span className="text-sky-800">
              {reliefProps.activeTool === 'circle'
                ? 'Haz clic sobre el mapa para fijar el centro del círculo.'
                : reliefProps.activeTool === 'rectangle'
                  ? reliefProps.draftVertices.length === 0
                    ? 'Haz clic en la primera esquina del rectángulo.'
                    : 'Haz clic en la esquina opuesta para cerrar el rectángulo.'
                  : `Haz clic para añadir vértices (${reliefProps.draftVertices.length} marcados).`}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            {reliefProps.draftVertices.length > 0 && reliefProps.onUndoDraftVertex && (
              <button
                type="button"
                onClick={reliefProps.onUndoDraftVertex}
                className="px-2 py-1 rounded border border-sky-300 bg-white hover:bg-sky-100 text-sky-800 text-[11px] font-medium flex items-center gap-1"
              >
                <Undo2 className="w-3 h-3" />
                Deshacer
              </button>
            )}
            {((reliefProps.activeTool === 'profile' && reliefProps.draftVertices.length >= 2) ||
              (reliefProps.activeTool === 'polygon' && reliefProps.draftVertices.length >= 3)) &&
              reliefProps.onFinishDrawing && (
                <button
                  type="button"
                  onClick={reliefProps.onFinishDrawing}
                  className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold flex items-center gap-1"
                >
                  <Check className="w-3 h-3" />
                  Finalizar y calcular
                </button>
              )}
            {reliefProps.onCancelDrawing && (
              <button
                type="button"
                onClick={reliefProps.onCancelDrawing}
                className="px-2 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-medium"
              >
                Cancelar
              </button>
            )}
          </div>
        </div>
      )}

      {/* Barra de retroalimentación visible para centrado del MDE y generación de capas temáticas */}
      {reliefProps &&
        reliefProps.isReliefModuleActive &&
        (reliefProps.demCenterStatus || reliefProps.thematicLayerStatus) && (
          <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px]">
            {reliefProps.demCenterStatus && (
              <div
                className={`flex items-center gap-1.5 font-medium ${
                  reliefProps.demCenterStatus.kind === 'error'
                    ? 'text-rose-700'
                    : reliefProps.demCenterStatus.kind === 'success'
                      ? 'text-emerald-700'
                      : 'text-slate-700'
                }`}
              >
                {reliefProps.demCenterStatus.kind === 'loading' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600 shrink-0" />
                ) : reliefProps.demCenterStatus.kind === 'error' ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                ) : (
                  <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                )}
                <span>{reliefProps.demCenterStatus.message}</span>
              </div>
            )}
            {reliefProps.thematicLayerStatus && (
              <div
                className={`flex items-center gap-1.5 font-medium ${
                  reliefProps.thematicLayerStatus.kind === 'error'
                    ? 'text-rose-700'
                    : reliefProps.thematicLayerStatus.kind === 'success'
                      ? 'text-teal-700'
                      : 'text-slate-700'
                }`}
              >
                {reliefProps.thematicLayerStatus.kind === 'loading' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-600 shrink-0" />
                ) : reliefProps.thematicLayerStatus.kind === 'error' ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                ) : (
                  <Check className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                )}
                <span>{reliefProps.thematicLayerStatus.message}</span>
              </div>
            )}
          </div>
        )}

      {/* Contenedor del Mapa (proporción 16:9, 2D Leaflet o 3D MapLibre GL JS sincronizados) */}
      <div
        id={MAIN_MAP_CONTAINER_ID}
        className="geo-map-frame relative w-full bg-slate-100"
      >
        {is3DActive && reliefProps ? (
          <Terrain3DMap
            center={center}
            initialZoom={viewportRef.current.zoom}
            mapType={mapType}
            onMapTypeChange={handleSelectBasemap}
            localityName={report?.localityName || null}
            sourceType={reliefProps.sourceType}
            localDem={reliefProps.localDem}
            layerConfig={reliefProps.layerConfig}
            terrain3DConfig={reliefProps.terrain3DConfig}
            onTerrain3DConfigChange={reliefProps.onTerrain3DConfigChange}
            activeTool={reliefProps.activeTool}
            surfaceSelection={reliefProps.surfaceSelection}
            profileVertices={reliefProps.profileVertices}
            draftVertices={reliefProps.draftVertices}
            profileHoverCoord={reliefProps.profileHoverCoord}
            fitBoundsTarget={reliefProps.fitBoundsTarget}
            onFitBoundsCompleted={reliefProps.onFitBoundsCompleted}
            onFitBoundsError={reliefProps.onFitBoundsError}
            onThematicStatusChange={reliefProps.onThematicStatusChange}
            onMapClick={(coord) => {
              if (
                reliefProps.isReliefModuleActive &&
                reliefProps.activeTool !== 'point' &&
                reliefProps.onReliefMapClick
              ) {
                reliefProps.onReliefMapClick(coord);
              } else {
                onCoordinatesChange(coord);
              }
            }}
            onViewChange={handleViewChange}
            onExit3D={() => {
              setIs3DFullscreen(false);
              reliefProps.onViewModeChange('2d');
            }}
            isFullscreen={is3DFullscreen}
            onToggleFullscreen={setIs3DFullscreen}
            labelsConfig={activeLabelsConfig}
            onToggleLabelsOverlay={setLabelsOverlayActive}
            onChangeLabelsConfig={handleLabelsConfigChange}
            onResetLabelsConfig={handleResetLabels}
            onLabelsError={handleLabelsLoadError}
          />
        ) : (
          <LeafletMap
            center={center}
            initialZoom={Math.round(viewportRef.current.zoom || 11)}
            onCoordinatesChange={onCoordinatesChange}
            selectedLocality={selectedLocality}
            terrestrialRoute={terrestrialRoute}
            mapType={mapType}
            onViewChange={handleViewChange}
            onBasemapFallback={handleBasemapFallback}
            reliefProps={reliefProps}
            hydrologyProps={hydrologyProps}
            worldclimProps={worldclimProps}
            aoiProps={aoiProps}
            labelsConfig={activeLabelsConfig}
            onLabelsError={handleLabelsLoadError}
          />
        )}

        {/* Retícula visual central opcional para fijar puntos exactos */}
        {isCrosshairActive && (!reliefProps || reliefProps.viewMode === '2d') && (
          <div className="absolute inset-0 pointer-events-none flex items-center justify-center opacity-40 z-10">
            <div className="relative w-8 h-8">
              <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-[1px] bg-red-600"></div>
              <div className="absolute inset-y-0 left-1/2 -translate-x-1/2 w-[1px] bg-red-600"></div>
              <div className="absolute inset-0 border border-red-600 rounded-full"></div>
            </div>
          </div>
        )}

        {/* Leyenda dinámica de capa temática de relieve (cuando hay una capa temática activa) */}
        {reliefProps && reliefProps.layerConfig.activeLayer !== 'none' ? (
          (() => {
            const def = getTerrainLayerDefinition(reliefProps.layerConfig.activeLayer);
            if (!def) return null;
            const minVal =
              reliefProps.layerConfig.domainMin !== null
                ? reliefProps.layerConfig.domainMin
                : def.defaultDomain[0];
            const maxVal =
              reliefProps.layerConfig.domainMax !== null
                ? reliefProps.layerConfig.domainMax
                : def.defaultDomain[1];
            const midVal = (minVal + maxVal) / 2;

            return (
              <div className="absolute bottom-7 right-3 z-10 bg-white/95 backdrop-blur-xs text-slate-800 px-3 py-2 rounded-lg border border-slate-300 shadow-md hidden sm:block max-w-[230px]">
                <div className="text-[10px] font-bold text-slate-800 flex items-center justify-between gap-2 mb-1">
                  <span className="truncate">{def.shortLabel}</span>
                  {def.unit && <span className="font-mono text-slate-500">{def.unit}</span>}
                </div>
                {reliefProps.layerConfig.activeLayer === 'contours' ? (
                  <div className="space-y-1 text-[10px] text-slate-600">
                    <div className="flex items-center gap-2">
                      <span className="inline-block w-6 h-[2px] bg-[#5c3418]" />
                      <span>
                        Maestra (cada {reliefProps.layerConfig.contourIntervalM * reliefProps.layerConfig.majorContourMultiple} m)
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="inline-block w-6 h-[1px] bg-[#8b5e34]" />
                      <span>Secundaria (cada {reliefProps.layerConfig.contourIntervalM} m)</span>
                    </div>
                  </div>
                ) : (
                  <>
                    <div
                      className="w-48 h-2.5 rounded-xs border border-slate-400/70"
                      style={{
                        background: buildPaletteCssGradient(reliefProps.layerConfig.paletteId),
                      }}
                    />
                    {reliefProps.layerConfig.classificationMode === 'custom_intervals' &&
                    reliefProps.layerConfig.customBreaks.length >= 2 ? (
                      <div className="flex justify-between text-[9px] font-mono tabular-nums text-slate-600 mt-0.5 gap-1">
                        <span>{reliefProps.layerConfig.customBreaks[0]}</span>
                        <span>
                          {
                            reliefProps.layerConfig.customBreaks[
                              Math.floor(reliefProps.layerConfig.customBreaks.length / 2)
                            ]
                          }
                        </span>
                        <span>
                          {
                            reliefProps.layerConfig.customBreaks[
                              reliefProps.layerConfig.customBreaks.length - 1
                            ]
                          }
                        </span>
                      </div>
                    ) : (
                      <div className="flex justify-between text-[9px] font-mono tabular-nums text-slate-600 mt-0.5">
                        <span>{minVal}</span>
                        <span>{Number(midVal.toFixed(1))}</span>
                        <span>{maxVal}</span>
                      </div>
                    )}
                    {reliefProps.layerConfig.activeLayer === 'aspect' && (
                      <div className="flex justify-between text-[8px] font-mono text-slate-500 mt-0.5">
                        <span>N</span>
                        <span>E</span>
                        <span>S</span>
                        <span>O</span>
                        <span>N</span>
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })()
        ) : (
          /* Leyenda de Rampa Hipsométrica o Simbología Hidrológica */
          !is3DActive && hydrologyProps?.isHydrologyModuleActive ? (
            <div className="absolute bottom-7 right-3 z-10 bg-white/95 backdrop-blur-xs text-slate-800 px-3 py-2 rounded-lg border border-sky-200 shadow-md hidden sm:block max-w-[235px]">
              <div className="text-[10px] font-bold text-sky-900 mb-1">
                Simbología Hidrológica
              </div>
              <div className="space-y-1 text-[10px] text-slate-600">
                <div className="flex items-center gap-2">
                  <span className="inline-block w-4 h-2.5 rounded-xs bg-sky-400/25 border border-dashed border-sky-700" />
                  <span>Cuenca CONAGUA (Con disp.)</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="inline-block w-4 h-2.5 rounded-xs bg-rose-400/25 border border-dashed border-rose-700" />
                  <span>Cuenca CONAGUA (Sin disp.)</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="inline-block w-4 h-2.5 rounded-xs bg-indigo-500/15 border border-dashed border-indigo-700" />
                  <span>Cuencas / Subcuencas (usuario)</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="inline-block w-4 h-[2.5px] bg-blue-700" />
                  <span>Red hídrica (usuario)</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="inline-block w-3 h-3 rounded-full bg-cyan-400/45 border border-cyan-700" />
                  <span>Cuerpos de agua (usuario)</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="inline-block w-4 h-2.5 rounded-xs bg-amber-400/20 border border-dashed border-amber-600" />
                  <span>Celda efectiva GloFAS v4 (~5 km)</span>
                </div>
              </div>
            </div>
          ) : (
            activeBasemap.kind === 'hypsometric' && (
              <div className="absolute bottom-7 right-3 z-10 bg-white/92 backdrop-blur-xs text-slate-800 px-2.5 py-1.5 rounded-lg border border-slate-300 shadow-md hidden sm:block">
                <div className="text-[10px] font-semibold text-slate-700 mb-1">
                  Rampa hipsométrica (m s.n.m.)
                </div>
                <div
                  className="w-44 h-2.5 rounded-xs border border-slate-400/70"
                  style={{ background: HYPSOMETRIC_CSS_GRADIENT }}
                />
                <div className="flex justify-between text-[9px] font-mono text-slate-600 mt-0.5">
                  <span>0</span>
                  <span>1,300</span>
                  <span>2,600</span>
                  <span>4,000+</span>
                </div>
              </div>
            )
          )
        )}

        {/* Banner flotante de coordenadas actuales y mapa base activo */}
        <div className="absolute bottom-4 left-4 z-10 bg-slate-900/90 backdrop-blur-xs text-white px-3 py-1.5 rounded-lg border border-slate-700 text-xs font-mono shadow-lg flex items-center space-x-2 max-w-[calc(100%-2rem)]">
          <MapPin className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span className="whitespace-nowrap">
            {center.lat >= 0 ? '+' : ''}
            {center.lat.toFixed(5)}°, {center.lng >= 0 ? '+' : ''}
            {center.lng.toFixed(5)}°
          </span>
          <span className="text-[10px] text-slate-300 border-l border-slate-700 pl-2 font-sans truncate">
            {activeBasemap.description}
          </span>
        </div>

        {/* Banner flotante de Ruta Terrestre activa */}
        {terrestrialRoute && terrestrialRoute.status === 'success' && (
          <div className="absolute top-4 left-4 z-10 bg-emerald-950/95 backdrop-blur-xs text-white px-3.5 py-2.5 rounded-xl border border-emerald-600/80 text-xs shadow-xl max-w-sm">
            <div className="flex items-center space-x-2 font-bold text-emerald-300">
              <Car className="w-4 h-4 text-emerald-400" />
              <span>Ruta Terrestre: {terrestrialRoute.destinationName}</span>
            </div>
            <div className="mt-1.5 text-[11px] text-emerald-100 flex flex-wrap items-center gap-3 font-mono">
              <span>
                Carretera: <strong>{terrestrialRoute.distanceKm} km</strong>
              </span>
              <span>
                Tiempo: <strong>{terrestrialRoute.durationText}</strong>
              </span>
              <span>
                Sinuosidad: <strong>{terrestrialRoute.sinuosityFactor}x</strong>
              </span>
            </div>
            {terrestrialRoute.summaryRoads && (
              <div className="mt-1 text-[10px] text-emerald-200/80 truncate">
                Vía: {terrestrialRoute.summaryRoads}
              </div>
            )}
          </div>
        )}

        {/* Banner flotante de No ruta si no hay conectividad vial */}
        {terrestrialRoute && terrestrialRoute.status === 'no_route' && (
          <div className="absolute top-4 left-4 z-10 bg-amber-950/95 backdrop-blur-xs text-amber-100 px-3.5 py-2 rounded-xl border border-amber-500/80 text-xs shadow-xl max-w-sm flex items-start space-x-2">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold text-amber-200 block text-[11px]">Sin Conexión Vial Terrestre</span>
              <p className="text-[10px] text-amber-300/90 leading-tight mt-0.5">
                No existe ruta carretera transitable para vehículos hacia {terrestrialRoute.destinationName}.
              </p>
            </div>
          </div>
        )}

        {/* Banner flotante de vector geodésico */}
        {selectedLocality && (!terrestrialRoute || terrestrialRoute.destinationId !== selectedLocality.id) && (
          <div className="absolute top-4 left-4 z-10 bg-indigo-900/90 backdrop-blur-xs text-white px-3 py-2 rounded-lg border border-indigo-700 text-xs shadow-lg max-w-xs">
            <div className="flex items-center space-x-1.5 font-bold text-indigo-200">
              <Navigation className="w-3.5 h-3.5 text-indigo-300" />
              <span>Vector hacia {selectedLocality.name}</span>
            </div>
            <div className="mt-1 text-[11px] text-indigo-100 flex justify-between gap-4 font-mono">
              <span>Dist: {selectedLocality.distanceKm.toFixed(2)} km</span>
              <span>
                Rumbo: {selectedLocality.bearingDeg.toFixed(1)}° ({selectedLocality.bearingQuadrant})
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
