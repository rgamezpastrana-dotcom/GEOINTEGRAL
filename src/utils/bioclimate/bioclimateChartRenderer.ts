import type { ClimateData, Coordinates } from '../../types';
import type {
  OmbrothermicAnalysis,
  WaterBalanceAnalysis,
} from '../../types/bioclimate';

export type ExportDpi = 300 | 600;

export interface DiagramExportMeta {
  localityName?: string;
  coordinates?: Coordinates;
  elevationMeters?: number | null;
  sourceLabel?: string;
  periodLabel?: string;
}

/**
 * Escala vertical de Walter-Lieth (convención original):
 * - De 0 a 100 mm: escala 1:2 con temperatura (20 mm equivalen a 10 °C; 100 mm equivalen a 50 °C).
 * - Por encima de 100 mm: escala comprimida 10 veces (cada +100 mm ocupa el mismo espacio vertical que 20 mm abajo, es decir 10 °C -> 100 mm).
 * Devuelve el valor en "unidades equivalentes de temperatura (°C)" para alinear P y T en el mismo eje Y.
 */
export function walterLiethPrecipToTempUnits(pMm: number): number {
  const p = Math.max(0, pMm);
  if (p <= 100) return p / 2; // 0..100 mm -> 0..50 °C-eq
  return 50 + (p - 100) / 10; // cada +100 mm -> +10 °C-eq (compresión 5x respecto a 20 mm/10°C -> escala estándar 1:10)
}

/**
 * Escala lineal de Bagnouls-Gaussen: P = 2T en todo el rango (P en mm -> T-eq = P / 2).
 */
export function bagnoulsGaussenPrecipToTempUnits(pMm: number): number {
  return Math.max(0, pMm) / 2;
}

/**
 * Dibuja regiones sombreadas exactas entre dos curvas poligonales yA(x) y yB(x),
 * calculando las intersecciones exactas entre meses consecutivos para que el sombreado
 * amarillo/naranja (seco: P <= 2T) y azul (húmedo: P > 2T) sea geométricamente exacto.
 */
export function buildBetweenCurveSegments(
  xs: number[],
  yTemp: number[],
  yPrecip: number[]
): {
  dryPolygons: Array<Array<[number, number]>>;
  humidPolygons: Array<Array<[number, number]>>;
} {
  const dryPolygons: Array<Array<[number, number]>> = [];
  const humidPolygons: Array<Array<[number, number]>> = [];

  // En coordenadas SVG/Canvas, Y crece hacia abajo:
  // Curva de temperatura ARRIBA de precipitación (yTemp < yPrecip) => 2T > P => SECO.
  // Curva de precipitación ARRIBA de temperatura (yPrecip < yTemp) => P > 2T => HÚMEDO.
  for (let i = 0; i < xs.length - 1; i++) {
    const x1 = xs[i];
    const x2 = xs[i + 1];
    const t1 = yTemp[i];
    const t2 = yTemp[i + 1];
    const p1 = yPrecip[i];
    const p2 = yPrecip[i + 1];

    // d = yPrecip - yTemp: d > 0 => temperatura más alta (SECO), d < 0 => precipitación más alta (HÚMEDO)
    const d1 = p1 - t1;
    const d2 = p2 - t2;

    if (d1 >= 0 && d2 >= 0) {
      if (d1 > 0 || d2 > 0) {
        dryPolygons.push([
          [x1, t1],
          [x2, t2],
          [x2, p2],
          [x1, p1],
        ]);
      }
    } else if (d1 <= 0 && d2 <= 0) {
      if (d1 < 0 || d2 < 0) {
        humidPolygons.push([
          [x1, p1],
          [x2, p2],
          [x2, t2],
          [x1, t1],
        ]);
      }
    } else {
      // Hay cruce exacto en frac ∈ (0, 1)
      const frac = d1 / (d1 - d2);
      const xc = x1 + frac * (x2 - x1);
      const yc = t1 + frac * (t2 - t1);

      if (d1 > 0) {
        dryPolygons.push([
          [x1, t1],
          [xc, yc],
          [x1, p1],
        ]);
        humidPolygons.push([
          [xc, yc],
          [x2, p2],
          [x2, t2],
        ]);
      } else {
        humidPolygons.push([
          [x1, p1],
          [xc, yc],
          [x1, t1],
        ]);
        dryPolygons.push([
          [xc, yc],
          [x2, t2],
          [x2, p2],
        ]);
      }
    }
  }

  return { dryPolygons, humidPolygons };
}

/**
 * Construye polígonos exactos para la zona perhúmeda de Walter-Lieth (P > 100 mm),
 * recortados exactamente por la línea horizontal y100.
 */
export function buildAboveThresholdPolygons(
  xs: number[],
  yPrecip: number[],
  yThreshold: number
): Array<Array<[number, number]>> {
  const polys: Array<Array<[number, number]>> = [];
  // En SVG/Canvas, estar "por encima" de 100 mm significa yPrecip < yThreshold
  for (let i = 0; i < xs.length - 1; i++) {
    const x1 = xs[i];
    const x2 = xs[i + 1];
    const p1 = yPrecip[i];
    const p2 = yPrecip[i + 1];
    const above1 = p1 < yThreshold;
    const above2 = p2 < yThreshold;

    if (above1 && above2) {
      polys.push([
        [x1, p1],
        [x2, p2],
        [x2, yThreshold],
        [x1, yThreshold],
      ]);
    } else if (above1 && !above2) {
      const frac = (yThreshold - p1) / (p2 - p1);
      const xc = x1 + frac * (x2 - x1);
      polys.push([
        [x1, p1],
        [xc, yThreshold],
        [x1, yThreshold],
      ]);
    } else if (!above1 && above2) {
      const frac = (yThreshold - p1) / (p2 - p1);
      const xc = x1 + frac * (x2 - x1);
      polys.push([
        [xc, yThreshold],
        [x2, p2],
        [x2, yThreshold],
      ]);
    }
  }
  return polys;
}

/**
 * Inyecta el chunk PNG `pHYs` con la densidad física real (300 DPI o 600 DPI) en el archivo PNG,
 * de modo que programas de diseño, SIG y procesadores de texto lean exactamente 300/600 DPI.
 */
function injectPngDpi(dataUrl: string, dpi: ExportDpi): string {
  try {
    const base64 = dataUrl.split(',')[1];
    if (!base64) return dataUrl;
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

    // Verificar firma PNG (8 bytes) + IHDR (25 bytes) => insertar pHYs en offset 33
    if (bytes.length < 33 || bytes[0] !== 137 || bytes[1] !== 80 || bytes[2] !== 78 || bytes[3] !== 71) {
      return dataUrl;
    }

    const ppm = Math.round(dpi / 0.0254); // píxeles por metro
    const physChunk = new Uint8Array(21);
    const view = new DataView(physChunk.buffer);
    view.setUint32(0, 9); // longitud de datos = 9
    physChunk[4] = 112; // 'p'
    physChunk[5] = 72;  // 'H'
    physChunk[6] = 89;  // 'Y'
    physChunk[7] = 115; // 's'
    view.setUint32(8, ppm);
    view.setUint32(12, ppm);
    physChunk[16] = 1; // unidad = metro

    // Calcular CRC32 sobre tipo + datos (bytes 4..16)
    let crc = 0xffffffff;
    for (let i = 4; i < 17; i++) {
      crc ^= physChunk[i];
      for (let b = 0; b < 8; b++) {
        crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
      }
    }
    view.setUint32(17, (crc ^ 0xffffffff) >>> 0);

    const out = new Uint8Array(bytes.length + physChunk.length);
    out.set(bytes.subarray(0, 33), 0);
    out.set(physChunk, 33);
    out.set(bytes.subarray(33), 33 + physChunk.length);

    let binStr = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < out.length; i += chunkSize) {
      binStr += String.fromCharCode(...out.subarray(i, i + chunkSize));
    }
    return `data:image/png;base64,${btoa(binStr)}`;
  } catch {
    return dataUrl;
  }
}

export function downloadDataUrlAsPng(dataUrl: string, filename: string): void {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function createHiDpiCanvas(baseW: number, baseH: number, dpi: ExportDpi): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  scale: number;
} {
  // Base 1075×520 @ scale 2 = 2150×1040 (~300 DPI a ~182 mm); @ scale 4 = 4300×2080 (~600 DPI)
  const scale = dpi === 600 ? 4 : 2;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(baseW * scale);
  canvas.height = Math.round(baseH * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No se pudo inicializar el lienzo Canvas 2D para exportar el diagrama.');
  ctx.scale(scale, scale);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, baseW, baseH);
  return { canvas, ctx, scale };
}

function drawCanvasHeader(
  ctx: CanvasRenderingContext2D,
  w: number,
  title: string,
  subtitle: string,
  rightTag: string
): void {
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 17px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(title, 28, 30);

  ctx.fillStyle = '#475569';
  ctx.font = '11px Helvetica, Arial, sans-serif';
  ctx.fillText(subtitle, 28, 47);

  ctx.fillStyle = '#0f766e';
  ctx.font = 'bold 10.5px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(rightTag, w - 28, 30);
}

function drawCanvasFooter(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  leftText: string,
  rightText: string
): void {
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(28, h - 26);
  ctx.lineTo(w - 28, h - 26);
  ctx.stroke();

  ctx.fillStyle = '#64748b';
  ctx.font = '9.5px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(leftText, 28, h - 11);

  ctx.textAlign = 'right';
  ctx.fillText(rightText, w - 28, h - 11);
}

function formatMetaSubtitle(meta: DiagramExportMeta, fallbackPeriod: string): string {
  const parts: string[] = [];
  if (meta.localityName) parts.push(meta.localityName);
  if (meta.coordinates) {
    parts.push(`${meta.coordinates.lat.toFixed(4)}°, ${meta.coordinates.lng.toFixed(4)}°`);
  }
  if (meta.elevationMeters !== null && meta.elevationMeters !== undefined) {
    parts.push(`${Math.round(meta.elevationMeters)} m s.n.m.`);
  }
  parts.push(meta.periodLabel || fallbackPeriod);
  return parts.join('  ·  ');
}

// ============================================================================
// 1. CLIMOGRAMA CONVENCIONAL (300 / 600 DPI)
// ============================================================================

export function renderClimogramPngDataUrl(
  climate: ClimateData,
  meta: DiagramExportMeta = {},
  dpi: ExportDpi = 300
): string {
  const W = 1075;
  const H = 520;
  const { canvas, ctx } = createHiDpiCanvas(W, H, dpi);
  const monthly = climate.monthly;
  if (!monthly.length) return injectPngDpi(canvas.toDataURL('image/png'), dpi);

  const period = climate.sourceMetadata?.period || 'Normal OMM 1991–2020';
  drawCanvasHeader(
    ctx,
    W,
    'CLIMOGRAMA ANUAL (PRECIPITACIÓN Y RÉGIMEN TÉRMICO)',
    formatMetaSubtitle(meta, period),
    `TMA: ${climate.annualMeanTemp.toFixed(1)} °C  |  P anual: ${climate.annualPrecipitation.toFixed(1)} mm  |  ${dpi} DPI`
  );

  // Leyenda
  const legY = 64;
  const legendItems = [
    { color: '#2563eb', label: 'Precipitación (mm)', box: true },
    { color: '#e11d48', label: 'T. Máxima (°C)', box: false },
    { color: '#d97706', label: 'T. Media (°C)', box: false },
    { color: '#0284c7', label: 'T. Mínima (°C)', box: false },
  ];
  let lx = 28;
  ctx.font = 'bold 10.5px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'left';
  for (const item of legendItems) {
    if (item.box) {
      ctx.fillStyle = item.color;
      ctx.fillRect(lx, legY - 8, 12, 9);
    } else {
      ctx.strokeStyle = item.color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(lx, legY - 3.5);
      ctx.lineTo(lx + 14, legY - 3.5);
      ctx.stroke();
      ctx.fillStyle = item.color;
      ctx.beginPath();
      ctx.arc(lx + 7, legY - 3.5, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#334155';
    ctx.fillText(item.label, lx + 18, legY);
    lx += ctx.measureText(item.label).width + 38;
  }

  const padL = 74;
  const padR = 74;
  const padT = 84;
  const padB = 64;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const maxP = Math.max(...monthly.map((m) => m.precipitationMm), 10);
  const precipCeil = Math.ceil(maxP / 50) * 50 || 100;
  const minT = Math.min(...monthly.map((m) => m.tempMin), 0);
  const maxT = Math.max(...monthly.map((m) => m.tempMax), 30);
  const tempFloor = Math.floor(minT / 5) * 5 - 5;
  const tempCeil = Math.ceil(maxT / 5) * 5 + 5;
  const tempRange = tempCeil - tempFloor || 30;

  const getX = (i: number) => padL + (i + 0.5) * (plotW / 12);
  const getYP = (v: number) => padT + plotH - (Math.max(0, v) / precipCeil) * plotH;
  const getYT = (v: number) => padT + plotH - ((v - tempFloor) / tempRange) * plotH;

  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(padL, padT, plotW, plotH);

  const steps = 5;
  for (let s = 0; s <= steps; s++) {
    const y = padT + plotH - (s / steps) * plotH;
    const pVal = Math.round((precipCeil / steps) * s);
    const tVal = Math.round(tempFloor + (tempRange / steps) * s);

    ctx.strokeStyle = s === 0 ? '#94a3b8' : '#e2e8f0';
    ctx.lineWidth = s === 0 ? 1.2 : 0.8;
    ctx.setLineDash(s === 0 ? [] : [4, 4]);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#1d4ed8';
    ctx.font = 'bold 10.5px Courier New, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(String(pVal), padL - 10, y + 3.5);

    ctx.fillStyle = '#475569';
    ctx.textAlign = 'left';
    ctx.fillText(`${tVal}°`, padL + plotW + 10, y + 3.5);
  }

  ctx.fillStyle = '#1d4ed8';
  ctx.font = 'bold 10px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('PRECIP. (mm)', padL - 10, padT - 10);
  ctx.fillStyle = '#be123c';
  ctx.textAlign = 'left';
  ctx.fillText('TEMP. (°C)', padL + plotW + 10, padT - 10);

  // Barras de precipitación
  const barW = Math.min(44, (plotW / 12) * 0.54);
  monthly.forEach((m, i) => {
    const cx = getX(i);
    const y = getYP(m.precipitationMm);
    const h = padT + plotH - y;
    const grad = ctx.createLinearGradient(0, y, 0, padT + plotH);
    grad.addColorStop(0, 'rgba(59,130,246,0.92)');
    grad.addColorStop(1, 'rgba(29,78,216,0.72)');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - barW / 2, y, barW, Math.max(1.5, h));

    ctx.fillStyle = '#1e3a8a';
    ctx.font = 'bold 9.5px Courier New, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(
      m.precipitationMm < 10 && m.precipitationMm > 0
        ? m.precipitationMm.toFixed(1)
        : String(Math.round(m.precipitationMm)),
      cx,
      Math.max(padT + 12, y - 5)
    );

    ctx.fillStyle = '#334155';
    ctx.font = 'bold 11px Helvetica, Arial, sans-serif';
    ctx.fillText(m.month, cx, padT + plotH + 18);
  });

  // Curvas de temperatura
  const drawCurve = (vals: number[], color: string, width: number, dash: number[] = []) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.beginPath();
    vals.forEach((v, i) => {
      const x = getX(i);
      const y = getYT(v);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.setLineDash([]);

    vals.forEach((v, i) => {
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(getX(i), getYT(v), 3.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });
  };

  drawCurve(monthly.map((m) => m.tempMax), '#e11d48', 2, [5, 3]);
  drawCurve(monthly.map((m) => m.tempMin), '#0284c7', 2, [5, 3]);
  drawCurve(monthly.map((m) => m.tempAvg), '#d97706', 3);

  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(padL, padT, plotW, plotH);

  drawCanvasFooter(
    ctx,
    W,
    H,
    `Fuente: ${meta.sourceLabel || climate.sourceMetadata?.providerName || 'Reanálisis OMM 1991–2020'} (${climate.sourceMetadata?.modelId || 'N/D'})`,
    'Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)'
  );

  return injectPngDpi(canvas.toDataURL('image/png'), dpi);
}

// ============================================================================
// 2. DIAGRAMA OMBROTÉRMICO DE BAGNOULS-GAUSSEN (P = 2T) (300 / 600 DPI)
// ============================================================================

export function renderBagnoulsGaussenPngDataUrl(
  climate: ClimateData,
  ombro: OmbrothermicAnalysis,
  meta: DiagramExportMeta = {},
  dpi: ExportDpi = 300
): string {
  const W = 1075;
  const H = 540;
  const { canvas, ctx } = createHiDpiCanvas(W, H, dpi);
  const months = ombro.months;
  if (!months.length) return injectPngDpi(canvas.toDataURL('image/png'), dpi);

  const period = climate.sourceMetadata?.period || 'Normal OMM 1991–2020';
  drawCanvasHeader(
    ctx,
    W,
    'DIAGRAMA OMBROTÉRMICO DE BAGNOULS-GAUSSEN (ESCALA P = 2T)',
    formatMetaSubtitle(meta, period),
    `Meses secos (P ≤ 2T): ${ombro.dryMonthsCount}/12 (${ombro.dryMonthsPercentage}%)  |  ${dpi} DPI`
  );

  // Leyenda
  const legY = 64;
  let lx = 28;
  const items = [
    { type: 'line', color: '#dc2626', label: 'Temperatura media T (°C)' },
    { type: 'line', color: '#2563eb', label: 'Precipitación P (mm, escala 2:1)' },
    { type: 'fill', color: 'rgba(245,158,11,0.45)', border: '#d97706', label: 'Periodo seco (P ≤ 2T)' },
    { type: 'fill', color: 'rgba(59,130,246,0.22)', border: '#2563eb', label: 'Periodo no seco (P > 2T)' },
  ] as const;
  ctx.font = 'bold 10.5px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'left';
  for (const item of items) {
    if (item.type === 'line') {
      ctx.strokeStyle = item.color;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(lx, legY - 3.5);
      ctx.lineTo(lx + 15, legY - 3.5);
      ctx.stroke();
    } else {
      ctx.fillStyle = item.color;
      ctx.fillRect(lx, legY - 9, 14, 10);
      ctx.strokeStyle = item.border;
      ctx.lineWidth = 1;
      ctx.strokeRect(lx, legY - 9, 14, 10);
    }
    ctx.fillStyle = '#334155';
    ctx.fillText(item.label, lx + 20, legY);
    lx += ctx.measureText(item.label).width + 38;
  }

  const padL = 74;
  const padR = 78;
  const padT = 84;
  const padB = 74;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const minTemp = Math.min(0, ...months.map((m) => m.tempAvg));
  const minUnits = Math.floor(minTemp / 10) * 10; // múltiplo de 10 °C (<= 0)
  const maxTempUnits = Math.max(
    40,
    ...months.map((m) => Math.max(m.tempAvg, bagnoulsGaussenPrecipToTempUnits(m.precipitationMm)))
  );
  const stepUnits = maxTempUnits > 160 ? 20 : maxTempUnits > 90 ? 10 : 10;
  const maxUnits = Math.ceil(maxTempUnits / stepUnits) * stepUnits;
  const totalRange = maxUnits - minUnits || 50;

  const getX = (i: number) => padL + (i + 0.5) * (plotW / 12);
  const getY = (tempUnits: number) =>
    padT + plotH - ((tempUnits - minUnits) / totalRange) * plotH;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(padL, padT, plotW, plotH);

  // Grilla y ejes duales exactos (T en izq., P = 2T en der.)
  for (let u = minUnits; u <= maxUnits; u += stepUnits) {
    const y = getY(u);
    const isZero = u === 0;
    ctx.strokeStyle = isZero ? '#334155' : '#e2e8f0';
    ctx.lineWidth = isZero ? 1.5 : 0.9;
    ctx.setLineDash(isZero ? [] : [4, 4]);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#b91c1c';
    ctx.font = 'bold 10.5px Courier New, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`${u}°C`, padL - 10, y + 3.5);

    if (u >= 0) {
      ctx.fillStyle = '#1d4ed8';
      ctx.textAlign = 'left';
      ctx.fillText(`${u * 2} mm`, padL + plotW + 10, y + 3.5);
    }
  }

  ctx.fillStyle = '#b91c1c';
  ctx.font = 'bold 10px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('T (°C)', padL - 10, padT - 10);
  ctx.fillStyle = '#1d4ed8';
  ctx.textAlign = 'left';
  ctx.fillText('P (mm) [P=2T]', padL + plotW + 10, padT - 10);

  const xs = months.map((_, i) => getX(i));
  const yTemps = months.map((m) => getY(m.tempAvg));
  const yPrecips = months.map((m) => getY(bagnoulsGaussenPrecipToTempUnits(m.precipitationMm)));
  const { dryPolygons, humidPolygons } = buildBetweenCurveSegments(xs, yTemps, yPrecips);

  // Relleno húmedo (P > 2T)
  ctx.fillStyle = 'rgba(59, 130, 246, 0.22)';
  for (const poly of humidPolygons) {
    ctx.beginPath();
    poly.forEach(([px, py], idx) => (idx === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
    ctx.closePath();
    ctx.fill();
  }

  // Relleno seco (P <= 2T) en amarillo/naranja
  ctx.fillStyle = 'rgba(245, 158, 11, 0.45)';
  for (const poly of dryPolygons) {
    ctx.beginPath();
    poly.forEach(([px, py], idx) => (idx === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
    ctx.closePath();
    ctx.fill();
  }

  // Curva de precipitación
  ctx.strokeStyle = '#2563eb';
  ctx.lineWidth = 2.8;
  ctx.beginPath();
  xs.forEach((x, i) => (i === 0 ? ctx.moveTo(x, yPrecips[i]) : ctx.lineTo(x, yPrecips[i])));
  ctx.stroke();

  // Curva de temperatura
  ctx.strokeStyle = '#dc2626';
  ctx.lineWidth = 2.8;
  ctx.beginPath();
  xs.forEach((x, i) => (i === 0 ? ctx.moveTo(x, yTemps[i]) : ctx.lineTo(x, yTemps[i])));
  ctx.stroke();

  // Puntos y etiquetas de meses (resaltando meses secos abajo)
  months.forEach((m, i) => {
    const x = xs[i];
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, yPrecips[i], 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = '#dc2626';
    ctx.beginPath();
    ctx.arc(x, yTemps[i], 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Indicador de mes seco en la franja inferior
    if (m.isDry) {
      ctx.fillStyle = 'rgba(245, 158, 11, 0.25)';
      ctx.fillRect(x - (plotW / 24) * 0.85, padT + plotH + 4, (plotW / 12) * 0.85, 22);
    }
    ctx.fillStyle = m.isDry ? '#92400e' : '#334155';
    ctx.font = 'bold 11px Helvetica, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(m.month, x, padT + plotH + 19);
  });

  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(padL, padT, plotW, plotH);

  drawCanvasFooter(
    ctx,
    W,
    H,
    `Criterio P ≤ 2T · Déficit ombrotérmico acumulado: ${ombro.cumulativeOmbrothermicDeficitMm.toFixed(1)} mm (índice bioclimático, no déficit hídrico físico)`,
    `Fuente: ${climate.sourceMetadata?.modelId || 'Reanálisis OMM 1991–2020'}`
  );

  return injectPngDpi(canvas.toDataURL('image/png'), dpi);
}

// ============================================================================
// 3. DIAGRAMA CLIMÁTICO DE WALTER-LIETH (COMPRESIÓN > 100 mm) (300 / 600 DPI)
// ============================================================================

export function renderWalterLiethPngDataUrl(
  climate: ClimateData,
  ombro: OmbrothermicAnalysis,
  meta: DiagramExportMeta = {},
  dpi: ExportDpi = 300
): string {
  const W = 1075;
  const H = 550;
  const { canvas, ctx } = createHiDpiCanvas(W, H, dpi);
  const months = ombro.months;
  if (!months.length) return injectPngDpi(canvas.toDataURL('image/png'), dpi);

  const period = climate.sourceMetadata?.period || 'Normal OMM 1991–2020';
  drawCanvasHeader(
    ctx,
    W,
    'DIAGRAMA CLIMÁTICO DE WALTER-LIETH (ESCALA COMPRIMIDA > 100 mm)',
    formatMetaSubtitle(meta, period),
    `TMA: ${climate.annualMeanTemp.toFixed(1)} °C  |  P anual: ${climate.annualPrecipitation.toFixed(1)} mm  |  ${dpi} DPI`
  );

  // Leyenda con convenciones originales de Walter-Lieth
  const legY = 64;
  let lx = 28;
  const legItems = [
    { kind: 'perhumid', label: 'Precipitación abundante (> 100 mm, escala 1:10)' },
    { kind: 'humid', label: 'Periodo húmedo (2T < P ≤ 100 mm)' },
    { kind: 'dry', label: 'Periodo seco (P ≤ 2T)' },
    { kind: 'temp', label: 'Temperatura media (°C)' },
  ] as const;
  ctx.font = 'bold 10px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'left';
  for (const it of legItems) {
    if (it.kind === 'perhumid') {
      ctx.fillStyle = '#1e3a8a';
      ctx.fillRect(lx, legY - 9, 14, 10);
    } else if (it.kind === 'humid') {
      ctx.fillStyle = 'rgba(59,130,246,0.22)';
      ctx.fillRect(lx, legY - 9, 14, 10);
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 1;
      for (let hx = lx + 3; hx < lx + 14; hx += 4) {
        ctx.beginPath();
        ctx.moveTo(hx, legY - 9);
        ctx.lineTo(hx, legY + 1);
        ctx.stroke();
      }
      ctx.strokeRect(lx, legY - 9, 14, 10);
    } else if (it.kind === 'dry') {
      ctx.fillStyle = 'rgba(245,158,11,0.42)';
      ctx.fillRect(lx, legY - 9, 14, 10);
      ctx.strokeStyle = '#d97706';
      ctx.lineWidth = 1;
      ctx.strokeRect(lx, legY - 9, 14, 10);
    } else {
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(lx, legY - 4);
      ctx.lineTo(lx + 14, legY - 4);
      ctx.stroke();
    }
    ctx.fillStyle = '#334155';
    ctx.fillText(it.label, lx + 19, legY);
    lx += ctx.measureText(it.label).width + 32;
  }

  const padL = 74;
  const padR = 82;
  const padT = 86;
  const padB = 78;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const minTemp = Math.min(0, ...months.map((m) => m.tempAvg));
  const minUnits = Math.floor(minTemp / 10) * 10;
  const maxWLUnits = Math.max(
    60,
    ...months.map((m) => Math.max(m.tempAvg, walterLiethPrecipToTempUnits(m.precipitationMm)))
  );
  const maxUnits = Math.ceil(maxWLUnits / 10) * 10;
  const totalRange = maxUnits - minUnits || 60;

  const getX = (i: number) => padL + (i + 0.5) * (plotW / 12);
  const getY = (units: number) => padT + plotH - ((units - minUnits) / totalRange) * plotH;
  const y100 = getY(50); // 100 mm == 50 °C-eq

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(padL, padT, plotW, plotH);

  // Grilla y ticks de Walter-Lieth (10°C / 20mm hasta 50°C/100mm; luego +100mm por paso de 10u)
  for (let u = minUnits; u <= maxUnits; u += 10) {
    const y = getY(u);
    const isZero = u === 0;
    const isBreak = u === 50;
    ctx.strokeStyle = isZero ? '#0f172a' : isBreak ? '#1e40af' : '#e2e8f0';
    ctx.lineWidth = isZero ? 1.5 : isBreak ? 1.3 : 0.85;
    ctx.setLineDash(isZero || isBreak ? [] : [4, 4]);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Eje izquierdo: Temperatura (solo hasta 50 °C o máx observado si > 50)
    if (u <= 50) {
      ctx.fillStyle = '#b91c1c';
      ctx.font = 'bold 10.5px Courier New, monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`${u}°C`, padL - 10, y + 3.5);
    }

    // Eje derecho: Precipitación (20, 40, 60, 80, 100, 200, 300...)
    if (u >= 0) {
      const pTick = u <= 50 ? u * 2 : 100 + (u - 50) * 10;
      ctx.fillStyle = u > 50 ? '#1e3a8a' : '#1d4ed8';
      ctx.font = 'bold 10.5px Courier New, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(`${pTick} mm`, padL + plotW + 10, y + 3.5);
    }
  }

  ctx.fillStyle = '#b91c1c';
  ctx.font = 'bold 10px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('T (°C)', padL - 10, padT - 10);
  ctx.fillStyle = '#1e3a8a';
  ctx.textAlign = 'left';
  ctx.fillText('P (mm)', padL + plotW + 10, padT - 10);

  const xs = months.map((_, i) => getX(i));
  const yTemps = months.map((m) => getY(m.tempAvg));
  const yPrecipsWL = months.map((m) => getY(walterLiethPrecipToTempUnits(m.precipitationMm)));

  const { dryPolygons, humidPolygons } = buildBetweenCurveSegments(xs, yTemps, yPrecipsWL);
  const perhumidPolygons = buildAboveThresholdPolygons(xs, yPrecipsWL, y100);

  // 1. Periodos húmedos (entre T y P, recortado por debajo de 100 mm con rayado vertical azul)
  for (const poly of humidPolygons) {
    ctx.save();
    ctx.beginPath();
    poly.forEach(([px, py], idx) => (idx === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
    ctx.closePath();
    ctx.fillStyle = 'rgba(59, 130, 246, 0.16)';
    ctx.fill();
    ctx.clip();
    ctx.strokeStyle = 'rgba(37, 99, 235, 0.55)';
    ctx.lineWidth = 1.2;
    for (let hx = padL; hx <= padL + plotW; hx += 8) {
      ctx.beginPath();
      ctx.moveTo(hx, padT);
      ctx.lineTo(hx, padT + plotH);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 2. Precipitación abundante (> 100 mm) en azul oscuro sólido (convención Walter-Lieth)
  ctx.fillStyle = '#1e3a8a';
  for (const poly of perhumidPolygons) {
    ctx.beginPath();
    poly.forEach(([px, py], idx) => (idx === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
    ctx.closePath();
    ctx.fill();
  }

  // 3. Periodos secos (P <= 2T) en amarillo/naranja con punteado cálido
  for (const poly of dryPolygons) {
    ctx.save();
    ctx.beginPath();
    poly.forEach(([px, py], idx) => (idx === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
    ctx.closePath();
    ctx.fillStyle = 'rgba(245, 158, 11, 0.42)';
    ctx.fill();
    ctx.clip();
    ctx.fillStyle = 'rgba(180, 83, 9, 0.45)';
    for (let gx = padL; gx <= padL + plotW; gx += 10) {
      for (let gy = padT; gy <= padT + plotH; gy += 10) {
        ctx.beginPath();
        ctx.arc(gx, gy, 1.1, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // Etiqueta del cambio de escala en 100 mm
  ctx.fillStyle = '#1e3a8a';
  ctx.font = 'bold 9px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('▲ Escala comprimida 1:10 (> 100 mm)', padL + plotW - 6, y100 - 5);

  // Curvas P y T
  ctx.strokeStyle = '#1d4ed8';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  xs.forEach((x, i) => (i === 0 ? ctx.moveTo(x, yPrecipsWL[i]) : ctx.lineTo(x, yPrecipsWL[i])));
  ctx.stroke();

  ctx.strokeStyle = '#dc2626';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  xs.forEach((x, i) => (i === 0 ? ctx.moveTo(x, yTemps[i]) : ctx.lineTo(x, yTemps[i])));
  ctx.stroke();

  // Meses
  months.forEach((m, i) => {
    const x = xs[i];
    ctx.fillStyle = '#334155';
    ctx.font = 'bold 11px Helvetica, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(m.month, x, padT + plotH + 19);
  });

  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(padL, padT, plotW, plotH);

  drawCanvasFooter(
    ctx,
    W,
    H,
    'Convenciones Walter-Lieth (1960): P = 2T hasta 100 mm y escala comprimida 1:10 sobre 100 mm. No se grafican barras de heladas por ausencia de extremos mínimos diarios absolutos.',
    `Fuente: ${climate.sourceMetadata?.modelId || 'Reanálisis OMM 1991–2020'}`
  );

  return injectPngDpi(canvas.toDataURL('image/png'), dpi);
}

// ============================================================================
// 4. BALANCE HÍDRICO CLIMÁTICO (P vs ETP y DÉFICIT / EXCEDENTE) (300 / 600 DPI)
// ============================================================================

export function renderWaterBalancePngDataUrl(
  wb: WaterBalanceAnalysis,
  meta: DiagramExportMeta = {},
  dpi: ExportDpi = 300
): string {
  const W = 1075;
  const H = 620;
  const { canvas, ctx } = createHiDpiCanvas(W, H, dpi);
  if (!wb.available || wb.months.length !== 12) {
    return injectPngDpi(canvas.toDataURL('image/png'), dpi);
  }

  drawCanvasHeader(
    ctx,
    W,
    'BALANCE HÍDRICO CLIMÁTICO MENSUAL (BH = P − ETP)',
    `${formatMetaSubtitle(meta, 'Normal OMM 1991–2020')}  ·  Método: ${wb.methodLabel}`,
    `BH anual: ${(wb.annualClimateBalanceMm ?? 0) > 0 ? '+' : ''}${wb.annualClimateBalanceMm?.toFixed(1) ?? 'N/D'} mm  |  ${dpi} DPI`
  );

  const padL = 74;
  const padR = 40;
  const plotW = W - padL - padR;

  // --- PANEL SUPERIOR: Precipitación vs Evapotranspiración ---
  const topY = 76;
  const topH = 225;
  const maxPE = Math.max(
    20,
    ...wb.months.map((m) => Math.max(m.precipitationMm, m.etpMm ?? 0))
  );
  const ceilPE = Math.ceil(maxPE / 50) * 50 || 100;

  ctx.fillStyle = '#334155';
  ctx.font = 'bold 11px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(`A. Precipitación (P) vs. ${wb.quantityLabel} (mm/mes)`, padL, topY - 8);

  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(padL, topY, plotW, topH);

  for (let s = 0; s <= 4; s++) {
    const y = topY + topH - (s / 4) * topH;
    const val = Math.round((ceilPE / 4) * s);
    ctx.strokeStyle = s === 0 ? '#94a3b8' : '#e2e8f0';
    ctx.lineWidth = s === 0 ? 1.2 : 0.8;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();

    ctx.fillStyle = '#475569';
    ctx.font = 'bold 10px Courier New, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`${val}`, padL - 8, y + 3.5);
  }

  const getX = (i: number) => padL + (i + 0.5) * (plotW / 12);
  const getYTop = (v: number) => topY + topH - (Math.max(0, v) / ceilPE) * topH;
  const barW = Math.min(30, (plotW / 12) * 0.36);

  wb.months.forEach((m, i) => {
    const cx = getX(i);
    const yP = getYTop(m.precipitationMm);
    const yE = getYTop(m.etpMm ?? 0);

    ctx.fillStyle = 'rgba(37, 99, 235, 0.85)';
    ctx.fillRect(cx - barW - 1.5, yP, barW, topY + topH - yP);

    ctx.fillStyle = 'rgba(234, 88, 12, 0.82)';
    ctx.fillRect(cx + 1.5, yE, barW, topY + topH - yE);
  });
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1.1;
  ctx.strokeRect(padL, topY, plotW, topH);

  // Leyenda superior
  ctx.fillStyle = 'rgba(37, 99, 235, 0.85)';
  ctx.fillRect(W - 310, topY - 17, 11, 9);
  ctx.fillStyle = '#1e3a8a';
  ctx.font = 'bold 10px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('Precipitación (mm)', W - 294, topY - 9);

  ctx.fillStyle = 'rgba(234, 88, 12, 0.82)';
  ctx.fillRect(W - 175, topY - 17, 11, 9);
  ctx.fillStyle = '#9a3412';
  ctx.fillText('ET₀ / ETP (mm)', W - 159, topY - 9);

  // --- PANEL INFERIOR: Excedente (+) vs Déficit (-) Climático Potencial ---
  const botY = 344;
  const botH = 215;
  const maxAbsBH = Math.max(
    20,
    ...wb.months.map((m) => Math.abs(m.balanceMm ?? 0))
  );
  const ceilBH = Math.ceil(maxAbsBH / 50) * 50 || 100;
  const zeroY = botY + botH / 2;

  ctx.fillStyle = '#334155';
  ctx.font = 'bold 11px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('B. Excedente Climático Potencial (P > ETP) y Déficit Climático Potencial (ETP > P) [mm]', padL, botY - 8);

  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(padL, botY, plotW, botH);

  const bhTicks = [-ceilBH, -ceilBH / 2, 0, ceilBH / 2, ceilBH];
  for (const val of bhTicks) {
    const y = zeroY - (val / ceilBH) * (botH / 2);
    ctx.strokeStyle = val === 0 ? '#0f172a' : '#e2e8f0';
    ctx.lineWidth = val === 0 ? 1.4 : 0.8;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();

    ctx.fillStyle = val < 0 ? '#c2410c' : val > 0 ? '#0369a1' : '#0f172a';
    ctx.font = 'bold 10px Courier New, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`${val > 0 ? '+' : ''}${Math.round(val)}`, padL - 8, y + 3.5);
  }

  const bhBarW = Math.min(44, (plotW / 12) * 0.52);
  wb.months.forEach((m, i) => {
    const cx = getX(i);
    const bh = m.balanceMm ?? 0;
    const hPx = (Math.abs(bh) / ceilBH) * (botH / 2);

    if (bh >= 0) {
      ctx.fillStyle = 'rgba(2, 132, 199, 0.85)';
      ctx.fillRect(cx - bhBarW / 2, zeroY - hPx, bhBarW, Math.max(1.5, hPx));
    } else {
      ctx.fillStyle = 'rgba(234, 88, 12, 0.85)';
      ctx.fillRect(cx - bhBarW / 2, zeroY, bhBarW, Math.max(1.5, hPx));
    }

    ctx.fillStyle = '#334155';
    ctx.font = 'bold 10.5px Helvetica, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(m.month, cx, botY + botH + 17);
  });

  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1.1;
  ctx.strokeRect(padL, botY, plotW, botH);

  drawCanvasFooter(
    ctx,
    W,
    H,
    `Déficit acumulado: ${wb.annualCumulativeDeficitMm?.toFixed(1)} mm · Excedente acumulado: ${wb.annualCumulativeSurplusMm?.toFixed(1)} mm · No constituye un balance hídrico completo del suelo.`,
    'Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)'
  );

  return injectPngDpi(canvas.toDataURL('image/png'), dpi);
}
