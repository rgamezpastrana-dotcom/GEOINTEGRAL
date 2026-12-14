import type { SurfaceAnalysisResult } from '../../types/terrain';

/**
 * Crea un lienzo Canvas 2D con fondo blanco y marco suave para incrustar gráficas
 * de alta resolución en el reporte PDF de Análisis de Superficies.
 */
function createChartCanvas(
  width: number,
  height: number
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('No fue posible inicializar el contexto Canvas 2D para las gráficas.');
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Marco sutil de tarjeta
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, width - 2, height - 2);

  return { canvas, ctx };
}

/**
 * 1. Histograma Altitudinal (m s.n.m. vs % de superficie)
 */
export function renderElevationHistogramCanvas(
  analysis: SurfaceAnalysisResult,
  width = 920,
  height = 640
): HTMLCanvasElement {
  const { canvas, ctx } = createChartCanvas(width, height);

  // Encabezado
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 26px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('HISTOGRAMA ALTITUDINAL', 28, 22);

  ctx.fillStyle = '#475569';
  ctx.font = '600 20px ui-monospace, monospace';
  ctx.textAlign = 'right';
  const rangeTxt = analysis.elevationStats
    ? `${Math.round(analysis.elevationStats.min)}–${Math.round(analysis.elevationStats.max)} m s.n.m.`
    : 'N/D';
  ctx.fillText(rangeTxt, width - 28, 25);

  const padL = 86;
  const padR = 32;
  const padT = 80;
  const padB = 96;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const bins = analysis.elevationHistogram;
  if (bins.length === 0) {
    ctx.fillStyle = '#64748b';
    ctx.font = '22px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Sin datos altitudinales válidos', width / 2, height / 2);
    return canvas;
  }

  const maxPct = Math.max(1, ...bins.map((b) => b.percent));

  // Líneas guía horizontales
  ctx.font = '18px ui-monospace, monospace';
  ctx.textBaseline = 'middle';
  for (let i = 0; i <= 4; i++) {
    const t = i / 4;
    const y = padT + plotH - t * plotH;
    ctx.strokeStyle = i === 0 ? '#64748b' : '#e2e8f0';
    ctx.lineWidth = i === 0 ? 2 : 1.5;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();

    ctx.fillStyle = '#475569';
    ctx.textAlign = 'right';
    ctx.fillText(`${(t * maxPct).toFixed(0)}%`, padL - 12, y);
  }

  // Eje Y vertical
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padL, padT);
  ctx.lineTo(padL, padT + plotH);
  ctx.stroke();

  // Barras del histograma
  const slotW = plotW / bins.length;
  const gap = Math.min(8, Math.max(2, slotW * 0.14));
  const barW = Math.max(4, slotW - gap);

  bins.forEach((bin, idx) => {
    const barH = Math.max(2, (bin.percent / maxPct) * plotH);
    const x = padL + idx * slotW + gap / 2;
    const y = padT + plotH - barH;

    ctx.fillStyle = '#059669';
    ctx.fillRect(x, y, barW, barH);
    ctx.strokeStyle = '#047857';
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, barW, barH);
  });

  // Etiquetas de altitud en eje X (inicio, cuartiles y fin)
  ctx.fillStyle = '#334155';
  ctx.font = '18px ui-monospace, monospace';
  ctx.textBaseline = 'top';
  const tickIndices = [
    0,
    Math.floor(bins.length / 2),
    bins.length - 1,
  ];
  tickIndices.forEach((bi, ti) => {
    const b = bins[bi];
    const labelVal = ti === 2 ? Math.round(b.to) : Math.round(b.from);
    const x =
      ti === 0
        ? padL
        : ti === 2
          ? padL + plotW
          : padL + (bi + 0.5) * slotW;
    ctx.textAlign = ti === 0 ? 'left' : ti === 2 ? 'right' : 'center';
    ctx.fillText(`${labelVal} m`, x, padT + plotH + 14);
  });

  // Títulos de ejes
  ctx.fillStyle = '#475569';
  ctx.font = '600 19px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('Elevación (m s.n.m.)', padL + plotW / 2, height - 38);

  ctx.save();
  ctx.translate(26, padT + plotH / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText('Superficie (%)', 0, 0);
  ctx.restore();

  return canvas;
}

/**
 * 2. Distribución de Pendientes (clases morfométricas en grados)
 */
export function renderSlopeDistributionCanvas(
  analysis: SurfaceAnalysisResult,
  width = 920,
  height = 640
): HTMLCanvasElement {
  const { canvas, ctx } = createChartCanvas(width, height);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 26px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('DISTRIBUCIÓN DE PENDIENTES', 28, 22);

  ctx.fillStyle = '#475569';
  ctx.font = '600 20px ui-monospace, monospace';
  ctx.textAlign = 'right';
  ctx.fillText(
    `Media: ${analysis.slopeDegStats ? `${analysis.slopeDegStats.mean.toFixed(1)}°` : 'N/D'}`,
    width - 28,
    25
  );

  const classes = analysis.slopeDistribution;
  if (classes.length === 0) {
    ctx.fillStyle = '#64748b';
    ctx.font = '22px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Sin datos de pendiente disponibles', width / 2, height / 2);
    return canvas;
  }

  const colors = [
    '#10b981', // emerald-500
    '#84cc16', // lime-500
    '#fbbf24', // amber-400
    '#f97316', // orange-500
    '#e11d48', // rose-600
    '#6b21a8', // purple-800
  ];

  const maxPct = Math.max(1, ...classes.map((c) => c.percent));
  const padL = 32;
  const padR = 32;
  const topY = 86;
  const availH = height - topY - 40;
  const rowH = availH / classes.length;
  const barFullW = width - padL - padR;

  classes.forEach((cls, idx) => {
    const y0 = topY + idx * rowH;

    // Etiqueta de clase y porcentaje
    ctx.fillStyle = '#1e293b';
    ctx.font = '600 21px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(cls.label, padL, y0);

    ctx.fillStyle = '#334155';
    ctx.font = 'bold 21px ui-monospace, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`${cls.percent.toFixed(1)}%`, width - padR, y0);

    // Pista de fondo
    const barY = y0 + 30;
    const barH = Math.min(28, Math.max(18, rowH * 0.34));
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(padL, barY, barFullW, barH);

    // Barra proporcional
    const fillW = Math.max(3, (cls.percent / maxPct) * barFullW);
    ctx.fillStyle = colors[idx] ?? '#475569';
    ctx.fillRect(padL, barY, fillW, barH);

    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    ctx.strokeRect(padL, barY, barFullW, barH);
  });

  return canvas;
}

/**
 * 3. Rosa de Orientaciones de Laderas (8 sectores cardinales + porcentaje plano)
 */
export function renderAspectRoseCanvas(
  analysis: SurfaceAnalysisResult,
  width = 920,
  height = 640
): HTMLCanvasElement {
  const { canvas, ctx } = createChartCanvas(width, height);

  const compassSectors = analysis.aspectDistribution.filter(
    (a) => a.azimuthCenter !== null
  );
  const flatSector = analysis.aspectDistribution.find(
    (a) => a.azimuthCenter === null
  );

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 26px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('ROSA DE ORIENTACIONES', 28, 22);

  ctx.fillStyle = '#475569';
  ctx.font = '600 19px ui-monospace, monospace';
  ctx.textAlign = 'right';
  ctx.fillText(
    `Plano (<0.05°): ${flatSector ? `${flatSector.percent.toFixed(1)}%` : '0.0%'}`,
    width - 28,
    25
  );

  const maxPct = Math.max(1, ...compassSectors.map((s) => s.percent));
  const cx = 310;
  const cy = 355;
  const maxR = 205;

  // Círculos concéntricos y etiquetas de anillo
  for (let i = 1; i <= 3; i++) {
    const r = (maxR * i) / 3;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }

  // Ejes cardinales y diagonales
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  for (let deg = 0; deg < 180; deg += 45) {
    const rad = (deg * Math.PI) / 180;
    ctx.beginPath();
    ctx.moveTo(cx - maxR * Math.cos(rad), cy - maxR * Math.sin(rad));
    ctx.lineTo(cx + maxR * Math.cos(rad), cy + maxR * Math.sin(rad));
    ctx.stroke();
  }

  // Pétalos de 45° para cada sector cardinal
  compassSectors.forEach((sec) => {
    const az = sec.azimuthCenter ?? 0;
    const radius = 16 + (sec.percent / maxPct) * (maxR - 16);
    const a1 = ((az - 20 - 90) * Math.PI) / 180;
    const a2 = ((az + 20 - 90) * Math.PI) / 180;

    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, radius, a1, a2, false);
    ctx.closePath();
    ctx.fillStyle = 'rgba(2, 132, 199, 0.72)';
    ctx.fill();
    ctx.strokeStyle = '#0369a1';
    ctx.lineWidth = 2;
    ctx.stroke();
  });

  // Etiquetas cardinales
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 26px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('N', cx, cy - maxR - 26);
  ctx.fillText('S', cx, cy + maxR + 26);
  ctx.fillText('E', cx + maxR + 26, cy);
  ctx.fillText('O', cx - maxR - 26, cy);

  ctx.fillStyle = '#64748b';
  ctx.font = '600 18px system-ui, sans-serif';
  const diagOffset = (maxR + 24) * Math.SQRT1_2;
  ctx.fillText('NE', cx + diagOffset, cy - diagOffset);
  ctx.fillText('SE', cx + diagOffset, cy + diagOffset);
  ctx.fillText('SO', cx - diagOffset, cy + diagOffset);
  ctx.fillText('NO', cx - diagOffset, cy - diagOffset);

  // Tabla lateral compacta de porcentajes por sector
  const listX = 615;
  let listY = 125;
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 20px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('Distribución (%)', listX, listY);
  listY += 38;

  compassSectors.forEach((sec) => {
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 20px ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(sec.sector, listX, listY);

    ctx.fillStyle = '#475569';
    ctx.font = '20px ui-monospace, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`${sec.percent.toFixed(1)}%`, width - 36, listY);

    ctx.strokeStyle = '#f1f5f9';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(listX, listY + 30);
    ctx.lineTo(width - 36, listY + 30);
    ctx.stroke();

    listY += 48;
  });

  return canvas;
}

/**
 * 4. Curva Hipsométrica (Strahler, 1952) e Integral Hipsométrica (HI)
 */
export function renderHypsometricCurveCanvas(
  analysis: SurfaceAnalysisResult,
  width = 920,
  height = 640
): HTMLCanvasElement {
  const { canvas, ctx } = createChartCanvas(width, height);

  const hi = analysis.hypsometricIntegral;
  const hiInterpretation =
    hi === null
      ? 'No determinable'
      : hi > 0.6
        ? 'Etapa juvenil (relieve convexo / alto potencial erosivo)'
        : hi >= 0.35
          ? 'Etapa madura (equilibrio relativo)'
          : 'Etapa evolucionada (relieve cóncavo / planicies)';

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 26px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('CURVA HIPSOMÉTRICA (STRAHLER)', 28, 22);

  ctx.fillStyle = '#047857';
  ctx.font = 'bold 22px ui-monospace, monospace';
  ctx.textAlign = 'right';
  ctx.fillText(`HI = ${hi !== null ? hi.toFixed(3) : 'N/D'}`, width - 28, 24);

  ctx.fillStyle = '#475569';
  ctx.font = '19px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(hiInterpretation, 28, 56);

  const padL = 96;
  const padR = 40;
  const padT = 104;
  const padB = 96;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  // Cuadrícula 0.0 .. 1.0
  ctx.font = '18px ui-monospace, monospace';
  for (let i = 0; i <= 4; i++) {
    const v = i / 4;
    const x = padL + v * plotW;
    const y = padT + plotH - v * plotH;

    ctx.strokeStyle = i === 0 ? '#64748b' : '#e2e8f0';
    ctx.lineWidth = i === 0 ? 2 : 1.5;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.moveTo(x, padT);
    ctx.lineTo(x, padT + plotH);
    ctx.stroke();

    ctx.fillStyle = '#475569';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(v.toFixed(2), padL - 12, y);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(v.toFixed(2), x, padT + plotH + 12);
  }

  // Diagonal de referencia (HI = 0.5)
  ctx.save();
  ctx.setLineDash([10, 8]);
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padL, padT);
  ctx.lineTo(padL + plotW, padT + plotH);
  ctx.stroke();
  ctx.restore();

  // Área y curva hipsométrica
  const pts = analysis.hypsometricCurve;
  if (pts.length >= 2) {
    ctx.beginPath();
    ctx.moveTo(padL, padT + plotH);
    pts.forEach((pt) => {
      const px = padL + pt.relativeArea * plotW;
      const py = padT + plotH - pt.relativeHeight * plotH;
      ctx.lineTo(px, py);
    });
    ctx.lineTo(padL + plotW, padT + plotH);
    ctx.closePath();
    ctx.fillStyle = 'rgba(16, 185, 129, 0.2)';
    ctx.fill();

    ctx.beginPath();
    pts.forEach((pt, idx) => {
      const px = padL + pt.relativeArea * plotW;
      const py = padT + plotH - pt.relativeHeight * plotH;
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.strokeStyle = '#047857';
    ctx.lineWidth = 4;
    ctx.stroke();
  }

  // Títulos de ejes
  ctx.fillStyle = '#334155';
  ctx.font = '600 19px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText('Área relativa acumulada (a/A)', padL + plotW / 2, height - 38);

  ctx.save();
  ctx.translate(28, padT + plotH / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText('Altura relativa (h/H)', 0, 0);
  ctx.restore();

  return canvas;
}
