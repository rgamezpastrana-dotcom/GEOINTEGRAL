import React, { useId, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarRange,
  Download,
  Droplets,
  Flame,
  Info,
  Sun,
} from 'lucide-react';
import type { ClimateData, Coordinates } from '../../types';
import type { OmbrothermicAnalysis } from '../../types/bioclimate';
import {
  bagnoulsGaussenPrecipToTempUnits,
  buildAboveThresholdPolygons,
  buildBetweenCurveSegments,
  downloadDataUrlAsPng,
  renderBagnoulsGaussenPngDataUrl,
  renderWalterLiethPngDataUrl,
  walterLiethPrecipToTempUnits,
  type ExportDpi,
} from '../../utils/bioclimate/bioclimateChartRenderer';

interface OmbrothermicDiagramsPanelProps {
  climate: ClimateData;
  ombrothermic: OmbrothermicAnalysis;
  localityName?: string;
  coordinates?: Coordinates;
  elevationMeters?: number | null;
}

const MONTH_FULL = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

function sanitizeSlug(name?: string): string {
  return (name || 'sitio')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 32) || 'sitio';
}

export const OmbrothermicDiagramsPanel: React.FC<OmbrothermicDiagramsPanelProps> = ({
  climate,
  ombrothermic,
  localityName,
  coordinates,
  elevationMeters,
}) => {
  const [diagramMode, setDiagramMode] = useState<'bagnouls_gaussen' | 'walter_lieth'>(
    'bagnouls_gaussen'
  );
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const chartId = useId();

  const activeIdx = hoveredIdx ?? selectedIdx;
  const months = ombrothermic.months;

  const handleExportPng = (dpi: ExportDpi) => {
    const meta = {
      localityName,
      coordinates,
      elevationMeters,
      sourceLabel: climate.sourceMetadata?.providerName,
      periodLabel: climate.sourceMetadata?.period,
    };
    const slug = sanitizeSlug(localityName);
    if (diagramMode === 'bagnouls_gaussen') {
      const url = renderBagnoulsGaussenPngDataUrl(climate, ombrothermic, meta, dpi);
      downloadDataUrlAsPng(url, `bagnouls_gaussen_${slug}_${dpi}dpi.png`);
    } else {
      const url = renderWalterLiethPngDataUrl(climate, ombrothermic, meta, dpi);
      downloadDataUrlAsPng(url, `walter_lieth_${slug}_${dpi}dpi.png`);
    }
  };

  // Geometría SVG compartida (viewBox 780 × 380)
  const W = 780;
  const H = 380;
  const padL = 62;
  const padR = 72;
  const padT = 36;
  const padB = 56;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const geometry = useMemo(() => {
    const isWL = diagramMode === 'walter_lieth';
    const minTemp = Math.min(0, ...months.map((m) => m.tempAvg));
    const minUnits = Math.floor(minTemp / 10) * 10;

    const precipUnits = months.map((m) =>
      isWL
        ? walterLiethPrecipToTempUnits(m.precipitationMm)
        : bagnoulsGaussenPrecipToTempUnits(m.precipitationMm)
    );

    const rawMax = Math.max(
      isWL ? 60 : 40,
      ...months.map((m, idx) => Math.max(m.tempAvg, precipUnits[idx]))
    );
    const step = isWL ? 10 : rawMax > 150 ? 20 : 10;
    const maxUnits = Math.ceil(rawMax / step) * step;
    const range = maxUnits - minUnits || 50;

    const getX = (i: number) => padL + (i + 0.5) * (plotW / 12);
    const getY = (u: number) => padT + plotH - ((u - minUnits) / range) * plotH;

    const xs = months.map((_, i) => getX(i));
    const yTemps = months.map((m) => getY(m.tempAvg));
    const yPrecips = precipUnits.map((u) => getY(u));

    const { dryPolygons, humidPolygons } = buildBetweenCurveSegments(xs, yTemps, yPrecips);
    const y100 = getY(50);
    const perhumidPolygons = isWL ? buildAboveThresholdPolygons(xs, yPrecips, y100) : [];

    const ticks: number[] = [];
    for (let u = minUnits; u <= maxUnits; u += step) ticks.push(u);

    const tempPath = xs.map((x, i) => `${i === 0 ? 'M' : 'L'} ${x} ${yTemps[i]}`).join(' ');
    const precipPath = xs.map((x, i) => `${i === 0 ? 'M' : 'L'} ${x} ${yPrecips[i]}`).join(' ');

    return {
      isWL,
      xs,
      yTemps,
      yPrecips,
      y100,
      dryPolygons,
      humidPolygons,
      perhumidPolygons,
      ticks,
      getY,
      tempPath,
      precipPath,
    };
  }, [diagramMode, months, padL, padT, plotH, plotW]);

  const polyToPoints = (poly: Array<[number, number]>) =>
    poly.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');

  const activeMonth = activeIdx !== null ? months[activeIdx] : null;

  return (
    <div className="space-y-4">
      {/* Cabecera + Selector de Diagrama + Descarga PNG 300 / 600 DPI */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div className="flex items-start gap-2.5">
            <div className="p-2 rounded-lg bg-amber-50 text-amber-600 border border-amber-200/70 shrink-0">
              <Sun className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wide">
                {diagramMode === 'bagnouls_gaussen'
                  ? 'Diagrama Ombrotérmico de Bagnouls-Gaussen (P = 2T)'
                  : 'Diagrama Climático de Walter-Lieth (Escala Comprimida > 100 mm)'}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {diagramMode === 'bagnouls_gaussen'
                  ? 'Relación de escalas P = 2T en todo el rango · Sombreado cálido en meses secos (P ≤ 2T) y diferenciación de meses no secos'
                  : 'Convenciones gráficas originales de Walter-Lieth: P = 2T hasta 100 mm, compresión 1:10 sobre 100 mm (azul oscuro perhúmedo), rayado húmedo y punteado seco'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Selector Bagnouls-Gaussen vs Walter-Lieth */}
            <div className="inline-flex rounded-lg bg-slate-100 p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setDiagramMode('bagnouls_gaussen')}
                className={`px-3 py-1.5 rounded-md transition cursor-pointer ${
                  diagramMode === 'bagnouls_gaussen'
                    ? 'bg-white text-amber-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Bagnouls-Gaussen
              </button>
              <button
                type="button"
                onClick={() => setDiagramMode('walter_lieth')}
                className={`px-3 py-1.5 rounded-md transition cursor-pointer ${
                  diagramMode === 'walter_lieth'
                    ? 'bg-white text-blue-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Walter-Lieth
              </button>
            </div>

            {/* Exportación PNG 300 / 600 DPI */}
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() => handleExportPng(300)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-white transition cursor-pointer"
                title="Descargar diagrama actual en PNG de alta resolución (300 DPI)"
              >
                <Download className="w-3.5 h-3.5" />
                <span>PNG 300 DPI</span>
              </button>
              <button
                type="button"
                onClick={() => handleExportPng(600)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 transition cursor-pointer"
                title="Descargar diagrama actual en PNG de resolución editorial (600 DPI)"
              >
                <Download className="w-3.5 h-3.5" />
                <span>600 DPI</span>
              </button>
            </div>
          </div>
        </div>

        {/* Leyenda gráfica */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs bg-slate-50 px-3 py-2 rounded-lg border border-slate-200/80">
          <div className="flex items-center gap-1.5">
            <span className="w-4 h-0.5 bg-red-600 inline-block" />
            <span className="font-medium text-red-800">Temperatura media T (°C)</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-4 h-0.5 bg-blue-600 inline-block" />
            <span className="font-medium text-blue-800">Precipitación P (mm)</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3.5 h-3.5 rounded-xs bg-amber-400/60 border border-amber-600 inline-block" />
            <span className="font-medium text-amber-900">Periodo seco (P ≤ 2T)</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3.5 h-3.5 rounded-xs bg-blue-400/30 border border-blue-600 inline-block" />
            <span className="font-medium text-blue-900">
              {diagramMode === 'walter_lieth'
                ? 'Periodo húmedo (2T < P ≤ 100 mm)'
                : 'Periodo no seco (P > 2T)'}
            </span>
          </div>
          {diagramMode === 'walter_lieth' && (
            <div className="flex items-center gap-1.5">
              <span className="w-3.5 h-3.5 rounded-xs bg-blue-900 inline-block" />
              <span className="font-medium text-slate-800">
                Precipitación abundante (P &gt; 100 mm, escala 1:10)
              </span>
            </div>
          )}
        </div>

        {/* SVG Interactivo */}
        <div className="relative w-full overflow-x-auto bg-slate-50/50 rounded-xl border border-slate-100 p-2">
          <div className="min-w-[660px]">
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto select-none overflow-visible">
              <defs>
                <pattern
                  id={`${chartId}-wl-hatch`}
                  width="6"
                  height="6"
                  patternUnits="userSpaceOnUse"
                >
                  <rect width="6" height="6" fill="rgba(59,130,246,0.16)" />
                  <line x1="3" y1="0" x2="3" y2="6" stroke="rgba(37,99,235,0.55)" strokeWidth="1.2" />
                </pattern>
                <pattern
                  id={`${chartId}-wl-dots`}
                  width="8"
                  height="8"
                  patternUnits="userSpaceOnUse"
                >
                  <rect width="8" height="8" fill="rgba(245,158,11,0.42)" />
                  <circle cx="4" cy="4" r="1" fill="rgba(180,83,9,0.55)" />
                </pattern>
              </defs>

              {/* Fondo del área de trazado */}
              <rect x={padL} y={padT} width={plotW} height={plotH} fill="#ffffff" />

              {/* Líneas de guía y ticks */}
              {geometry.ticks.map((u) => {
                const y = geometry.getY(u);
                const isZero = u === 0;
                const isWlBreak = geometry.isWL && u === 50;
                const pVal = geometry.isWL
                  ? u <= 50
                    ? u * 2
                    : 100 + (u - 50) * 10
                  : u * 2;
                return (
                  <g key={`tick-${u}`}>
                    <line
                      x1={padL}
                      y1={y}
                      x2={padL + plotW}
                      y2={y}
                      stroke={isZero ? '#334155' : isWlBreak ? '#1e40af' : '#e2e8f0'}
                      strokeWidth={isZero ? 1.4 : isWlBreak ? 1.3 : 0.9}
                      strokeDasharray={isZero || isWlBreak ? undefined : '3 3'}
                    />
                    {(!geometry.isWL || u <= 50) && (
                      <text
                        x={padL - 8}
                        y={y + 3.5}
                        textAnchor="end"
                        className="text-[10px] font-mono font-semibold fill-red-700"
                      >
                        {u}°
                      </text>
                    )}
                    {u >= 0 && (
                      <text
                        x={padL + plotW + 8}
                        y={y + 3.5}
                        textAnchor="start"
                        className={`text-[10px] font-mono font-semibold ${
                          geometry.isWL && u > 50 ? 'fill-blue-950' : 'fill-blue-700'
                        }`}
                      >
                        {pVal} mm
                      </text>
                    )}
                  </g>
                );
              })}

              {/* Títulos de ejes */}
              <text
                x={padL - 8}
                y={padT - 12}
                textAnchor="end"
                className="text-[10px] font-bold uppercase fill-red-700"
              >
                T (°C)
              </text>
              <text
                x={padL + plotW + 8}
                y={padT - 12}
                textAnchor="start"
                className="text-[10px] font-bold uppercase fill-blue-700"
              >
                {geometry.isWL ? 'P (mm) [WL]' : 'P (mm) [P=2T]'}
              </text>

              {/* Polígonos húmedos */}
              {geometry.humidPolygons.map((poly, idx) => (
                <polygon
                  key={`hum-${idx}`}
                  points={polyToPoints(poly)}
                  fill={geometry.isWL ? `url(#${chartId}-wl-hatch)` : 'rgba(59,130,246,0.22)'}
                />
              ))}

              {/* Polígonos perhúmedos (>100 mm) en Walter-Lieth */}
              {geometry.perhumidPolygons.map((poly, idx) => (
                <polygon
                  key={`per-${idx}`}
                  points={polyToPoints(poly)}
                  fill="#1e3a8a"
                />
              ))}

              {/* Polígonos secos (P <= 2T) */}
              {geometry.dryPolygons.map((poly, idx) => (
                <polygon
                  key={`dry-${idx}`}
                  points={polyToPoints(poly)}
                  fill={geometry.isWL ? `url(#${chartId}-wl-dots)` : 'rgba(245,158,11,0.45)'}
                />
              ))}

              {/* Aviso de compresión > 100 mm en Walter-Lieth */}
              {geometry.isWL && (
                <text
                  x={padL + plotW - 6}
                  y={geometry.y100 - 5}
                  textAnchor="end"
                  className="text-[9px] font-bold fill-blue-900"
                >
                  ▲ Escala comprimida 1:10 (&gt; 100 mm)
                </text>
              )}

              {/* Columna resaltada de mes activo */}
              {activeIdx !== null && (
                <rect
                  x={geometry.xs[activeIdx] - plotW / 24}
                  y={padT}
                  width={plotW / 12}
                  height={plotH}
                  fill="#0f172a"
                  opacity="0.06"
                />
              )}

              {/* Curvas principales */}
              <path d={geometry.precipPath} fill="none" stroke="#2563eb" strokeWidth="2.6" />
              <path d={geometry.tempPath} fill="none" stroke="#dc2626" strokeWidth="2.6" />

              {/* Puntos y zonas interactivas por mes */}
              {months.map((m, i) => {
                const cx = geometry.xs[i];
                const isSelected = selectedIdx === i;
                const isActive = activeIdx === i;
                return (
                  <g
                    key={`m-${i}`}
                    onMouseEnter={() => setHoveredIdx(i)}
                    onMouseLeave={() => setHoveredIdx(null)}
                    onClick={() => setSelectedIdx((prev) => (prev === i ? null : i))}
                    className="cursor-pointer"
                  >
                    {/* Área invisible de interacción */}
                    <rect
                      x={cx - plotW / 24}
                      y={padT}
                      width={plotW / 12}
                      height={plotH + 34}
                      fill="transparent"
                    />
                    <circle
                      cx={cx}
                      cy={geometry.yPrecips[i]}
                      r={isActive ? 5 : 3.5}
                      fill="#ffffff"
                      stroke="#2563eb"
                      strokeWidth="2"
                    />
                    <circle
                      cx={cx}
                      cy={geometry.yTemps[i]}
                      r={isActive ? 5 : 3.5}
                      fill="#ffffff"
                      stroke="#dc2626"
                      strokeWidth="2"
                    />
                    {/* Etiqueta de mes con franja de estado seco */}
                    {m.isDry && (
                      <rect
                        x={cx - plotW / 26}
                        y={padT + plotH + 4}
                        width={plotW / 13}
                        height={20}
                        rx="3"
                        fill="rgba(245,158,11,0.28)"
                        stroke={isSelected ? '#b45309' : 'none'}
                        strokeWidth="1.2"
                      />
                    )}
                    {!m.isDry && isSelected && (
                      <rect
                        x={cx - plotW / 26}
                        y={padT + plotH + 4}
                        width={plotW / 13}
                        height={20}
                        rx="3"
                        fill="rgba(37,99,235,0.12)"
                        stroke="#1d4ed8"
                        strokeWidth="1.2"
                      />
                    )}
                    <text
                      x={cx}
                      y={padT + plotH + 17}
                      textAnchor="middle"
                      className={`text-[10.5px] font-bold ${
                        m.isDry ? 'fill-amber-900' : 'fill-slate-700'
                      }`}
                    >
                      {m.month}
                    </text>
                    <text
                      x={cx}
                      y={padT + plotH + 34}
                      textAnchor="middle"
                      className="text-[8.5px] font-mono fill-slate-500"
                    >
                      {m.isDry ? 'Seco' : m.walterLiethRegime === 'perhumid' && geometry.isWL ? '>100' : 'Húm.'}
                    </text>
                  </g>
                );
              })}

              {/* Marco del área de trazado */}
              <rect
                x={padL}
                y={padT}
                width={plotW}
                height={plotH}
                fill="none"
                stroke="#94a3b8"
                strokeWidth="1.1"
              />
            </svg>
          </div>
        </div>

        {/* Barra de inspección interactiva (Tooltip fijo / selección de mes) */}
        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          {activeMonth && activeIdx !== null ? (
            <>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-bold text-slate-900">
                  {MONTH_FULL[activeIdx]}
                  {selectedIdx === activeIdx ? ' (fijado — clic para soltar)' : ''}
                </span>
                <span className="font-mono text-red-700">
                  T: <strong>{activeMonth.tempAvg.toFixed(1)} °C</strong> (2T = {activeMonth.twoT.toFixed(1)} mm-eq)
                </span>
                <span className="font-mono text-blue-700">
                  P: <strong>{activeMonth.precipitationMm.toFixed(1)} mm</strong>
                </span>
                <span className="font-mono text-amber-800">
                  Déficit ombrotérmico: <strong>{activeMonth.ombrothermicDeficitMm.toFixed(1)} mm</strong>
                </span>
              </div>
              <span
                className={`px-2 py-0.5 rounded text-[11px] font-bold shrink-0 self-start sm:self-auto ${
                  activeMonth.isDry
                    ? 'bg-amber-100 text-amber-900 border border-amber-300'
                    : activeMonth.walterLiethRegime === 'perhumid'
                      ? 'bg-blue-900 text-white'
                      : 'bg-blue-100 text-blue-800 border border-blue-200'
                }`}
              >
                {activeMonth.isDry
                  ? activeMonth.isEqualityBoundary
                    ? 'Mes seco (frontera P = 2T)'
                    : 'Mes seco (P ≤ 2T)'
                  : activeMonth.isSubZeroTemp
                    ? 'No seco (T < 0 °C)'
                    : activeMonth.walterLiethRegime === 'perhumid'
                      ? 'Perhúmedo (P > 100 mm)'
                      : 'Mes húmedo (P > 2T)'}
              </span>
            </>
          ) : (
            <span className="text-slate-500">
              Pase el cursor o haga clic en cualquier mes del diagrama para inspeccionar T, 2T, P y el déficit ombrotérmico mensual.
            </span>
          )}
        </div>

        {/* Aviso específico de Walter-Lieth sobre heladas */}
        {diagramMode === 'walter_lieth' && (
          <div className="p-2.5 rounded-lg bg-blue-50 border border-blue-200 text-[11px] text-blue-950 flex items-start gap-2">
            <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
            <span>
              <strong>Convención de heladas (Walter-Lieth):</strong> No se representan barras de heladas seguras ni probables porque la serie consultada entrega medias mensuales de temperaturas mínimas diarias y no el mínimo absoluto diario requerido para definir meses con helada segura/probable en Walter-Lieth.
            </span>
          </div>
        )}
      </div>

      {/* SECCIÓN 2: INDICADORES OMBROTÉRMICOS AUTOMÁTICOS */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-4">
        <div className="flex items-center gap-2 pb-2.5 border-b border-slate-100">
          <CalendarRange className="w-4 h-4 text-amber-600" />
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
            Indicadores Ombrotérmicos Automáticos (Criterio P ≤ 2T)
          </h4>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200">
            <div className="text-[10px] font-bold uppercase tracking-wider text-amber-800">
              Meses Secos / No Secos
            </div>
            <div className="text-lg font-mono font-extrabold text-amber-950 mt-0.5">
              {ombrothermic.dryMonthsCount} <span className="text-xs font-normal text-slate-500">/ {ombrothermic.nonDryMonthsCount}</span>
            </div>
            <div className="text-[11px] text-amber-900 mt-0.5">
              {ombrothermic.dryMonthsPercentage}% del año seco
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Periodos Secos
            </div>
            <div className="text-lg font-mono font-extrabold text-slate-900 mt-0.5">
              {ombrothermic.dryPeriodsCount}
            </div>
            <div className="text-[11px] text-slate-600 mt-0.5">
              Máx. consecutivo: <strong>{ombrothermic.maxConsecutiveDryMonths}</strong> {ombrothermic.maxConsecutiveDryMonths === 1 ? 'mes' : 'meses'}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-orange-50/70 border border-orange-200">
            <div className="text-[10px] font-bold uppercase tracking-wider text-orange-800 flex items-center gap-1">
              <Flame className="w-3 h-3" />
              Mayor Déficit Ombrotérmico
            </div>
            <div className="text-lg font-mono font-extrabold text-orange-950 mt-0.5">
              {ombrothermic.peakDeficitMonth
                ? `${ombrothermic.peakDeficitMonth.month} (${ombrothermic.peakDeficitMonth.deficitMm.toFixed(1)} mm)`
                : 'Sin déficit (0 mm)'}
            </div>
            <div className="text-[11px] text-orange-800 mt-0.5">
              Máx. mensual de máx(0, 2T − P)
            </div>
          </div>

          <div className="p-3 rounded-xl bg-rose-50/70 border border-rose-200">
            <div className="text-[10px] font-bold uppercase tracking-wider text-rose-800">
              Déficit Ombrotérmico Acumulado
            </div>
            <div className="text-lg font-mono font-extrabold text-rose-950 mt-0.5">
              {ombrothermic.cumulativeOmbrothermicDeficitMm.toFixed(1)} mm
            </div>
            <div className="text-[11px] text-rose-800 mt-0.5">
              Σ máx(0, 2T − P) anual
            </div>
          </div>
        </div>

        {/* Detalle de inicio y final de cada periodo seco (reconociendo cruce Dic–Ene) */}
        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
          <div className="font-bold text-slate-800 mb-1.5 flex items-center gap-1.5">
            <Droplets className="w-3.5 h-3.5 text-amber-600" />
            <span>Periodos secos detectados (inicio y final, incluyendo continuidad Dic–Ene):</span>
          </div>
          {ombrothermic.dryPeriods.length === 0 ? (
            <p className="text-slate-600 text-[11px]">
              No se presentan meses ombrotérmicamente secos (P &gt; 2T en los 12 meses del año).
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {ombrothermic.dryPeriods.map((p, i) => (
                <span
                  key={`${p.startMonthIndex}-${i}`}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-100/80 text-amber-950 border border-amber-300 font-medium text-[11px]"
                >
                  <strong>Periodo {i + 1}:</strong> {p.label}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Tabla compacta mensual de P, 2T y déficit ombrotérmico */}
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-[11px] text-left">
            <thead className="bg-slate-100 text-slate-700 font-semibold border-b border-slate-200">
              <tr>
                <th className="px-2.5 py-2">Variable</th>
                {months.map((m, i) => (
                  <th
                    key={m.month}
                    onClick={() => setSelectedIdx((prev) => (prev === i ? null : i))}
                    className={`px-2 py-2 text-right cursor-pointer ${
                      m.isDry ? 'bg-amber-100/70 text-amber-950' : ''
                    } ${selectedIdx === i ? 'underline font-extrabold' : ''}`}
                  >
                    {m.month}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono">
              <tr>
                <td className="px-2.5 py-1.5 font-sans font-semibold text-red-700">2T (mm-eq)</td>
                {months.map((m) => (
                  <td key={`2t-${m.monthIndex}`} className="px-2 py-1.5 text-right text-red-700">
                    {m.twoT.toFixed(1)}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="px-2.5 py-1.5 font-sans font-semibold text-blue-700">P (mm)</td>
                {months.map((m) => (
                  <td key={`p-${m.monthIndex}`} className="px-2 py-1.5 text-right text-blue-700">
                    {m.precipitationMm.toFixed(1)}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="px-2.5 py-1.5 font-sans font-semibold text-amber-800">Déf. omb.</td>
                {months.map((m) => (
                  <td
                    key={`d-${m.monthIndex}`}
                    className={`px-2 py-1.5 text-right ${
                      m.ombrothermicDeficitMm > 0
                        ? 'text-amber-900 font-bold bg-amber-50/70'
                        : 'text-slate-400'
                    }`}
                  >
                    {m.ombrothermicDeficitMm.toFixed(1)}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>

        {/* Notas metodológicas y advertencia de no interpretación como déficit físico */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-[11px]">
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-700 leading-relaxed">
            <strong className="text-slate-900 block mb-0.5">Tratamiento de igualdad (P = 2T) y T &lt; 0 °C:</strong>
            {ombrothermic.methodologyNote}
            {ombrothermic.equalityBoundaryMonths.length > 0 && (
              <span className="block mt-1 font-semibold text-amber-900">
                Meses en frontera exacta P = 2T: {ombrothermic.equalityBoundaryMonths.join(', ')}.
              </span>
            )}
          </div>
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 leading-relaxed flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <strong className="block mb-0.5">No interpretar como déficit hídrico físico:</strong>
              {ombrothermic.physicalDeficitDisclaimer}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
