import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  ExternalLink,
  FileUp,
  Globe,
  Info,
  Layers,
  Link2,
  Loader2,
  SlidersHorizontal,
  ThermometerSun,
  X,
} from 'lucide-react';
import type { ClimateData, Coordinates } from '../../types';
import type {
  AllEt0MethodsResult,
  AridityAnalysis,
  AridityIndexResult,
  Et0Method,
  GlobalAridityLayerKind,
  GlobalAridityV3Sample,
} from '../../types/bioclimate';
import {
  GLOBAL_ARIDITY_V3_PERIOD,
  GLOBAL_ARIDITY_V3_REFERENCE_URL,
  inferGlobalAridityLayerMetadata,
  sampleGlobalAridityGeoTiff,
} from '../../utils/bioclimate/globalAridityGeoTiff';

interface AridityPanelProps {
  climate: ClimateData;
  coordinates: Coordinates;
  aridity: AridityAnalysis;
  et0Methods: AllEt0MethodsResult;
  selectedEt0Method: Et0Method;
  onSelectEt0Method: (method: Et0Method) => void;
  globalAriditySample: GlobalAridityV3Sample | null;
  onUpdateGlobalAriditySample: (sample: GlobalAridityV3Sample | null) => void;
}

const IndexCard: React.FC<{ index: AridityIndexResult }> = ({ index }) => {
  const isValid = index.status === 'valid' && index.value !== null;

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 flex flex-col justify-between space-y-3">
      <div className="space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              {index.symbol} · Índice independiente
            </span>
            <h4 className="text-sm font-bold text-slate-900 mt-0.5">{index.name}</h4>
          </div>
          <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 shrink-0">
            {index.equation}
          </span>
        </div>

        {/* Valor y categoría */}
        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
          {isValid ? (
            <div className="flex items-baseline justify-between gap-2 flex-wrap">
              <div>
                <span className="text-2xl font-mono font-extrabold text-slate-950">
                  {index.id === 'unep' ? index.value?.toFixed(3) : index.value?.toFixed(2)}
                </span>
                <span className="text-[11px] text-slate-500 ml-1.5">{index.units}</span>
              </div>
              <span
                className="text-xs font-bold px-2.5 py-1 rounded-md text-white shadow-xs"
                style={{ backgroundColor: index.colorHex }}
              >
                {index.category}
              </span>
            </div>
          ) : (
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-xl font-mono font-extrabold text-slate-400">N/D</span>
                <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300">
                  {index.status === 'invalid_domain' ? 'Fuera de dominio válido' : 'Sin datos suficientes'}
                </span>
              </div>
              {index.invalidReason && (
                <p className="text-[11px] text-amber-900 leading-snug">{index.invalidReason}</p>
              )}
            </div>
          )}

          {/* Barra cromática gradual */}
          <div className="mt-3">
            <div
              className="relative h-2.5 w-full rounded-full overflow-visible border border-slate-300/70"
              style={{
                background:
                  'linear-gradient(90deg, #991b1b 0%, #dc2626 18%, #ea580c 38%, #ca8a04 60%, #16a34a 80%, #0284c7 100%)',
              }}
            >
              {isValid && index.scalePosition01 !== null && (
                <div
                  className="absolute -top-1 w-3.5 h-4.5 rounded-sm bg-slate-950 border-2 border-white shadow-md -translate-x-1/2"
                  style={{ left: `${Math.round(index.scalePosition01 * 100)}%` }}
                  title={`${index.symbol} = ${index.value} (${index.category})`}
                />
              )}
            </div>
            <div className="flex justify-between text-[9.5px] text-slate-500 mt-1 font-medium">
              <span>Más árido</span>
              <span>Transición</span>
              <span>Más húmedo</span>
            </div>
          </div>
        </div>

        {/* Tabla de umbrales propios del índice */}
        <div className="space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            Categorías y rangos ({index.symbol})
          </div>
          <div className="grid grid-cols-1 gap-1 text-[11px]">
            {index.thresholds.map((band) => {
              const isActive = isValid && index.category === band.label;
              return (
                <div
                  key={band.label}
                  className={`flex items-center justify-between px-2 py-1 rounded border ${
                    isActive
                      ? 'bg-slate-900 text-white border-slate-900 font-semibold'
                      : 'bg-slate-50/70 text-slate-700 border-slate-200/70'
                  }`}
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-xs shrink-0"
                      style={{ backgroundColor: band.colorHex }}
                    />
                    <span className="truncate">{band.label}</span>
                  </span>
                  <span
                    className={`font-mono text-[10.5px] shrink-0 ml-2 ${
                      isActive ? 'text-amber-300' : 'text-slate-500'
                    }`}
                  >
                    {band.range}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Documentación de unidades, fuente, dominio y referencia */}
      <div className="pt-2.5 border-t border-slate-100 text-[10.5px] text-slate-600 space-y-1 leading-snug">
        <div>
          <strong className="text-slate-800">Dominio válido:</strong> {index.validDomainDescription}
        </div>
        <div>
          <strong className="text-slate-800">Fuente:</strong> {index.sourceDescription}
        </div>
        <div className="text-slate-500">
          <strong className="text-slate-700">Ref.:</strong> {index.reference}
        </div>
      </div>
    </div>
  );
};

export const AridityPanel: React.FC<AridityPanelProps> = ({
  climate,
  coordinates,
  aridity,
  et0Methods,
  selectedEt0Method,
  onSelectEt0Method,
  globalAriditySample,
  onUpdateGlobalAriditySample,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [layerKind, setLayerKind] = useState<GlobalAridityLayerKind>('ai_v3');
  const [scaleFactorStr, setScaleFactorStr] = useState<string>('0.0001');
  const [cogUrl, setCogUrl] = useState<string>('');
  const [isLoadingGeoTiff, setIsLoadingGeoTiff] = useState(false);
  const [geoTiffError, setGeoTiffError] = useState<string | null>(null);

  const activeEt0 = et0Methods[selectedEt0Method];

  const handleLayerKindChange = (kind: GlobalAridityLayerKind) => {
    setLayerKind(kind);
    if (kind === 'ai_v3') setScaleFactorStr('0.0001');
    else if (kind === 'et0_v3') setScaleFactorStr('1');
  };

  const handleLocalFile = async (file: File) => {
    setIsLoadingGeoTiff(true);
    setGeoTiffError(null);
    try {
      const inferred = inferGlobalAridityLayerMetadata(file.name);
      const effectiveKind = layerKind === 'custom' ? 'custom' : inferred.layerKind;
      const effectiveScale =
        layerKind === 'custom'
          ? parseFloat(scaleFactorStr)
          : effectiveKind === layerKind
            ? parseFloat(scaleFactorStr)
            : inferred.defaultScaleFactor;

      if (effectiveKind !== layerKind && layerKind !== 'custom') {
        setLayerKind(effectiveKind);
        setScaleFactorStr(String(inferred.defaultScaleFactor));
      }

      const sample = await sampleGlobalAridityGeoTiff(file, file.name, {
        coords: coordinates,
        layerKind: effectiveKind,
        scaleFactor: effectiveScale,
        activeNormalPeriod: climate.sourceMetadata?.period || 'Normal OMM 1991–2020',
      });
      onUpdateGlobalAriditySample(sample);
    } catch (err) {
      setGeoTiffError(
        err instanceof Error ? err.message : 'No se pudo procesar el archivo GeoTIFF.'
      );
    } finally {
      setIsLoadingGeoTiff(false);
    }
  };

  const handleCogSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cogUrl.trim()) return;
    setIsLoadingGeoTiff(true);
    setGeoTiffError(null);
    try {
      const parsedScale = parseFloat(scaleFactorStr);
      const sample = await sampleGlobalAridityGeoTiff(cogUrl.trim(), cogUrl.trim(), {
        coords: coordinates,
        layerKind,
        scaleFactor: parsedScale,
        activeNormalPeriod: climate.sourceMetadata?.period || 'Normal OMM 1991–2020',
      });
      onUpdateGlobalAriditySample(sample);
    } catch (err) {
      setGeoTiffError(
        err instanceof Error ? err.message : 'No se pudo consultar el COG remoto.'
      );
    } finally {
      setIsLoadingGeoTiff(false);
    }
  };

  const methodOptions: Et0Method[] = ['open_meteo_fao', 'thornthwaite', 'hargreaves_samani'];

  return (
    <div className="space-y-4">
      {/* Encabezado y Selector de Método de Evapotranspiración para IA UNEP */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div className="flex items-start gap-2.5">
            <div className="p-2 rounded-lg bg-orange-50 text-orange-600 border border-orange-200 shrink-0">
              <ThermometerSun className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wide">
                Aridez Climática (De Martonne, Lang y UNEP)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Tres índices bioclimáticos independientes evaluados sobre las normales {climate.sourceMetadata?.period || '1991–2020'}, sin equivalencia forzada entre clasificaciones.
              </p>
            </div>
          </div>

          <div className="text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 font-mono">
            <span className="text-slate-500">P anual:</span>{' '}
            <strong className="text-blue-700">{climate.annualPrecipitation.toFixed(1)} mm</strong>
            {' · '}
            <span className="text-slate-500">T media:</span>{' '}
            <strong className="text-amber-800">{climate.annualMeanTemp.toFixed(1)} °C</strong>
            {' · '}
            <span className="text-slate-500">ET₀/ETP:</span>{' '}
            <strong className="text-orange-700">
              {activeEt0.status === 'available' && activeEt0.annualMm !== null
                ? `${activeEt0.annualMm.toFixed(1)} mm`
                : 'N/D'}
            </strong>
          </div>
        </div>

        {/* Selector explícito de método de Evapotranspiración (sin sustitución silenciosa) */}
        <div className="space-y-2">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
              <SlidersHorizontal className="w-3.5 h-3.5 text-orange-600" />
              Método de Evapotranspiración para Índice UNEP (IA = P / ETP) y Balance Hídrico:
            </span>
            <span className="text-[10.5px] text-slate-500">
              Sin sustitución silenciosa entre métodos
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            {methodOptions.map((mId) => {
              const m = et0Methods[mId];
              const isSelected = selectedEt0Method === mId;
              return (
                <button
                  key={mId}
                  type="button"
                  onClick={() => onSelectEt0Method(mId)}
                  className={`text-left p-2.5 rounded-xl border transition cursor-pointer ${
                    isSelected
                      ? 'bg-orange-50 border-orange-400 ring-1 ring-orange-300 shadow-xs'
                      : 'bg-slate-50/70 border-slate-200 hover:bg-slate-100/80'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">{m.shortLabel}</span>
                    <span
                      className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${
                        m.status === 'available'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {m.status === 'available' && m.annualMm !== null
                        ? `${m.annualMm.toFixed(0)} mm/año`
                        : 'N/D'}
                    </span>
                  </div>
                  <div className="text-[10.5px] text-slate-600 mt-1">{m.quantityLabel}</div>
                </button>
              );
            })}
          </div>

          <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-700 leading-relaxed">
            <strong className="text-slate-900">{activeEt0.label}:</strong> {activeEt0.equationSummary}.{' '}
            <span className="text-slate-600">{activeEt0.limitationNote}</span>
          </div>
        </div>
      </div>

      {/* Tarjetas de los 3 índices independientes */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <IndexCard index={aridity.deMartonne} />
        <IndexCard index={aridity.lang} />
        <IndexCard index={aridity.unep} />
      </div>

      {/* Distinción conceptual: Aridez climática vs. Sequía meteorológica */}
      <div className="p-3.5 rounded-xl bg-blue-50/80 border border-blue-200 text-xs text-blue-950 flex items-start gap-2.5">
        <BookOpen className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
        <div className="leading-relaxed">
          <strong className="font-bold text-blue-950 block mb-0.5">
            Aridez climática vs. sequía meteorológica e independencia de sistemas:
          </strong>
          <span className="text-[11.5px] text-blue-900">{aridity.aridityVsDroughtNote}</span>
        </div>
      </div>

      {/* SECCIÓN 6: CARTOGRAFÍA MUNDIAL DE LA ARIDEZ — GLOBAL AI & PET DATABASE v3 (OPCIONAL) */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div className="flex items-start gap-2.5">
            <div className="p-2 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
              <Globe className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-xs sm:text-sm font-bold text-slate-900 uppercase tracking-wide flex items-center gap-2 flex-wrap">
                <span>Cartografía Mundial de la Aridez (Global AI &amp; PET v3 — Opcional)</span>
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                  Periodo 1970–2000 · GeoTIFF / COG
                </span>
              </h4>
              <p className="text-xs text-slate-500 mt-0.5">
                Importe un GeoTIFF local de Global Aridity Index &amp; PET Database v3 o consulte un COG previamente alojado para contrastar el valor cartográfico (1970–2000) con las normales activas (1991–2020).
              </p>
            </div>
          </div>

          <a
            href={GLOBAL_ARIDITY_V3_REFERENCE_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 shrink-0 self-start sm:self-auto"
          >
            <span>Sitio oficial Global AI &amp; PET v3</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>

        {/* Parámetros de lectura (tipo de capa + factor de escala) */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              Tipo de capa GeoTIFF
            </label>
            <select
              value={layerKind}
              onChange={(e) => handleLayerKindChange(e.target.value as GlobalAridityLayerKind)}
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
            >
              <option value="ai_v3">Global Aridity Index v3 (ai_v3_yr.tif · ×0.0001)</option>
              <option value="et0_v3">Global ET₀ v3 (et0_v3_yr.tif · mm/año · ×1)</option>
              <option value="custom">Personalizado (definir factor de escala)</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              Factor de escala (valor físico = píxel × factor)
            </label>
            <input
              type="number"
              step="any"
              value={scaleFactorStr}
              onChange={(e) => setScaleFactorStr(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-800"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              Importar GeoTIFF local (.tif / .tiff)
            </label>
            <input
              ref={fileInputRef}
              type="file"
              accept=".tif,.tiff,image/tiff"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleLocalFile(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              disabled={isLoadingGeoTiff}
              onClick={() => fileInputRef.current?.click()}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-white transition cursor-pointer"
            >
              {isLoadingGeoTiff ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileUp className="w-3.5 h-3.5" />
              )}
              <span>Cargar GeoTIFF local</span>
            </button>
          </div>
        </div>

        {/* Consulta opcional de COG alojado por el usuario */}
        <form onSubmit={(e) => void handleCogSubmit(e)} className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Link2 className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="url"
              value={cogUrl}
              onChange={(e) => setCogUrl(e.target.value)}
              placeholder="URL de un Cloud Optimized GeoTIFF (COG) alojado con CORS habilitado (https://.../ai_v3_yr.tif)"
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-800 placeholder:text-slate-400"
            />
          </div>
          <button
            type="submit"
            disabled={isLoadingGeoTiff || !cogUrl.trim()}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white transition cursor-pointer shrink-0"
          >
            {isLoadingGeoTiff ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Layers className="w-3.5 h-3.5" />}
            <span>Consultar COG</span>
          </button>
        </form>

        {geoTiffError && (
          <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{geoTiffError}</span>
          </div>
        )}

        {/* Resultado muestreado del GeoTIFF / COG */}
        {globalAriditySample ? (
          <div className="p-4 rounded-xl bg-emerald-50/60 border border-emerald-200 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-800">
                  Muestra cartográfica · {globalAriditySample.referencePeriod}
                </span>
                <div className="text-xs font-semibold text-slate-900 mt-0.5 break-all">
                  {globalAriditySample.fileNameOrUrl}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onUpdateGlobalAriditySample(null)}
                className="p-1 rounded hover:bg-emerald-100 text-slate-500 hover:text-slate-800 cursor-pointer"
                title="Quitar referencia cartográfica"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="bg-white p-3 rounded-lg border border-emerald-200">
                <div className="text-[10px] font-bold uppercase text-slate-500">
                  Valor cartográfico ({GLOBAL_ARIDITY_V3_PERIOD.split(' ')[0]})
                </div>
                {globalAriditySample.isNoData || globalAriditySample.scaledValue === null ? (
                  <div className="text-lg font-mono font-bold text-slate-500 mt-0.5">NoData</div>
                ) : (
                  <div className="mt-0.5 flex items-baseline gap-2 flex-wrap">
                    <span className="text-lg font-mono font-extrabold text-slate-900">
                      {globalAriditySample.layerKind === 'ai_v3'
                        ? globalAriditySample.scaledValue.toFixed(4)
                        : `${globalAriditySample.scaledValue.toFixed(1)} mm`}
                    </span>
                    {globalAriditySample.unepCategory && (
                      <span
                        className="text-[10.5px] font-bold px-2 py-0.5 rounded text-white"
                        style={{ backgroundColor: globalAriditySample.unepColorHex || '#0284c7' }}
                      >
                        {globalAriditySample.unepCategory}
                      </span>
                    )}
                  </div>
                )}
                <div className="text-[10.5px] font-mono text-slate-500 mt-1">
                  Píxel bruto: {globalAriditySample.rawValue ?? 'N/D'} × {globalAriditySample.scaleFactor}
                </div>
              </div>

              <div className="bg-white p-3 rounded-lg border border-slate-200">
                <div className="text-[10px] font-bold uppercase text-slate-500">
                  Contraste con Normal 1991–2020
                </div>
                <div className="text-sm font-mono font-bold text-slate-900 mt-0.5">
                  {globalAriditySample.layerKind === 'ai_v3'
                    ? aridity.unep.value !== null
                      ? `IA (1991–2020): ${aridity.unep.value.toFixed(3)} (${aridity.unep.category})`
                      : 'IA (1991–2020): N/D'
                    : activeEt0.annualMm !== null
                      ? `ET₀/ETP (1991–2020): ${activeEt0.annualMm.toFixed(1)} mm`
                      : 'ET₀/ETP (1991–2020): N/D'}
                </div>
                <div className="text-[10.5px] text-slate-500 mt-1">
                  Método activo: {activeEt0.shortLabel}
                </div>
              </div>

              <div className="bg-white p-3 rounded-lg border border-slate-200 text-[10.5px] text-slate-600 space-y-0.5">
                <div>
                  <strong>Resolución:</strong> {globalAriditySample.spatialResolutionText}
                </div>
                <div>
                  <strong>CRS:</strong> {globalAriditySample.crsText}
                </div>
                <div>
                  <strong>NoData cabecera:</strong> {globalAriditySample.noDataValue ?? 'No declarado'} · Celda ({globalAriditySample.pixelCol}, {globalAriditySample.pixelRow})
                </div>
              </div>
            </div>

            <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-950 flex items-start gap-2">
              <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>{globalAriditySample.comparisonNote}</span>
            </div>
          </div>
        ) : (
          <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600 flex items-start gap-2">
            <Info className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
            <span>
              Global AI &amp; PET v3 (Zomer et al., 2022) corresponde al periodo <strong>1970–2000</strong> a 30 segundos de arco (~1 km). Sus archivos de índice de aridez se almacenan multiplicados por 10,000 (factor de escala <code className="font-mono">0.0001</code>). Esta herramienta no utiliza URLs ficticias: cargue su archivo local o proporcione la URL de un COG accesible por CORS.
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
