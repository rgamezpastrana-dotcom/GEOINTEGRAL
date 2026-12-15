import React, { useState } from 'react';
import {
  CloudSun,
  Droplets,
  Thermometer,
  Calendar,
  Wind,
  Compass,
  FileText,
  Layers,
  Sparkles,
  Info,
  CheckCircle2,
  ShieldCheck,
  Building2,
  Mountain,
  Satellite,
  AlertCircle,
  AlertTriangle,
  Award
} from 'lucide-react';
import { ClimateData } from '../types';
import { OUT_OF_MEXICO_GARCIA_NOTICE } from '../utils/climateAndElevation';
import { ClimogramChart } from './ClimogramChart';

interface ClimatePanelProps {
  climate: ClimateData;
  localityName?: string;
}

export const ClimatePanel: React.FC<ClimatePanelProps> = ({ climate, localityName }) => {
  const [activeTab, setActiveTab] = useState<'garcia' | 'verification' | 'climogram' | 'table'>('garcia');

  if (climate.status === 'loading') {
    return (
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 animate-pulse">
        <div className="h-6 bg-slate-200 rounded w-1/3 mb-4"></div>
        <div className="h-20 bg-slate-100 rounded mb-4"></div>
        <div className="grid grid-cols-3 gap-3">
          <div className="h-14 bg-slate-100 rounded"></div>
          <div className="h-14 bg-slate-100 rounded"></div>
          <div className="h-14 bg-slate-100 rounded"></div>
        </div>
      </div>
    );
  }

  if (climate.status === 'error' && climate.monthly.length === 0) {
    return (
      <div className="bg-white rounded-xl border border-rose-200 shadow-sm p-5">
        <div className="flex items-start space-x-3 text-rose-800">
          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <div>
            <h3 className="text-sm font-bold text-rose-900">
              {climate.climateType || 'Datos Climatológicos No Disponibles'}
            </h3>
            <p className="text-xs text-rose-700 mt-1 leading-relaxed">
              {climate.errorMessage || climate.description}
            </p>
            <div className="mt-3 p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-900">
              <strong className="font-semibold block mb-0.5">Compromiso de integridad científica:</strong>
              Para preservar la rigurosidad técnica solicitada y evitar inconsistencias geográficas en México, el sistema prohíbe terminantemente la generación de datos ficticios o aproximaciones inventadas.
            </div>
          </div>
        </div>
      </div>
    );
  }

  const garcia = climate.garcia;
  const dv = climate.doubleVerification;
  const isOutsideMexico =
    climate.isMexicoTerritory === false || dv?.isMexicoTerritory === false;

  return (
    <div className="space-y-4">
      {/* Contenedor Principal de Climatología */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b border-slate-100 gap-2 mb-4">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 bg-amber-500/10 text-amber-600 rounded-xl border border-amber-500/20">
              <CloudSun className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center space-x-2 flex-wrap gap-y-1">
                <h2 className="text-sm font-bold text-slate-800 uppercase tracking-wide">
                  Análisis Climatológico
                </h2>
                <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  Köppen Modificado E. García
                </span>
                {dv && dv.stationSource && (
                  <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200 flex items-center gap-1">
                    <ShieldCheck className="w-3 h-3 text-blue-600" />
                    Comparación climática con estación de referencia
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500">
                Clasificación adaptada para México, climograma interactivo y normales multi-anuales
              </p>
            </div>
          </div>

          {/* Selector de Vistas / Pestañas */}
          <div className="flex rounded-lg bg-slate-100 p-1 text-xs font-medium space-x-0.5 flex-wrap gap-y-1">
            <button
              id="tab-garcia-btn"
              onClick={() => setActiveTab('garcia')}
              className={`px-2.5 sm:px-3 py-1.5 rounded-md transition flex items-center space-x-1.5 ${
                activeTab === 'garcia'
                  ? 'bg-white text-slate-900 shadow-xs font-bold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-500" />
              <span>Clasif. Enriqueta García</span>
            </button>
            <button
              id="tab-verification-btn"
              onClick={() => setActiveTab('verification')}
              className={`px-2.5 sm:px-3 py-1.5 rounded-md transition flex items-center space-x-1.5 ${
                activeTab === 'verification'
                  ? 'bg-white text-slate-900 shadow-xs font-bold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5 text-blue-600" />
              <span>Estación de Referencia</span>
            </button>
            <button
              id="tab-climogram-btn"
              onClick={() => setActiveTab('climogram')}
              className={`px-2.5 sm:px-3 py-1.5 rounded-md transition flex items-center space-x-1.5 ${
                activeTab === 'climogram'
                  ? 'bg-white text-slate-900 shadow-xs font-bold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Droplets className="w-3.5 h-3.5 text-blue-500" />
              <span>Climograma</span>
            </button>
            <button
              id="tab-table-btn"
              onClick={() => setActiveTab('table')}
              className={`px-2.5 sm:px-3 py-1.5 rounded-md transition flex items-center space-x-1.5 ${
                activeTab === 'table'
                  ? 'bg-white text-slate-900 shadow-xs font-bold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Calendar className="w-3.5 h-3.5 text-slate-500" />
              <span>Normales (12M)</span>
            </button>
          </div>
        </div>

        {/* CONTENIDO DE PESTAÑA 1: CLASIFICACIÓN ENRIQUETA GARCÍA */}
        {activeTab === 'garcia' && (
          <div className="space-y-4">
            {/* Aviso territorial cuando el sitio está fuera de México */}
            {isOutsideMexico && (
              <div
                role="alert"
                className="p-3.5 rounded-xl bg-rose-50 border border-rose-300 text-rose-950 shadow-xs"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-xs sm:text-sm font-extrabold tracking-wide text-rose-900 uppercase">
                      {OUT_OF_MEXICO_GARCIA_NOTICE}
                    </div>
                    <p className="text-[11px] text-rose-800 mt-1 leading-relaxed">
                      El sistema Köppen modificado por Enriqueta García (UNAM / CONABIO / INEGI) fue calibrado exclusivamente para las condiciones geográficas y climáticas de la República Mexicana. La fórmula y parámetros mostrados a continuación corresponden únicamente a la evaluación algorítmica de las reglas sobre la serie de reanálisis del sitio y no tienen validez oficial fuera de México.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Banner de Fórmula de Enriqueta García */}
            <div className="p-4 rounded-xl bg-gradient-to-br from-amber-50 via-orange-50/40 to-slate-50 border border-amber-200/80 shadow-xs">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div>
                  <div className="flex items-center space-x-2 flex-wrap gap-y-1">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-amber-900 bg-amber-200/70 px-2.5 py-0.5 rounded-md">
                      Sistema Köppen adaptado por Enriqueta García
                    </span>
                    <span className="text-xs text-slate-500">
                      Instituto de Geografía UNAM / CONABIO / INEGI
                    </span>
                  </div>
                  <div className="mt-2 flex items-baseline space-x-3 flex-wrap gap-y-1">
                    <span className="text-2xl sm:text-3xl font-mono font-extrabold text-amber-950 tracking-tight">
                      {garcia?.formula || 'C(w1)(w)b\'ig'}
                    </span>
                    <span className="text-sm sm:text-base font-semibold text-slate-800">
                      {garcia?.climateName || climate.climateType}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1.5 leading-relaxed max-w-3xl">
                    {garcia?.detailedDescription || climate.description}
                  </p>
                </div>

                <div className="shrink-0 bg-white/90 backdrop-blur-xs p-3 rounded-lg border border-amber-200 text-xs shadow-xs space-y-1">
                  <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">
                    Balance Bioclimático
                  </div>
                  <div className="font-mono text-slate-700">
                    P/T: <strong className="text-amber-900">{garcia?.ptQuotient}</strong> mm/°C
                  </div>
                  <div className="font-mono text-slate-700">
                    Lluvia inv.: <strong className="text-blue-700">{garcia?.winterRainPercentage}%</strong>
                  </div>
                  <div className="font-mono text-slate-700">
                    Oscilación: <strong className="text-slate-900">{garcia?.thermalOscillation}°C</strong>
                  </div>
                </div>
              </div>

              {/* Acceso directo a Comparación climática con estación de referencia */}
              {dv && dv.stationSource && (
                <div className="mt-3 pt-3 border-t border-amber-200/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div className="flex items-center space-x-2 text-slate-700">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>
                      Estación de referencia (catálogo interno):{' '}
                      <strong className="text-slate-900">{dv.stationSource.stationName}</strong> ({dv.stationSource.state}) a {dv.stationSource.distanceKm} km.
                      Clave de referencia: <span className="font-mono font-bold text-amber-900">{dv.stationSource.officialFormula}</span>
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('verification')}
                    className="text-emerald-700 font-semibold hover:text-emerald-800 hover:underline flex items-center gap-1 shrink-0"
                  >
                    <span>Ver comparación climática</span>
                    <span>→</span>
                  </button>
                </div>
              )}
            </div>

            {/* Desglose de Parámetros Específicos de García */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {/* Grupo y Humedad */}
              <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200/80">
                <div className="flex items-center space-x-1.5 text-xs font-semibold text-slate-700 mb-1.5">
                  <Layers className="w-4 h-4 text-amber-600" />
                  <span>Grupo y Grado de Humedad</span>
                </div>
                <div className="text-xs text-slate-800 font-medium">
                  {garcia?.mainGroup || 'Grupo Principal'}
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  Subtipo: <strong className="text-slate-700">{garcia?.moistureSubtype}</strong> (Cociente P/T = {garcia?.ptQuotient} mm/°C)
                </div>
              </div>

              {/* Régimen Pluviométrico e Invernal */}
              <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200/80">
                <div className="flex items-center space-x-1.5 text-xs font-semibold text-slate-700 mb-1.5">
                  <Droplets className="w-4 h-4 text-blue-600" />
                  <span>Régimen Pluviométrico</span>
                </div>
                <div className="text-xs text-slate-800 font-medium">
                  {garcia?.winterRainCategory || 'Régimen de lluvias'}
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  Aporte invernal: <strong>{garcia?.winterRainPercentage}%</strong> de la lluvia anual
                </div>
              </div>

              {/* Oscilación Térmica */}
              <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200/80">
                <div className="flex items-center space-x-1.5 text-xs font-semibold text-slate-700 mb-1.5">
                  <Thermometer className="w-4 h-4 text-rose-600" />
                  <span>Oscilación Térmica Anual</span>
                </div>
                <div className="text-xs text-slate-800 font-medium">
                  {garcia?.thermalOscillationCategory || 'Oscilación anual'}
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  Diferencia mes más cálido y más frío: {garcia?.thermalOscillation}°C
                </div>
              </div>

              {/* Régimen Térmico del Verano */}
              <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200/80">
                <div className="flex items-center space-x-1.5 text-xs font-semibold text-slate-700 mb-1.5">
                  <CloudSun className="w-4 h-4 text-amber-500" />
                  <span>Tipo de Verano</span>
                </div>
                <div className="text-xs text-slate-800 font-medium">
                  {garcia?.summerType || 'Verano moderado'}
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  Evaluación de meses con temperatura superior a 10°C y 22°C
                </div>
              </div>

              {/* Marcha Ganges */}
              <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200/80">
                <div className="flex items-center space-x-1.5 text-xs font-semibold text-slate-700 mb-1.5">
                  <Compass className="w-4 h-4 text-indigo-600" />
                  <span>Marcha de la Temperatura (g)</span>
                </div>
                <div className="text-xs text-slate-800 font-medium flex items-center space-x-1.5">
                  {garcia?.gangesRegime ? (
                    <span className="text-emerald-700 font-semibold flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      Marcha tipo Ganges (g) Presente
                    </span>
                  ) : (
                    <span className="text-slate-600">Marcha regular de verano</span>
                  )}
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  {garcia?.gangesRegime
                    ? 'El mes más cálido ocurre antes del solsticio de verano (abril o mayo)'
                    : 'Máxima temperatura centrada en el solsticio o verano tardío'}
                </div>
              </div>

              {/* Canícula / Sequía Intraestival */}
              <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200/80">
                <div className="flex items-center space-x-1.5 text-xs font-semibold text-slate-700 mb-1.5">
                  <Wind className="w-4 h-4 text-teal-600" />
                  <span>Canícula / Sequía Intraestival (w'')</span>
                </div>
                <div className="text-xs text-slate-800 font-medium">
                  {garcia?.canicula ? (
                    <span className="text-amber-800 font-semibold flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5 text-amber-600" />
                      Sequía intraestival detectada (w'')
                    </span>
                  ) : (
                    <span className="text-slate-600">Sin canícula marcada</span>
                  )}
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  {garcia?.canicula
                    ? 'Disminución relativa de lluvias en julio o agosto durante el verano'
                    : 'Régimen de lluvias homogéneo durante la temporada húmeda'}
                </div>
              </div>
            </div>

            {/* Cuadro Explicativo sobre la adaptación de Enriqueta García */}
            <div className="p-3 bg-blue-50/70 border border-blue-200/80 rounded-xl text-xs text-blue-900 leading-relaxed">
              <div className="flex items-start space-x-2">
                <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                <div>
                  <strong className="font-semibold text-blue-950">Sistema Modificado de Enriqueta García (UNAM / CONABIO / INEGI):</strong>
                  <p className="mt-0.5 text-blue-900/90 text-[11px]">
                    El sistema adaptó la clasificación mundial de Köppen a las particularidades orográficas de México. Estableció el grupo semicálido (A)C, la delimitación de aridez mediante el cociente P/T, los subtipos subhúmedos (w0, w1, w2), la lluvia invernal (w, (w), (w'), s), la marcha de temperatura Ganges (g) y la oscilación térmica (i, i', e, e').
                  </p>
                </div>
              </div>
            </div>

            {/* NOTA DEL SITIO DEL CUAL SE EXPRESAN LOS VALORES */}
            <div className="p-3.5 bg-slate-900 text-slate-200 rounded-xl border border-slate-800 text-xs">
              <div className="flex items-start space-x-2.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400 mt-1.5 shrink-0"></span>
                <div>
                  <span className="font-bold text-white text-[11px] uppercase tracking-wider block mb-1">
                    Nota del sitio del cual se expresan los valores
                  </span>
                  <p className="text-slate-300 text-[11px] leading-relaxed">
                    {climate.stationNote || garcia?.stationSiteNote}
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* CONTENIDO DE PESTAÑA 2: COMPARACIÓN CLIMÁTICA CON ESTACIÓN DE REFERENCIA */}
        {activeTab === 'verification' && dv && (
          <div className="space-y-4">
            {/* Encabezado de Comparación (categórica vs. cuantitativa, sin puntuaciones arbitrarias) */}
            <div className="p-4 rounded-xl bg-gradient-to-br from-blue-50 via-slate-50 to-emerald-50 border border-blue-200 shadow-xs space-y-3">
              <div className="flex items-start space-x-3">
                <div className="p-2.5 bg-blue-600 text-white rounded-xl shadow-xs shrink-0">
                  <ShieldCheck className="w-6 h-6" />
                </div>
                <div className="min-w-0">
                  <span className="text-[10px] font-bold tracking-wider uppercase text-blue-700 bg-blue-100 px-2 py-0.5 rounded">
                    Comparación climática con estación de referencia
                  </span>
                  <h3 className="text-base font-bold text-slate-900 mt-1">
                    {dv.verdictTitle}
                  </h3>
                  <p className="text-xs text-slate-700 mt-1 leading-relaxed">
                    {dv.verdictDescription}
                  </p>
                </div>
              </div>

              {/* Separación explícita: Coincidencia categórica vs. Diferencias cuantitativas */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-2 border-t border-blue-200/70">
                <div className="bg-white p-3 rounded-lg border border-slate-200 text-xs">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                    1. Coincidencia Categórica (Grupo Climático)
                  </div>
                  <div className="font-semibold text-slate-900">
                    {dv.categoricalMatchLabel}
                  </div>
                  <div className="text-[11px] text-slate-600 mt-1 font-mono">
                    Reanálisis: <strong>{dv.primaryGroupCode}</strong> ({dv.primarySource.formula})
                    {dv.stationSource ? (
                      <>
                        {' · '}Estación ref.: <strong>{dv.stationGroupCode}</strong> ({dv.stationSource.officialFormula})
                      </>
                    ) : (
                      ' · Sin estación de referencia'
                    )}
                  </div>
                </div>

                <div className="bg-white p-3 rounded-lg border border-slate-200 text-xs">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                    2. Diferencias Cuantitativas (Reanálisis − Estación)
                  </div>
                  {dv.quantitativeComparison ? (
                    <div className="grid grid-cols-3 gap-2 font-mono text-[11px]">
                      <div>
                        <span className="text-[10px] font-sans text-slate-500 block">Δ Temperatura</span>
                        <strong className="text-slate-900">
                          {dv.quantitativeComparison.tempDiffC > 0 ? '+' : ''}
                          {dv.quantitativeComparison.tempDiffC.toFixed(1)} °C
                        </strong>
                      </div>
                      <div>
                        <span className="text-[10px] font-sans text-slate-500 block">Δ Precip. (abs.)</span>
                        <strong className="text-blue-800">
                          {dv.quantitativeComparison.precipDiffMm > 0 ? '+' : ''}
                          {dv.quantitativeComparison.precipDiffMm.toFixed(1)} mm
                        </strong>
                      </div>
                      <div>
                        <span className="text-[10px] font-sans text-slate-500 block">Δ Precip. (%)</span>
                        <strong className="text-blue-800">
                          {dv.quantitativeComparison.precipDiffPct !== null
                            ? `${dv.quantitativeComparison.precipDiffPct > 0 ? '+' : ''}${dv.quantitativeComparison.precipDiffPct.toFixed(1)}%`
                            : 'N/D'}
                        </strong>
                      </div>
                    </div>
                  ) : (
                    <div className="text-[11px] text-slate-500">
                      No aplicable: no existe estación de referencia en el catálogo interno para esta ubicación.
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Aviso explícito de catálogo interno no certificado */}
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-950 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <strong className="font-bold block">Procedencia del catálogo de estaciones (Catálogo interno no certificado):</strong>
                <span>{dv.catalogDisclaimer}</span>
              </div>
            </div>

            {/* Tabla Comparativa de Fuentes */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Fuente 1: Reanálisis Climatológico 30 Años (OMM 1991-2020) */}
              <div className="bg-slate-50 p-4 rounded-xl border border-slate-200">
                <div className="flex items-center space-x-2 text-xs font-bold text-slate-800 pb-2 border-b border-slate-200">
                  <Satellite className="w-4 h-4 text-blue-600" />
                  <span>FUENTE 1: Normal Climatológica OMM (30 Años)</span>
                </div>
                <div className="mt-3 space-y-2 text-xs">
                  <div>
                    <span className="text-slate-500 block text-[11px]">Proveedor / Modelo Climático Explícito:</span>
                    <strong className="text-slate-800">{dv.primarySource.name}</strong>
                    <span className="block font-mono text-[11px] text-blue-700 mt-0.5">
                      Modelo consultado: {dv.primarySource.modelId}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    <div>
                      <span className="text-slate-500 block text-[11px]">Periodo de Normales:</span>
                      <span className="text-slate-700 font-medium">{dv.primarySource.period}</span>
                    </div>
                    {dv.primarySource.spatialResolution && (
                      <div>
                        <span className="text-slate-500 block text-[11px]">Resolución / Cota Celda:</span>
                        <span className="text-slate-700">
                          {dv.primarySource.spatialResolution}
                          {dv.primarySource.gridElevationMeters !== null && dv.primarySource.gridElevationMeters !== undefined
                            ? ` (${dv.primarySource.gridElevationMeters} m)`
                            : ''}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200/60 font-mono">
                    <div className="bg-white p-2 rounded border border-slate-200">
                      <span className="text-[10px] text-slate-500 block font-sans">T. Media Anual</span>
                      <span className="text-sm font-bold text-slate-900">{dv.primarySource.annualMeanTemp}°C</span>
                    </div>
                    <div className="bg-white p-2 rounded border border-slate-200">
                      <span className="text-[10px] text-slate-500 block font-sans">Precip. Anual</span>
                      <span className="text-sm font-bold text-blue-700">{dv.primarySource.annualPrecipitation} mm</span>
                    </div>
                  </div>
                  <div className="pt-2">
                    <span className="text-slate-500 block text-[11px]">Fórmula Enriqueta García calculada:</span>
                    <span className="font-mono font-bold text-sm text-amber-900 bg-amber-100/70 px-2 py-0.5 rounded">
                      {dv.primarySource.formula}
                    </span>
                    <p className="text-[11px] text-slate-600 mt-1">{dv.primarySource.climateName}</p>
                  </div>
                </div>
              </div>

              {/* Fuente 2: Estación del Catálogo Interno de Referencia */}
              <div className="bg-slate-50 p-4 rounded-xl border border-slate-200">
                <div className="flex items-center justify-between gap-2 text-xs font-bold text-slate-800 pb-2 border-b border-slate-200">
                  <div className="flex items-center space-x-2">
                    <Building2 className="w-4 h-4 text-emerald-600" />
                    <span>FUENTE 2: Estación de Referencia (Catálogo Interno)</span>
                  </div>
                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200">
                    No certificada en línea
                  </span>
                </div>
                {dv.stationSource ? (
                  <div className="mt-3 space-y-2 text-xs">
                    <div>
                      <span className="text-slate-500 block text-[11px]">Estación de Referencia (Catálogo interno):</span>
                      <strong className="text-slate-900 text-sm">
                        {dv.stationSource.stationName} (Clave: {dv.stationSource.stationId})
                      </strong>
                      <span className="text-slate-500 block text-[11px]">
                        {dv.stationSource.state} • A {dv.stationSource.distanceKm} km ({dv.stationSource.bearingCompass})
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200/60 font-mono">
                      <div className="bg-white p-2 rounded border border-slate-200">
                        <span className="text-[10px] text-slate-500 block font-sans">T. Media Referencia</span>
                        <span className="text-sm font-bold text-slate-900">{dv.stationSource.annualMeanTemp}°C</span>
                      </div>
                      <div className="bg-white p-2 rounded border border-slate-200">
                        <span className="text-[10px] text-slate-500 block font-sans">Precip. Referencia</span>
                        <span className="text-sm font-bold text-blue-700">{dv.stationSource.annualPrecipitation} mm</span>
                      </div>
                    </div>
                    <div className="pt-2">
                      <span className="text-slate-500 block text-[11px]">Fórmula de Referencia (Catálogo Interno):</span>
                      <span className="font-mono font-bold text-sm text-emerald-900 bg-emerald-100/70 px-2 py-0.5 rounded">
                        {dv.stationSource.officialFormula}
                      </span>
                      <p className="text-[11px] text-slate-600 mt-1">{dv.stationSource.officialClimateName}</p>
                    </div>
                    <div className="pt-2 border-t border-slate-200/60 space-y-1 text-[11px] text-slate-600">
                      <div>
                        <strong className="text-slate-700">Referencia documental:</strong>{' '}
                        {dv.stationSource.documentaryReference}
                      </div>
                      <div>
                        <strong className="text-slate-700">Periodo climatológico:</strong>{' '}
                        {dv.stationSource.climatologicalPeriod}
                      </div>
                      <div>
                        <strong className="text-slate-700">URL de procedencia:</strong>{' '}
                        {dv.stationSource.sourceUrl ? (
                          <a
                            href={dv.stationSource.sourceUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="text-blue-700 underline break-all"
                          >
                            {dv.stationSource.sourceUrl}
                          </a>
                        ) : (
                          <span>No verificada (sin URL directa por estación)</span>
                        )}
                      </div>
                      <div>
                        <strong className="text-slate-700">Fecha de consulta:</strong>{' '}
                        {dv.stationSource.consultedDate || 'No registrada (compilación interna)'}
                      </div>
                      {dv.stationSource.altitudeDeltaMeters !== 0 && (
                        <div className="flex items-center space-x-1.5 pt-1">
                          <Mountain className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          <span>
                            Altitud estación: <strong>{dv.stationSource.stationElevationMeters} m s.n.m.</strong> (Desnivel sitio − estación: {dv.stationSource.altitudeDeltaMeters > 0 ? `+${dv.stationSource.altitudeDeltaMeters}` : dv.stationSource.altitudeDeltaMeters} m)
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="py-6 text-center text-xs text-slate-500">
                    Punto ubicado fuera del alcance del catálogo interno de estaciones de referencia de México.
                  </div>
                )}
              </div>
            </div>

            {/* Cláusula de Trazabilidad */}
            <div className="p-3.5 bg-emerald-50/70 border border-emerald-300/80 rounded-xl text-xs text-emerald-950">
              <div className="flex items-start space-x-2.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <strong className="font-bold text-emerald-900 block mb-0.5">
                    Protocolo de Trazabilidad y Cero Invención de Datos:
                  </strong>
                  <p className="text-emerald-900/90 text-[11px] leading-relaxed">
                    {dv.zeroInventionDisclaimer}
                  </p>
                </div>
              </div>
            </div>

            {/* Créditos de Autoría y Metodología */}
            <div className="p-3 bg-slate-100 rounded-xl border border-slate-200 text-xs flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center space-x-2">
                <Award className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="font-semibold text-slate-800">
                  Créditos del Proyecto: R. Gámez-Pastrana — Universidad Veracruzana
                </span>
              </div>
              <span className="text-[11px] text-slate-500">
                Open-Meteo (era5_seamless) • NASA POWER (MERRA-2) • García (2004, IGg-UNAM)
              </span>
            </div>
          </div>
        )}

        {/* CONTENIDO DE PESTAÑA 3: CLIMOGRAMA COMPLETO */}
        {activeTab === 'climogram' && (
          <div className="space-y-4">
            <ClimogramChart
              climate={climate}
              stationNote={climate.stationNote || garcia?.stationSiteNote}
              localityName={localityName}
            />
          </div>
        )}

        {/* CONTENIDO DE PESTAÑA 4: TABLA DE NORMALES MENSUALES */}
        {activeTab === 'table' && (
          <div className="space-y-4">
            {/* Barra de metadatos de integridad de la normal */}
            {climate.sourceMetadata && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-700">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span>
                    <strong className="text-slate-900">Fuente:</strong> {climate.sourceMetadata.providerName}
                  </span>
                  <span>
                    <strong className="text-slate-900">Modelo:</strong>{' '}
                    <span className="font-mono text-blue-700">{climate.sourceMetadata.modelId}</span>
                  </span>
                  <span>
                    <strong className="text-slate-900">Periodo:</strong> {climate.sourceMetadata.period}
                  </span>
                  <span>
                    <strong className="text-slate-900">Malla:</strong> {climate.sourceMetadata.spatialResolution}
                  </span>
                </div>
                <div className="flex items-center gap-3 font-mono text-[11px]">
                  {climate.sourceMetadata.gridElevationMeters !== null && (
                    <span className="text-slate-600">
                      Cota celda: <strong className="text-slate-900">{climate.sourceMetadata.gridElevationMeters} m</strong>
                    </span>
                  )}
                  <span className="text-slate-600">
                    HR Media: <strong className="text-blue-700">{climate.avgHumidity !== null ? `${climate.avgHumidity}%` : 'N/D'}</strong>
                  </span>
                </div>
              </div>
            )}

            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-100 text-slate-700 font-semibold border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2.5">Mes</th>
                    <th className="px-3 py-2.5 text-right text-rose-700">
                      {climate.sourceMetadata?.tempRangeMethod === 'diurnal_range_derived'
                        ? 'T. Máx Est. (°C)*'
                        : 'T. Máx Media (°C)'}
                    </th>
                    <th className="px-3 py-2.5 text-right text-amber-700">T. Media (°C)</th>
                    <th className="px-3 py-2.5 text-right text-sky-700">
                      {climate.sourceMetadata?.tempRangeMethod === 'diurnal_range_derived'
                        ? 'T. Mín Est. (°C)*'
                        : 'T. Mín Media (°C)'}
                    </th>
                    <th className="px-3 py-2.5 text-right text-blue-700">Precip. (mm)</th>
                    <th className="px-3 py-2.5 text-right text-slate-600">% Anual</th>
                    <th className="px-3 py-2.5 text-right text-slate-600">Años válidos (T/P/HR)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono">
                  {climate.monthly.map((m) => {
                    const percent = climate.annualPrecipitation > 0
                      ? ((m.precipitationMm / climate.annualPrecipitation) * 100).toFixed(1)
                      : '0.0';
                    const yearsLabel = `${m.validYearsTemp ?? 'N/D'}/${m.validYearsPrecip ?? 'N/D'}/${m.validYearsHumidity ?? 'N/D'}`;
                    return (
                      <tr key={m.month} className="hover:bg-slate-50/80 transition-colors">
                        <td className="px-3 py-2 font-sans font-medium text-slate-800">{m.month}</td>
                        <td className="px-3 py-2 text-right text-rose-600 font-semibold">{m.tempMax.toFixed(1)}°</td>
                        <td className="px-3 py-2 text-right text-amber-600 font-bold">{m.tempAvg.toFixed(1)}°</td>
                        <td className="px-3 py-2 text-right text-sky-600 font-semibold">{m.tempMin.toFixed(1)}°</td>
                        <td className="px-3 py-2 text-right text-blue-700 font-bold">{m.precipitationMm.toFixed(1)}</td>
                        <td className="px-3 py-2 text-right text-slate-500">{percent}%</td>
                        <td className="px-3 py-2 text-right text-slate-500 text-[11px]">{yearsLabel}</td>
                      </tr>
                    );
                  })}
                  <tr className="bg-slate-50 font-bold border-t-2 border-slate-200">
                    <td className="px-3 py-2.5 font-sans text-slate-900">Media Anual / Total Precip.</td>
                    <td className="px-3 py-2.5 text-right text-rose-700 font-mono">{climate.annualMaxTemp.toFixed(1)}°C</td>
                    <td className="px-3 py-2.5 text-right text-amber-800 font-mono">{climate.annualMeanTemp.toFixed(1)}°C</td>
                    <td className="px-3 py-2.5 text-right text-sky-800 font-mono">{climate.annualMinTemp.toFixed(1)}°C</td>
                    <td className="px-3 py-2.5 text-right text-blue-800 font-mono">{climate.annualPrecipitation.toFixed(1)} mm</td>
                    <td className="px-3 py-2.5 text-right text-slate-700">100.0%</td>
                    <td className="px-3 py-2.5 text-right text-slate-600 text-[11px]">
                      {climate.sourceMetadata?.validYearsByVariable
                        ? `${climate.sourceMetadata.validYearsByVariable.temperature.min}–${climate.sourceMetadata.validYearsByVariable.temperature.max} / ${climate.sourceMetadata.validYearsByVariable.precipitation.min}–${climate.sourceMetadata.validYearsByVariable.precipitation.max} / ${
                            climate.sourceMetadata.validYearsByVariable.humidity
                              ? `${climate.sourceMetadata.validYearsByVariable.humidity.min}–${climate.sourceMetadata.validYearsByVariable.humidity.max}`
                              : 'N/D'
                          }`
                        : `${climate.sourceMetadata?.yearsCount ?? 'N/D'} años`}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {climate.sourceMetadata?.tempRangeMethod === 'diurnal_range_derived' && (
              <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                <strong>*Estimación derivada (NASA POWER / MERRA-2):</strong> Los valores de temperatura máxima y mínima media mostrados con NASA POWER son <strong>estimaciones derivadas simétricas</strong> calculadas a partir de la temperatura media mensual (<code className="font-mono">T2M</code>) y la amplitud térmica diurna media (<code className="font-mono">T2M ± T2M_RANGE / 2</code>); no son observaciones directas de temperaturas máximas/mínimas diarias.
              </div>
            )}

            {/* NOTA DEL SITIO */}
            <div className="p-3.5 bg-slate-900 text-slate-200 rounded-xl border border-slate-800 text-xs">
              <span className="font-bold text-white text-[11px] uppercase tracking-wider block mb-1">
                Nota del sitio del cual se expresan los valores
              </span>
              <p className="text-slate-300 text-[11px] leading-relaxed">
                {climate.stationNote || garcia?.stationSiteNote}
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
