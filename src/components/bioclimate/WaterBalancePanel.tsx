import React, { useState } from 'react';
import {
  AlertTriangle,
  CalendarRange,
  Download,
  Droplets,
  Info,
  Scale,
  SlidersHorizontal,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { ClimateData, Coordinates } from '../../types';
import type {
  AllEt0MethodsResult,
  Et0Method,
  WaterBalanceAnalysis,
} from '../../types/bioclimate';
import {
  downloadDataUrlAsPng,
  renderWaterBalancePngDataUrl,
  type ExportDpi,
} from '../../utils/bioclimate/bioclimateChartRenderer';

interface WaterBalancePanelProps {
  climate: ClimateData;
  waterBalance: WaterBalanceAnalysis;
  et0Methods: AllEt0MethodsResult;
  selectedEt0Method: Et0Method;
  onSelectEt0Method: (method: Et0Method) => void;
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

export const WaterBalancePanel: React.FC<WaterBalancePanelProps> = ({
  climate,
  waterBalance,
  et0Methods,
  selectedEt0Method,
  onSelectEt0Method,
  localityName,
  coordinates,
  elevationMeters,
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const activeIdx = hoveredIdx ?? selectedIdx;
  const activeEt0 = et0Methods[selectedEt0Method];

  const handleExportPng = (dpi: ExportDpi) => {
    if (!waterBalance.available) return;
    const slug = sanitizeSlug(localityName);
    const dataUrl = renderWaterBalancePngDataUrl(
      waterBalance,
      {
        localityName,
        coordinates,
        elevationMeters,
        sourceLabel: climate.sourceMetadata?.providerName,
        periodLabel: climate.sourceMetadata?.period,
      },
      dpi
    );
    downloadDataUrlAsPng(dataUrl, `balance_hidrico_${selectedEt0Method}_${slug}_${dpi}dpi.png`);
  };

  const methodOptions: Et0Method[] = ['open_meteo_fao', 'thornthwaite', 'hargreaves_samani'];

  // Geometría SVG para ambas gráficas (viewBox 760 × 250 cada una)
  const W = 760;
  const H1 = 245;
  const H2 = 235;
  const padL = 56;
  const padR = 24;
  const padT = 26;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH1 = H1 - padT - padB;
  const plotH2 = H2 - padT - padB;
  const getX = (i: number) => padL + (i + 0.5) * (plotW / 12);

  const maxPE = Math.max(
    20,
    ...waterBalance.months.map((m) => Math.max(m.precipitationMm, m.etpMm ?? 0))
  );
  const ceilPE = Math.ceil(maxPE / 50) * 50 || 100;
  const getY1 = (v: number) => padT + plotH1 - (Math.max(0, v) / ceilPE) * plotH1;
  const groupBarW = Math.min(22, (plotW / 12) * 0.36);

  const maxAbsBH = Math.max(
    20,
    ...waterBalance.months.map((m) => Math.abs(m.balanceMm ?? 0))
  );
  const ceilBH = Math.ceil(maxAbsBH / 50) * 50 || 100;
  const zeroY2 = padT + plotH2 / 2;
  const bhBarW = Math.min(34, (plotW / 12) * 0.54);

  const activeMonth = activeIdx !== null ? waterBalance.months[activeIdx] : null;

  return (
    <div className="space-y-4">
      {/* Cabecera + Selector de Método de Evapotranspiración + Exportación PNG */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div className="flex items-start gap-2.5">
            <div className="p-2 rounded-lg bg-sky-50 text-sky-700 border border-sky-200 shrink-0">
              <Scale className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 uppercase tracking-wide">
                Balance Hídrico Climático (BH = P − ETP)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Comparación mensual entre precipitación (P) y demanda evaporativa ({waterBalance.quantityLabel}) · Sin modelación edáfica
              </p>
            </div>
          </div>

          {waterBalance.available && (
            <div className="inline-flex items-center gap-1 self-start lg:self-auto">
              <button
                type="button"
                onClick={() => handleExportPng(300)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-white transition cursor-pointer"
                title="Descargar gráficas de balance hídrico climático en PNG (300 DPI)"
              >
                <Download className="w-3.5 h-3.5" />
                <span>PNG 300 DPI</span>
              </button>
              <button
                type="button"
                onClick={() => handleExportPng(600)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 transition cursor-pointer"
                title="Descargar gráficas de balance hídrico climático en PNG (600 DPI)"
              >
                <Download className="w-3.5 h-3.5" />
                <span>600 DPI</span>
              </button>
            </div>
          )}
        </div>

        {/* Selector de método ET0/ETP */}
        <div className="space-y-2">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
            <SlidersHorizontal className="w-3.5 h-3.5 text-sky-600" />
            Método de Evapotranspiración seleccionado:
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
                      ? 'bg-sky-50 border-sky-400 ring-1 ring-sky-300 shadow-xs'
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
          <div className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
            <strong className="text-slate-900">{activeEt0.label}:</strong> {activeEt0.limitationNote}
          </div>
        </div>
      </div>

      {/* Estado N/D cuando el método seleccionado no tiene datos suficientes */}
      {!waterBalance.available ? (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <strong className="font-bold text-sm block">
              Balance hídrico climático no disponible (N/D) con {waterBalance.methodLabel}
            </strong>
            <p className="leading-relaxed">
              {waterBalance.unavailableReason} Por rigor científico, GEOINTEGRAL no sustituye silenciosamente un método de evapotranspiración por otro; seleccione explícitamente otra alternativa arriba si desea calcular una estimación.
            </p>
          </div>
        </div>
      ) : (
        <>
          {/* Tarjetas Resumen Anual */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-xl bg-white border border-slate-200 shadow-xs">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Balance Climático Anual (P − ETP)
              </div>
              <div
                className={`text-xl font-mono font-extrabold mt-1 ${
                  (waterBalance.annualClimateBalanceMm ?? 0) >= 0 ? 'text-sky-700' : 'text-orange-700'
                }`}
              >
                {(waterBalance.annualClimateBalanceMm ?? 0) > 0 ? '+' : ''}
                {waterBalance.annualClimateBalanceMm?.toFixed(1)} mm
              </div>
              <div className="text-[10.5px] text-slate-500 mt-0.5 font-mono">
                P: {waterBalance.annualPrecipMm.toFixed(1)} · ETP: {waterBalance.annualEtpMm?.toFixed(1)} mm
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-orange-50/70 border border-orange-200 shadow-xs">
              <div className="text-[10px] font-bold uppercase tracking-wider text-orange-800 flex items-center gap-1">
                <TrendingDown className="w-3.5 h-3.5" />
                Déficit Acumulado Anual
              </div>
              <div className="text-xl font-mono font-extrabold text-orange-950 mt-1">
                {waterBalance.annualCumulativeDeficitMm?.toFixed(1)} mm
              </div>
              <div className="text-[10.5px] text-orange-800 mt-0.5">
                Σ máx(0, ETP − P)
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-sky-50/70 border border-sky-200 shadow-xs">
              <div className="text-[10px] font-bold uppercase tracking-wider text-sky-800 flex items-center gap-1">
                <TrendingUp className="w-3.5 h-3.5" />
                Excedente Acumulado Anual
              </div>
              <div className="text-xl font-mono font-extrabold text-sky-950 mt-1">
                {waterBalance.annualCumulativeSurplusMm?.toFixed(1)} mm
              </div>
              <div className="text-[10.5px] text-sky-800 mt-0.5">
                Σ máx(0, P − ETP)
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 shadow-xs">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1">
                <CalendarRange className="w-3.5 h-3.5" />
                Meses con Déficit
              </div>
              <div className="text-xl font-mono font-extrabold text-slate-900 mt-1">
                {waterBalance.deficitMonthsCount} <span className="text-xs font-normal text-slate-500">/ 12</span>
              </div>
              <div className="text-[10.5px] text-slate-600 mt-0.5">
                Máx. consecutivo: <strong>{waterBalance.maxConsecutiveDeficitMonths}</strong>{' '}
                {waterBalance.maxConsecutiveDeficitMonths === 1 ? 'mes' : 'meses'}
              </div>
            </div>
          </div>

          {/* Gráfica 1: Precipitación vs Evapotranspiración Mensual */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                <Droplets className="w-4 h-4 text-blue-600" />
                1. Precipitación (P) vs. {waterBalance.quantityLabel} (mm/mes)
              </h4>
              <div className="flex items-center gap-3 text-[11px]">
                <span className="flex items-center gap-1.5 font-medium text-blue-800">
                  <span className="w-3 h-3 rounded-xs bg-blue-600 inline-block" /> Precipitación (P)
                </span>
                <span className="flex items-center gap-1.5 font-medium text-orange-800">
                  <span className="w-3 h-3 rounded-xs bg-orange-500 inline-block" /> ET₀ / ETP
                </span>
              </div>
            </div>

            <div className="overflow-x-auto bg-slate-50/50 rounded-xl border border-slate-100 p-2">
              <div className="min-w-[640px]">
                <svg viewBox={`0 0 ${W} ${H1}`} className="w-full h-auto select-none">
                  <rect x={padL} y={padT} width={plotW} height={plotH1} fill="#ffffff" />
                  {[0, 0.25, 0.5, 0.75, 1].map((f) => {
                    const y = padT + plotH1 * (1 - f);
                    const val = Math.round(ceilPE * f);
                    return (
                      <g key={`g1-${f}`}>
                        <line
                          x1={padL}
                          y1={y}
                          x2={padL + plotW}
                          y2={y}
                          stroke={f === 0 ? '#94a3b8' : '#e2e8f0'}
                          strokeDasharray={f === 0 ? undefined : '3 3'}
                        />
                        <text
                          x={padL - 8}
                          y={y + 3.5}
                          textAnchor="end"
                          className="text-[10px] font-mono fill-slate-600 font-semibold"
                        >
                          {val}
                        </text>
                      </g>
                    );
                  })}
                  <text
                    x={padL - 8}
                    y={padT - 10}
                    textAnchor="end"
                    className="text-[9.5px] font-bold uppercase fill-slate-500"
                  >
                    mm
                  </text>

                  {waterBalance.months.map((m, i) => {
                    const cx = getX(i);
                    const yP = getY1(m.precipitationMm);
                    const yE = getY1(m.etpMm ?? 0);
                    const isAct = activeIdx === i;
                    return (
                      <g
                        key={`pe-${i}`}
                        onMouseEnter={() => setHoveredIdx(i)}
                        onMouseLeave={() => setHoveredIdx(null)}
                        onClick={() => setSelectedIdx((prev) => (prev === i ? null : i))}
                        className="cursor-pointer"
                      >
                        {isAct && (
                          <rect
                            x={cx - plotW / 24}
                            y={padT}
                            width={plotW / 12}
                            height={plotH1}
                            fill="#0f172a"
                            opacity="0.06"
                          />
                        )}
                        <rect
                          x={cx - groupBarW - 1}
                          y={yP}
                          width={groupBarW}
                          height={Math.max(1.5, padT + plotH1 - yP)}
                          fill="#2563eb"
                          opacity={isAct ? 1 : 0.85}
                          rx="2"
                        />
                        <rect
                          x={cx + 1}
                          y={yE}
                          width={groupBarW}
                          height={Math.max(1.5, padT + plotH1 - yE)}
                          fill="#ea580c"
                          opacity={isAct ? 1 : 0.85}
                          rx="2"
                        />
                        <text
                          x={cx}
                          y={padT + plotH1 + 17}
                          textAnchor="middle"
                          className={`text-[10.5px] font-bold ${
                            isAct ? 'fill-slate-950' : 'fill-slate-600'
                          }`}
                        >
                          {m.month}
                        </text>
                      </g>
                    );
                  })}
                  <rect
                    x={padL}
                    y={padT}
                    width={plotW}
                    height={plotH1}
                    fill="none"
                    stroke="#94a3b8"
                  />
                </svg>
              </div>
            </div>
          </div>

          {/* Gráfica 2: Déficit y Excedente Climático Potencial */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                2. Excedente Climático Potencial (+, P &gt; ETP) y Déficit Climático Potencial (−, ETP &gt; P)
              </h4>
              <div className="flex items-center gap-3 text-[11px]">
                <span className="flex items-center gap-1.5 font-medium text-sky-800">
                  <span className="w-3 h-3 rounded-xs bg-sky-600 inline-block" /> Excedente potencial
                </span>
                <span className="flex items-center gap-1.5 font-medium text-orange-800">
                  <span className="w-3 h-3 rounded-xs bg-orange-600 inline-block" /> Déficit potencial
                </span>
              </div>
            </div>

            <div className="overflow-x-auto bg-slate-50/50 rounded-xl border border-slate-100 p-2">
              <div className="min-w-[640px]">
                <svg viewBox={`0 0 ${W} ${H2}`} className="w-full h-auto select-none">
                  <rect x={padL} y={padT} width={plotW} height={plotH2} fill="#ffffff" />
                  {[-1, -0.5, 0, 0.5, 1].map((f) => {
                    const y = zeroY2 - f * (plotH2 / 2);
                    const val = Math.round(ceilBH * f);
                    return (
                      <g key={`g2-${f}`}>
                        <line
                          x1={padL}
                          y1={y}
                          x2={padL + plotW}
                          y2={y}
                          stroke={f === 0 ? '#0f172a' : '#e2e8f0'}
                          strokeWidth={f === 0 ? 1.4 : 0.9}
                          strokeDasharray={f === 0 ? undefined : '3 3'}
                        />
                        <text
                          x={padL - 8}
                          y={y + 3.5}
                          textAnchor="end"
                          className={`text-[10px] font-mono font-semibold ${
                            val < 0 ? 'fill-orange-700' : val > 0 ? 'fill-sky-700' : 'fill-slate-800'
                          }`}
                        >
                          {val > 0 ? `+${val}` : val}
                        </text>
                      </g>
                    );
                  })}

                  {waterBalance.months.map((m, i) => {
                    const cx = getX(i);
                    const bh = m.balanceMm ?? 0;
                    const barH = (Math.abs(bh) / ceilBH) * (plotH2 / 2);
                    const isAct = activeIdx === i;
                    return (
                      <g
                        key={`bh-${i}`}
                        onMouseEnter={() => setHoveredIdx(i)}
                        onMouseLeave={() => setHoveredIdx(null)}
                        onClick={() => setSelectedIdx((prev) => (prev === i ? null : i))}
                        className="cursor-pointer"
                      >
                        {isAct && (
                          <rect
                            x={cx - plotW / 24}
                            y={padT}
                            width={plotW / 12}
                            height={plotH2}
                            fill="#0f172a"
                            opacity="0.06"
                          />
                        )}
                        <rect
                          x={cx - bhBarW / 2}
                          y={bh >= 0 ? zeroY2 - barH : zeroY2}
                          width={bhBarW}
                          height={Math.max(1.5, barH)}
                          fill={bh >= 0 ? '#0284c7' : '#ea580c'}
                          opacity={isAct ? 1 : 0.86}
                          rx="2"
                        />
                        <text
                          x={cx}
                          y={padT + plotH2 + 17}
                          textAnchor="middle"
                          className={`text-[10.5px] font-bold ${
                            isAct ? 'fill-slate-950' : 'fill-slate-600'
                          }`}
                        >
                          {m.month}
                        </text>
                      </g>
                    );
                  })}
                  <rect
                    x={padL}
                    y={padT}
                    width={plotW}
                    height={plotH2}
                    fill="none"
                    stroke="#94a3b8"
                  />
                </svg>
              </div>
            </div>

            {/* Barra de inspección mensual sincronizada */}
            <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs flex flex-wrap items-center justify-between gap-2">
              {activeMonth && activeIdx !== null ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11.5px]">
                  <span className="font-sans font-bold text-slate-900">{MONTH_FULL[activeIdx]}:</span>
                  <span className="text-blue-700">P = {activeMonth.precipitationMm.toFixed(1)} mm</span>
                  <span className="text-orange-700">ETP = {activeMonth.etpMm?.toFixed(1)} mm</span>
                  <span
                    className={`font-bold ${
                      (activeMonth.balanceMm ?? 0) >= 0 ? 'text-sky-700' : 'text-orange-800'
                    }`}
                  >
                    BH = {(activeMonth.balanceMm ?? 0) > 0 ? '+' : ''}
                    {activeMonth.balanceMm?.toFixed(1)} mm
                  </span>
                </div>
              ) : (
                <span className="text-slate-500">
                  Pase el cursor o haga clic en un mes para inspeccionar P, ETP, balance, déficit y excedente potencial.
                </span>
              )}
            </div>
          </div>

          {/* Periodos consecutivos de déficit + Tabla mensual */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 space-y-3">
            <div className="text-xs">
              <strong className="text-slate-800 block mb-1.5">
                Periodos consecutivos de déficit climático potencial (ETP &gt; P, incluye continuidad Dic–Ene):
              </strong>
              {waterBalance.deficitPeriods.length === 0 ? (
                <span className="text-slate-600 text-[11.5px]">
                  No se registran meses con déficit climático potencial (P ≥ ETP durante todo el año).
                </span>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {waterBalance.deficitPeriods.map((p, i) => (
                    <span
                      key={`${p.startMonthIndex}-${i}`}
                      className="px-2.5 py-1 rounded-lg bg-orange-100/80 text-orange-950 border border-orange-300 text-[11px] font-medium"
                    >
                      <strong>Periodo {i + 1}:</strong> {p.label}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-100 text-slate-700 font-semibold border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2">Mes</th>
                    <th className="px-3 py-2 text-right text-blue-700">P (mm)</th>
                    <th className="px-3 py-2 text-right text-orange-700">ET₀ / ETP (mm)</th>
                    <th className="px-3 py-2 text-right text-slate-800">BH = P − ETP</th>
                    <th className="px-3 py-2 text-right text-orange-800">Déficit pot. (mm)</th>
                    <th className="px-3 py-2 text-right text-sky-800">Excedente pot. (mm)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono">
                  {waterBalance.months.map((m) => (
                    <tr key={m.month} className="hover:bg-slate-50/80">
                      <td className="px-3 py-1.5 font-sans font-medium text-slate-800">{m.month}</td>
                      <td className="px-3 py-1.5 text-right text-blue-700">{m.precipitationMm.toFixed(1)}</td>
                      <td className="px-3 py-1.5 text-right text-orange-700">{m.etpMm?.toFixed(1) ?? 'N/D'}</td>
                      <td
                        className={`px-3 py-1.5 text-right font-bold ${
                          (m.balanceMm ?? 0) >= 0 ? 'text-sky-700' : 'text-orange-800'
                        }`}
                      >
                        {m.balanceMm !== null
                          ? `${m.balanceMm > 0 ? '+' : ''}${m.balanceMm.toFixed(1)}`
                          : 'N/D'}
                      </td>
                      <td className="px-3 py-1.5 text-right text-orange-700">
                        {m.potentialDeficitMm?.toFixed(1) ?? 'N/D'}
                      </td>
                      <td className="px-3 py-1.5 text-right text-sky-700">
                        {m.potentialSurplusMm?.toFixed(1) ?? 'N/D'}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-slate-50 font-bold border-t-2 border-slate-200">
                    <td className="px-3 py-2 font-sans text-slate-900">Total Anual</td>
                    <td className="px-3 py-2 text-right text-blue-800">{waterBalance.annualPrecipMm.toFixed(1)}</td>
                    <td className="px-3 py-2 text-right text-orange-800">
                      {waterBalance.annualEtpMm?.toFixed(1) ?? 'N/D'}
                    </td>
                    <td
                      className={`px-3 py-2 text-right ${
                        (waterBalance.annualClimateBalanceMm ?? 0) >= 0 ? 'text-sky-800' : 'text-orange-900'
                      }`}
                    >
                      {waterBalance.annualClimateBalanceMm !== null
                        ? `${waterBalance.annualClimateBalanceMm > 0 ? '+' : ''}${waterBalance.annualClimateBalanceMm.toFixed(1)}`
                        : 'N/D'}
                    </td>
                    <td className="px-3 py-2 text-right text-orange-800">
                      {waterBalance.annualCumulativeDeficitMm?.toFixed(1) ?? 'N/D'}
                    </td>
                    <td className="px-3 py-2 text-right text-sky-800">
                      {waterBalance.annualCumulativeSurplusMm?.toFixed(1) ?? 'N/D'}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Aviso metodológico obligatorio: NO es balance hídrico completo del suelo */}
      <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-start gap-2.5">
        <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
        <div className="leading-relaxed">
          <strong className="font-bold block mb-0.5">
            Limitación metodológica (no es un balance hídrico completo del suelo):
          </strong>
          <span className="text-[11.5px]">{waterBalance.soilBalanceDisclaimer}</span>
        </div>
      </div>
    </div>
  );
};
