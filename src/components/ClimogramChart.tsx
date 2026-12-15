import React, { useState, useId } from 'react';
import { CloudRain, Thermometer, Info, MapPin, Database, Sparkles, Download } from 'lucide-react';
import { ClimateData, Coordinates, MonthlyClimate } from '../types';
import {
  downloadDataUrlAsPng,
  renderClimogramPngDataUrl,
  type ExportDpi,
} from '../utils/bioclimate/bioclimateChartRenderer';

interface ClimogramChartProps {
  climate: ClimateData;
  stationNote?: string;
  localityName?: string;
  coordinates?: Coordinates;
  elevationMeters?: number | null;
}

const MONTH_FULL_NAMES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];

export const ClimogramChart: React.FC<ClimogramChartProps> = ({
  climate,
  stationNote,
  localityName,
  coordinates,
  elevationMeters,
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const chartId = useId();
  const activeIdx = hoveredIdx ?? selectedIdx;

  const monthly = climate.monthly;
  if (!monthly || monthly.length === 0) return null;

  const handleExportPng = (dpi: ExportDpi) => {
    const slug =
      (localityName || 'sitio')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9]+/g, '_')
        .replace(/^_|_$/g, '')
        .slice(0, 32) || 'sitio';
    const dataUrl = renderClimogramPngDataUrl(
      climate,
      {
        localityName,
        coordinates,
        elevationMeters,
        sourceLabel: climate.sourceMetadata?.providerName,
        periodLabel: climate.sourceMetadata?.period,
      },
      dpi
    );
    downloadDataUrlAsPng(dataUrl, `climograma_${slug}_${dpi}dpi.png`);
  };

  // Cálculos de escalas
  const maxPrecip = Math.max(...monthly.map((m) => m.precipitationMm), 10);
  const minTemp = Math.min(...monthly.map((m) => m.tempMin), 0);
  const maxTemp = Math.max(...monthly.map((m) => m.tempMax), 30);

  // Redondear escala de lluvia a múltiplos convenientes
  const precipCeil = Math.ceil(maxPrecip / 50) * 50 || 100;
  // Escala de temperatura con margen superior e inferior
  const tempFloor = Math.floor(minTemp / 5) * 5 - 5;
  const tempCeil = Math.ceil(maxTemp / 5) * 5 + 5;
  const tempRange = tempCeil - tempFloor || 30;

  // Dimensiones del SVG
  const width = 760;
  const height = 360;
  const paddingLeft = 58;
  const paddingRight = 58;
  const paddingTop = 36;
  const paddingBottom = 48;
  const plotWidth = width - paddingLeft - paddingRight;
  const plotHeight = height - paddingTop - paddingBottom;

  const barWidth = Math.min(34, (plotWidth / 12) * 0.55);

  // Funciones de mapeo de coordenadas
  const getX = (index: number) => paddingLeft + (index + 0.5) * (plotWidth / 12);
  const getYPrecip = (val: number) =>
    paddingTop + plotHeight - (Math.max(0, val) / precipCeil) * plotHeight;
  const getYTemp = (val: number) =>
    paddingTop + plotHeight - ((val - tempFloor) / tempRange) * plotHeight;

  // Trazar caminos poligonales para temperaturas
  const maxPath = monthly
    .map((m, i) => `${i === 0 ? 'M' : 'L'} ${getX(i)} ${getYTemp(m.tempMax)}`)
    .join(' ');

  const avgPath = monthly
    .map((m, i) => `${i === 0 ? 'M' : 'L'} ${getX(i)} ${getYTemp(m.tempAvg)}`)
    .join(' ');

  const minPath = monthly
    .map((m, i) => `${i === 0 ? 'M' : 'L'} ${getX(i)} ${getYTemp(m.tempMin)}`)
    .join(' ');

  // Guías horizontales
  const precipSteps = 5;
  const gridLines = Array.from({ length: precipSteps + 1 }, (_, i) => {
    const pVal = Math.round((precipCeil / precipSteps) * i);
    const tVal = Math.round(tempFloor + (tempRange / precipSteps) * i);
    const y = paddingTop + plotHeight - (i / precipSteps) * plotHeight;
    return { pVal, tVal, y };
  });

  const activeMonth = activeIdx !== null ? monthly[activeIdx] : null;
  const activeMonthFullName = activeIdx !== null ? MONTH_FULL_NAMES[activeIdx] : '';

  // Identificar meses extremos conforme a la definición climatológica (temperatura media mensual)
  const wettestMonth = [...monthly].sort((a, b) => b.precipitationMm - a.precipitationMm)[0];
  const driestMonth = [...monthly].sort((a, b) => a.precipitationMm - b.precipitationMm)[0];
  const warmestMonth = [...monthly].sort((a, b) => b.tempAvg - a.tempAvg)[0];
  const coldestMonth = [...monthly].sort((a, b) => a.tempAvg - b.tempAvg)[0];
  const meta = climate.sourceMetadata;

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5">
      {/* Encabezado del Climograma */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b border-slate-100 gap-2 mb-4">
        <div>
          <div className="flex items-center space-x-2">
            <div className="p-1.5 bg-blue-50 text-blue-600 rounded-lg">
              <CloudRain className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wide flex items-center gap-2">
                Climograma Anual (Precipitación y Régimen Térmico)
              </h3>
              <p className="text-xs text-slate-500">
                Gráfico termo-pluviométrico dual con precipitación mensual y curvas de temperaturas máxima, media y mínima
              </p>
            </div>
          </div>
        </div>

        {/* Leyenda interactiva + Exportación PNG 300/600 DPI */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-3 text-xs bg-slate-50 px-3 py-1.5 rounded-lg border border-slate-200/80">
            <div className="flex items-center space-x-1.5">
              <span className="w-3.5 h-3.5 bg-blue-500/85 rounded-xs border border-blue-600"></span>
              <span className="text-slate-700 font-medium">Precipitación (mm)</span>
            </div>
            <div className="flex items-center space-x-1.5">
              <span className="w-3 h-0.5 bg-rose-500 rounded"></span>
              <span className="w-1.5 h-1.5 rounded-full bg-rose-500"></span>
              <span className="text-rose-700 font-medium">T. Máxima (°C)</span>
            </div>
            <div className="flex items-center space-x-1.5">
              <span className="w-3 h-0.5 bg-amber-500 rounded"></span>
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>
              <span className="text-amber-700 font-medium">T. Media (°C)</span>
            </div>
            <div className="flex items-center space-x-1.5">
              <span className="w-3 h-0.5 bg-sky-500 rounded"></span>
              <span className="w-1.5 h-1.5 rounded-full bg-sky-500"></span>
              <span className="text-sky-700 font-medium">T. Mínima (°C)</span>
            </div>
          </div>
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => handleExportPng(300)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-white transition cursor-pointer"
              title="Descargar climograma en PNG (300 DPI)"
            >
              <Download className="w-3.5 h-3.5" />
              <span>PNG 300 DPI</span>
            </button>
            <button
              type="button"
              onClick={() => handleExportPng(600)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 transition cursor-pointer"
              title="Descargar climograma en PNG (600 DPI)"
            >
              <Download className="w-3.5 h-3.5" />
              <span>600 DPI</span>
            </button>
          </div>
        </div>
      </div>

      {/* Gráfico SVG Responsivo */}
      <div className="relative w-full overflow-x-auto bg-slate-50/50 rounded-xl border border-slate-100 p-2">
        <div className="min-w-[660px]">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-auto select-none overflow-visible"
          >
            <defs>
              <linearGradient id={`${chartId}-barGradient`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.95" />
                <stop offset="100%" stopColor="#1d4ed8" stopOpacity="0.75" />
              </linearGradient>
              <linearGradient id={`${chartId}-barHover`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#2563eb" stopOpacity="1" />
                <stop offset="100%" stopColor="#1e40af" stopOpacity="0.95" />
              </linearGradient>
            </defs>

            {/* Líneas de Guía Horizontales */}
            {gridLines.map(({ pVal, tVal, y }, idx) => (
              <g key={idx}>
                <line
                  x1={paddingLeft}
                  y1={y}
                  x2={width - paddingRight}
                  y2={y}
                  stroke={idx === 0 ? '#cbd5e1' : '#e2e8f0'}
                  strokeDasharray={idx === 0 ? 'none' : '3 3'}
                  strokeWidth={idx === 0 ? '1.2' : '0.8'}
                />
                {/* Eje izquierdo: Precipitación (mm) */}
                <text
                  x={paddingLeft - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  className="text-[10px] font-mono fill-blue-700 font-semibold"
                >
                  {pVal}
                </text>
                {/* Eje derecho: Temperatura (°C) */}
                <text
                  x={width - paddingRight + 8}
                  y={y + 3.5}
                  textAnchor="start"
                  className="text-[10px] font-mono fill-slate-600 font-semibold"
                >
                  {tVal}°
                </text>
              </g>
            ))}

            {/* Rótulos de los Ejes */}
            <text
              x={paddingLeft - 18}
              y={paddingTop - 14}
              textAnchor="end"
              className="text-[10px] font-bold uppercase fill-blue-700 tracking-wider"
            >
              mm
            </text>
            <text
              x={width - paddingRight + 18}
              y={paddingTop - 14}
              textAnchor="start"
              className="text-[10px] font-bold uppercase fill-rose-600 tracking-wider"
            >
              °C
            </text>

            {/* Resaltado del mes seleccionado / en hover */}
            {activeIdx !== null && (
              <rect
                x={getX(activeIdx) - barWidth}
                y={paddingTop}
                width={barWidth * 2}
                height={plotHeight}
                fill="#f1f5f9"
                opacity="0.85"
                rx="4"
              />
            )}

            {/* Barras de Precipitación Mensual */}
            {monthly.map((m, i) => {
              const x = getX(i) - barWidth / 2;
              const y = getYPrecip(m.precipitationMm);
              const barH = paddingTop + plotHeight - y;
              const isHovered = activeIdx === i;

              return (
                <g
                  key={`bar-${i}`}
                  onMouseEnter={() => setHoveredIdx(i)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  onClick={() => setSelectedIdx((prev) => (prev === i ? null : i))}
                  className="cursor-pointer transition-opacity"
                >
                  <rect
                    x={x}
                    y={m.precipitationMm > 0 ? y : paddingTop + plotHeight}
                    width={barWidth}
                    height={m.precipitationMm > 0 ? Math.max(2, barH) : 0}
                    fill={isHovered ? `url(#${chartId}-barHover)` : `url(#${chartId}-barGradient)`}
                    rx="3"
                    className="transition-all duration-150"
                  />
                  {/* Valor de precipitación sobre la barra */}
                  <text
                    x={getX(i)}
                    y={Math.max(paddingTop + 12, y - 5)}
                    textAnchor="middle"
                    className={`text-[9.5px] font-mono transition-opacity ${
                      isHovered
                        ? 'fill-blue-900 font-bold opacity-100'
                        : 'fill-slate-500 opacity-80'
                    }`}
                  >
                    {m.precipitationMm > 0 && m.precipitationMm < 10
                      ? m.precipitationMm.toFixed(1)
                      : Math.round(m.precipitationMm)}
                  </text>
                </g>
              );
            })}

            {/* Líneas de Temperatura */}
            {/* 1. Temp Máxima */}
            <path
              d={maxPath}
              fill="none"
              stroke="#ef4444"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* 2. Temp Media */}
            <path
              d={avgPath}
              fill="none"
              stroke="#f59e0b"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray="4 2"
            />
            {/* 3. Temp Mínima */}
            <path
              d={minPath}
              fill="none"
              stroke="#0284c7"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {/* Puntos y Nodos de Temperatura en cada mes */}
            {monthly.map((m, i) => {
              const cx = getX(i);
              const yMax = getYTemp(m.tempMax);
              const yAvg = getYTemp(m.tempAvg);
              const yMin = getYTemp(m.tempMin);
              const isHovered = hoveredIdx === i;

              return (
                <g key={`nodes-${i}`}>
                  {/* Línea vertical conectora en hover */}
                  {isHovered && (
                    <line
                      x1={cx}
                      y1={paddingTop}
                      x2={cx}
                      y2={paddingTop + plotHeight}
                      stroke="#64748b"
                      strokeDasharray="2 2"
                      strokeWidth="1"
                    />
                  )}

                  {/* Punto Máxima */}
                  <circle
                    cx={cx}
                    cy={yMax}
                    r={isHovered ? 5 : 3.5}
                    fill="#ffffff"
                    stroke="#ef4444"
                    strokeWidth={isHovered ? 3 : 2}
                  />

                  {/* Punto Media */}
                  <circle
                    cx={cx}
                    cy={yAvg}
                    r={isHovered ? 4 : 2.5}
                    fill="#f59e0b"
                  />

                  {/* Punto Mínima */}
                  <circle
                    cx={cx}
                    cy={yMin}
                    r={isHovered ? 5 : 3.5}
                    fill="#ffffff"
                    stroke="#0284c7"
                    strokeWidth={isHovered ? 3 : 2}
                  />

                  {/* Rótulo de mes en el eje X */}
                  <text
                    x={cx}
                    y={height - paddingBottom + 18}
                    textAnchor="middle"
                    className={`text-[11px] font-medium transition-colors ${
                      isHovered
                        ? 'fill-indigo-600 font-bold'
                        : 'fill-slate-600'
                    }`}
                  >
                    {m.month}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {/* Tarjeta de Detalle del Mes (Tooltip o cuadro activo) */}
      <div className="mt-3 bg-slate-50 rounded-lg border border-slate-200/80 p-3 text-xs">
        {activeMonth ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center space-x-2">
              <span className="px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 font-bold">
                {activeMonthFullName}
              </span>
              <span className="text-slate-600">Detalle mensual del ciclo:</span>
            </div>
            <div className="flex flex-wrap items-center gap-4 font-mono">
              <span className="text-blue-700 font-semibold">
                Precipitación: <strong className="text-blue-900">{activeMonth.precipitationMm} mm</strong>
              </span>
              <span className="text-rose-700">
                T. Máx: <strong>{activeMonth.tempMax}°C</strong>
              </span>
              <span className="text-amber-700">
                T. Media: <strong>{activeMonth.tempAvg}°C</strong>
              </span>
              <span className="text-sky-700">
                T. Mín: <strong>{activeMonth.tempMin}°C</strong>
              </span>
              <span className="text-slate-500 text-[11px] font-sans">
                Oscilación: {(activeMonth.tempMax - activeMonth.tempMin).toFixed(1)}°C
              </span>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 text-slate-500 text-[11px]">
            <div className="flex items-center space-x-2">
              <Info className="w-3.5 h-3.5 text-blue-500 shrink-0" />
              <span>Pasa el cursor o toca cualquier mes para inspeccionar los valores numéricos puntuales.</span>
            </div>
            <div className="flex flex-wrap items-center gap-3 font-mono">
              <span>Lluvia Anual: <strong className="text-blue-700">{climate.annualPrecipitation} mm</strong></span>
              <span>T. Media Anual: <strong className="text-amber-700">{climate.annualMeanTemp}°C</strong></span>
              <span>HR Media: <strong className="text-slate-700">{climate.avgHumidity !== null ? `${climate.avgHumidity}%` : 'N/D'}</strong></span>
            </div>
          </div>
        )}
      </div>

      {/* Estadísticas de extremos y estacionalidad */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mt-3 pt-3 border-t border-slate-100 text-xs">
        <div className="bg-blue-50/60 p-2.5 rounded-lg border border-blue-100">
          <span className="text-[11px] text-blue-700 font-semibold block">Mes Más Lluvioso</span>
          <span className="font-bold text-slate-800 text-sm">{wettestMonth?.month}</span>
          <span className="text-[11px] text-slate-500 block font-mono mt-0.5">{wettestMonth?.precipitationMm} mm</span>
        </div>
        <div className="bg-amber-50/60 p-2.5 rounded-lg border border-amber-100">
          <span className="text-[11px] text-amber-800 font-semibold block">Mes Más Seco</span>
          <span className="font-bold text-slate-800 text-sm">{driestMonth?.month}</span>
          <span className="text-[11px] text-slate-500 block font-mono mt-0.5">{driestMonth?.precipitationMm} mm</span>
        </div>
        <div className="bg-rose-50/60 p-2.5 rounded-lg border border-rose-100">
          <span className="text-[11px] text-rose-700 font-semibold block">Mes Más Cálido</span>
          <span className="font-bold text-slate-800 text-sm">{warmestMonth?.month}</span>
          <span className="text-[11px] text-slate-600 block font-mono mt-0.5">
            Media: {warmestMonth?.tempAvg}°C <span className="text-slate-400">(Máx {warmestMonth?.tempMax}°)</span>
          </span>
        </div>
        <div className="bg-sky-50/60 p-2.5 rounded-lg border border-sky-100">
          <span className="text-[11px] text-sky-700 font-semibold block">Mes Más Frío</span>
          <span className="font-bold text-slate-800 text-sm">{coldestMonth?.month}</span>
          <span className="text-[11px] text-slate-600 block font-mono mt-0.5">
            Media: {coldestMonth?.tempAvg}°C <span className="text-slate-400">(Mín {coldestMonth?.tempMin}°)</span>
          </span>
        </div>
      </div>

      {/* NOTA DEL SITIO DEL CUAL SE EXPRESAN LOS VALORES */}
      <div className="mt-4 p-3.5 bg-gradient-to-r from-slate-900 to-indigo-950 text-slate-100 rounded-xl border border-slate-800 shadow-xs">
        <div className="flex items-start space-x-2.5">
          <div className="p-1.5 bg-emerald-500/20 text-emerald-400 rounded-lg shrink-0 mt-0.5">
            <Database className="w-4 h-4" />
          </div>
          <div className="flex-1 text-xs">
            <div className="flex items-center flex-wrap gap-2 mb-1">
              <span className="font-bold text-white uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
                Nota Técnica del Sitio de Registro Climatológico
              </span>
              <span className="px-1.5 py-0.5 rounded text-[10px] bg-indigo-900/60 text-indigo-200 border border-indigo-700/50">
                {meta ? `${meta.providerName}` : 'Normal OMM 1991–2020'}
              </span>
            </div>
            <p className="text-slate-300 leading-relaxed text-[11px]">
              {stationNote || climate.stationNote || (
                `Valores meteorológicos correspondientes a la celda geográfica de ${localityName || 'el sitio de estudio'}, clasificados conforme a Enriqueta García (UNAM / CONABIO).`
              )}
            </p>
            {meta?.tempRangeMethod === 'diurnal_range_derived' && (
              <p className="text-amber-300/90 leading-relaxed text-[10.5px] mt-1.5">
                Nota de respaldo MERRA-2: T. Máx y T. Mín medias diarias derivadas de T. Media y amplitud térmica diurna media mensual (T2M ± T2M_RANGE / 2), evitando los extremos absolutos de NASA POWER.
              </p>
            )}
            <div className="mt-2 pt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between text-[10px] text-slate-400 gap-2">
              <span>
                Resolución de malla: {meta?.spatialResolution || 'Verificada'}
                {meta?.gridElevationMeters !== null && meta?.gridElevationMeters !== undefined
                  ? ` • Cota celda: ${meta.gridElevationMeters} m`
                  : ''}
              </span>
              <span>Periodo: {meta?.period || 'Normal OMM 1991–2020 (30 años)'}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
