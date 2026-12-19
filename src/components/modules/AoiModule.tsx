import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Circle,
  Compass,
  Crosshair,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileUp,
  Globe2,
  Info,
  Landmark,
  Layers,
  Loader2,
  MapPin,
  Maximize2,
  Mountain,
  Pentagon,
  Search,
  Square,
  Trash2,
  Undo2,
  Droplets,
  CloudSun,
  ExternalLink,
} from 'lucide-react';
import type { Coordinates, SearchMatchOption } from '../../types';
import {
  AOI_COLOR_PRESETS,
  SITE_BUFFER_PRESETS_KM,
  type AoiDelimiterTab,
  type AoiTerritorialCategory,
  type AoiTerritorialSearchItem,
} from '../../types/aoi';
import type { UseAoiStateReturn } from '../../hooks/useAoiState';
import { ModuleControls } from '../ModuleControls';
import { searchLocations } from '../../utils/geocodingSearch';
import { getFullDMS, toUTM } from '../../utils/geo';
import {
  fetchConanpAnpCatalog,
  fetchInegiMunicipalitiesByState,
  fetchInegiStates,
  filterTerritorialItems,
  loadConaguaCatalogForAoi,
  searchOsmTerritorialPolygons,
  type InegiStateEntry,
} from '../../utils/aoi/aoiTerritorialCatalog';

interface AoiModuleProps {
  aoiState: UseAoiStateReturn;
  currentCoordinates: Coordinates;
  onMovePointToCentroid: (coords: Coordinates) => void;
  onLaunchReliefAnalysis: () => void;
  onLaunchWorldClimZonal: () => void;
  onLaunchHydrologyView: () => void;
  onOpenTerritorialAtCentroid: () => void;
  onOpenClimateAtCentroid: () => void;
}

const TAB_ITEMS: ReadonlyArray<{ id: AoiDelimiterTab; label: string }> = [
  { id: 'site', label: 'Sitio' },
  { id: 'draw', label: 'Dibujar' },
  { id: 'import', label: 'Importar' },
  { id: 'territorial', label: 'Unidades' },
];

const TERRITORIAL_CATEGORIES: ReadonlyArray<{
  id: AoiTerritorialCategory;
  label: string;
  agency: string;
}> = [
  { id: 'municipio', label: 'Municipios', agency: 'INEGI' },
  { id: 'anp', label: 'ANP', agency: 'CONANP' },
  { id: 'cuenca', label: 'Cuencas', agency: 'CONAGUA' },
  { id: 'subcuenca', label: 'Subcuencas', agency: 'DOF / SHP' },
];

export const AoiModule: React.FC<AoiModuleProps> = ({
  aoiState,
  currentCoordinates,
  onMovePointToCentroid,
  onLaunchReliefAnalysis,
  onLaunchWorldClimZonal,
  onLaunchHydrologyView,
  onOpenTerritorialAtCentroid,
  onOpenClimateAtCentroid,
}) => {
  const {
    aoi,
    activeTab,
    setActiveTab,
    style,
    updateStyle,
    drawDraft,
    isPickingSiteOnMap,
    setIsPickingSiteOnMap,
    siteDraftCenter,
    setSiteDraftCenter,
    siteDraftLabel,
    setSiteDraftLabel,
    importResult,
    selectedImportIds,
    setSelectedImportIds,
    isWorking,
    error,
    setError,
    applySiteBuffer,
    startDrawMode,
    cancelDraw,
    undoDrawVertex,
    finishDraw,
    importVectorFile,
    applyImportedSelection,
    applyTerritorialItem,
    zoomToAoi,
    clearAoi,
    downloadGeoJson,
    downloadKml,
    downloadCsv,
  } = aoiState;

  // --- Estado local de Pestaña A: Sitio ---
  const [siteSearchQuery, setSiteSearchQuery] = useState('');
  const [siteSearchResults, setSiteSearchResults] = useState<SearchMatchOption[]>([]);
  const [isSearchingSite, setIsSearchingSite] = useState(false);
  const [latInput, setLatInput] = useState(() => currentCoordinates.lat.toFixed(5));
  const [lngInput, setLngInput] = useState(() => currentCoordinates.lng.toFixed(5));
  const [bufferRadiusKm, setBufferRadiusKm] = useState<number>(10);
  const [customRadiusText, setCustomRadiusText] = useState<string>('10');

  useEffect(() => {
    if (siteDraftCenter) {
      setLatInput(siteDraftCenter.lat.toFixed(5));
      setLngInput(siteDraftCenter.lng.toFixed(5));
    }
  }, [siteDraftCenter]);

  const handleSiteSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = siteSearchQuery.trim();
    if (!q) return;
    setIsSearchingSite(true);
    setError(null);
    try {
      const results = await searchLocations(q);
      setSiteSearchResults(results);
      if (results.length === 0) {
        setError('No se encontraron localidades coincidentes. Pruebe con otro nombre o estado.');
      }
    } catch {
      setError('No se pudo completar la búsqueda de localidades en este momento.');
    } finally {
      setIsSearchingSite(false);
    }
  };

  const handleApplySiteBufferClick = () => {
    const lat = Number(latInput.replace(',', '.'));
    const lng = Number(lngInput.replace(',', '.'));
    const radius = Number(customRadiusText.replace(',', '.'));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      setError('Ingrese coordenadas WGS84 numéricas válidas (latitud y longitud).');
      return;
    }
    if (!Number.isFinite(radius) || radius < 0.1 || radius > 500) {
      setError('Ingrese una distancia de buffer válida entre 0.1 y 500 km.');
      return;
    }
    setBufferRadiusKm(radius);
    applySiteBuffer({ lat, lng }, radius, siteDraftLabel || undefined);
  };

  // --- Estado local de Pestaña C: Importar ---
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void importVectorFile(file);
    }
    e.target.value = '';
  };

  const toggleImportFeature = (id: string) => {
    setSelectedImportIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  // --- Estado local de Pestaña D: Unidades territoriales ---
  const [terrCategory, setTerrCategory] = useState<AoiTerritorialCategory>('municipio');
  const [states, setStates] = useState<InegiStateEntry[]>([]);
  const [selectedStateCode, setSelectedStateCode] = useState<string>('30'); // Veracruz por defecto
  const [anpStateFilter, setAnpStateFilter] = useState<string>('');
  const [conaguaRhaFilter, setConaguaRhaFilter] = useState<string>('');
  const [terrSearchQuery, setTerrSearchQuery] = useState<string>('');
  const [terrItems, setTerrItems] = useState<AoiTerritorialSearchItem[]>([]);
  const [osmFallbackItems, setOsmFallbackItems] = useState<AoiTerritorialSearchItem[]>([]);
  const [isLoadingCatalog, setIsLoadingCatalog] = useState(false);
  const [isSearchingOsm, setIsSearchingOsm] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  // Cargar catálogo oficial de estados INEGI una vez cuando se entra a Unidades
  useEffect(() => {
    if (activeTab !== 'territorial') return;
    if (states.length > 0) return;
    const ctrl = new AbortController();
    fetchInegiStates(ctrl.signal)
      .then((list) => setStates(list))
      .catch(() => {
        // El error se gestiona en la carga de municipios si falla
      });
    return () => ctrl.abort();
  }, [activeTab, states.length]);

  // Cargar catálogo oficial según categoría seleccionada
  useEffect(() => {
    if (activeTab !== 'territorial') return;
    const ctrl = new AbortController();
    setIsLoadingCatalog(true);
    setCatalogError(null);
    setOsmFallbackItems([]);

    const run = async () => {
      try {
        if (terrCategory === 'municipio') {
          let stateList = states;
          if (stateList.length === 0) {
            stateList = await fetchInegiStates(ctrl.signal);
            setStates(stateList);
          }
          const stObj = stateList.find((s) => s.cveAgee === selectedStateCode) ?? stateList[0];
          if (!stObj) throw new Error('No se encontró la entidad federativa seleccionada.');
          const list = await fetchInegiMunicipalitiesByState(stObj.cveAgee, stObj.name, ctrl.signal);
          setTerrItems(list);
        } else if (terrCategory === 'anp') {
          const list = await fetchConanpAnpCatalog(ctrl.signal);
          setTerrItems(list);
        } else if (terrCategory === 'cuenca') {
          const { cuencas } = await loadConaguaCatalogForAoi();
          setTerrItems(cuencas);
        } else {
          const { subcuencas } = await loadConaguaCatalogForAoi();
          setTerrItems(subcuencas);
        }
      } catch (err) {
        if (ctrl.signal.aborted) return;
        setTerrItems([]);
        setCatalogError(
          err instanceof Error
            ? err.message
            : 'No fue posible consultar el servicio cartográfico oficial en este momento.'
        );
      } finally {
        if (!ctrl.signal.aborted) setIsLoadingCatalog(false);
      }
    };

    void run();
    return () => ctrl.abort();
  }, [activeTab, terrCategory, selectedStateCode, states]);

  const availableAnpStates = useMemo(() => {
    if (terrCategory !== 'anp') return [];
    const set = new Set<string>();
    for (const item of terrItems) {
      if (!item.stateName) continue;
      item.stateName
        .split(/[,;/]/)
        .map((s) => s.trim())
        .filter((s) => s.length > 2)
        .forEach((s) => set.add(s));
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }, [terrCategory, terrItems]);

  const availableConaguaRhas = useMemo(() => {
    if (terrCategory !== 'cuenca' && terrCategory !== 'subcuenca') return [];
    const set = new Set<string>();
    for (const item of terrItems) {
      if (item.stateName) set.add(item.stateName);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }, [terrCategory, terrItems]);

  const filteredTerrItems = useMemo(() => {
    const stateFilter =
      terrCategory === 'anp'
        ? anpStateFilter
        : terrCategory === 'cuenca' || terrCategory === 'subcuenca'
          ? conaguaRhaFilter
          : '';
    return filterTerritorialItems(terrItems, terrSearchQuery, stateFilter).slice(0, 80);
  }, [anpStateFilter, conaguaRhaFilter, terrCategory, terrItems, terrSearchQuery]);

  const handleOsmFallbackSearch = async () => {
    const q = terrSearchQuery.trim();
    if (q.length < 2) {
      setCatalogError('Escriba al menos 2 caracteres del nombre para buscar en OpenStreetMap.');
      return;
    }
    setIsSearchingOsm(true);
    setCatalogError(null);
    try {
      const stateName =
        terrCategory === 'municipio'
          ? states.find((s) => s.cveAgee === selectedStateCode)?.name
          : terrCategory === 'anp'
            ? anpStateFilter || undefined
            : undefined;
      const items = await searchOsmTerritorialPolygons(q, terrCategory, stateName);
      setOsmFallbackItems(items);
      if (items.length === 0) {
        setCatalogError(
          'OpenStreetMap no devolvió geometrías poligonales válidas para esa búsqueda (GeoATLAS nunca sustituye límites con cajas aproximadas).'
        );
      }
    } catch (err) {
      setCatalogError(
        err instanceof Error ? err.message : 'Error al consultar el respaldo de OpenStreetMap.'
      );
    } finally {
      setIsSearchingOsm(false);
    }
  };

  // Métricas derivadas del centroide para la ficha del panel derecho
  const centroidDms = useMemo(
    () => (aoi ? getFullDMS(aoi.centroid.lat, aoi.centroid.lng) : null),
    [aoi]
  );
  const centroidUtm = useMemo(
    () => (aoi ? toUTM(aoi.centroid.lat, aoi.centroid.lng) : null),
    [aoi]
  );

  return (
    <>
      {/* ==================== PANEL LATERAL IZQUIERDO (CONTROLES AOI) ==================== */}
      <ModuleControls>
        <div className="space-y-3">
          {/* Encabezado del módulo */}
          <div className="bg-white rounded-lg border border-slate-200 p-3 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                  Área de estudio (AOI)
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                  Delimitación centralizada compartida entre todos los módulos de GeoATLAS.
                </p>
              </div>
              {isWorking && <Loader2 className="w-4 h-4 animate-spin text-emerald-600 shrink-0" />}
            </div>

            {/* Selector de 4 pestañas */}
            <div
              className="grid grid-cols-4 gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200/80"
              role="tablist"
              aria-label="Métodos de delimitación del área de estudio"
            >
              {TAB_ITEMS.map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    id={`aoi-tab-${tab.id}`}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => {
                      setActiveTab(tab.id);
                      setError(null);
                    }}
                    className={`px-1.5 py-1.5 rounded-md text-[11px] font-semibold transition text-center ${
                      isActive
                        ? 'bg-white text-emerald-800 shadow-xs border border-emerald-200/80'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {error && (
              <div
                role="alert"
                className="text-[11px] text-rose-800 bg-rose-50 border border-rose-200 rounded-md p-2 flex items-start gap-1.5 leading-snug"
              >
                <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}
          </div>

          {/* ---------------- PESTAÑA A: SITIO ---------------- */}
          {activeTab === 'site' && (
            <div className="bg-white rounded-lg border border-slate-200 p-3 space-y-3">
              <div>
                <label
                  htmlFor="aoi-site-search-input"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Buscar localidad geográfica
                </label>
                <form onSubmit={handleSiteSearch} className="flex gap-1.5">
                  <input
                    id="aoi-site-search-input"
                    type="text"
                    value={siteSearchQuery}
                    onChange={(e) => setSiteSearchQuery(e.target.value)}
                    placeholder="Ej. Xalapa, Pico de Orizaba, Coatepec..."
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500"
                  />
                  <button
                    type="submit"
                    disabled={isSearchingSite}
                    className="px-2.5 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1 disabled:opacity-60"
                  >
                    {isSearchingSite ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Search className="w-3.5 h-3.5" />
                    )}
                  </button>
                </form>

                {siteSearchResults.length > 0 && (
                  <div className="mt-1.5 max-h-36 overflow-y-auto border border-slate-200 rounded-md divide-y divide-slate-100 bg-slate-50/70">
                    {siteSearchResults.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setSiteDraftCenter(item.coordinates);
                          setSiteDraftLabel(item.name);
                          setLatInput(item.coordinates.lat.toFixed(5));
                          setLngInput(item.coordinates.lng.toFixed(5));
                          setSiteSearchResults([]);
                          onMovePointToCentroid(item.coordinates);
                        }}
                        className="w-full text-left px-2.5 py-1.5 hover:bg-emerald-50 transition text-[11px]"
                      >
                        <div className="font-semibold text-slate-800 truncate">{item.name}</div>
                        <div className="text-[10px] text-slate-500 truncate">
                          {item.formattedAddress}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="border-t border-slate-100 pt-2.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-700">
                    Coordenadas del sitio (WGS84)
                  </span>
                  <button
                    id="aoi-pick-site-map-btn"
                    type="button"
                    onClick={() => {
                      cancelDraw();
                      setIsPickingSiteOnMap(!isPickingSiteOnMap);
                    }}
                    className={`px-2 py-1 rounded text-[10px] font-semibold flex items-center gap-1 border transition ${
                      isPickingSiteOnMap
                        ? 'bg-emerald-600 text-white border-emerald-700'
                        : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    <Crosshair className="w-3 h-3" />
                    <span>{isPickingSiteOnMap ? 'Haz clic en el mapa...' : 'Elegir en mapa'}</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="aoi-lat-input" className="block text-[10px] text-slate-500 mb-0.5">
                      Latitud (° N/S)
                    </label>
                    <input
                      id="aoi-lat-input"
                      type="text"
                      value={latInput}
                      onChange={(e) => setLatInput(e.target.value)}
                      className="w-full px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label htmlFor="aoi-lng-input" className="block text-[10px] text-slate-500 mb-0.5">
                      Longitud (° E/O)
                    </label>
                    <input
                      id="aoi-lng-input"
                      type="text"
                      value={lngInput}
                      onChange={(e) => setLngInput(e.target.value)}
                      className="w-full px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded-md"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setLatInput(currentCoordinates.lat.toFixed(5));
                    setLngInput(currentCoordinates.lng.toFixed(5));
                    setSiteDraftCenter(currentCoordinates);
                    setSiteDraftLabel('');
                  }}
                  className="text-[10px] text-emerald-700 hover:text-emerald-900 font-medium underline underline-offset-2"
                >
                  Usar marcador actual del mapa ({currentCoordinates.lat.toFixed(4)}°,{' '}
                  {currentCoordinates.lng.toFixed(4)}°)
                </button>
              </div>

              <div className="border-t border-slate-100 pt-2.5 space-y-2">
                <span className="block text-[11px] font-semibold text-slate-700">
                  Buffer circular geodésico (WGS84)
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {SITE_BUFFER_PRESETS_KM.map((km) => (
                    <button
                      key={km}
                      id={`aoi-buffer-preset-${km}km`}
                      type="button"
                      onClick={() => {
                        setBufferRadiusKm(km);
                        setCustomRadiusText(String(km));
                      }}
                      className={`py-1.5 rounded-md text-xs font-mono font-semibold border transition ${
                        bufferRadiusKm === km && Number(customRadiusText) === km
                          ? 'bg-emerald-600 text-white border-emerald-700'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {km} km
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <label htmlFor="aoi-custom-radius" className="text-[11px] text-slate-600 shrink-0">
                    Distancia personalizada (km):
                  </label>
                  <input
                    id="aoi-custom-radius"
                    type="number"
                    min={0.1}
                    max={500}
                    step={0.5}
                    value={customRadiusText}
                    onChange={(e) => {
                      setCustomRadiusText(e.target.value);
                      const v = Number(e.target.value);
                      if (Number.isFinite(v)) setBufferRadiusKm(v);
                    }}
                    className="w-24 px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded-md"
                  />
                </div>

                <button
                  id="aoi-generate-buffer-btn"
                  type="button"
                  onClick={handleApplySiteBufferClick}
                  className="w-full py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition shadow-xs"
                >
                  <Circle className="w-3.5 h-3.5" />
                  <span>Generar área de estudio ({customRadiusText || bufferRadiusKm} km)</span>
                </button>
              </div>
            </div>
          )}

          {/* ---------------- PESTAÑA B: DIBUJAR ---------------- */}
          {activeTab === 'draw' && (
            <div className="bg-white rounded-lg border border-slate-200 p-3 space-y-2.5">
              <p className="text-[11px] text-slate-600 leading-snug">
                Seleccione una herramienta geométrica y trace directamente sobre el mapa central.
              </p>

              <div className="grid grid-cols-1 gap-1.5">
                <button
                  id="aoi-draw-circle-btn"
                  type="button"
                  onClick={() => startDrawMode('circle')}
                  className={`w-full px-3 py-2 rounded-lg border text-xs font-semibold flex items-center gap-2 transition ${
                    drawDraft.mode === 'circle'
                      ? 'bg-emerald-600 text-white border-emerald-700'
                      : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <Circle className="w-4 h-4 shrink-0" />
                  <span>Dibujar círculo geodésico</span>
                </button>

                <button
                  id="aoi-draw-rect-btn"
                  type="button"
                  onClick={() => startDrawMode('rectangle')}
                  className={`w-full px-3 py-2 rounded-lg border text-xs font-semibold flex items-center gap-2 transition ${
                    drawDraft.mode === 'rectangle'
                      ? 'bg-emerald-600 text-white border-emerald-700'
                      : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <Square className="w-4 h-4 shrink-0" />
                  <span>Dibujar rectángulo</span>
                </button>

                <button
                  id="aoi-draw-polygon-btn"
                  type="button"
                  onClick={() => startDrawMode('polygon')}
                  className={`w-full px-3 py-2 rounded-lg border text-xs font-semibold flex items-center gap-2 transition ${
                    drawDraft.mode === 'polygon'
                      ? 'bg-emerald-600 text-white border-emerald-700'
                      : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <Pentagon className="w-4 h-4 shrink-0" />
                  <span>Dibujar polígono irregular</span>
                </button>

                <button
                  id="aoi-edit-vertices-btn"
                  type="button"
                  disabled={!aoi}
                  onClick={() => startDrawMode('edit_vertices')}
                  className={`w-full px-3 py-2 rounded-lg border text-xs font-semibold flex items-center gap-2 transition disabled:opacity-45 ${
                    drawDraft.mode === 'edit_vertices'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <Edit3 className="w-4 h-4 shrink-0" />
                  <span>Editar / eliminar vértices del AOI</span>
                </button>
              </div>

              {drawDraft.mode !== 'none' && (
                <div className="p-2.5 rounded-md bg-emerald-50 border border-emerald-200 space-y-2 text-[11px] text-emerald-950">
                  <p className="leading-snug">
                    {drawDraft.mode === 'circle'
                      ? drawDraft.vertices.length === 0
                        ? 'Paso 1: Haz clic en el centro del círculo sobre el mapa.'
                        : 'Paso 2: Haz clic en el borde para fijar el radio geodésico.'
                      : drawDraft.mode === 'rectangle'
                        ? drawDraft.vertices.length === 0
                          ? 'Paso 1: Haz clic en la primera esquina del rectángulo.'
                          : 'Paso 2: Haz clic en la esquina opuesta.'
                        : drawDraft.mode === 'polygon'
                          ? `Vértices marcados: ${drawDraft.vertices.length}. Haz clic para añadir más y pulsa «Finalizar» o haz doble clic.`
                          : 'Arrastra cualquier nodo blanco para reposicionarlo. Haz clic derecho sobre un nodo para eliminarlo (mínimo 3 vértices).'}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {drawDraft.mode !== 'edit_vertices' && drawDraft.vertices.length > 0 && (
                      <button
                        type="button"
                        onClick={undoDrawVertex}
                        className="px-2 py-1 rounded bg-white border border-emerald-300 text-emerald-900 font-medium flex items-center gap-1"
                      >
                        <Undo2 className="w-3 h-3" />
                        Deshacer
                      </button>
                    )}
                    {((drawDraft.mode === 'polygon' && drawDraft.vertices.length >= 3) ||
                      drawDraft.mode === 'edit_vertices') && (
                      <button
                        type="button"
                        onClick={finishDraw}
                        className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold flex items-center gap-1"
                      >
                        <Check className="w-3 h-3" />
                        Finalizar
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={cancelDraw}
                      className="px-2 py-1 rounded bg-white border border-slate-300 text-slate-700 font-medium"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ---------------- PESTAÑA C: IMPORTAR ---------------- */}
          {activeTab === 'import' && (
            <div className="bg-white rounded-lg border border-slate-200 p-3 space-y-3">
              <div>
                <p className="text-[11px] text-slate-600 leading-snug mb-2">
                  Cargue polígonos, multipolígonos o geometrías con huecos en formato{' '}
                  <strong className="text-slate-800">GeoJSON, KML, KMZ</strong> o{' '}
                  <strong className="text-slate-800">Shapefile (.zip)</strong>.
                </p>

                <input
                  ref={fileInputRef}
                  id="aoi-file-upload-input"
                  type="file"
                  accept=".geojson,.json,.kml,.kmz,.zip"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <button
                  id="aoi-upload-trigger-btn"
                  type="button"
                  disabled={isWorking}
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full py-3 px-3 rounded-lg border-2 border-dashed border-slate-300 hover:border-emerald-500 hover:bg-emerald-50/40 text-slate-700 text-xs font-semibold flex flex-col items-center justify-center gap-1.5 transition"
                >
                  <FileUp className="w-5 h-5 text-emerald-600" />
                  <span>Seleccionar archivo geográfico</span>
                  <span className="text-[10px] font-normal text-slate-500">
                    .geojson · .json · .kml · .kmz · .zip (SHP + DBF + SHX + PRJ)
                  </span>
                </button>
              </div>

              {importResult && (
                <div className="border-t border-slate-100 pt-2.5 space-y-2">
                  <div className="text-[11px] bg-slate-50 border border-slate-200 rounded-md p-2 space-y-0.5">
                    <div className="font-semibold text-slate-800 truncate">
                      {importResult.fileName}
                    </div>
                    <div className="text-[10px] text-slate-600">
                      {importResult.formatLabel} · SRC: {importResult.originalCrsLabel}
                      {importResult.reprojectedToWgs84 ? ' → reproyectado a WGS84' : ''}
                    </div>
                    <div className="text-[10px] text-emerald-700 font-medium">
                      {importResult.features.length}{' '}
                      {importResult.features.length === 1
                        ? 'entidad poligonal válida'
                        : 'entidades poligonales válidas'}
                    </div>
                  </div>

                  {importResult.warnings.length > 0 && (
                    <div className="text-[10px] text-amber-900 bg-amber-50 border border-amber-200 rounded-md p-2 space-y-1">
                      {importResult.warnings.map((w, idx) => (
                        <p key={idx} className="leading-snug">
                          • {w}
                        </p>
                      ))}
                    </div>
                  )}

                  {importResult.features.length > 1 && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="font-semibold text-slate-700">
                          Entidades ({selectedImportIds.length}/{importResult.features.length})
                        </span>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedImportIds(importResult.features.map((f) => f.id))
                            }
                            className="text-emerald-700 hover:underline font-medium"
                          >
                            Todas
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedImportIds([])}
                            className="text-slate-500 hover:underline font-medium"
                          >
                            Ninguna
                          </button>
                        </div>
                      </div>

                      <div className="max-h-44 overflow-y-auto border border-slate-200 rounded-md divide-y divide-slate-100">
                        {importResult.features.map((feat) => {
                          const checked = selectedImportIds.includes(feat.id);
                          return (
                            <label
                              key={feat.id}
                              className="flex items-start gap-2 px-2 py-1.5 hover:bg-slate-50 cursor-pointer text-[11px]"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleImportFeature(feat.id)}
                                className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="font-medium text-slate-800 truncate">
                                  {feat.name}
                                </div>
                                <div className="text-[10px] font-mono tabular-nums text-slate-500">
                                  {feat.areaKm2.toLocaleString('es-MX', {
                                    maximumFractionDigits: 2,
                                  })}{' '}
                                  km² · {feat.geometryType}
                                  {feat.holeCount > 0 ? ` · ${feat.holeCount} huecos` : ''}
                                </div>
                              </div>
                            </label>
                          );
                        })}
                      </div>

                      <button
                        id="aoi-apply-import-selection-btn"
                        type="button"
                        disabled={selectedImportIds.length === 0}
                        onClick={() => applyImportedSelection(selectedImportIds)}
                        className="w-full py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold transition"
                      >
                        Aplicar selección ({selectedImportIds.length}) como AOI
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ---------------- PESTAÑA D: UNIDADES TERRITORIALES ---------------- */}
          {activeTab === 'territorial' && (
            <div className="bg-white rounded-lg border border-slate-200 p-3 space-y-2.5">
              {/* Selector de 4 categorías */}
              <div className="grid grid-cols-2 gap-1.5">
                {TERRITORIAL_CATEGORIES.map((cat) => {
                  const isActive = terrCategory === cat.id;
                  return (
                    <button
                      key={cat.id}
                      id={`aoi-terr-cat-${cat.id}`}
                      type="button"
                      onClick={() => {
                        setTerrCategory(cat.id);
                        setTerrSearchQuery('');
                        setOsmFallbackItems([]);
                        setCatalogError(null);
                      }}
                      className={`px-2 py-1.5 rounded-md border text-left transition ${
                        isActive
                          ? 'bg-emerald-50 border-emerald-400 text-emerald-950'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <div className="text-[11px] font-semibold leading-tight">{cat.label}</div>
                      <div className="text-[9px] font-mono text-slate-500">{cat.agency}</div>
                    </button>
                  );
                })}
              </div>

              {/* Aviso científico transparente para Subcuencas */}
              {terrCategory === 'subcuenca' && (
                <div className="text-[10px] text-sky-950 bg-sky-50 border border-sky-200 rounded-md p-2 space-y-1.5 leading-snug">
                  <p>
                    <strong>Nota técnica:</strong> INEGI SIATL 1:50,000 no dispone de un servicio
                    nacional abierto con CORS para aplicaciones estáticas. Aquí se muestran las{' '}
                    <strong>subunidades oficiales de cuenca CONAGUA (DOF 2020)</strong>.
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('import')}
                    className="text-sky-800 hover:text-sky-950 font-semibold underline underline-offset-2"
                  >
                    Importar subcuenca SIATL o HydroBASINS (SHP / GeoJSON / KML) →
                  </button>
                </div>
              )}

              {/* Filtro por entidad federativa / RHA según categoría */}
              {terrCategory === 'municipio' && (
                <div>
                  <label
                    htmlFor="aoi-inegi-state-select"
                    className="block text-[10px] font-semibold text-slate-600 mb-0.5"
                  >
                    Estado de la República Mexicana (INEGI)
                  </label>
                  <select
                    id="aoi-inegi-state-select"
                    value={selectedStateCode}
                    onChange={(e) => setSelectedStateCode(e.target.value)}
                    className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                  >
                    {states.length === 0 ? (
                      <option value="30">Cargando entidades INEGI...</option>
                    ) : (
                      states.map((st) => (
                        <option key={st.cveAgee} value={st.cveAgee}>
                          {st.name}
                        </option>
                      ))
                    )}
                  </select>
                </div>
              )}

              {terrCategory === 'anp' && availableAnpStates.length > 0 && (
                <div>
                  <label
                    htmlFor="aoi-anp-state-select"
                    className="block text-[10px] font-semibold text-slate-600 mb-0.5"
                  >
                    Filtrar por entidad federativa (CONANP)
                  </label>
                  <select
                    id="aoi-anp-state-select"
                    value={anpStateFilter}
                    onChange={(e) => setAnpStateFilter(e.target.value)}
                    className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                  >
                    <option value="">Todas las entidades (232 ANP federales)</option>
                    {availableAnpStates.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {(terrCategory === 'cuenca' || terrCategory === 'subcuenca') &&
                availableConaguaRhas.length > 0 && (
                  <div>
                    <label
                      htmlFor="aoi-conagua-rha-select"
                      className="block text-[10px] font-semibold text-slate-600 mb-0.5"
                    >
                      Filtrar por Región Hidrológico-Administrativa (CONAGUA)
                    </label>
                    <select
                      id="aoi-conagua-rha-select"
                      value={conaguaRhaFilter}
                      onChange={(e) => setConaguaRhaFilter(e.target.value)}
                      className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                    >
                      <option value="">Todas las regiones hidrológicas</option>
                      {availableConaguaRhas.map((rha) => (
                        <option key={rha} value={rha}>
                          {rha}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

              {/* Buscador por nombre */}
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="aoi-terr-search-input"
                  type="text"
                  value={terrSearchQuery}
                  onChange={(e) => setTerrSearchQuery(e.target.value)}
                  placeholder={
                    terrCategory === 'municipio'
                      ? 'Buscar municipio por nombre o CVEGEO...'
                      : terrCategory === 'anp'
                        ? 'Buscar ANP (ej. Pico de Orizaba, Sian Ka’an...)'
                        : terrCategory === 'cuenca'
                          ? 'Buscar cuenca CONAGUA (ej. Río Actopan, Jamapa...)'
                          : 'Buscar subunidad hidrológica DOF...'
                  }
                  className="w-full pl-8 pr-2.5 py-1.5 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                />
              </div>

              {catalogError && (
                <div className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-md p-2 leading-snug">
                  {catalogError}
                </div>
              )}

              {/* Listado de resultados oficiales */}
              <div className="max-h-56 overflow-y-auto border border-slate-200 rounded-md divide-y divide-slate-100 bg-white">
                {isLoadingCatalog ? (
                  <div className="p-4 text-center text-[11px] text-slate-500 flex items-center justify-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
                    <span>Consultando cartografía oficial...</span>
                  </div>
                ) : filteredTerrItems.length === 0 ? (
                  <div className="p-3 text-center text-[11px] text-slate-500">
                    Sin coincidencias en el catálogo oficial actual.
                  </div>
                ) : (
                  filteredTerrItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      disabled={isWorking}
                      onClick={() => void applyTerritorialItem(item)}
                      className="w-full text-left px-2.5 py-2 hover:bg-emerald-50 transition flex items-start justify-between gap-2 disabled:opacity-50"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-800 truncate">
                          {item.name}
                        </div>
                        <div className="text-[10px] text-slate-500 truncate">{item.subtitle}</div>
                      </div>
                      <span className="shrink-0 text-[9px] font-mono px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                        Oficial
                      </span>
                    </button>
                  ))
                )}
              </div>

              {/* Respaldo explícito OpenStreetMap (solo para Municipios y ANP, únicamente polígonos reales) */}
              {(terrCategory === 'municipio' || terrCategory === 'anp') && (
                <div className="pt-1 border-t border-slate-100 space-y-1.5">
                  <button
                    type="button"
                    disabled={isSearchingOsm || terrSearchQuery.trim().length < 2}
                    onClick={() => void handleOsmFallbackSearch()}
                    className="w-full py-1.5 px-2.5 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-50 text-[11px] text-slate-700 font-medium flex items-center justify-center gap-1.5 transition"
                  >
                    {isSearchingOsm ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Globe2 className="w-3 h-3 text-slate-500" />
                    )}
                    <span>Buscar alternativa poligonal en OpenStreetMap</span>
                  </button>

                  {osmFallbackItems.length > 0 && (
                    <div className="max-h-36 overflow-y-auto border border-amber-200 rounded-md divide-y divide-amber-100 bg-amber-50/40">
                      {osmFallbackItems.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          disabled={isWorking}
                          onClick={() => void applyTerritorialItem(item)}
                          className="w-full text-left px-2.5 py-1.5 hover:bg-amber-100/60 transition flex items-start justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="text-[11px] font-semibold text-slate-800 truncate">
                              {item.name}
                            </div>
                            <div className="text-[10px] text-slate-600 truncate">
                              {item.subtitle}
                            </div>
                          </div>
                          <span className="shrink-0 text-[9px] font-mono px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300">
                            OSM
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ---------------- CONTROLES VISUALES DEL AOI ACTIVO ---------------- */}
          {aoi && (
            <div className="bg-white rounded-lg border border-slate-200 p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-800 uppercase tracking-wide">
                  Visualización en mapa
                </span>
                <div className="flex items-center gap-1">
                  <button
                    id="aoi-toggle-visibility-btn"
                    type="button"
                    onClick={() => updateStyle({ visible: !style.visible })}
                    title={style.visible ? 'Ocultar AOI en el mapa' : 'Mostrar AOI en el mapa'}
                    className={`p-1.5 rounded border text-xs transition ${
                      style.visible
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                        : 'bg-slate-50 text-slate-500 border-slate-200'
                    }`}
                  >
                    {style.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    id="aoi-zoom-extent-btn"
                    type="button"
                    onClick={zoomToAoi}
                    title="Ajustar mapa a la extensión del AOI"
                    className="p-1.5 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 transition"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    id="aoi-clear-btn"
                    type="button"
                    onClick={clearAoi}
                    title="Eliminar área de estudio activa"
                    className="p-1.5 rounded border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 transition"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Color de contorno y relleno */}
              <div>
                <span className="block text-[10px] text-slate-500 mb-1">Color de contorno</span>
                <div className="flex items-center gap-1.5">
                  {AOI_COLOR_PRESETS.map((preset) => (
                    <button
                      key={preset.hex}
                      type="button"
                      title={preset.label}
                      aria-label={`Color ${preset.label}`}
                      onClick={() => updateStyle({ strokeColor: preset.hex })}
                      className={`w-6 h-6 rounded-md border-2 transition ${
                        style.strokeColor === preset.hex
                          ? 'border-slate-900 scale-110'
                          : 'border-white shadow-xs'
                      }`}
                      style={{ backgroundColor: preset.hex }}
                    />
                  ))}
                </div>
              </div>

              {/* Opacidad del relleno */}
              <div>
                <div className="flex items-center justify-between text-[10px] text-slate-600 mb-0.5">
                  <span>Opacidad de relleno</span>
                  <span className="font-mono tabular-nums font-semibold">
                    {Math.round(style.fillOpacity * 100)}%
                  </span>
                </div>
                <input
                  id="aoi-opacity-slider"
                  type="range"
                  min={0.05}
                  max={0.75}
                  step={0.05}
                  value={style.fillOpacity}
                  onChange={(e) => updateStyle({ fillOpacity: Number(e.target.value) })}
                  className="w-full accent-emerald-600"
                />
              </div>
            </div>
          )}
        </div>
      </ModuleControls>

      {/* ==================== PANEL LATERAL DERECHO (RESULTADOS Y FICHA AOI) ==================== */}
      <div className="space-y-3">
        {!aoi ? (
          <div className="bg-white rounded-xl border border-slate-200 p-5 text-center space-y-3">
            <div className="w-11 h-11 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center mx-auto">
              <Landmark className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-slate-900">
                Sin área de estudio activa
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed max-w-sm mx-auto">
                Delimite un área de estudio desde el panel izquierdo mediante un buffer geodésico,
                dibujo interactivo sobre el mapa, archivo vectorial (GeoJSON, KML, KMZ, Shapefile
                ZIP) o unidad territorial oficial (INEGI, CONANP, CONAGUA).
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1 text-left text-[11px] text-slate-600">
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200/80">
                <div className="font-semibold text-slate-800">Geometría compartida</div>
                <p className="text-[10px] mt-0.5">
                  El AOI permanece activo al cambiar de módulo y se incluye en mapas e informes.
                </p>
              </div>
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200/80">
                <div className="font-semibold text-slate-800">Geodesia WGS84 real</div>
                <p className="text-[10px] mt-0.5">
                  Superficie y perímetro calculados sobre el elipsoide WGS84, nunca en grados².
                </p>
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* Ficha técnica principal del AOI */}
            <section
              id="aoi-results-card"
              className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs"
            >
              <div className="px-4 py-3 bg-slate-900 text-white flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[10px] uppercase tracking-wider text-emerald-400 font-semibold">
                    Área de estudio activa (AOI)
                  </div>
                  <h3 className="text-sm font-bold leading-snug mt-0.5 break-words">{aoi.name}</h3>
                </div>
                <span
                  className="w-3.5 h-3.5 rounded-xs border border-white/60 shrink-0 mt-1"
                  style={{ backgroundColor: style.strokeColor }}
                  title="Color del contorno activo"
                />
              </div>

              {/* KPIs Geodésicos principales */}
              <div className="grid grid-cols-3 divide-x divide-slate-200 border-b border-slate-200 bg-slate-50/70">
                <div className="p-3">
                  <div className="text-[10px] text-slate-500 font-medium">Superficie (km²)</div>
                  <div
                    id="aoi-metric-area-km2"
                    className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5"
                  >
                    {aoi.areaKm2.toLocaleString('es-MX', {
                      minimumFractionDigits: aoi.areaKm2 < 10 ? 3 : 2,
                      maximumFractionDigits: aoi.areaKm2 < 10 ? 3 : 2,
                    })}
                  </div>
                </div>
                <div className="p-3">
                  <div className="text-[10px] text-slate-500 font-medium">Superficie (ha)</div>
                  <div
                    id="aoi-metric-area-ha"
                    className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5"
                  >
                    {aoi.areaHa.toLocaleString('es-MX', {
                      minimumFractionDigits: 1,
                      maximumFractionDigits: 1,
                    })}
                  </div>
                </div>
                <div className="p-3">
                  <div className="text-[10px] text-slate-500 font-medium">Perímetro (km)</div>
                  <div
                    id="aoi-metric-perimeter-km"
                    className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5"
                  >
                    {aoi.perimeterKm.toLocaleString('es-MX', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </div>
                </div>
              </div>

              {/* Tabla de metadatos completos */}
              <div className="p-4 space-y-2.5 text-xs">
                <div className="grid grid-cols-1 gap-2">
                  <div className="flex flex-col border-b border-slate-100 pb-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                      Método de delimitación
                    </span>
                    <span className="text-slate-800 font-medium mt-0.5">{aoi.methodLabel}</span>
                  </div>

                  <div className="flex flex-col border-b border-slate-100 pb-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                      Fuente cartográfica
                    </span>
                    <span className="text-slate-800 font-medium mt-0.5">{aoi.sourceName}</span>
                    {aoi.sourceVersionOrDate && (
                      <span className="text-[11px] text-slate-500 mt-0.5">
                        Fecha / versión: {aoi.sourceVersionOrDate}
                      </span>
                    )}
                    {aoi.sourceUrl && (
                      <a
                        href={aoi.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[10px] text-emerald-700 hover:underline mt-0.5 break-all"
                      >
                        <ExternalLink className="w-3 h-3 shrink-0" />
                        <span>Referencia del servicio</span>
                      </a>
                    )}
                    {aoi.sourceNotes && (
                      <p className="text-[10px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1 mt-1">
                        {aoi.sourceNotes}
                      </p>
                    )}
                  </div>

                  {/* Centroide */}
                  <div className="flex flex-col border-b border-slate-100 pb-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                        Coordenadas del centroide (WGS84)
                      </span>
                      <button
                        type="button"
                        onClick={() => onMovePointToCentroid(aoi.centroid)}
                        className="text-[10px] font-semibold text-emerald-700 hover:text-emerald-900 flex items-center gap-1"
                      >
                        <MapPin className="w-3 h-3" />
                        <span>Fijar marcador aquí</span>
                      </button>
                    </div>
                    <span className="font-mono tabular-nums text-slate-900 font-semibold mt-0.5">
                      {aoi.centroid.lat.toFixed(6)}°, {aoi.centroid.lng.toFixed(6)}°
                    </span>
                    {centroidDms && (
                      <span className="font-mono text-[10px] text-slate-600 mt-0.5">
                        GMS: {centroidDms}
                      </span>
                    )}
                    {centroidUtm && (
                      <span className="font-mono text-[10px] text-slate-600">
                        UTM: Zona {centroidUtm.zone}
                        {centroidUtm.hemisphere} · E {Math.round(centroidUtm.easting)} m · N{' '}
                        {Math.round(centroidUtm.northing)} m
                      </span>
                    )}
                  </div>

                  {/* Extensión geográfica */}
                  <div className="flex flex-col border-b border-slate-100 pb-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 mb-1">
                      Extensión geográfica (Bounding Box WGS84)
                    </span>
                    <div className="grid grid-cols-2 gap-1.5 font-mono tabular-nums text-[11px] bg-slate-50 p-2 rounded border border-slate-200/70">
                      <div>
                        <span className="text-slate-500">Norte:</span>{' '}
                        <span className="text-slate-900 font-semibold">
                          {aoi.bounds.north.toFixed(5)}°
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500">Sur:</span>{' '}
                        <span className="text-slate-900 font-semibold">
                          {aoi.bounds.south.toFixed(5)}°
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500">Oeste:</span>{' '}
                        <span className="text-slate-900 font-semibold">
                          {aoi.bounds.west.toFixed(5)}°
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500">Este:</span>{' '}
                        <span className="text-slate-900 font-semibold">
                          {aoi.bounds.east.toFixed(5)}°
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Sistema de referencia y topología */}
                  <div className="flex flex-col">
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                      Sistema de referencia y geometría
                    </span>
                    <span className="text-[11px] text-slate-800 mt-0.5">{aoi.crsLabel}</span>
                    {aoi.originalCrsLabel && aoi.originalCrsLabel !== 'EPSG:4326 (WGS84)' && (
                      <span className="text-[10px] text-slate-500">
                        SRC de origen: {aoi.originalCrsLabel}
                      </span>
                    )}
                    <span className="text-[10px] font-mono tabular-nums text-slate-500 mt-0.5">
                      {aoi.polygonCount} {aoi.polygonCount === 1 ? 'polígono' : 'polígonos'} ·{' '}
                      {aoi.holeCount} {aoi.holeCount === 1 ? 'hueco' : 'huecos'} ·{' '}
                      {aoi.vertexCount.toLocaleString('es-MX')} vértices
                    </span>
                  </div>
                </div>
              </div>

              {/* Botones de exportación del AOI */}
              <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                  Exportar área de estudio
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    id="aoi-export-geojson-btn"
                    type="button"
                    onClick={downloadGeoJson}
                    className="py-1.5 px-2 rounded-md bg-white hover:bg-emerald-50 border border-slate-300 hover:border-emerald-400 text-[11px] font-semibold text-slate-800 flex items-center justify-center gap-1 transition"
                  >
                    <Download className="w-3.5 h-3.5 text-emerald-600" />
                    <span>GeoJSON</span>
                  </button>
                  <button
                    id="aoi-export-kml-btn"
                    type="button"
                    onClick={downloadKml}
                    className="py-1.5 px-2 rounded-md bg-white hover:bg-emerald-50 border border-slate-300 hover:border-emerald-400 text-[11px] font-semibold text-slate-800 flex items-center justify-center gap-1 transition"
                  >
                    <Download className="w-3.5 h-3.5 text-emerald-600" />
                    <span>KML</span>
                  </button>
                  <button
                    id="aoi-export-csv-btn"
                    type="button"
                    onClick={downloadCsv}
                    className="py-1.5 px-2 rounded-md bg-white hover:bg-emerald-50 border border-slate-300 hover:border-emerald-400 text-[11px] font-semibold text-slate-800 flex items-center justify-center gap-1 transition"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Ficha CSV</span>
                  </button>
                </div>
              </div>
            </section>

            {/* Integración directa con los módulos temáticos de GeoATLAS */}
            <section className="bg-white rounded-xl border border-slate-200 p-4 space-y-2.5">
              <div className="text-[11px] font-bold text-slate-800 uppercase tracking-wide">
                Analizar este AOI en módulos temáticos
              </div>

              <div className="space-y-1.5">
                <button
                  id="aoi-launch-relief-btn"
                  type="button"
                  onClick={onLaunchReliefAnalysis}
                  className="w-full px-3 py-2 rounded-lg bg-teal-50 hover:bg-teal-100 border border-teal-200 text-teal-950 text-xs font-semibold flex items-center justify-between gap-2 transition"
                >
                  <span className="flex items-center gap-2">
                    <Mountain className="w-4 h-4 text-teal-700 shrink-0" />
                    <span>Relieve y análisis morfométrico superficial</span>
                  </span>
                  <span className="text-[10px] font-mono text-teal-700">Zonal</span>
                </button>

                <button
                  id="aoi-launch-worldclim-btn"
                  type="button"
                  onClick={onLaunchWorldClimZonal}
                  className="w-full px-3 py-2 rounded-lg bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-950 text-xs font-semibold flex items-center justify-between gap-2 transition"
                >
                  <span className="flex items-center gap-2">
                    <Layers className="w-4 h-4 text-indigo-700 shrink-0" />
                    <span>Estadísticas zonales WorldClim 2.1 (19 BIO)</span>
                  </span>
                  <span className="text-[10px] font-mono text-indigo-700">Zonal</span>
                </button>

                <button
                  id="aoi-launch-hydrology-btn"
                  type="button"
                  onClick={onLaunchHydrologyView}
                  className="w-full px-3 py-2 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-950 text-xs font-semibold flex items-center justify-between gap-2 transition"
                >
                  <span className="flex items-center gap-2">
                    <Droplets className="w-4 h-4 text-sky-700 shrink-0" />
                    <span>Hidrología y cuencas (referencia en AOI)</span>
                  </span>
                  <span className="text-[10px] font-mono text-sky-700">Cuencas</span>
                </button>
              </div>

              {/* Aviso científico explícito para módulos puntuales */}
              <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600 space-y-2">
                <div className="flex items-start gap-1.5 leading-snug">
                  <Info className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
                  <span>
                    Los módulos <strong>Territorial</strong> y <strong>Climatología</strong> realizan
                    consultas puntuales (no estadísticas zonales del AOI completo). Puede consultar
                    el centroide del AOI como punto de referencia:
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={onOpenTerritorialAtCentroid}
                    className="px-2 py-1.5 rounded bg-white hover:bg-emerald-50 border border-slate-200 text-[11px] font-medium text-slate-700 flex items-center justify-center gap-1 transition"
                  >
                    <Compass className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Territorial (centroide)</span>
                  </button>
                  <button
                    type="button"
                    onClick={onOpenClimateAtCentroid}
                    className="px-2 py-1.5 rounded bg-white hover:bg-amber-50 border border-slate-200 text-[11px] font-medium text-slate-700 flex items-center justify-center gap-1 transition"
                  >
                    <CloudSun className="w-3.5 h-3.5 text-amber-600" />
                    <span>Climatología (centroide)</span>
                  </button>
                </div>
              </div>
            </section>

            <p className="text-[10px] text-slate-500 text-center px-2">
              Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)
            </p>
          </>
        )}
      </div>
    </>
  );
};
