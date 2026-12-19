import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { ClimateData, LocationReport, NearbyLocality, OpenBasemapId } from '../types';
import type { Et0Method, GlobalAridityV3Sample } from '../types/bioclimate';
import { getBasemapDefinition } from '../config/basemaps';
import {
  MapViewportSnapshot,
  renderMapDataUrlForPdf,
} from './exportMapPng';
import {
  OUT_OF_MEXICO_GARCIA_NOTICE,
  isPointInMexicoTerritory,
} from './climateAndElevation';
import {
  classifyKoppenGeiger,
  computeAllEt0Methods,
  computeAridityAnalysis,
  computeClimaticWaterBalance,
  computeOmbrothermicAnalysis,
} from './bioclimate/bioclimateAnalysis';
import {
  renderBagnoulsGaussenPngDataUrl,
  renderWalterLiethPngDataUrl,
  renderWaterBalancePngDataUrl,
} from './bioclimate/bioclimateChartRenderer';

export interface ClimatePdfMapContext {
  viewport: MapViewportSnapshot;
  mapType: OpenBasemapId;
  selectedLocality?: NearbyLocality | null;
  labelsConfig?: import('../types/labels').GeographicLabelsConfig;
  aoi?: import('../types/aoi').StudyAreaAoi | null;
  aoiStyle?: import('../types/aoi').AoiStyleConfig;
}

export interface ClimatePdfBioclimateContext {
  selectedEt0Method?: Et0Method;
  globalAriditySample?: GlobalAridityV3Sample | null;
}

const MONTH_FULL_NAMES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/**
 * Renderiza el Climograma Anual a 300 DPI efectivos (2150 × 1040 px para 182 × 88 mm en hoja A4),
 * replicando con precisión el gráfico interactivo del Módulo Climatológico.
 */
function renderClimogram300DpiDataUrl(climate: ClimateData): string | null {
  const monthly = climate.monthly;
  if (!monthly || monthly.length === 0 || typeof document === 'undefined') {
    return null;
  }

  // 2150 px / 182 mm * 25.4 mm/in ≈ 300.05 DPI efectivos en impresión A4
  const W = 2150;
  const H = 1040;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Fondo blanco limpio con borde suave
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 3;
  drawRoundedRect(ctx, 2, 2, W - 4, H - 4, 18);
  ctx.stroke();

  // Encabezado del diagrama
  ctx.fillStyle = '#0f172a';
  ctx.font = '700 34px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('CLIMOGRAMA ANUAL (PRECIPITACIÓN Y RÉGIMEN TÉRMICO)', 46, 30);

  ctx.fillStyle = '#475569';
  ctx.font = '500 22px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    'Gráfico termo-pluviométrico dual · Normales climatológicas mensuales (300 DPI)',
    46,
    74
  );

  // Leyenda en esquina superior derecha
  const legendItems: Array<{ label: string; color: string; kind: 'bar' | 'solid' | 'dashed' }> = [
    { label: 'Precipitación (mm)', color: '#2563eb', kind: 'bar' },
    { label: 'T. Máxima (°C)', color: '#ef4444', kind: 'solid' },
    { label: 'T. Media (°C)', color: '#f59e0b', kind: 'dashed' },
    { label: 'T. Mínima (°C)', color: '#0284c7', kind: 'solid' },
  ];

  const legendBoxX = 1130;
  const legendBoxY = 26;
  const legendBoxW = 974;
  const legendBoxH = 66;
  ctx.fillStyle = '#f8fafc';
  drawRoundedRect(ctx, legendBoxX, legendBoxY, legendBoxW, legendBoxH, 12);
  ctx.fill();
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2;
  ctx.stroke();

  let lx = legendBoxX + 24;
  const ly = legendBoxY + legendBoxH / 2;
  ctx.font = '600 21px system-ui, -apple-system, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  for (const item of legendItems) {
    if (item.kind === 'bar') {
      ctx.fillStyle = item.color;
      drawRoundedRect(ctx, lx, ly - 10, 22, 20, 4);
      ctx.fill();
      lx += 30;
    } else {
      ctx.save();
      ctx.strokeStyle = item.color;
      ctx.lineWidth = 5;
      if (item.kind === 'dashed') ctx.setLineDash([8, 5]);
      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.lineTo(lx + 26, ly);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = item.color;
      ctx.beginPath();
      ctx.arc(lx + 13, ly, 5.5, 0, Math.PI * 2);
      ctx.fill();
      lx += 34;
    }
    ctx.fillStyle = '#334155';
    ctx.fillText(item.label, lx, ly);
    lx += ctx.measureText(item.label).width + 26;
  }

  // Área de trazado
  const padLeft = 148;
  const padRight = 148;
  const padTop = 165;
  const padBottom = 110;
  const plotW = W - padLeft - padRight;
  const plotH = H - padTop - padBottom;

  // Fondo suave del área de gráfica
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(padLeft, padTop, plotW, plotH);

  // Escalas idénticas a ClimogramChart.tsx
  const maxPrecip = Math.max(...monthly.map((m) => m.precipitationMm), 10);
  const minTemp = Math.min(...monthly.map((m) => m.tempMin), 0);
  const maxTemp = Math.max(...monthly.map((m) => m.tempMax), 30);

  const precipCeil = Math.ceil(maxPrecip / 50) * 50 || 100;
  const tempFloor = Math.floor(minTemp / 5) * 5 - 5;
  const tempCeil = Math.ceil(maxTemp / 5) * 5 + 5;
  const tempRange = tempCeil - tempFloor || 30;

  const getX = (i: number) => padLeft + (i + 0.5) * (plotW / monthly.length);
  const getYPrecip = (val: number) =>
    padTop + plotH - (Math.max(0, val) / precipCeil) * plotH;
  const getYTemp = (val: number) =>
    padTop + plotH - ((val - tempFloor) / tempRange) * plotH;

  // Líneas de guía horizontales y etiquetas de ejes
  const steps = 5;
  for (let i = 0; i <= steps; i++) {
    const pVal = Math.round((precipCeil / steps) * i);
    const tVal = Math.round(tempFloor + (tempRange / steps) * i);
    const y = padTop + plotH - (i / steps) * plotH;

    ctx.save();
    ctx.strokeStyle = i === 0 ? '#94a3b8' : '#cbd5e1';
    ctx.lineWidth = i === 0 ? 3 : 2;
    if (i > 0) ctx.setLineDash([8, 8]);
    ctx.beginPath();
    ctx.moveTo(padLeft, y);
    ctx.lineTo(padLeft + plotW, y);
    ctx.stroke();
    ctx.restore();

    // Eje izquierdo (Precipitación mm)
    ctx.fillStyle = '#1d4ed8';
    ctx.font = '700 24px ui-monospace, SFMono-Regular, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(pVal), padLeft - 20, y);

    // Eje derecho (Temperatura °C)
    ctx.fillStyle = '#334155';
    ctx.textAlign = 'left';
    ctx.fillText(`${tVal}°`, padLeft + plotW + 20, y);
  }

  // Ejes verticales laterales
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(padLeft, padTop);
  ctx.lineTo(padLeft, padTop + plotH);
  ctx.moveTo(padLeft + plotW, padTop);
  ctx.lineTo(padLeft + plotW, padTop + plotH);
  ctx.stroke();

  // Rótulos superiores de ejes
  ctx.font = '700 24px system-ui, -apple-system, sans-serif';
  ctx.textBaseline = 'bottom';
  ctx.fillStyle = '#1d4ed8';
  ctx.textAlign = 'right';
  ctx.fillText('PRECIP. (mm)', padLeft - 10, padTop - 22);

  ctx.fillStyle = '#dc2626';
  ctx.textAlign = 'left';
  ctx.fillText('TEMP. (°C)', padLeft + plotW + 10, padTop - 22);

  // Barras de precipitación
  const barW = Math.min(86, (plotW / monthly.length) * 0.56);
  monthly.forEach((m, i) => {
    const cx = getX(i);
    const x = cx - barW / 2;
    const y = getYPrecip(m.precipitationMm);
    const barH = padTop + plotH - y;

    if (m.precipitationMm > 0) {
      const grad = ctx.createLinearGradient(0, y, 0, padTop + plotH);
      grad.addColorStop(0, 'rgba(59, 130, 246, 0.94)');
      grad.addColorStop(1, 'rgba(29, 78, 216, 0.76)');
      ctx.fillStyle = grad;
      drawRoundedRect(ctx, x, y, barW, Math.max(4, barH), 8);
      ctx.fill();
    }

    // Valor numérico de precipitación sobre la barra
    ctx.fillStyle = '#1e3a8a';
    ctx.font = '700 22px ui-monospace, SFMono-Regular, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    const labelTxt =
      m.precipitationMm > 0 && m.precipitationMm < 10
        ? m.precipitationMm.toFixed(1)
        : String(Math.round(m.precipitationMm));
    ctx.fillText(labelTxt, cx, Math.max(padTop + 26, y - 10));

    // Etiqueta del mes en eje X
    ctx.fillStyle = '#1e293b';
    ctx.font = '700 26px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(m.month, cx, padTop + plotH + 24);
  });

  // Curvas de temperatura (Máx, Media, Mín)
  const drawTempSeries = (
    values: number[],
    strokeColor: string,
    lineWidth: number,
    dashed: boolean
  ) => {
    ctx.save();
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = lineWidth;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (dashed) ctx.setLineDash([14, 8]);
    ctx.beginPath();
    values.forEach((v, i) => {
      const x = getX(i);
      const y = getYTemp(v);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.restore();
  };

  drawTempSeries(
    monthly.map((m) => m.tempMax),
    '#ef4444',
    6.5,
    false
  );
  drawTempSeries(
    monthly.map((m) => m.tempAvg),
    '#f59e0b',
    6,
    true
  );
  drawTempSeries(
    monthly.map((m) => m.tempMin),
    '#0284c7',
    6,
    false
  );

  // Nodos circulares de temperatura
  monthly.forEach((m, i) => {
    const cx = getX(i);

    // Máxima
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(cx, getYTemp(m.tempMax), 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Media
    ctx.fillStyle = '#f59e0b';
    ctx.beginPath();
    ctx.arc(cx, getYTemp(m.tempAvg), 8.5, 0, Math.PI * 2);
    ctx.fill();

    // Mínima
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(cx, getYTemp(m.tempMin), 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  });

  // Pie de resumen dentro del gráfico
  ctx.fillStyle = '#475569';
  ctx.font = '600 22px ui-monospace, SFMono-Regular, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  const hrText = climate.avgHumidity !== null ? `${climate.avgHumidity}%` : 'N/D';
  ctx.fillText(
    `Lluvia Anual: ${climate.annualPrecipitation.toFixed(1)} mm  ·  T. Media Anual: ${climate.annualMeanTemp.toFixed(1)} °C  ·  T. Máx: ${climate.annualMaxTemp.toFixed(1)} °C  ·  T. Mín: ${climate.annualMinTemp.toFixed(1)} °C  ·  HR Media: ${hrText}`,
    W / 2,
    H - 22
  );

  return canvas.toDataURL('image/png');
}

/**
 * Renderiza el Diagrama de Distribución Porcentual de Precipitación y Amplitud Térmica Mensual
 * a 300 DPI efectivos (2150 × 680 px para 182 × 57.5 mm en hoja A4).
 */
function renderSeasonalityAndRange300DpiDataUrl(climate: ClimateData): string | null {
  const monthly = climate.monthly;
  if (!monthly || monthly.length === 0 || typeof document === 'undefined') {
    return null;
  }

  const W = 2150;
  const H = 680;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 3;
  drawRoundedRect(ctx, 2, 2, W - 4, H - 4, 16);
  ctx.stroke();

  // Dos paneles lado a lado
  const panelGap = 44;
  const outerPad = 36;
  const panelW = (W - outerPad * 2 - panelGap) / 2;
  const panelH = H - outerPad * 2;

  const drawPanelFrame = (px: number, title: string, subtitle: string) => {
    ctx.fillStyle = '#f8fafc';
    drawRoundedRect(ctx, px, outerPad, panelW, panelH, 14);
    ctx.fill();
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#0f172a';
    ctx.font = '700 25px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(title, px + 26, outerPad + 20);

    ctx.fillStyle = '#64748b';
    ctx.font = '500 18px system-ui, -apple-system, sans-serif';
    ctx.fillText(subtitle, px + 26, outerPad + 54);
  };

  // --- PANEL IZQUIERDO: % ANUAL DE PRECIPITACIÓN POR MES ---
  const leftX = outerPad;
  drawPanelFrame(
    leftX,
    'ESTACIONALIDAD PLUVIOMÉTRICA (% ANUAL)',
    'Aporte porcentual mensual respecto al total anual de precipitación'
  );

  const percents = monthly.map((m) =>
    climate.annualPrecipitation > 0 ? (m.precipitationMm / climate.annualPrecipitation) * 100 : 0
  );
  const maxPct = Math.max(10, Math.ceil(Math.max(...percents) / 5) * 5);

  const lpLeft = leftX + 86;
  const lpRight = leftX + panelW - 30;
  const lpTop = outerPad + 106;
  const lpBottom = outerPad + panelH - 64;
  const lpW = lpRight - lpLeft;
  const lpH = lpBottom - lpTop;

  for (let i = 0; i <= 4; i++) {
    const val = (maxPct / 4) * i;
    const y = lpBottom - (i / 4) * lpH;
    ctx.save();
    ctx.strokeStyle = i === 0 ? '#94a3b8' : '#e2e8f0';
    ctx.lineWidth = i === 0 ? 2.5 : 1.8;
    if (i > 0) ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(lpLeft, y);
    ctx.lineTo(lpRight, y);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = '#475569';
    ctx.font = '600 19px ui-monospace, SFMono-Regular, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${val.toFixed(0)}%`, lpLeft - 12, y);
  }

  const pBarW = Math.min(48, (lpW / monthly.length) * 0.62);
  monthly.forEach((m, i) => {
    const cx = lpLeft + (i + 0.5) * (lpW / monthly.length);
    const pct = percents[i];
    const barH = (pct / maxPct) * lpH;
    const y = lpBottom - barH;
    // Resaltar meses invernales (Ene, Feb, Mar) en azul índigo para referencia de lluvia invernal
    const isWinter = i === 0 || i === 1 || i === 2;
    ctx.fillStyle = isWinter ? '#0284c7' : '#2563eb';
    if (barH > 0) {
      drawRoundedRect(ctx, cx - pBarW / 2, y, pBarW, Math.max(3, barH), 5);
      ctx.fill();
    }

    ctx.fillStyle = '#1e3a8a';
    ctx.font = '600 16px ui-monospace, SFMono-Regular, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`${pct.toFixed(1)}`, cx, Math.max(lpTop + 16, y - 5));

    ctx.fillStyle = '#334155';
    ctx.font = '700 19px system-ui, -apple-system, sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillText(m.month, cx, lpBottom + 14);
  });

  // --- PANEL DERECHO: AMPLITUD TÉRMICA DIURNA MEDIA (T. MÁX − T. MÍN) ---
  const rightX = outerPad + panelW + panelGap;
  drawPanelFrame(
    rightX,
    'RANGO TÉRMICO MENSUAL (T. MÁX − T. MÍN)',
    'Banda térmica mensual entre máxima y mínima media (°C)'
  );

  const rpLeft = rightX + 86;
  const rpRight = rightX + panelW - 30;
  const rpTop = outerPad + 106;
  const rpBottom = outerPad + panelH - 64;
  const rpW = rpRight - rpLeft;
  const rpH = rpBottom - rpTop;

  const tMin = Math.floor(Math.min(...monthly.map((m) => m.tempMin), 0) / 5) * 5;
  const tMax = Math.ceil(Math.max(...monthly.map((m) => m.tempMax), 30) / 5) * 5;
  const tSpan = Math.max(10, tMax - tMin);
  const yOfT = (t: number) => rpBottom - ((t - tMin) / tSpan) * rpH;

  for (let i = 0; i <= 4; i++) {
    const val = tMin + (tSpan / 4) * i;
    const y = rpBottom - (i / 4) * rpH;
    ctx.save();
    ctx.strokeStyle = i === 0 ? '#94a3b8' : '#e2e8f0';
    ctx.lineWidth = i === 0 ? 2.5 : 1.8;
    if (i > 0) ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(rpLeft, y);
    ctx.lineTo(rpRight, y);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = '#475569';
    ctx.font = '600 19px ui-monospace, SFMono-Regular, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${val.toFixed(0)}°`, rpLeft - 12, y);
  }

  const rBarW = Math.min(40, (rpW / monthly.length) * 0.52);
  monthly.forEach((m, i) => {
    const cx = rpLeft + (i + 0.5) * (rpW / monthly.length);
    const yTop = yOfT(m.tempMax);
    const yBot = yOfT(m.tempMin);
    const yAvg = yOfT(m.tempAvg);
    const hBand = Math.max(4, yBot - yTop);

    const grad = ctx.createLinearGradient(0, yTop, 0, yBot);
    grad.addColorStop(0, 'rgba(239, 68, 68, 0.85)');
    grad.addColorStop(0.5, 'rgba(245, 158, 11, 0.80)');
    grad.addColorStop(1, 'rgba(2, 132, 199, 0.85)');
    ctx.fillStyle = grad;
    drawRoundedRect(ctx, cx - rBarW / 2, yTop, rBarW, hBand, 7);
    ctx.fill();

    // Marca horizontal blanca de T. Media
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(cx - rBarW / 2 + 4, yAvg);
    ctx.lineTo(cx + rBarW / 2 - 4, yAvg);
    ctx.stroke();

    // Amplitud ΔT arriba
    const delta = m.tempMax - m.tempMin;
    ctx.fillStyle = '#991b1b';
    ctx.font = '600 16px ui-monospace, SFMono-Regular, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`Δ${delta.toFixed(1)}`, cx, Math.max(rpTop + 16, yTop - 5));

    ctx.fillStyle = '#334155';
    ctx.font = '700 19px system-ui, -apple-system, sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillText(m.month, cx, rpBottom + 14);
  });

  return canvas.toDataURL('image/png');
}

/**
 * Exporta TODA la información del Módulo Climatológico a un informe técnico PDF a 300 DPI efectivos:
 * - Mapa cartográfico del sitio a 300 DPI (con cuadrícula, rosa de los vientos, escala y atribución)
 * - Clasificación completa Köppen modificada por Enriqueta García (fórmula, nombre, descripción detallada y los 6 parámetros)
 * - Explicación metodológica del sistema de Enriqueta García y Nota Técnica del Sitio
 * - Climograma Anual a 300 DPI + Diagrama de Estacionalidad Pluviométrica y Rango Térmico a 300 DPI + Extremos
 * - Tabla completa de Normales Climatológicas Mensuales (12 meses + Media Anual / Total + metadatos de integridad)
 * - Informe completo de Doble Verificación Oficial (Normal OMM 30 Años vs. Estación SMN/CONABIO, índice de concordancia y cláusula de cero invención)
 */
export async function exportClimateModuleToPdf300Dpi(
  report: LocationReport,
  mapContext?: ClimatePdfMapContext,
  bioclimateContext?: ClimatePdfBioclimateContext
): Promise<{ labelsWarning?: string }> {
  const climate = report.climate;
  const garcia = climate.garcia;
  const dv = climate.doubleVerification;
  const meta = climate.sourceMetadata;

  const selectedEt0Method: Et0Method = bioclimateContext?.selectedEt0Method ?? 'open_meteo_fao';
  const globalAriditySample = bioclimateContext?.globalAriditySample ?? null;

  const koppenGeiger =
    climate.koppenGeiger ??
    (climate.monthly.length === 12
      ? classifyKoppenGeiger(climate.monthly, report.coordinates.lat)
      : null);
  const ombrothermic =
    climate.ombrothermic ??
    (climate.monthly.length === 12 ? computeOmbrothermicAnalysis(climate.monthly) : null);
  const et0Methods =
    climate.et0Methods ??
    computeAllEt0Methods(climate.monthly, report.coordinates.lat, meta);
  const activeEt0Series = et0Methods[selectedEt0Method];
  const sourceDesc = meta
    ? `${meta.providerName} (${meta.modelId}, ${meta.period})`
    : 'Normales climatológicas activas';
  const aridity = computeAridityAnalysis(
    climate.monthly.length === 12 ? climate.annualPrecipitation : null,
    climate.monthly.length === 12 ? climate.annualMeanTemp : null,
    activeEt0Series,
    sourceDesc
  );
  const waterBalance = computeClimaticWaterBalance(climate.monthly, activeEt0Series);

  const diagramMeta = {
    localityName: report.localityName || report.administrativeArea || 'Sitio analizado',
    coordinates: report.coordinates,
    elevationMeters: report.elevation.elevationMeters,
    sourceLabel: meta ? `${meta.providerName} (${meta.modelId})` : undefined,
    periodLabel: meta?.period,
  };

  // 1. Renderizar mapa cartográfico del sitio a 300 DPI efectivos si se proporcionó contexto
  let renderedMap: {
    dataUrl: string;
    aspectRatio: number;
    attribution: string;
    basemapLabel: string;
    licenseNote?: string;
    labelsWarning?: string;
  } | null = null;

  if (mapContext) {
    renderedMap = await renderMapDataUrlForPdf({
      viewport: mapContext.viewport,
      selectedPoint: report.coordinates,
      mapType: mapContext.mapType,
      report,
      selectedLocality: mapContext.selectedLocality,
      terrestrialRoute: report.terrestrialRoute,
      labelsConfig: mapContext.labelsConfig,
      aoi: mapContext.aoi,
      aoiStyle: mapContext.aoiStyle,
    });
  }

  // 2. Renderizar diagramas climatológicos y bioclimáticos a 300 DPI
  const climogramDataUrl = renderClimogram300DpiDataUrl(climate);
  const seasonalityDataUrl = renderSeasonalityAndRange300DpiDataUrl(climate);
  const bagnoulsDataUrl =
    ombrothermic && typeof document !== 'undefined'
      ? renderBagnoulsGaussenPngDataUrl(climate, ombrothermic, diagramMeta, 300)
      : null;
  const walterLiethDataUrl =
    ombrothermic && typeof document !== 'undefined'
      ? renderWalterLiethPngDataUrl(climate, ombrothermic, diagramMeta, 300)
      : null;
  const waterBalanceDataUrl =
    waterBalance.available && typeof document !== 'undefined'
      ? renderWaterBalancePngDataUrl(waterBalance, diagramMeta, 300)
      : null;

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 210 mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 297 mm
  const margin = 14;
  const contentWidth = pageWidth - margin * 2; // 182 mm
  let y = 0;

  const drawPageHeader = (subtitle: string) => {
    doc.setFillColor(15, 23, 42); // slate-900
    doc.rect(0, 0, pageWidth, 24, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.text('INFORME TÉCNICO DE ANÁLISIS CLIMATOLÓGICO Y BIOCLIMÁTICO (300 DPI)', margin, 9);

    doc.setFontSize(7.6);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(203, 213, 225);
    doc.text('Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)', margin, 14.5);

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(203, 213, 225);
    doc.text(subtitle, margin, 19.5);
    y = 30;
  };

  const ensureSpace = (neededMm: number, nextSectionSubtitle?: string) => {
    if (y + neededMm > pageHeight - 16) {
      doc.addPage();
      drawPageHeader(
        nextSectionSubtitle ||
          `${report.localityName || 'Sitio analizado'} · Análisis Climatológico y Bioclimático`
      );
    }
  };

  const drawSectionTitle = (title: string) => {
    ensureSpace(14);
    doc.setFillColor(241, 245, 249);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(margin, y, contentWidth, 7.5, 1.5, 1.5, 'FD');
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(9.2);
    doc.setFont('helvetica', 'bold');
    doc.text(title, margin + 3, y + 5.1);
    y += 10.5;
  };

  const activeBasemapDef = mapContext ? getBasemapDefinition(mapContext.mapType) : null;
  const siteTitle = [report.localityName, report.administrativeArea, report.country]
    .filter(Boolean)
    .join(', ');

  // ============================================================================
  // PÁGINA 1: IDENTIFICACIÓN DEL SITIO, MAPA 300 DPI Y CLASIFICACIÓN CLIMÁTICA
  // ============================================================================
  drawPageHeader(
    `Generado: ${report.timestamp} | WGS84 | Köppen-Geiger · Enriqueta García · Ombrotérmico · Aridez · Balance Hídrico`
  );

  // Tarjeta compacta de ubicación geográfica y elevación
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, y, contentWidth, 20, 2, 2, 'FD');

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(10.5);
  doc.setFont('helvetica', 'bold');
  doc.text(siteTitle || 'Punto Territorial Analizado', margin + 3.5, y + 6);

  doc.setFontSize(7.8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(51, 65, 85);
  const elevText =
    report.elevation.elevationMeters !== null
      ? `${report.elevation.elevationMeters.toLocaleString('es-MX')} m s.n.m.`
      : 'N/D';
  doc.text(
    `Coordenadas DD: ${report.coordinates.lat.toFixed(5)}°, ${report.coordinates.lng.toFixed(5)}°  |  DMS: ${report.dms.fullFormatted}`,
    margin + 3.5,
    y + 11.8
  );
  doc.text(
    `UTM: ${report.utm.formatted}  |  Altitud del sitio: ${elevText}`,
    margin + 3.5,
    y + 16.8
  );
  y += 23.5;

  // 1. Mapa Cartográfico a 300 DPI efectivos
  if (renderedMap) {
    drawSectionTitle('Mapa de ubicación cartográfica');
    const mapW = contentWidth;
    const mapH = Math.min(106, mapW / renderedMap.aspectRatio);
    ensureSpace(mapH + 14);

    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.35);
    doc.rect(margin, y, mapW, mapH);
    doc.addImage(renderedMap.dataUrl, 'PNG', margin, y, mapW, mapH, undefined, 'NONE');
    y += mapH + 3;

    doc.setFontSize(6.8);
    doc.setFont('helvetica', 'italic');
    doc.setTextColor(71, 85, 105);
    const attrText = [
      `Resolución cartográfica: 300 DPI efectivos | ${renderedMap.attribution}`,
      renderedMap.licenseNote || activeBasemapDef?.licenseNote
        ? `Licencia: ${renderedMap.licenseNote || activeBasemapDef?.licenseNote}`
        : '',
    ]
      .filter(Boolean)
      .join(' · ');
    const attrLines = doc.splitTextToSize(attrText, contentWidth);
    doc.text(attrLines, margin, y + 2);
    y += attrLines.length * 3.1 + 4;
  }

  // 2. Clasificación Climática Independiente (Köppen-Geiger Internacional y Enriqueta García)
  drawSectionTitle('2. CLASIFICACIÓN CLIMÁTICA (KÖPPEN-GEIGER INTERNACIONAL Y ENRIQUETA GARCÍA)');

  if (climate.status === 'error' && climate.monthly.length === 0) {
    doc.setFillColor(254, 242, 242);
    doc.setDrawColor(252, 165, 165);
    const errLines = doc.splitTextToSize(
      climate.errorMessage ||
        climate.description ||
        'Datos climatológicos no disponibles para este sitio.',
      contentWidth - 8
    );
    const boxH = Math.max(22, errLines.length * 4 + 14);
    ensureSpace(boxH + 4);
    doc.roundedRect(margin, y, contentWidth, boxH, 2, 2, 'FD');
    doc.setTextColor(153, 27, 27);
    doc.setFontSize(9);
    doc.setFont('helvetica', 'bold');
    doc.text(climate.climateType || 'Datos Climatológicos No Disponibles', margin + 4, y + 6);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(errLines, margin + 4, y + 11.5);
    y += boxH + 5;
  } else {
    // 2A. Clasificación Internacional Köppen-Geiger (independiente)
    if (koppenGeiger) {
      const kgDescLines = doc.splitTextToSize(
        `${koppenGeiger.description} Umbral de aridez Köppen P_th = ${koppenGeiger.aridityThresholdMm} mm (Hemisferio ${koppenGeiger.hemisphere === 'N' ? 'Norte' : 'Sur'}). Sistema independiente de Enriqueta García y de los índices de aridez.`,
        contentWidth - 8
      );
      const kgBoxH = Math.max(22, 12 + kgDescLines.length * 3.5 + 3);
      ensureSpace(kgBoxH + 4);
      doc.setFillColor(238, 242, 255); // indigo-50
      doc.setDrawColor(165, 180, 252); // indigo-300
      doc.roundedRect(margin, y, contentWidth, kgBoxH, 2, 2, 'FD');
      doc.setTextColor(49, 46, 129);
      doc.setFontSize(7.5);
      doc.setFont('helvetica', 'bold');
      doc.text(
        `SISTEMA INTERNACIONAL KÖPPEN-GEIGER (${koppenGeiger.bibliographicReference})`,
        margin + 4,
        y + 4.8
      );
      doc.setFontSize(12);
      doc.text(koppenGeiger.code, margin + 4, y + 10.6);
      doc.setTextColor(15, 23, 42);
      doc.setFontSize(9.2);
      doc.text(`${koppenGeiger.name}  ·  ${koppenGeiger.mainGroupLabel}`, margin + 24, y + 10.2);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.4);
      doc.setTextColor(51, 65, 85);
      doc.text(kgDescLines, margin + 4, y + 14.8);
      y += kgBoxH + 4;
    }

    const isOutsideMexico =
      climate.isMexicoTerritory === false ||
      climate.doubleVerification?.isMexicoTerritory === false ||
      !isPointInMexicoTerritory(report.coordinates.lat, report.coordinates.lng, report.country);

    if (isOutsideMexico) {
      const warnSub =
        'El sistema Köppen modificado por Enriqueta García (UNAM / CONABIO / INEGI) fue calibrado exclusivamente para México. La fórmula inferior corresponde solo a la evaluación algorítmica de las reglas sobre la serie de reanálisis del sitio.';
      const warnLines = doc.splitTextToSize(warnSub, contentWidth - 8);
      const warnBoxH = warnLines.length * 3.5 + 10;
      ensureSpace(warnBoxH + 4);
      doc.setFillColor(255, 241, 242); // rose-50
      doc.setDrawColor(244, 63, 94); // rose-500
      doc.roundedRect(margin, y, contentWidth, warnBoxH, 2, 2, 'FD');
      doc.setTextColor(159, 18, 57); // rose-800
      doc.setFontSize(8.4);
      doc.setFont('helvetica', 'bold');
      doc.text(OUT_OF_MEXICO_GARCIA_NOTICE, margin + 4, y + 5.5);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.4);
      doc.setTextColor(136, 19, 55);
      doc.text(warnLines, margin + 4, y + 10);
      y += warnBoxH + 4;
    }

    // Banner de fórmula principal + balance bioclimático
    const descText = garcia?.detailedDescription || climate.description || '';
    const descLines = doc.splitTextToSize(descText, contentWidth - 8);
    const bannerH = Math.max(30, 18 + descLines.length * 3.8 + 4);
    ensureSpace(bannerH + 6);

    doc.setFillColor(255, 251, 235); // amber-50
    doc.setDrawColor(251, 191, 36); // amber-400
    doc.roundedRect(margin, y, contentWidth, bannerH, 2, 2, 'FD');

    doc.setTextColor(120, 53, 15);
    doc.setFontSize(15);
    doc.setFont('helvetica', 'bold');
    doc.text(garcia?.formula || 'N/D', margin + 4, y + 8.5);

    doc.setTextColor(15, 23, 42);
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    const nameLines = doc.splitTextToSize(
      garcia?.climateName || climate.climateType,
      contentWidth - 56
    );
    doc.text(nameLines, margin + 48, y + 7.5);

    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Instituto de Geografía UNAM / CONABIO / INEGI',
      margin + 4,
      y + 13.5
    );

    doc.setFontSize(8.2);
    doc.setTextColor(51, 65, 85);
    doc.text(descLines, margin + 4, y + 19);
    y += bannerH + 4;

    // Resumen numérico bioclimático en tabla compacta de 4 columnas
    ensureSpace(24);
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      theme: 'grid',
      styles: { fontSize: 7.8, cellPadding: 2.2, textColor: [15, 23, 42] },
      headStyles: { fillColor: [30, 41, 59], textColor: 255, fontStyle: 'bold', fontSize: 7.5 },
      head: [
        [
          'Temp. Media / Máx / Mín',
          'Precipitación Anual',
          'Balance Bioclimático (P/T)',
          'Lluvia Inv. / Oscilación / HR',
        ],
      ],
      body: [
        [
          `${climate.annualMeanTemp.toFixed(1)} °C (Máx ${climate.annualMaxTemp.toFixed(1)}° / Mín ${climate.annualMinTemp.toFixed(1)}°)`,
          `${climate.annualPrecipitation.toFixed(1)} mm`,
          `${garcia?.ptQuotient ?? (climate.annualPrecipitation / (climate.annualMeanTemp || 1)).toFixed(1)} mm/°C`,
          `Inv: ${garcia?.winterRainPercentage ?? 'N/D'}% · Osc: ${garcia?.thermalOscillation ?? 'N/D'}°C · HR: ${climate.avgHumidity !== null ? `${climate.avgHumidity}%` : 'N/D'}`,
        ],
      ],
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 5;

    // Desglose de los 6 parámetros específicos de Enriqueta García
    if (garcia) {
      ensureSpace(48);
      autoTable(doc, {
        startY: y,
        margin: { left: margin, right: margin },
        theme: 'striped',
        styles: { fontSize: 7.8, cellPadding: 2.3, textColor: [30, 41, 59] },
        headStyles: { fillColor: [180, 83, 9], textColor: 255, fontStyle: 'bold', fontSize: 7.8 },
        columnStyles: {
          0: { cellWidth: 46, fontStyle: 'bold' },
          1: { cellWidth: 58 },
          2: { cellWidth: 78 },
        },
        head: [['Parámetro de Enriqueta García', 'Clasificación / Valor', 'Interpretación Técnica']],
        body: [
          [
            'Grupo y Grado de Humedad',
            `${garcia.mainGroup} · ${garcia.moistureSubtype}`,
            `Cociente P/T = ${garcia.ptQuotient} mm/°C (relación precipitación total anual / temperatura media anual).`,
          ],
          [
            'Régimen Pluviométrico',
            garcia.winterRainCategory,
            `Aporte invernal de ${garcia.winterRainPercentage}% respecto a la precipitación anual total.`,
          ],
          [
            'Oscilación Térmica Anual',
            garcia.thermalOscillationCategory,
            `Diferencia entre el mes más cálido y el mes más frío: ${garcia.thermalOscillation} °C.`,
          ],
          [
            'Tipo de Verano',
            garcia.summerType,
            'Evaluación térmica de meses con temperatura media superior a 10 °C y 22 °C.',
          ],
          [
            'Marcha de Temperatura (g)',
            garcia.gangesRegime ? 'Marcha tipo Ganges (g) Presente' : 'Marcha regular de verano',
            garcia.gangesRegime
              ? 'El mes más cálido ocurre antes del solsticio de verano (abril o mayo).'
              : 'Máxima temperatura centrada en el solsticio o verano tardío.',
          ],
          [
            'Canícula / Sequía Intraestival (w\'\')',
            garcia.canicula ? 'Sequía intraestival detectada (w\'\')' : 'Sin canícula marcada',
            garcia.canicula
              ? 'Disminución relativa de lluvias en julio o agosto durante la temporada de verano.'
              : 'Régimen de lluvias homogéneo durante la temporada húmeda.',
          ],
        ],
      });
      y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 5;
    }

    // Cuadro explicativo del Sistema Modificado de Enriqueta García
    const metodText =
      'El sistema adaptó la clasificación mundial de Köppen a las particularidades orográficas de México. Estableció el grupo semicálido (A)C, la delimitación de aridez mediante el cociente P/T, los subtipos subhúmedos (w0, w1, w2), la lluvia invernal (w, (w), (w\'), s), la marcha de temperatura Ganges (g) y la oscilación térmica (i, i\', e, e\').';
    const metodLines = doc.splitTextToSize(metodText, contentWidth - 8);
    const metodBoxH = metodLines.length * 3.5 + 9;
    ensureSpace(metodBoxH + 4);
    doc.setFillColor(239, 246, 255); // blue-50
    doc.setDrawColor(147, 197, 253); // blue-300
    doc.roundedRect(margin, y, contentWidth, metodBoxH, 2, 2, 'FD');
    doc.setTextColor(30, 58, 138);
    doc.setFontSize(7.8);
    doc.setFont('helvetica', 'bold');
    doc.text(
      'Sistema Modificado de Enriqueta García (UNAM / CONABIO / INEGI):',
      margin + 4,
      y + 5
    );
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.4);
    doc.text(metodLines, margin + 4, y + 9.5);
    y += metodBoxH + 4;

    // Nota Técnica del Sitio del cual se expresan los valores
    const siteNoteText =
      climate.stationNote ||
      garcia?.stationSiteNote ||
      `Valores meteorológicos correspondientes a la celda geográfica de ${report.localityName || 'el sitio de estudio'}, clasificados conforme a Enriqueta García (UNAM / CONABIO).`;
    const noteLines = doc.splitTextToSize(siteNoteText, contentWidth - 8);
    const noteBoxH = noteLines.length * 3.5 + 9.5;
    ensureSpace(noteBoxH + 4);
    doc.setFillColor(15, 23, 42);
    doc.roundedRect(margin, y, contentWidth, noteBoxH, 2, 2, 'F');
    doc.setTextColor(52, 211, 153);
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'bold');
    doc.text('NOTA TÉCNICA DEL SITIO DEL CUAL SE EXPRESAN LOS VALORES:', margin + 4, y + 5.2);
    doc.setTextColor(226, 232, 240);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.4);
    doc.text(noteLines, margin + 4, y + 9.8);
    y += noteBoxH + 5;
  }

  // ============================================================================
  // SECCIÓN 3: DIAGRAMAS CLIMATOLÓGICOS A 300 DPI Y EXTREMOS ESTACIONALES
  // ============================================================================
  if (climate.monthly.length > 0 && climogramDataUrl) {
    // Empezar los diagramas y normales en nueva página limpia si queda poco espacio
    if (y > 95) {
      doc.addPage();
      drawPageHeader(
        `${report.localityName || 'Sitio'} · Diagramas Climatológicos (300 DPI) y Normales Mensuales`
      );
    }

    drawSectionTitle('3. DIAGRAMAS CLIMATOLÓGICOS DE ALTA RESOLUCIÓN (300 DPI)');

    // Climograma Anual (182 × 88 mm -> 2150 × 1040 px ≈ 300 DPI)
    const climW = contentWidth;
    const climH = climW * (1040 / 2150);
    ensureSpace(climH + 6);
    doc.addImage(climogramDataUrl, 'PNG', margin, y, climW, climH, undefined, 'NONE');
    y += climH + 4;

    // Tarjetas de Extremos Mensuales y Estacionalidad (idénticas a ClimogramChart.tsx)
    const wettest = [...climate.monthly].sort((a, b) => b.precipitationMm - a.precipitationMm)[0];
    const driest = [...climate.monthly].sort((a, b) => a.precipitationMm - b.precipitationMm)[0];
    const warmest = [...climate.monthly].sort((a, b) => b.tempAvg - a.tempAvg)[0];
    const coldest = [...climate.monthly].sort((a, b) => a.tempAvg - b.tempAvg)[0];

    ensureSpace(22);
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      theme: 'grid',
      styles: { fontSize: 7.7, cellPadding: 2.2, halign: 'center', textColor: [15, 23, 42] },
      headStyles: { fillColor: [30, 64, 175], textColor: 255, fontStyle: 'bold', fontSize: 7.5 },
      head: [['Mes Más Lluvioso', 'Mes Más Seco', 'Mes Más Cálido', 'Mes Más Frío']],
      body: [
        [
          `${wettest?.month || 'N/D'} (${wettest ? wettest.precipitationMm.toFixed(1) : 'N/D'} mm)`,
          `${driest?.month || 'N/D'} (${driest ? driest.precipitationMm.toFixed(1) : 'N/D'} mm)`,
          `${warmest?.month || 'N/D'} (Media ${warmest ? warmest.tempAvg.toFixed(1) : 'N/D'}°C · Máx ${warmest ? warmest.tempMax.toFixed(1) : 'N/D'}°C)`,
          `${coldest?.month || 'N/D'} (Media ${coldest ? coldest.tempAvg.toFixed(1) : 'N/D'}°C · Mín ${coldest ? coldest.tempMin.toFixed(1) : 'N/D'}°C)`,
        ],
      ],
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 4;

    // Diagrama de Estacionalidad Pluviométrica y Rango Térmico Mensual (300 DPI)
    if (seasonalityDataUrl) {
      const seasW = contentWidth;
      const seasH = seasW * (680 / 2150);
      ensureSpace(seasH + 6);
      doc.addImage(seasonalityDataUrl, 'PNG', margin, y, seasW, seasH, undefined, 'NONE');
      y += seasH + 5;
    }

    // ============================================================================
    // SECCIÓN 4: ANÁLISIS OMBROTÉRMICO (BAGNOULS-GAUSSEN Y WALTER-LIETH, 300 DPI)
    // ============================================================================
    if (ombrothermic) {
      doc.addPage();
      drawPageHeader(
        `${report.localityName || 'Sitio'} · Diagramas Ombrotérmicos (300 DPI) e Indicadores`
      );
      drawSectionTitle('4. ANÁLISIS OMBROTÉRMICO: BAGNOULS-GAUSSEN Y WALTER-LIETH (300 DPI)');

      if (bagnoulsDataUrl) {
        const bgW = contentWidth;
        const bgH = bgW * (540 / 1075);
        ensureSpace(bgH + 6);
        doc.addImage(bagnoulsDataUrl, 'PNG', margin, y, bgW, bgH, undefined, 'NONE');
        y += bgH + 4;
      }

      if (walterLiethDataUrl) {
        const wlW = contentWidth;
        const wlH = wlW * (550 / 1075);
        ensureSpace(wlH + 6);
        doc.addImage(walterLiethDataUrl, 'PNG', margin, y, wlW, wlH, undefined, 'NONE');
        y += wlH + 4;
      }

      const periodsText =
        ombrothermic.dryPeriods.length > 0
          ? ombrothermic.dryPeriods
              .map(
                (p) =>
                  `${p.label} (${p.lengthMonths} mes${p.lengthMonths === 1 ? '' : 'es'}${p.wrapsYearBoundary ? ', cruza Dic–Ene' : ''})`
              )
              .join('; ')
          : 'Sin periodos secos detectados';
      const subZeroMonthsCount = ombrothermic.months.filter((m) => m.isSubZeroTemp).length;

      ensureSpace(50);
      autoTable(doc, {
        startY: y,
        margin: { left: margin, right: margin },
        theme: 'grid',
        styles: { fontSize: 7.5, cellPadding: 2.0, textColor: [30, 41, 59] },
        headStyles: { fillColor: [180, 83, 9], textColor: 255, fontStyle: 'bold', fontSize: 7.5 },
        columnStyles: {
          0: { cellWidth: 64, fontStyle: 'bold', fillColor: [248, 250, 252] },
          1: { cellWidth: 118 },
        },
        head: [['Indicador Ombrotérmico (Criterio P <= 2T)', 'Valor / Interpretación']],
        body: [
          [
            'Meses secos / no secos',
            `${ombrothermic.dryMonthsCount} secos (${ombrothermic.dryMonthsPercentage}%) · ${ombrothermic.nonDryMonthsCount} no secos`,
          ],
          [
            'Periodos secos (inicio, fin y cruce anual)',
            `${ombrothermic.dryPeriodsCount} periodo(s): ${periodsText}`,
          ],
          [
            'Duración máxima consecutiva',
            `${ombrothermic.maxConsecutiveDryMonths} mes(es)`,
          ],
          [
            'Mes de mayor déficit ombrotérmico',
            ombrothermic.peakDeficitMonth
              ? `${ombrothermic.peakDeficitMonth.month} (${ombrothermic.peakDeficitMonth.deficitMm.toFixed(1)} mm-eq)`
              : 'Sin déficit ombrotérmico (0.0 mm-eq)',
          ],
          [
            'Déficit ombrotérmico anual acumulado',
            `${ombrothermic.cumulativeOmbrothermicDeficitMm.toFixed(1)} mm-eq  [suma mensual de max(0, 2T - P)]`,
          ],
          [
            'Tratamiento de igualdad (P = 2T) y T < 0 °C',
            `Igualdad: ${ombrothermic.equalityBoundaryMonths.length} mes(es) tratados como secos (P <= 2T). Meses con T < 0 °C: ${subZeroMonthsCount} (regla de temperaturas negativas documentada).`,
          ],
        ],
      });
      y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 3.5;

      const ombroDiscLines = doc.splitTextToSize(
        `${ombrothermic.physicalDeficitDisclaimer} En Walter-Lieth no se representan barras de heladas por no disponerse de series completas de temperaturas mínimas diarias absolutas.`,
        contentWidth - 8
      );
      const ombroDiscH = ombroDiscLines.length * 3.4 + 6;
      ensureSpace(ombroDiscH + 4);
      doc.setFillColor(255, 251, 235);
      doc.setDrawColor(252, 211, 77);
      doc.roundedRect(margin, y, contentWidth, ombroDiscH, 1.5, 1.5, 'FD');
      doc.setTextColor(120, 53, 15);
      doc.setFontSize(7.2);
      doc.setFont('helvetica', 'normal');
      doc.text(ombroDiscLines, margin + 4, y + 4.3);
      y += ombroDiscH + 4;
    }

    // ============================================================================
    // SECCIÓN 5: ÍNDICES DE ARIDEZ CLIMÁTICA (DE MARTONNE, LANG, UNEP) + GLOBAL AI v3
    // ============================================================================
    drawSectionTitle('5. ÍNDICES DE ARIDEZ CLIMÁTICA (DE MARTONNE, LANG Y UNEP)');

    ensureSpace(58);
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      theme: 'grid',
      styles: { fontSize: 7.3, cellPadding: 2.0, textColor: [30, 41, 59] },
      headStyles: { fillColor: [15, 23, 42], textColor: 255, fontStyle: 'bold', fontSize: 7.3 },
      columnStyles: {
        0: { cellWidth: 34, fontStyle: 'bold' },
        1: { cellWidth: 30 },
        2: { cellWidth: 24, halign: 'right', fontStyle: 'bold' },
        3: { cellWidth: 34 },
        4: { cellWidth: 60 },
      },
      head: [['Índice', 'Ecuación', 'Valor', 'Categoría', 'Dominio válido / Fuente']],
      body: [aridity.deMartonne, aridity.lang, aridity.unep].map((idx) => [
        `${idx.name} (${idx.symbol})`,
        idx.equation,
        idx.status === 'valid' && idx.value !== null
          ? `${idx.value.toFixed(idx.id === 'unep' ? 3 : 1)}${idx.units !== 'adimensional' ? ` ${idx.units}` : ''}`
          : 'N/D',
        idx.category || idx.invalidReason || 'No aplicable',
        `${idx.validDomainDescription} · ${idx.sourceDescription}`,
      ]),
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 3.5;

    // Aviso obligatorio Aridez vs. Sequía meteorológica
    const aridLines = doc.splitTextToSize(
      `Distinción conceptual obligatoria: ${aridity.aridityVsDroughtNote} Las clasificaciones Köppen-Geiger y Enriqueta García se mantienen independientes de estos índices.`,
      contentWidth - 8
    );
    const aridBoxH = aridLines.length * 3.4 + 6;
    ensureSpace(aridBoxH + 4);
    doc.setFillColor(239, 246, 255);
    doc.setDrawColor(147, 197, 253);
    doc.roundedRect(margin, y, contentWidth, aridBoxH, 1.5, 1.5, 'FD');
    doc.setTextColor(30, 58, 138);
    doc.setFontSize(7.2);
    doc.setFont('helvetica', 'normal');
    doc.text(aridLines, margin + 4, y + 4.3);
    y += aridBoxH + 4;

    // Referencia cartográfica opcional Global AI & PET v3 (1970-2000)
    if (globalAriditySample) {
      ensureSpace(34);
      autoTable(doc, {
        startY: y,
        margin: { left: margin, right: margin },
        theme: 'striped',
        styles: { fontSize: 7.2, cellPadding: 1.9, textColor: [30, 41, 59] },
        headStyles: { fillColor: [30, 64, 175], textColor: 255, fontStyle: 'bold', fontSize: 7.3 },
        columnStyles: { 0: { cellWidth: 52, fontStyle: 'bold' }, 1: { cellWidth: 130 } },
        head: [['Referencia Global AI & PET Database v3 (1970–2000)', 'Valor muestreado']],
        body: [
          ['Archivo / URL GeoTIFF', globalAriditySample.fileNameOrUrl],
          ['Periodo cartográfico / Contraste', `${globalAriditySample.referencePeriod} vs. normal activa ${meta?.period || '1991–2020'}`],
          ['CRS / Resolución espacial', `${globalAriditySample.crsText} · ${globalAriditySample.spatialResolutionText}`],
          [
            'Valor físico escalado',
            globalAriditySample.isNoData || globalAriditySample.scaledValue === null
              ? 'NoData (sin cobertura válida en este píxel)'
              : `${globalAriditySample.scaledValue} (bruto: ${globalAriditySample.rawValue} × ${globalAriditySample.scaleFactor})${globalAriditySample.unepCategory ? ` · UNEP: ${globalAriditySample.unepCategory}` : ''}`,
          ],
          ['Nota metodológica', globalAriditySample.comparisonNote],
        ],
      });
      y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 4;
    }

    // ============================================================================
    // SECCIÓN 6: BALANCE HÍDRICO CLIMÁTICO MENSUAL (BH = P - ETP) (300 DPI)
    // ============================================================================
    ensureSpace(88);
    drawSectionTitle(`6. BALANCE HÍDRICO CLIMÁTICO MENSUAL (BH = P − ETP) · ${waterBalance.methodLabel.toUpperCase()}`);

    if (!waterBalance.available) {
      const unavailText =
        waterBalance.unavailableReason ||
        'Balance hídrico climático no disponible (N/D) para el método de evapotranspiración seleccionado.';
      const uLines = doc.splitTextToSize(unavailText, contentWidth - 8);
      const uH = uLines.length * 3.5 + 8;
      ensureSpace(uH + 4);
      doc.setFillColor(254, 242, 242);
      doc.setDrawColor(252, 165, 165);
      doc.roundedRect(margin, y, contentWidth, uH, 1.5, 1.5, 'FD');
      doc.setTextColor(153, 27, 27);
      doc.setFontSize(7.5);
      doc.setFont('helvetica', 'bold');
      doc.text('Resultado: N/D (sin sustitución silenciosa de método ET₀)', margin + 4, y + 4.5);
      doc.setFont('helvetica', 'normal');
      doc.text(uLines, margin + 4, y + 8.5);
      y += uH + 4;
    } else {
      if (waterBalanceDataUrl) {
        const wbW = contentWidth;
        const wbH = wbW * (620 / 1075);
        ensureSpace(wbH + 6);
        doc.addImage(waterBalanceDataUrl, 'PNG', margin, y, wbW, wbH, undefined, 'NONE');
        y += wbH + 4;
      }

      const defPeriodsTxt =
        waterBalance.deficitPeriods.length > 0
          ? waterBalance.deficitPeriods
              .map((p) => `${p.label} (${p.lengthMonths} m${p.wrapsYearBoundary ? ', cruza Dic–Ene' : ''})`)
              .join('; ')
          : 'Ninguno';

      ensureSpace(74);
      const wbRows = waterBalance.months.map((m, idx) => [
        MONTH_FULL_NAMES[idx] || m.month,
        `${m.precipitationMm.toFixed(1)}`,
        m.etpMm !== null ? `${m.etpMm.toFixed(1)}` : 'N/D',
        m.balanceMm !== null
          ? `${m.balanceMm > 0 ? '+' : ''}${m.balanceMm.toFixed(1)}`
          : 'N/D',
        m.potentialDeficitMm !== null ? `${m.potentialDeficitMm.toFixed(1)}` : 'N/D',
        m.potentialSurplusMm !== null ? `${m.potentialSurplusMm.toFixed(1)}` : 'N/D',
      ]);
      wbRows.push([
        'Total Anual',
        `${waterBalance.annualPrecipMm.toFixed(1)}`,
        waterBalance.annualEtpMm !== null ? `${waterBalance.annualEtpMm.toFixed(1)}` : 'N/D',
        waterBalance.annualClimateBalanceMm !== null
          ? `${waterBalance.annualClimateBalanceMm > 0 ? '+' : ''}${waterBalance.annualClimateBalanceMm.toFixed(1)}`
          : 'N/D',
        waterBalance.annualCumulativeDeficitMm !== null
          ? `${waterBalance.annualCumulativeDeficitMm.toFixed(1)}`
          : 'N/D',
        waterBalance.annualCumulativeSurplusMm !== null
          ? `${waterBalance.annualCumulativeSurplusMm.toFixed(1)}`
          : 'N/D',
      ]);

      autoTable(doc, {
        startY: y,
        margin: { left: margin, right: margin },
        theme: 'striped',
        styles: { fontSize: 7.2, cellPadding: 1.7, halign: 'right', textColor: [30, 41, 59] },
        headStyles: { fillColor: [15, 118, 110], textColor: 255, fontStyle: 'bold', fontSize: 7.1, halign: 'right' },
        columnStyles: {
          0: { halign: 'left', fontStyle: 'bold', cellWidth: 28 },
          1: { textColor: [29, 78, 216] },
          2: { textColor: [180, 83, 9] },
          4: { textColor: [190, 18, 60] },
          5: { textColor: [15, 118, 110] },
        },
        head: [['Mes', 'P (mm)', 'ET₀/ETP (mm)', 'BH = P−ETP (mm)', 'Déficit pot. (mm)', 'Excedente pot. (mm)']],
        body: wbRows,
        didParseCell: (data) => {
          if (data.section === 'head' && data.column.index === 0) {
            data.cell.styles.halign = 'left';
          }
          if (data.section === 'body' && data.row.index === wbRows.length - 1) {
            data.cell.styles.fillColor = [226, 232, 240];
            data.cell.styles.fontStyle = 'bold';
            data.cell.styles.textColor = [15, 23, 42];
          }
        },
      });
      y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 3.5;

      const wbNoteText = `Periodos consecutivos con déficit (ETP > P): ${waterBalance.deficitMonthsCount} mes(es) [${defPeriodsTxt}]. ${waterBalance.soilBalanceDisclaimer}`;
      const wbNoteLines = doc.splitTextToSize(wbNoteText, contentWidth - 8);
      const wbNoteH = wbNoteLines.length * 3.4 + 6;
      ensureSpace(wbNoteH + 4);
      doc.setFillColor(240, 253, 250);
      doc.setDrawColor(94, 234, 212);
      doc.roundedRect(margin, y, contentWidth, wbNoteH, 1.5, 1.5, 'FD');
      doc.setTextColor(17, 94, 89);
      doc.setFontSize(7.2);
      doc.setFont('helvetica', 'normal');
      doc.text(wbNoteLines, margin + 4, y + 4.3);
      y += wbNoteH + 4;
    }

    // ============================================================================
    // SECCIÓN 7: TABLA DE NORMALES CLIMATOLÓGICAS MENSUALES (12 MESES)
    // ============================================================================
    drawSectionTitle('7. TABLA DE NORMALES CLIMATOLÓGICAS MENSUALES (12 MESES)');

    // Metadatos de integridad de la normal
    if (meta) {
      ensureSpace(16);
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(margin, y, contentWidth, 13.5, 1.5, 1.5, 'FD');
      doc.setFontSize(7.3);
      doc.setTextColor(30, 41, 59);
      doc.setFont('helvetica', 'bold');
      doc.text(
        `Fuente: ${meta.providerName}  |  Modelo: ${meta.modelId}  |  Periodo: ${meta.period}`,
        margin + 3,
        y + 4.5
      );
      doc.setFont('helvetica', 'normal');
      const gridElev =
        meta.gridElevationMeters !== null && meta.gridElevationMeters !== undefined
          ? `${meta.gridElevationMeters} m`
          : 'N/D';
      const hrStr = climate.avgHumidity !== null ? `${climate.avgHumidity}%` : 'N/D';
      const et0Str =
        climate.annualEt0FaoMm !== null && climate.annualEt0FaoMm !== undefined
          ? `${climate.annualEt0FaoMm.toFixed(1)} mm`
          : 'N/D';
      doc.text(
        `Malla: ${meta.spatialResolution}  |  Cota celda: ${gridElev}  |  HR Media: ${hrStr}  |  ET₀ FAO-56 anual: ${et0Str}`,
        margin + 3,
        y + 8.8
      );
      doc.text(
        `Dataset: ${meta.dataset}`,
        margin + 3,
        y + 12.2
      );
      y += 15.5;
    }

    const isEstimatedRange = meta?.tempRangeMethod === 'diurnal_range_derived';

    ensureSpace(78);
    const monthlyRows = climate.monthly.map((m, idx) => {
      const pct =
        climate.annualPrecipitation > 0
          ? ((m.precipitationMm / climate.annualPrecipitation) * 100).toFixed(1)
          : '0.0';
      const monthLabel = MONTH_FULL_NAMES[idx] || m.month;
      const yearsLabel = `${m.validYearsTemp ?? 'N/D'}/${m.validYearsPrecip ?? 'N/D'}/${m.validYearsHumidity ?? 'N/D'}/${m.validYearsEt0 ?? 'N/D'}`;
      return [
        monthLabel,
        `${m.tempMax.toFixed(1)} °C`,
        `${m.tempAvg.toFixed(1)} °C`,
        `${m.tempMin.toFixed(1)} °C`,
        `${m.precipitationMm.toFixed(1)} mm`,
        `${pct}%`,
        m.et0FaoMm !== null && m.et0FaoMm !== undefined ? `${m.et0FaoMm.toFixed(1)}` : 'N/D',
        yearsLabel,
      ];
    });

    const summaryYears = meta?.validYearsByVariable
      ? `${meta.validYearsByVariable.temperature.min}-${meta.validYearsByVariable.temperature.max}/${meta.validYearsByVariable.precipitation.min}-${meta.validYearsByVariable.precipitation.max}/${
          meta.validYearsByVariable.humidity
            ? `${meta.validYearsByVariable.humidity.min}-${meta.validYearsByVariable.humidity.max}`
            : 'N/D'
        }/${
          meta.validYearsByVariable.et0
            ? `${meta.validYearsByVariable.et0.min}-${meta.validYearsByVariable.et0.max}`
            : 'N/D'
        }`
      : `${meta?.yearsCount ?? 'N/D'}`;

    monthlyRows.push([
      'Media Anual / Total',
      `${climate.annualMaxTemp.toFixed(1)} °C`,
      `${climate.annualMeanTemp.toFixed(1)} °C`,
      `${climate.annualMinTemp.toFixed(1)} °C`,
      `${climate.annualPrecipitation.toFixed(1)} mm`,
      '100.0%',
      climate.annualEt0FaoMm !== null && climate.annualEt0FaoMm !== undefined
        ? `${climate.annualEt0FaoMm.toFixed(1)}`
        : 'N/D',
      summaryYears,
    ]);

    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      theme: 'striped',
      styles: { fontSize: 7.0, cellPadding: 1.7, halign: 'right', textColor: [30, 41, 59] },
      headStyles: {
        fillColor: [15, 23, 42],
        textColor: 255,
        fontStyle: 'bold',
        fontSize: 6.9,
        halign: 'right',
      },
      columnStyles: {
        0: { halign: 'left', fontStyle: 'bold', cellWidth: 26 },
        1: { textColor: [190, 18, 60] },
        2: { textColor: [180, 83, 9], fontStyle: 'bold' },
        3: { textColor: [3, 105, 161] },
        4: { textColor: [29, 78, 216], fontStyle: 'bold' },
        6: { textColor: [15, 118, 110], fontStyle: 'bold' },
      },
      head: [
        [
          'Mes',
          isEstimatedRange ? 'T. Máx Est.*' : 'T. Máx Media',
          'T. Media',
          isEstimatedRange ? 'T. Mín Est.*' : 'T. Mín Media',
          'Precipitación',
          '% Anual',
          'ET₀ FAO-56 (mm)',
          'Años (T/P/HR/ET₀)',
        ],
      ],
      body: monthlyRows,
      didParseCell: (data) => {
        if (data.section === 'head' && data.column.index === 0) {
          data.cell.styles.halign = 'left';
        }
        if (data.section === 'body' && data.row.index === monthlyRows.length - 1) {
          data.cell.styles.fillColor = [226, 232, 240];
          data.cell.styles.fontStyle = 'bold';
          data.cell.styles.textColor = [15, 23, 42];
        }
      },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 4;

    if (isEstimatedRange) {
      const merraNote =
        '*Estimación derivada (NASA POWER / MERRA-2): Las columnas T. Máx Est. y T. Mín Est. son estimaciones derivadas simétricas calculadas a partir de T2M ± T2M_RANGE / 2; no representan promedios observados de temperaturas máximas y mínimas diarias. ET₀ FAO-56 se reporta como N/D sin sustitución silenciosa.';
      const merraLines = doc.splitTextToSize(merraNote, contentWidth - 8);
      const merraH = merraLines.length * 3.5 + 6;
      ensureSpace(merraH + 4);
      doc.setFillColor(255, 251, 235);
      doc.setDrawColor(252, 211, 77);
      doc.roundedRect(margin, y, contentWidth, merraH, 1.5, 1.5, 'FD');
      doc.setTextColor(120, 53, 15);
      doc.setFontSize(7.3);
      doc.setFont('helvetica', 'normal');
      doc.text(merraLines, margin + 4, y + 4.5);
      y += merraH + 4;
    }
  }

  // ============================================================================
  // SECCIÓN 8: COMPARACIÓN CLIMÁTICA CON ESTACIÓN DE REFERENCIA (CATÁLOGO INTERNO)
  // ============================================================================
  if (dv) {
    drawSectionTitle('8. COMPARACIÓN CLIMÁTICA CON ESTACIÓN DE REFERENCIA (CATÁLOGO INTERNO)');

    // Resumen categórico y cuantitativo (sin puntuaciones arbitrarias)
    const verdictLines = doc.splitTextToSize(dv.verdictDescription, contentWidth - 8);
    const verdictH = Math.max(20, verdictLines.length * 3.6 + 12);
    ensureSpace(verdictH + 6);

    doc.setFillColor(239, 246, 255);
    doc.setDrawColor(147, 197, 253);
    doc.roundedRect(margin, y, contentWidth, verdictH, 2, 2, 'FD');

    doc.setTextColor(29, 78, 216);
    doc.setFontSize(7.2);
    doc.setFont('helvetica', 'bold');
    doc.text(
      `COINCIDENCIA CATEGÓRICA: ${dv.categoricalMatchLabel.toUpperCase()}`,
      margin + 4,
      y + 4.8
    );

    doc.setTextColor(15, 23, 42);
    doc.setFontSize(9.2);
    doc.text(dv.verdictTitle, margin + 4, y + 9.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(51, 65, 85);
    doc.text(verdictLines, margin + 4, y + 14);
    y += verdictH + 4;

    // Aviso de catálogo interno no certificado
    const catLines = doc.splitTextToSize(dv.catalogDisclaimer, contentWidth - 8);
    const catH = catLines.length * 3.4 + 6;
    ensureSpace(catH + 4);
    doc.setFillColor(255, 251, 235);
    doc.setDrawColor(251, 191, 36);
    doc.roundedRect(margin, y, contentWidth, catH, 1.5, 1.5, 'FD');
    doc.setTextColor(146, 64, 14);
    doc.setFontSize(7.2);
    doc.setFont('helvetica', 'bold');
    doc.text('Procedencia de estaciones (Catálogo interno no certificado):', margin + 4, y + 4.2);
    doc.setFont('helvetica', 'normal');
    doc.text(catLines, margin + 4, y + 7.8);
    y += catH + 4;

    // Tabla comparativa Fuente 1 vs Fuente 2 + Diferencias Cuantitativas
    const st = dv.stationSource;
    const qc = dv.quantitativeComparison;
    const primaryElev =
      dv.primarySource.gridElevationMeters !== null &&
      dv.primarySource.gridElevationMeters !== undefined
        ? `${dv.primarySource.gridElevationMeters} m`
        : 'N/D';

    ensureSpace(64);
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      theme: 'grid',
      styles: { fontSize: 7.4, cellPadding: 2.0, textColor: [30, 41, 59] },
      headStyles: { fillColor: [30, 41, 59], textColor: 255, fontStyle: 'bold', fontSize: 7.4 },
      columnStyles: {
        0: { cellWidth: 38, fontStyle: 'bold', fillColor: [248, 250, 252] },
        1: { cellWidth: 54 },
        2: { cellWidth: 54 },
        3: { cellWidth: 36 },
      },
      head: [
        [
          'Indicador',
          'Fuente 1: Normal OMM (30 Años)',
          'Fuente 2: Catálogo Interno de Ref.',
          'Diferencia (F1 − F2)',
        ],
      ],
      body: [
        [
          'Proveedor / Estación',
          `${dv.primarySource.name} [${dv.primarySource.modelId}]`,
          st
            ? `${st.stationName} (Clave: ${st.stationId}) — ${st.state}`
            : 'Sin estación en catálogo interno',
          st ? `Dist.: ${st.distanceKm} km (${st.bearingCompass})` : 'N/A',
        ],
        [
          'Periodo / Referencia',
          dv.primarySource.period,
          st ? st.climatologicalPeriod : 'N/A',
          st ? 'Catálogo interno' : 'N/A',
        ],
        [
          'Resolución / Altitud',
          `${dv.primarySource.spatialResolution || 'Verificada'} (Celda: ${primaryElev})`,
          st ? `Altitud: ${st.stationElevationMeters} m s.n.m.` : 'N/A',
          qc ? `ΔAlt: ${qc.altitudeDeltaMeters > 0 ? `+${qc.altitudeDeltaMeters}` : qc.altitudeDeltaMeters} m` : 'N/A',
        ],
        [
          'Temp. Media Anual',
          `${dv.primarySource.annualMeanTemp} °C`,
          st ? `${st.annualMeanTemp} °C` : 'N/A',
          qc ? `${qc.tempDiffC > 0 ? '+' : ''}${qc.tempDiffC.toFixed(1)} °C` : 'N/A',
        ],
        [
          'Precipitación Anual',
          `${dv.primarySource.annualPrecipitation} mm`,
          st ? `${st.annualPrecipitation} mm` : 'N/A',
          qc
            ? `${qc.precipDiffMm > 0 ? '+' : ''}${qc.precipDiffMm.toFixed(1)} mm${
                qc.precipDiffPct !== null
                  ? ` (${qc.precipDiffPct > 0 ? '+' : ''}${qc.precipDiffPct.toFixed(1)}%)`
                  : ''
              }`
            : 'N/A',
        ],
        [
          'Cociente P/T',
          `${dv.primarySource.ptQuotient} mm/°C`,
          st ? `${st.ptQuotient} mm/°C` : 'N/A',
          qc ? `${qc.ptDiff > 0 ? '+' : ''}${qc.ptDiff.toFixed(1)} mm/°C` : 'N/A',
        ],
        [
          'Grupo / Fórmula',
          `${dv.primaryGroupCode} · ${dv.primarySource.formula}`,
          st ? `${dv.stationGroupCode} · ${st.officialFormula}` : 'N/A',
          dv.categoricalMatch === 'same_group'
            ? 'Mismo grupo'
            : dv.categoricalMatch === 'adjacent_group'
              ? 'Adyacente'
              : dv.categoricalMatch === 'different_group'
                ? 'Distinto'
                : 'N/A',
        ],
        ...(st
          ? [
              ['Ref. Documental', 'Serie reanálisis directa', st.documentaryReference, 'No certificada'],
              [
                'URL / Fecha Consulta',
                'API Open-Meteo / NASA POWER',
                `URL: ${st.sourceUrl || 'No verificada'} | Fecha: ${st.consultedDate || 'No registrada'}`,
                'Trazabilidad',
              ],
            ]
          : []),
      ],
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 4;

    // Cláusula de Trazabilidad
    const disclaimerLines = doc.splitTextToSize(dv.zeroInventionDisclaimer, contentWidth - 8);
    const disclaimerH = disclaimerLines.length * 3.5 + 9;
    ensureSpace(disclaimerH + 4);
    doc.setFillColor(236, 253, 245);
    doc.setDrawColor(110, 231, 183);
    doc.roundedRect(margin, y, contentWidth, disclaimerH, 2, 2, 'FD');
    doc.setTextColor(6, 95, 70);
    doc.setFontSize(7.6);
    doc.setFont('helvetica', 'bold');
    doc.text('Protocolo de Trazabilidad y Cero Invención de Datos:', margin + 4, y + 5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.3);
    doc.text(disclaimerLines, margin + 4, y + 9.5);
    y += disclaimerH + 4;
  }

  // Pie de página numerado en todas las páginas
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.line(margin, pageHeight - 11, pageWidth - margin, pageHeight - 11);

    doc.setFontSize(7);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)',
      margin,
      pageHeight - 6.8
    );
    doc.setFont('helvetica', 'bold');
    doc.text(`Página ${p} de ${totalPages}`, pageWidth - margin, pageHeight - 6.8, {
      align: 'right',
    });
  }

  const safeName = (
    report.localityName ||
    `clima_${report.coordinates.lat.toFixed(3)}_${report.coordinates.lng.toFixed(3)}`
  )
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();

  doc.save(`informe_bioclimatico_300dpi_${safeName || 'sitio'}.pdf`);
  return { labelsWarning: renderedMap?.labelsWarning };
}
