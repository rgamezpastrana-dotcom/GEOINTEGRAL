import React from 'react';
import type { SurfaceAnalysisResult } from '../../types/terrain';

interface SurfaceAnalysisChartsProps {
  analysis: SurfaceAnalysisResult;
}

export const SurfaceAnalysisCharts: React.FC<SurfaceAnalysisChartsProps> = ({
  analysis,
}) => {
  const maxHistPct = Math.max(
    1,
    ...analysis.elevationHistogram.map((b) => b.percent)
  );
  const maxSlopePct = Math.max(
    1,
    ...analysis.slopeDistribution.map((b) => b.percent)
  );

  // Rosa de orientación (8 rumbos + plano)
  const compassSectors = analysis.aspectDistribution.filter(
    (a) => a.azimuthCenter !== null
  );
  const flatSector = analysis.aspectDistribution.find(
    (a) => a.azimuthCenter === null
  );
  const maxAspectPct = Math.max(1, ...compassSectors.map((s) => s.percent));

  // Curva hipsométrica (Strahler 1952)
  const hypsoPoints = analysis.hypsometricCurve
    .map((pt) => {
      const x = 36 + pt.relativeArea * 224;
      const y = 166 - pt.relativeHeight * 136;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const hypsoAreaPath =
    analysis.hypsometricCurve.length >= 2
      ? `M 36,166 L ${hypsoPoints} L 260,166 Z`
      : '';

  const hi = analysis.hypsometricIntegral;
  const hiInterpretation =
    hi === null
      ? 'No determinable'
      : hi > 0.6
        ? 'Etapa juvenil (relieve convexo / alto potencial erosivo)'
        : hi >= 0.35
          ? 'Etapa madura (equilibrio relativo)'
          : 'Etapa senil / evolucionada (relieve cóncavo / planicies)';

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {/* 1. Histograma Altitudinal */}
      <div className="bg-white rounded-lg border border-slate-200 p-4">
        <div className="flex items-baseline justify-between mb-2">
          <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
            Histograma Altitudinal
          </h4>
          <span className="text-[11px] font-mono text-slate-500 tabular-nums">
            {analysis.elevationStats
              ? `${Math.round(analysis.elevationStats.min)}–${Math.round(analysis.elevationStats.max)} m`
              : 'N/D'}
          </span>
        </div>
        <svg viewBox="0 0 320 185" className="w-full h-44">
          {/* Líneas guía horizontales */}
          {[0, 0.5, 1].map((t) => {
            const y = 150 - t * 124;
            return (
              <g key={t}>
                <line
                  x1={34}
                  y1={y}
                  x2={310}
                  y2={y}
                  stroke="#e2e8f0"
                  strokeWidth={1}
                />
                <text
                  x={30}
                  y={y + 3}
                  textAnchor="end"
                  fontSize="9"
                  fill="#64748b"
                  fontFamily="ui-monospace, monospace"
                >
                  {(t * maxHistPct).toFixed(0)}%
                </text>
              </g>
            );
          })}

          {analysis.elevationHistogram.map((bin, idx) => {
            const count = analysis.elevationHistogram.length;
            const slotW = 272 / Math.max(1, count);
            const barW = Math.max(4, slotW - 3);
            const barH = (bin.percent / maxHistPct) * 124;
            const x = 36 + idx * slotW + 1.5;
            const y = 150 - barH;
            return (
              <g key={bin.label}>
                <rect
                  x={x}
                  y={y}
                  width={barW}
                  height={Math.max(1, barH)}
                  rx={1.5}
                  fill="#059669"
                  fillOpacity={0.85}
                >
                  <title>{`${bin.label}: ${bin.percent.toFixed(1)}% (${bin.count} px)`}</title>
                </rect>
              </g>
            );
          })}

          {analysis.elevationHistogram.length > 0 && (
            <>
              <text
                x={36}
                y={168}
                fontSize="9"
                fill="#475569"
                fontFamily="ui-monospace, monospace"
              >
                {Math.round(analysis.elevationHistogram[0].from)} m
              </text>
              <text
                x={172}
                y={168}
                textAnchor="middle"
                fontSize="9"
                fill="#475569"
                fontFamily="ui-monospace, monospace"
              >
                {Math.round(
                  analysis.elevationHistogram[
                    Math.floor(analysis.elevationHistogram.length / 2)
                  ].from
                )}{' '}
                m
              </text>
              <text
                x={308}
                y={168}
                textAnchor="end"
                fontSize="9"
                fill="#475569"
                fontFamily="ui-monospace, monospace"
              >
                {Math.round(
                  analysis.elevationHistogram[
                    analysis.elevationHistogram.length - 1
                  ].to
                )}{' '}
                m
              </text>
            </>
          )}
        </svg>
      </div>

      {/* 2. Distribución de Pendientes */}
      <div className="bg-white rounded-lg border border-slate-200 p-4">
        <div className="flex items-baseline justify-between mb-2">
          <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
            Distribución de Pendientes
          </h4>
          <span className="text-[11px] font-mono text-slate-500 tabular-nums">
            Media: {analysis.slopeDegStats?.mean.toFixed(1) ?? 'N/D'}°
          </span>
        </div>
        <div className="space-y-2.5 pt-1">
          {analysis.slopeDistribution.map((cls, idx) => {
            const colors = [
              'bg-emerald-500',
              'bg-lime-500',
              'bg-amber-400',
              'bg-orange-500',
              'bg-rose-600',
              'bg-purple-800',
            ];
            return (
              <div key={cls.label} className="text-xs">
                <div className="flex items-center justify-between text-[11px] mb-0.5">
                  <span className="text-slate-700 font-medium">{cls.label}</span>
                  <span className="font-mono tabular-nums text-slate-600">
                    {cls.percent.toFixed(1)}%
                  </span>
                </div>
                <div className="w-full h-2.5 bg-slate-100 rounded-xs overflow-hidden">
                  <div
                    className={`h-full ${colors[idx] ?? 'bg-slate-600'}`}
                    style={{ width: `${Math.max(0.5, (cls.percent / maxSlopePct) * 100)}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 3. Rosa de Orientaciones de Laderas */}
      <div className="bg-white rounded-lg border border-slate-200 p-4">
        <div className="flex items-baseline justify-between mb-2">
          <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
            Rosa de Orientaciones
          </h4>
          <span className="text-[11px] font-mono text-slate-500 tabular-nums">
            Plano (&lt;0.05°): {flatSector ? `${flatSector.percent.toFixed(1)}%` : '0.0%'}
          </span>
        </div>
        <div className="flex items-center justify-around gap-3">
          <svg viewBox="0 0 210 210" className="w-44 h-44 shrink-0">
            {/* Círculos concéntricos */}
            {[25, 50, 75].map((r) => (
              <circle
                key={r}
                cx={105}
                cy={105}
                r={r}
                fill="none"
                stroke="#e2e8f0"
                strokeWidth={1}
              />
            ))}
            <line x1={105} y1={24} x2={105} y2={186} stroke="#e2e8f0" strokeWidth={1} />
            <line x1={24} y1={105} x2={186} y2={105} stroke="#e2e8f0" strokeWidth={1} />

            {/* Pétalos de 45° para cada sector cardinal */}
            {compassSectors.map((sec) => {
              const az = sec.azimuthCenter ?? 0;
              const radius = 8 + (sec.percent / maxAspectPct) * 67;
              const a1 = ((az - 20 - 90) * Math.PI) / 180;
              const a2 = ((az + 20 - 90) * Math.PI) / 180;
              const x1 = 105 + radius * Math.cos(a1);
              const y1 = 105 + radius * Math.sin(a1);
              const x2 = 105 + radius * Math.cos(a2);
              const y2 = 105 + radius * Math.sin(a2);
              const d = `M 105,105 L ${x1.toFixed(1)},${y1.toFixed(1)} A ${radius.toFixed(1)},${radius.toFixed(1)} 0 0,1 ${x2.toFixed(1)},${y2.toFixed(1)} Z`;
              return (
                <path
                  key={sec.sector}
                  d={d}
                  fill="#0284c7"
                  fillOpacity={0.72}
                  stroke="#0369a1"
                  strokeWidth={1}
                >
                  <title>{`${sec.label}: ${sec.percent.toFixed(1)}%`}</title>
                </path>
              );
            })}

            {/* Etiquetas cardinales */}
            <text x={105} y={16} textAnchor="middle" fontSize="11" fontWeight="700" fill="#0f172a">N</text>
            <text x={196} y={109} textAnchor="middle" fontSize="11" fontWeight="700" fill="#0f172a">E</text>
            <text x={105} y={202} textAnchor="middle" fontSize="11" fontWeight="700" fill="#0f172a">S</text>
            <text x={14} y={109} textAnchor="middle" fontSize="11" fontWeight="700" fill="#0f172a">O</text>
          </svg>

          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] font-mono tabular-nums text-slate-700">
            {compassSectors.map((sec) => (
              <div key={sec.sector} className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900">{sec.sector}</span>
                <span className="text-slate-600">{sec.percent.toFixed(1)}%</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 4. Curva Hipsométrica e Integral Hipsométrica */}
      <div className="bg-white rounded-lg border border-slate-200 p-4">
        <div className="flex items-baseline justify-between mb-1">
          <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
            Curva Hipsométrica (Strahler)
          </h4>
          <span className="text-[11px] font-mono font-semibold text-emerald-700 tabular-nums">
            HI = {hi !== null ? hi.toFixed(3) : 'N/D'}
          </span>
        </div>
        <p className="text-[11px] text-slate-500 mb-2">{hiInterpretation}</p>
        <svg viewBox="0 0 280 192" className="w-full h-40">
          {/* Cuadrícula */}
          {[0, 0.25, 0.5, 0.75, 1].map((v) => {
            const x = 36 + v * 224;
            const y = 166 - v * 136;
            return (
              <g key={v}>
                <line x1={36} y1={y} x2={260} y2={y} stroke="#f1f5f9" strokeWidth={1} />
                <line x1={x} y1={30} x2={x} y2={166} stroke="#f1f5f9" strokeWidth={1} />
              </g>
            );
          })}

          {/* Diagonal de referencia (HI = 0.5) */}
          <line
            x1={36}
            y1={30}
            x2={260}
            y2={166}
            stroke="#cbd5e1"
            strokeDasharray="4,4"
            strokeWidth={1}
          />

          {hypsoAreaPath && (
            <path d={hypsoAreaPath} fill="#10b981" fillOpacity={0.18} />
          )}
          {hypsoPoints && (
            <polyline
              points={hypsoPoints}
              fill="none"
              stroke="#047857"
              strokeWidth={2.2}
            />
          )}

          {/* Ejes */}
          <line x1={36} y1={30} x2={36} y2={166} stroke="#64748b" strokeWidth={1.2} />
          <line x1={36} y1={166} x2={260} y2={166} stroke="#64748b" strokeWidth={1.2} />

          <text x={32} y={34} textAnchor="end" fontSize="9" fill="#475569" fontFamily="ui-monospace, monospace">1.0</text>
          <text x={32} y={102} textAnchor="end" fontSize="9" fill="#475569" fontFamily="ui-monospace, monospace">0.5</text>
          <text x={32} y={168} textAnchor="end" fontSize="9" fill="#475569" fontFamily="ui-monospace, monospace">0.0</text>
          <text x={148} y={184} textAnchor="middle" fontSize="9.5" fill="#475569">
            Área relativa acumulada (a/A)
          </text>
          <text
            x={12}
            y={98}
            textAnchor="middle"
            fontSize="9.5"
            fill="#475569"
            transform="rotate(-90 12 98)"
          >
            Altura rel. (h/H)
          </text>
        </svg>
      </div>
    </div>
  );
};
