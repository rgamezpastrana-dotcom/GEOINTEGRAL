import React, { useState } from 'react';
import type { ProfileSamplePoint, TopographicProfileResult } from '../../types/terrain';

interface ProfileChartProps {
  profile: TopographicProfileResult;
  onHoverSample: (sample: ProfileSamplePoint | null) => void;
}

export const ProfileChart: React.FC<ProfileChartProps> = ({
  profile,
  onHoverSample,
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const width = 760;
  const height = 270;
  const padL = 62;
  const padR = 24;
  const padT = 22;
  const padB = 42;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const minE = profile.minElevationM ?? 0;
  const maxE = profile.maxElevationM ?? 100;
  const spanE = Math.max(8, maxE - minE);
  const yMin = minE - spanE * 0.08;
  const yMax = maxE + spanE * 0.12;
  const maxD = Math.max(1, profile.totalHorizontalM);

  const toX = (distM: number) => padL + (distM / maxD) * plotW;
  const toY = (z: number) => padT + plotH - ((z - yMin) / (yMax - yMin)) * plotH;

  // Construir segmentos continuos respetando huecos NoData
  const runs: Array<Array<{ x: number; y: number }>> = [];
  let current: Array<{ x: number; y: number }> = [];
  for (const s of profile.samples) {
    if (s.elevationM === null) {
      if (current.length >= 2) runs.push(current);
      current = [];
    } else {
      current.push({ x: toX(s.distanceHorizontalM), y: toY(s.elevationM) });
    }
  }
  if (current.length >= 2) runs.push(current);

  const hoveredSample =
    hoveredIdx !== null ? profile.samples[hoveredIdx] ?? null : null;

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * width;
    const clampedX = Math.max(padL, Math.min(padL + plotW, relX));
    const targetDist = ((clampedX - padL) / plotW) * maxD;

    // Buscar muestra más cercana por distancia horizontal
    let bestIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < profile.samples.length; i++) {
      const diff = Math.abs(profile.samples[i].distanceHorizontalM - targetDist);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      }
    }
    setHoveredIdx(bestIdx);
    onHoverSample(profile.samples[bestIdx] ?? null);
  };

  const handleMouseLeave = () => {
    setHoveredIdx(null);
    onHoverSample(null);
  };

  return (
    <div className="bg-white rounded-lg border border-slate-200 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-xs">
        <span className="font-bold text-slate-900 uppercase tracking-wide">
          Perfil Altimétrico Interactivo
        </span>
        {hoveredSample ? (
          <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums text-[11px] text-slate-700 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded">
            <span>
              Dist:{' '}
              <strong>
                {hoveredSample.distanceHorizontalM >= 1000
                  ? `${(hoveredSample.distanceHorizontalM / 1000).toFixed(2)} km`
                  : `${Math.round(hoveredSample.distanceHorizontalM)} m`}
              </strong>
            </span>
            <span>
              Altitud:{' '}
              <strong>
                {hoveredSample.elevationM !== null
                  ? `${hoveredSample.elevationM.toFixed(1)} m`
                  : 'NoData'}
              </strong>
            </span>
            <span>
              Pendiente:{' '}
              <strong>
                {hoveredSample.slopeDeg !== null
                  ? `${hoveredSample.slopeDeg.toFixed(1)}° (${hoveredSample.slopePct?.toFixed(1)}%)`
                  : 'N/D'}
              </strong>
            </span>
          </div>
        ) : (
          <span className="text-[11px] text-slate-500">
            Desliza el cursor sobre el perfil para sincronizar la ubicación sobre el mapa
          </span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-60 cursor-crosshair select-none"
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
      >
        <defs>
          <linearGradient id="profileAreaFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#059669" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#059669" stopOpacity="0.04" />
          </linearGradient>
        </defs>

        {/* Fondo del plano */}
        <rect
          x={padL}
          y={padT}
          width={plotW}
          height={plotH}
          fill="#fcfcfd"
          stroke="#cbd5e1"
          strokeWidth={1}
        />

        {/* Líneas guía Y */}
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const val = yMin + t * (yMax - yMin);
          const y = padT + plotH - t * plotH;
          return (
            <g key={t}>
              <line
                x1={padL}
                y1={y}
                x2={padL + plotW}
                y2={y}
                stroke="#e2e8f0"
                strokeWidth={1}
              />
              <text
                x={padL - 8}
                y={y + 3.5}
                textAnchor="end"
                fontSize="10"
                fill="#475569"
                fontFamily="ui-monospace, monospace"
              >
                {Math.round(val)} m
              </text>
            </g>
          );
        })}

        {/* Líneas guía X */}
        {[0, 0.2, 0.4, 0.6, 0.8, 1].map((t) => {
          const dist = t * maxD;
          const x = padL + t * plotW;
          return (
            <g key={t}>
              <line
                x1={x}
                y1={padT}
                x2={x}
                y2={padT + plotH}
                stroke="#f1f5f9"
                strokeWidth={1}
              />
              <text
                x={x}
                y={padT + plotH + 18}
                textAnchor="middle"
                fontSize="10"
                fill="#475569"
                fontFamily="ui-monospace, monospace"
              >
                {maxD >= 2000 ? `${(dist / 1000).toFixed(2)} km` : `${Math.round(dist)} m`}
              </text>
            </g>
          );
        })}

        {/* Curva y área */}
        {runs.map((run, idx) => {
          const polyPts = run.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
          const areaD = `M ${run[0].x.toFixed(1)},${padT + plotH} L ${polyPts} L ${run[run.length - 1].x.toFixed(1)},${padT + plotH} Z`;
          return (
            <g key={idx}>
              <path d={areaD} fill="url(#profileAreaFill)" />
              <polyline
                points={polyPts}
                fill="none"
                stroke="#047857"
                strokeWidth={2.2}
              />
            </g>
          );
        })}

        {/* Cursor sincronizado */}
        {hoveredSample && (
          <g>
            <line
              x1={toX(hoveredSample.distanceHorizontalM)}
              y1={padT}
              x2={toX(hoveredSample.distanceHorizontalM)}
              y2={padT + plotH}
              stroke="#d97706"
              strokeWidth={1.5}
              strokeDasharray="4,3"
            />
            {hoveredSample.elevationM !== null && (
              <circle
                cx={toX(hoveredSample.distanceHorizontalM)}
                cy={toY(hoveredSample.elevationM)}
                r={5.5}
                fill="#f59e0b"
                stroke="#ffffff"
                strokeWidth={2}
              />
            )}
          </g>
        )}

        <text
          x={padL + plotW / 2}
          y={height - 6}
          textAnchor="middle"
          fontSize="10.5"
          fill="#64748b"
        >
          Distancia horizontal acumulada
        </text>
      </svg>
    </div>
  );
};
