import { Coordinates, LocationReport, NearbyLocality, TerrestrialRoute } from '../types';
import { getFullDMS } from './geo';

export type ExportMapLayerType = 'roadmap' | 'terrain' | 'satellite' | 'hybrid';

export interface MapViewportSnapshot {
  center: Coordinates;
  zoom: number;
  bounds?: {
    north: number;
    south: number;
    east: number;
    west: number;
  };
}

export interface ExportMapPngOptions {
  viewport: MapViewportSnapshot;
  selectedPoint: Coordinates;
  mapType: ExportMapLayerType;
  report?: LocationReport | null;
  selectedLocality?: NearbyLocality | null;
  terrestrialRoute?: TerrestrialRoute | null;
  showGrid?: boolean;
  showCompassRose?: boolean;
  showScaleAndMetadata?: boolean;
  gridFormat?: 'dms' | 'dd';
}

// ============================================================================
// 1. Inyección de metadatos PNG pHYs (300 DPI exactos = 11,811 px/metro)
// ============================================================================

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Inserta o reemplaza el bloque pHYs en un PNG para fijar exactamente 300 DPI
 * (11,811 píxeles por metro en ejes X e Y, unidad = metro).
 */
function injectPngDpi(pngBytes: Uint8Array, dpi = 300): Uint8Array {
  // Verificar firma PNG (8 bytes)
  if (pngBytes.length < 33 || pngBytes[0] !== 0x89 || pngBytes[1] !== 0x50) {
    return pngBytes;
  }

  const ppm = Math.round(dpi / 0.0254); // 300 DPI -> 11811 px/m

  // Construir chunk pHYs: 4 bytes length (9) + 4 bytes 'pHYs' + 9 bytes data + 4 bytes CRC = 21 bytes
  const physChunk = new Uint8Array(21);
  const physView = new DataView(physChunk.buffer);
  physView.setUint32(0, 9, false);
  physChunk[4] = 0x70; // 'p'
  physChunk[5] = 0x48; // 'H'
  physChunk[6] = 0x59; // 'Y'
  physChunk[7] = 0x73; // 's'
  physView.setUint32(8, ppm, false);
  physView.setUint32(12, ppm, false);
  physChunk[16] = 1; // 1 = metro

  const crc = crc32(physChunk.subarray(4, 17));
  physView.setUint32(17, crc, false);

  // Recorrer chunks originales: omitir cualquier pHYs existente e insertar justo después de IHDR
  const parts: Uint8Array[] = [pngBytes.subarray(0, 8)];
  const view = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);
  let offset = 8;
  let inserted = false;

  while (offset + 8 <= pngBytes.length) {
    const length = view.getUint32(offset, false);
    const chunkEnd = offset + 12 + length;
    if (chunkEnd > pngBytes.length) break;

    const type = String.fromCharCode(
      pngBytes[offset + 4],
      pngBytes[offset + 5],
      pngBytes[offset + 6],
      pngBytes[offset + 7]
    );

    if (type !== 'pHYs') {
      parts.push(pngBytes.subarray(offset, chunkEnd));
      if (type === 'IHDR' && !inserted) {
        parts.push(physChunk);
        inserted = true;
      }
    }

    offset = chunkEnd;
  }

  const totalLen = parts.reduce((acc, p) => acc + p.length, 0);
  const output = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of parts) {
    output.set(part, pos);
    pos += part.length;
  }
  return output;
}

// ============================================================================
// 2. Proyección Web Mercator (EPSG:3857) exacta
// ============================================================================

const TILE_SIZE = 256;
const MAX_MERCATOR_LAT = 85.05112878;

function clampLat(lat: number): number {
  return Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
}

function latLngToWorldPx(lat: number, lng: number, zoom: number): { x: number; y: number } {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const x = ((lng + 180) / 360) * scale;
  const sinLat = Math.sin((clampLat(lat) * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
  return { x, y };
}

function worldPxToLatLng(x: number, y: number, zoom: number): Coordinates {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const lng = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat, lng };
}

// ============================================================================
// 3. Carga concurrente de teselas cartográficas con CORS
// ============================================================================

interface TileProviderConfig {
  primaryUrl: (z: number, x: number, y: number) => string;
  overlayUrl?: (z: number, x: number, y: number) => string;
  fallbackUrl: (z: number, x: number, y: number) => string;
  maxZoom: number;
  attribution: string;
  isDarkBasemap: boolean;
}

function getTileProvider(mapType: ExportMapLayerType): TileProviderConfig {
  if (mapType === 'satellite' || mapType === 'hybrid') {
    return {
      primaryUrl: (z, x, y) =>
        `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
      overlayUrl: (z, x, y) =>
        `https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/${z}/${y}/${x}`,
      fallbackUrl: (z, x, y) =>
        `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${y}/${x}`,
      maxZoom: 18,
      attribution: 'Imagen satelital: Esri, Maxar, Earthstar Geographics',
      isDarkBasemap: true,
    };
  }

  if (mapType === 'terrain') {
    return {
      primaryUrl: (z, x, y) =>
        `https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/${z}/${y}/${x}`,
      fallbackUrl: (z, x, y) =>
        `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
      maxZoom: 17,
      attribution: 'Relieve topográfico: Esri World Topo Map, SRTM, OpenStreetMap',
      isDarkBasemap: false,
    };
  }

  // roadmap
  return {
    primaryUrl: (z, x, y) =>
      `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
    fallbackUrl: (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${y}/${x}`,
    maxZoom: 18,
    attribution: 'Cartografía base: © OpenStreetMap colaboradores',
    isDarkBasemap: false,
  };
}

function loadImageWithCors(url: string, timeoutMs = 8000): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs);

    img.onload = () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(img);
      }
    };

    img.onerror = () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(null);
      }
    };

    img.src = url;
  });
}

async function runWithConcurrency<T>(
  tasks: Array<() => Promise<T>>,
  concurrency = 8
): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < tasks.length) {
      const current = nextIdx++;
      results[current] = await tasks[current]();
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

// ============================================================================
// 4. Cuadrícula de coordenadas, Estrella de Orientación y Escala Gráfica
// ============================================================================

const NICE_DEGREE_STEPS = [
  10,
  5,
  2,
  1,
  0.5,       // 30'
  0.25,      // 15'
  10 / 60,   // 10'
  5 / 60,    // 5'
  2 / 60,    // 2'
  1 / 60,    // 1'
  30 / 3600, // 30"
  15 / 3600, // 15"
  10 / 3600, // 10"
  5 / 3600,  // 5"
  2 / 3600,  // 2"
  1 / 3600,  // 1"
];

function chooseGridStep(spanDeg: number, targetLines = 5): number {
  const ideal = spanDeg / targetLines;
  let best = NICE_DEGREE_STEPS[NICE_DEGREE_STEPS.length - 1];
  let bestDiff = Infinity;

  for (const step of NICE_DEGREE_STEPS) {
    const count = spanDeg / step;
    if (count >= 3 && count <= 8) {
      const diff = Math.abs(step - ideal);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = step;
      }
    }
  }

  if (bestDiff === Infinity) {
    for (const step of NICE_DEGREE_STEPS) {
      const diff = Math.abs(step - ideal);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = step;
      }
    }
  }
  return best;
}

function formatGridCoordinate(value: number, isLat: boolean, format: 'dms' | 'dd', stepDeg: number): string {
  const dir = isLat ? (value >= 0 ? 'N' : 'S') : value >= 0 ? 'E' : 'O';
  const absVal = Math.abs(value);

  if (format === 'dd') {
    const decimals = stepDeg >= 1 ? 1 : stepDeg >= 0.1 ? 2 : stepDeg >= 0.01 ? 3 : 4;
    return `${absVal.toFixed(decimals)}° ${dir}`;
  }

  // Formato DMS compacto y limpio para márgenes cartográficos
  const totalSec = Math.round(absVal * 3600);
  const deg = Math.floor(totalSec / 3600);
  const min = Math.floor((totalSec % 3600) / 60);
  const sec = totalSec % 60;

  if (stepDeg >= 1 / 60 && sec === 0) {
    return `${deg}°${String(min).padStart(2, '0')}' ${dir}`;
  }
  return `${deg}°${String(min).padStart(2, '0')}'${String(sec).padStart(2, '0')}" ${dir}`;
}

/**
 * Dibuja una estrella de orientación (rosa de los vientos cartográfica de 8 puntas)
 * completamente vectorial a resolución nativa de 300 DPI.
 */
function drawCompassRose(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number
) {
  ctx.save();

  // Fondo circular semitransparente de alto contraste para legibilidad sobre satélite o calles
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 1.38, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.shadowColor = 'rgba(15, 23, 42, 0.25)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 4;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#0f172a';
  ctx.stroke();

  // Anillo graduado interior
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 0.92, 0, Math.PI * 2);
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#64748b';
  ctx.stroke();

  // Marcas de graduación cada 15°
  for (let deg = 0; deg < 360; deg += 15) {
    const rad = ((deg - 90) * Math.PI) / 180;
    const isMajor = deg % 45 === 0;
    const rOuter = radius * 0.92;
    const rInner = isMajor ? radius * 0.80 : radius * 0.85;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(rad) * rInner, cy + Math.sin(rad) * rInner);
    ctx.lineTo(cx + Math.cos(rad) * rOuter, cy + Math.sin(rad) * rOuter);
    ctx.lineWidth = isMajor ? 2.5 : 1.5;
    ctx.strokeStyle = isMajor ? '#0f172a' : '#94a3b8';
    ctx.stroke();
  }

  // Función auxiliar para dibujar cada punta biselada (mitad oscura, mitad clara)
  const drawStarPoint = (
    angleDeg: number,
    length: number,
    halfWidth: number,
    darkColor: string,
    lightColor: string
  ) => {
    const rad = ((angleDeg - 90) * Math.PI) / 180;
    const leftRad = rad - Math.PI / 2;
    const rightRad = rad + Math.PI / 2;

    const tipX = cx + Math.cos(rad) * length;
    const tipY = cy + Math.sin(rad) * length;
    const leftX = cx + Math.cos(leftRad) * halfWidth;
    const leftY = cy + Math.sin(leftRad) * halfWidth;
    const rightX = cx + Math.cos(rightRad) * halfWidth;
    const rightY = cy + Math.sin(rightRad) * halfWidth;

    // Mitad derecha (oscura)
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(tipX, tipY);
    ctx.lineTo(rightX, rightY);
    ctx.closePath();
    ctx.fillStyle = darkColor;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = '#0f172a';
    ctx.stroke();

    // Mitad izquierda (clara)
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(tipX, tipY);
    ctx.lineTo(leftX, leftY);
    ctx.closePath();
    ctx.fillStyle = lightColor;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = '#0f172a';
    ctx.stroke();
  };

  // 4 puntas intercardinales (NE, SE, SO, NO)
  const interRadius = radius * 0.68;
  const interHalfWidth = radius * 0.14;
  [45, 135, 225, 315].forEach((ang) => {
    drawStarPoint(ang, interRadius, interHalfWidth, '#475569', '#e2e8f0');
  });

  // 4 puntas cardinales (N, E, S, O) — Norte destacado en esmeralda/negro cartográfico
  const cardRadius = radius * 0.96;
  const cardHalfWidth = radius * 0.2;
  drawStarPoint(0, cardRadius * 1.04, cardHalfWidth, '#059669', '#0f172a');
  drawStarPoint(90, cardRadius, cardHalfWidth, '#0f172a', '#ffffff');
  drawStarPoint(180, cardRadius, cardHalfWidth, '#0f172a', '#ffffff');
  drawStarPoint(270, cardRadius, cardHalfWidth, '#0f172a', '#ffffff');

  // Centro de la estrella
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 0.08, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#0f172a';
  ctx.stroke();

  // Etiquetas cardinales (N, S, E, O)
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${Math.round(radius * 0.34)}px system-ui, -apple-system, sans-serif`;

  ctx.fillStyle = '#059669';
  ctx.fillText('N', cx, cy - radius * 1.18);

  ctx.fillStyle = '#0f172a';
  ctx.font = `700 ${Math.round(radius * 0.28)}px system-ui, -apple-system, sans-serif`;
  ctx.fillText('S', cx, cy + radius * 1.17);
  ctx.fillText('E', cx + radius * 1.17, cy);
  ctx.fillText('O', cx - radius * 1.17, cy);

  // Etiquetas intercardinales pequeñas
  ctx.font = `600 ${Math.round(radius * 0.16)}px system-ui, -apple-system, sans-serif`;
  ctx.fillStyle = '#475569';
  const diagDist = radius * 0.86;
  const offset = diagDist * Math.SQRT1_2;
  ctx.fillText('NE', cx + offset, cy - offset);
  ctx.fillText('SE', cx + offset, cy + offset);
  ctx.fillText('SO', cx - offset, cy + offset);
  ctx.fillText('NO', cx - offset, cy - offset);

  ctx.restore();
}

/**
 * Dibuja la escala gráfica métrica y la escala numérica aproximada en la esquina inferior izquierda.
 */
function drawScaleBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  metersPerCanvasPx: number
) {
  const maxBarWidthPx = 420;
  const maxMeters = maxBarWidthPx * metersPerCanvasPx;

  const niceStepsMeters = [
    20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000, 1000000,
  ];
  let chosenMeters = niceStepsMeters[0];
  for (const step of niceStepsMeters) {
    if (step <= maxMeters) chosenMeters = step;
  }

  const barWidthPx = chosenMeters / metersPerCanvasPx;
  const barHeight = 16;
  const padX = 28;
  const padY = 20;
  const boxWidth = Math.max(barWidthPx + padX * 2, 280);
  const boxHeight = 96;

  // Escala numérica aproximada a 300 DPI (1 px = 0.0254 / 300 m)
  const metersPerPaperPx = 0.0254 / 300;
  const rawScaleDenom = metersPerCanvasPx / metersPerPaperPx;
  const roundedDenom =
    rawScaleDenom >= 100000
      ? Math.round(rawScaleDenom / 10000) * 10000
      : rawScaleDenom >= 10000
      ? Math.round(rawScaleDenom / 1000) * 1000
      : Math.round(rawScaleDenom / 100) * 100;

  ctx.save();

  // Placa de fondo
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.shadowColor = 'rgba(15, 23, 42, 0.22)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 3;
  ctx.fillRect(x, y - boxHeight, boxWidth, boxHeight);
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#0f172a';
  ctx.strokeRect(x, y - boxHeight, boxWidth, boxHeight);

  // Escala numérica
  ctx.fillStyle = '#0f172a';
  ctx.font = '700 22px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(
    `Escala aprox. 1:${roundedDenom.toLocaleString('es-MX')}`,
    x + padX,
    y - boxHeight + padY - 4
  );

  // Barra segmentada en 4 tramos alternos
  const barX = x + padX;
  const barY = y - boxHeight + 52;
  const segments = 4;
  const segW = barWidthPx / segments;

  for (let i = 0; i < segments; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#0f172a' : '#ffffff';
    ctx.fillRect(barX + i * segW, barY, segW, barHeight);
  }
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#0f172a';
  ctx.strokeRect(barX, barY, barWidthPx, barHeight);

  // Etiquetas de distancia (0, mitad, total)
  const formatDist = (m: number) => (m >= 1000 ? `${m / 1000} km` : `${m} m`);
  ctx.fillStyle = '#334155';
  ctx.font = '600 18px ui-monospace, SFMono-Regular, monospace';
  ctx.textBaseline = 'top';

  ctx.textAlign = 'left';
  ctx.fillText('0', barX, barY + barHeight + 5);

  ctx.textAlign = 'center';
  ctx.fillText(formatDist(chosenMeters / 2), barX + barWidthPx / 2, barY + barHeight + 5);

  ctx.textAlign = 'right';
  ctx.fillText(formatDist(chosenMeters), barX + barWidthPx, barY + barHeight + 5);

  ctx.restore();
}

/**
 * Dibuja un marcador cartográfico limpio de alta resolución.
 */
function drawMapPin(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  fillColor: string,
  label?: string
) {
  ctx.save();

  // Sombra
  ctx.beginPath();
  ctx.ellipse(x, y, 16, 7, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.35)';
  ctx.fill();

  // Retícula fina de precisión en la coordenada exacta
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(x - 18, y);
  ctx.lineTo(x + 18, y);
  ctx.moveTo(x, y - 18);
  ctx.lineTo(x, y + 18);
  ctx.stroke();

  ctx.strokeStyle = fillColor;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(x - 18, y);
  ctx.lineTo(x + 18, y);
  ctx.moveTo(x, y - 18);
  ctx.lineTo(x, y + 18);
  ctx.stroke();

  // Pin clásico
  const r = 20;
  const cy = y - 34;
  ctx.beginPath();
  ctx.arc(x, cy, r, Math.PI * 0.8, Math.PI * 2.2);
  ctx.lineTo(x, y);
  ctx.closePath();
  ctx.fillStyle = fillColor;
  ctx.fill();
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();

  // Punto blanco interior
  ctx.beginPath();
  ctx.arc(x, cy, 7.5, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();

  // Etiqueta del sitio
  if (label) {
    ctx.font = '700 24px system-ui, -apple-system, sans-serif';
    const textWidth = ctx.measureText(label).width;
    const padX = 16;
    const boxW = textWidth + padX * 2;
    const boxH = 38;
    const boxX = x + 26;
    const boxY = cy - boxH / 2;

    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(boxX, boxY, boxW, boxH, 8);
    } else {
      const rr = 8;
      ctx.moveTo(boxX + rr, boxY);
      ctx.arcTo(boxX + boxW, boxY, boxX + boxW, boxY + boxH, rr);
      ctx.arcTo(boxX + boxW, boxY + boxH, boxX, boxY + boxH, rr);
      ctx.arcTo(boxX, boxY + boxH, boxX, boxY, rr);
      ctx.arcTo(boxX, boxY, boxX + boxW, boxY, rr);
      ctx.closePath();
    }
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, boxX + padX, cy);
  }

  ctx.restore();
}

// ============================================================================
// 5. Exportador Principal 300 DPI PNG
// ============================================================================

export async function exportMapToPng300Dpi(options: ExportMapPngOptions): Promise<void> {
  const {
    viewport,
    selectedPoint,
    mapType,
    report,
    selectedLocality,
    terrestrialRoute,
    showGrid = true,
    showCompassRose = true,
    showScaleAndMetadata = true,
    gridFormat = 'dms',
  } = options;

  // Lámina cartográfica de 10" × 7" a 300 DPI reales (3000 × 2100 px)
  const CANVAS_W = 3000;
  const CANVAS_H = 2100;

  const MARGIN_LEFT = showGrid ? 215 : 80;
  const MARGIN_RIGHT = showGrid ? 215 : 80;
  const MARGIN_TOP = showScaleAndMetadata ? 220 : showGrid ? 130 : 80;
  const MARGIN_BOTTOM = showScaleAndMetadata ? 220 : showGrid ? 130 : 80;

  const MAP_X = MARGIN_LEFT;
  const MAP_Y = MARGIN_TOP;
  const MAP_W = CANVAS_W - MARGIN_LEFT - MARGIN_RIGHT;
  const MAP_H = CANVAS_H - MARGIN_TOP - MARGIN_BOTTOM;

  const canvas = document.createElement('canvas');
  canvas.width = CANVAS_W;
  canvas.height = CANVAS_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('No fue posible inicializar el contexto gráfico Canvas 2D.');
  }

  // Fondo blanco puro de lámina cartográfica
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  const provider = getTileProvider(mapType);

  // Determinar la extensión geográfica exacta de la zona visible
  let centerLat = viewport.center.lat;
  let centerLng = viewport.center.lng;
  let baseZoom = Math.max(2, Math.min(provider.maxZoom, viewport.zoom || 11));

  let worldSpanX: number;
  if (viewport.bounds && viewport.bounds.east > viewport.bounds.west) {
    const pNW = latLngToWorldPx(viewport.bounds.north, viewport.bounds.west, baseZoom);
    const pSE = latLngToWorldPx(viewport.bounds.south, viewport.bounds.east, baseZoom);
    worldSpanX = Math.max(64, Math.abs(pSE.x - pNW.x));
    centerLat = (viewport.bounds.north + viewport.bounds.south) / 2;
    centerLng = (viewport.bounds.east + viewport.bounds.west) / 2;
  } else {
    // Si no hay bounds explícitos, equivaler a un visor estándar de 950px de ancho
    worldSpanX = 950;
  }

  // Calcular el nivel de zoom de teselas óptimo para resolución nítida de 300 DPI (tope ~80 teselas)
  const desiredScaleFactor = MAP_W / worldSpanX;
  const zoomBoost = Math.log2(desiredScaleFactor);
  let tileZoom = Math.min(provider.maxZoom, Math.max(2, Math.round(baseZoom + zoomBoost)));

  const computeTileBounds = (z: number) => {
    const scaleRatio = Math.pow(2, z - baseZoom);
    const spanXAtZ = worldSpanX * scaleRatio;
    const pxScale = MAP_W / spanXAtZ; // píxeles de canvas por píxel de tesela a zoom z
    const spanYAtZ = MAP_H / pxScale;

    const cPx = latLngToWorldPx(centerLat, centerLng, z);
    const minWorldX = cPx.x - spanXAtZ / 2;
    const maxWorldX = cPx.x + spanXAtZ / 2;
    const minWorldY = cPx.y - spanYAtZ / 2;
    const maxWorldY = cPx.y + spanYAtZ / 2;

    const minTileX = Math.floor(minWorldX / TILE_SIZE);
    const maxTileX = Math.floor(maxWorldX / TILE_SIZE);
    const minTileY = Math.floor(minWorldY / TILE_SIZE);
    const maxTileY = Math.floor(maxWorldY / TILE_SIZE);

    return {
      pxScale,
      minWorldX,
      maxWorldX,
      minWorldY,
      maxWorldY,
      minTileX,
      maxTileX,
      minTileY,
      maxTileY,
      tileCount: (maxTileX - minTileX + 1) * (maxTileY - minTileY + 1),
    };
  };

  let layout = computeTileBounds(tileZoom);
  while (layout.tileCount > 84 && tileZoom > 2) {
    tileZoom -= 1;
    layout = computeTileBounds(tileZoom);
  }

  const maxTileIdx = Math.pow(2, tileZoom) - 1;

  // Conversores entre Lat/Lng y coordenadas del Canvas 300 DPI
  const latLngToCanvas = (lat: number, lng: number) => {
    const wp = latLngToWorldPx(lat, lng, tileZoom);
    return {
      x: MAP_X + (wp.x - layout.minWorldX) * layout.pxScale,
      y: MAP_Y + (wp.y - layout.minWorldY) * layout.pxScale,
    };
  };

  // Cargar teselas en paralelo con concurrencia controlada
  interface TileJob {
    tx: number;
    ty: number;
    drawX: number;
    drawY: number;
    drawSize: number;
  }

  const jobs: TileJob[] = [];
  for (let tx = layout.minTileX; tx <= layout.maxTileX; tx++) {
    for (let ty = layout.minTileY; ty <= layout.maxTileY; ty++) {
      if (ty < 0 || ty > maxTileIdx) continue;
      const drawX = MAP_X + (tx * TILE_SIZE - layout.minWorldX) * layout.pxScale;
      const drawY = MAP_Y + (ty * TILE_SIZE - layout.minWorldY) * layout.pxScale;
      const drawSize = TILE_SIZE * layout.pxScale;
      jobs.push({ tx, ty, drawX, drawY, drawSize });
    }
  }

  const loadedTiles = await runWithConcurrency(
    jobs.map((job) => async () => {
      const wrappedX = ((job.tx % (maxTileIdx + 1)) + (maxTileIdx + 1)) % (maxTileIdx + 1);
      let baseImg = await loadImageWithCors(provider.primaryUrl(tileZoom, wrappedX, job.ty));
      if (!baseImg) {
        baseImg = await loadImageWithCors(provider.fallbackUrl(tileZoom, wrappedX, job.ty));
      }
      let overlayImg: HTMLImageElement | null = null;
      if (provider.overlayUrl) {
        overlayImg = await loadImageWithCors(provider.overlayUrl(tileZoom, wrappedX, job.ty));
      }
      return { job, baseImg, overlayImg };
    }),
    8
  );

  // Recortar área cartográfica interior y renderizar las teselas
  ctx.save();
  ctx.beginPath();
  ctx.rect(MAP_X, MAP_Y, MAP_W, MAP_H);
  ctx.clip();

  ctx.fillStyle = provider.isDarkBasemap ? '#1e293b' : '#e2e8f0';
  ctx.fillRect(MAP_X, MAP_Y, MAP_W, MAP_H);

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  for (const { job, baseImg, overlayImg } of loadedTiles) {
    // +0.75px para evitar costuras subpíxel entre teselas
    if (baseImg) {
      ctx.drawImage(baseImg, job.drawX, job.drawY, job.drawSize + 0.75, job.drawSize + 0.75);
    }
    if (overlayImg) {
      ctx.drawImage(overlayImg, job.drawX, job.drawY, job.drawSize + 0.75, job.drawSize + 0.75);
    }
  }

  // Calcular límites geográficos reales del recuadro exportado
  const nwCoord = worldPxToLatLng(layout.minWorldX, layout.minWorldY, tileZoom);
  const seCoord = worldPxToLatLng(layout.maxWorldX, layout.maxWorldY, tileZoom);

  const westLng = nwCoord.lng;
  const eastLng = seCoord.lng;
  const northLat = nwCoord.lat;
  const southLat = seCoord.lat;

  const lngSpan = Math.abs(eastLng - westLng);
  const latSpan = Math.abs(northLat - southLat);
  const lngStep = chooseGridStep(lngSpan, 6);
  const latStep = chooseGridStep(latSpan, 5);

  const meridians: number[] = [];
  const firstLng = Math.ceil(westLng / lngStep) * lngStep;
  for (let lng = firstLng; lng <= eastLng + lngStep * 0.001; lng += lngStep) {
    if (lng > westLng + lngSpan * 0.02 && lng < eastLng - lngSpan * 0.02) {
      meridians.push(lng);
    }
  }

  const parallels: number[] = [];
  const firstLat = Math.ceil(southLat / latStep) * latStep;
  for (let lat = firstLat; lat <= northLat + latStep * 0.001; lat += latStep) {
    if (lat > southLat + latSpan * 0.02 && lat < northLat - latSpan * 0.02) {
      parallels.push(lat);
    }
  }

  // Dibujar líneas de cuadrícula de coordenadas dentro del mapa
  if (showGrid) {
    ctx.save();
    ctx.strokeStyle = provider.isDarkBasemap
      ? 'rgba(255, 255, 255, 0.45)'
      : 'rgba(15, 23, 42, 0.32)';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([]);

    for (const lng of meridians) {
      const { x } = latLngToCanvas(centerLat, lng);
      ctx.beginPath();
      ctx.moveTo(x, MAP_Y);
      ctx.lineTo(x, MAP_Y + MAP_H);
      ctx.stroke();
    }

    for (const lat of parallels) {
      const { y } = latLngToCanvas(lat, centerLng);
      ctx.beginPath();
      ctx.moveTo(MAP_X, y);
      ctx.lineTo(MAP_X + MAP_W, y);
      ctx.stroke();
    }

    // Cruces de intersección finas
    ctx.strokeStyle = provider.isDarkBasemap
      ? 'rgba(255, 255, 255, 0.85)'
      : 'rgba(15, 23, 42, 0.65)';
    ctx.lineWidth = 2.2;
    for (const lng of meridians) {
      for (const lat of parallels) {
        const pt = latLngToCanvas(lat, lng);
        ctx.beginPath();
        ctx.moveTo(pt.x - 10, pt.y);
        ctx.lineTo(pt.x + 10, pt.y);
        ctx.moveTo(pt.x, pt.y - 10);
        ctx.lineTo(pt.x, pt.y + 10);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // Dibujar ruta terrestre activa si existe
  if (terrestrialRoute && terrestrialRoute.status === 'success' && terrestrialRoute.path.length > 1) {
    ctx.save();
    ctx.beginPath();
    terrestrialRoute.path.forEach((pt, idx) => {
      const c = latLngToCanvas(pt.lat, pt.lng);
      if (idx === 0) ctx.moveTo(c.x, c.y);
      else ctx.lineTo(c.x, c.y);
    });
    // Halo blanco exterior para contraste
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 13;
    ctx.stroke();

    ctx.strokeStyle = '#059669';
    ctx.lineWidth = 8;
    ctx.stroke();
    ctx.restore();
  }

  // Dibujar vector geodésico y localidad seleccionada si existe
  if (selectedLocality) {
    const p1 = latLngToCanvas(selectedPoint.lat, selectedPoint.lng);
    const p2 = latLngToCanvas(selectedLocality.lat, selectedLocality.lng);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.setLineDash([16, 12]);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 8;
    ctx.stroke();

    ctx.strokeStyle = '#4f46e5';
    ctx.lineWidth = 4.5;
    ctx.stroke();
    ctx.restore();

    drawMapPin(
      ctx,
      p2.x,
      p2.y,
      '#4f46e5',
      `${selectedLocality.name} (${selectedLocality.distanceKm.toFixed(1)} km)`
    );
  }

  // Dibujar punto principal seleccionado
  const mainPin = latLngToCanvas(selectedPoint.lat, selectedPoint.lng);
  const mainLabel =
    report?.localityName && report.localityName !== 'Localidad de interés'
      ? report.localityName
      : `${selectedPoint.lat.toFixed(4)}°, ${selectedPoint.lng.toFixed(4)}°`;
  drawMapPin(ctx, mainPin.x, mainPin.y, '#059669', mainLabel);

  // Dibujar Estrella de Orientación (Rosa de los Vientos) en esquina superior derecha del mapa
  if (showCompassRose) {
    drawCompassRose(ctx, MAP_X + MAP_W - 145, MAP_Y + 145, 92);
  }

  // Dibujar Escala Gráfica en esquina inferior izquierda del mapa
  if (showScaleAndMetadata) {
    const metersPerTilePx =
      (156543.03392 * Math.cos((centerLat * Math.PI) / 180)) / Math.pow(2, tileZoom);
    const metersPerCanvasPx = metersPerTilePx / layout.pxScale;
    drawScaleBar(ctx, MAP_X + 36, MAP_Y + MAP_H - 36, metersPerCanvasPx);
  }

  ctx.restore(); // Fin de clip del área del mapa

  // ==========================================================================
  // 6. Marco Cartográfico Doble + Marcas y Etiquetas de Cuadrícula (4 bordes)
  // ==========================================================================

  // Marco interior (neatline)
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = '#0f172a';
  ctx.strokeRect(MAP_X, MAP_Y, MAP_W, MAP_H);

  // Marco exterior fino
  const framePad = 14;
  ctx.lineWidth = 1.8;
  ctx.strokeStyle = '#334155';
  ctx.strokeRect(
    MAP_X - framePad,
    MAP_Y - framePad,
    MAP_W + framePad * 2,
    MAP_H + framePad * 2
  );

  if (showGrid) {
    ctx.save();
    ctx.fillStyle = '#0f172a';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.4;
    ctx.font = '600 22px ui-monospace, SFMono-Regular, Menlo, monospace';

    // Etiquetas de Longitud (borde superior e inferior)
    for (const lng of meridians) {
      const { x } = latLngToCanvas(centerLat, lng);
      const label = formatGridCoordinate(lng, false, gridFormat, lngStep);

      // Tick superior
      ctx.beginPath();
      ctx.moveTo(x, MAP_Y);
      ctx.lineTo(x, MAP_Y - framePad - 8);
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(label, x, MAP_Y - framePad - 14);

      // Tick inferior
      ctx.beginPath();
      ctx.moveTo(x, MAP_Y + MAP_H);
      ctx.lineTo(x, MAP_Y + MAP_H + framePad + 8);
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(label, x, MAP_Y + MAP_H + framePad + 14);
    }

    // Etiquetas de Latitud (borde izquierdo y derecho)
    for (const lat of parallels) {
      const { y } = latLngToCanvas(lat, centerLng);
      const label = formatGridCoordinate(lat, true, gridFormat, latStep);

      // Tick izquierdo
      ctx.beginPath();
      ctx.moveTo(MAP_X, y);
      ctx.lineTo(MAP_X - framePad - 8, y);
      ctx.stroke();

      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, MAP_X - framePad - 14, y);

      // Tick derecho
      ctx.beginPath();
      ctx.moveTo(MAP_X + MAP_W, y);
      ctx.lineTo(MAP_X + MAP_W + framePad + 8, y);
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, MAP_X + MAP_W + framePad + 14, y);
    }

    ctx.restore();
  }

  // ==========================================================================
  // 7. Encabezado Cartográfico y Ficha Técnica Inferior (300 DPI)
  // ==========================================================================
  if (showScaleAndMetadata) {
    // Encabezado superior
    const placeTitle = report?.localityName
      ? `${report.localityName}${report.administrativeArea ? `, ${report.administrativeArea}` : ''}${report.country ? ` — ${report.country}` : ''}`
      : `Zona Geográfica (${selectedPoint.lat.toFixed(5)}°, ${selectedPoint.lng.toFixed(5)}°)`;

    ctx.fillStyle = '#0f172a';
    ctx.font = '800 42px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(`MAPA DE UBICACIÓN: ${placeTitle.toUpperCase()}`, MAP_X - framePad, 44);

    // Línea de metadatos técnicos del punto
    const fullDms = getFullDMS(selectedPoint.lat, selectedPoint.lng);
    const dmsLat = fullDms.lat.formatted;
    const dmsLng = fullDms.lng.formatted;
    const utmPart = report?.utm ? `  |  UTM: ${report.utm.formatted}` : '';
    const elevPart =
      report?.elevation?.elevationMeters !== null && report?.elevation?.elevationMeters !== undefined
        ? `  |  Altitud: ${report.elevation.elevationMeters} m s.n.m.`
        : '';
    const climatePart = report?.climate?.garcia?.formula
      ? `  |  Clima (E. García): ${report.climate.garcia.formula}`
      : '';

    ctx.fillStyle = '#334155';
    ctx.font = '600 23px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(
      `Punto: ${dmsLat}, ${dmsLng} (${selectedPoint.lat.toFixed(5)}°, ${selectedPoint.lng.toFixed(5)}°)${utmPart}${elevPart}${climatePart}`,
      MAP_X - framePad,
      102
    );

    // Separador fino superior
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(MAP_X - framePad, 144);
    ctx.lineTo(MAP_X + MAP_W + framePad, 144);
    ctx.stroke();

    // Pie técnico inferior
    const footerTopY = MAP_Y + MAP_H + 86;
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(MAP_X - framePad, footerTopY);
    ctx.lineTo(MAP_X + MAP_W + framePad, footerTopY);
    ctx.stroke();

    ctx.fillStyle = '#0f172a';
    ctx.font = '700 22px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(
      'Sistema de Referencia: WGS84 (EPSG:4326 / Web Mercator EPSG:3857)',
      MAP_X - framePad,
      footerTopY + 18
    );

    ctx.fillStyle = '#475569';
    ctx.font = '500 20px system-ui, -apple-system, sans-serif';
    ctx.fillText(
      `${provider.attribution}  •  Cuadrícula geográfica (${gridFormat === 'dms' ? 'Grados, Minutos y Segundos' : 'Grados Decimales'})`,
      MAP_X - framePad,
      footerTopY + 52
    );

    // Créditos institucionales a la derecha del pie
    ctx.textAlign = 'right';
    ctx.fillStyle = '#047857';
    ctx.font = '700 22px system-ui, -apple-system, sans-serif';
    ctx.fillText(
      'R. Gámez-Pastrana — Universidad Veracruzana',
      MAP_X + MAP_W + framePad,
      footerTopY + 18
    );

    const dateStr = new Date().toLocaleDateString('es-MX', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
    ctx.fillStyle = '#64748b';
    ctx.font = '500 20px system-ui, -apple-system, sans-serif';
    ctx.fillText(`Fecha de emisión: ${dateStr}`, MAP_X + MAP_W + framePad, footerTopY + 52);
  }

  // ==========================================================================
  // 8. Exportar a Blob PNG con metadatos reales de 300 DPI y descargar
  // ==========================================================================
  const rawBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('No fue posible codificar la imagen PNG del mapa.'));
    }, 'image/png');
  });

  const rawBuffer = await rawBlob.arrayBuffer();
  const dpiPngBytes = injectPngDpi(new Uint8Array(rawBuffer), 300);
  const finalBlob = new Blob([dpiPngBytes], { type: 'image/png' });

  const safeName = (report?.localityName || `zona_${selectedPoint.lat.toFixed(3)}_${selectedPoint.lng.toFixed(3)}`)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();

  const fileName = `mapa_300dpi_${safeName || 'territorio'}.png`;
  const url = URL.createObjectURL(finalBlob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
