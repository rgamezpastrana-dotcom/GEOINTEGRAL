import { Coordinates, LocationReport, NearbyLocality, OpenBasemapId, TerrestrialRoute } from '../types';
import {
  GeographicLabelsConfig,
  createDefaultGeographicLabelsConfig,
} from '../types/labels';
import {
  OPENFREEMAP_LABELS_OVERLAY,
  getBasemapDefinition,
  getWebGLMaxTextureSize,
  isWebGLSupported,
} from '../config/basemaps';
import { ensureMaplibreWorkerConfigured } from './configureMaplibreWorker';
import { renderOpenFreeMapLabelsCanvas } from './labels/renderLabelsOverlayCanvas';
import {
  drawHypsometricLegend,
  renderTerrariumTileToHypsometricCanvas,
} from './hypsometricRenderer';
import { getFullDMS } from './geo';
import type { AoiStyleConfig, StudyAreaAoi } from '../types/aoi';
import { drawAoiBoundaryOnCanvas } from './aoi/drawAoiOnCanvas';

export type ExportMapLayerType = OpenBasemapId;
export type ExportPngDpi = 300 | 600;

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
  dpi?: ExportPngDpi;
  showLabelsOverlay?: boolean;
  labelsConfig?: GeographicLabelsConfig;
  aoi?: StudyAreaAoi | null;
  aoiStyle?: AoiStyleConfig;
}

export type MapExportErrorCode =
  | 'WEBGL_UNAVAILABLE'
  | 'VECTOR_RENDER_FAILED'
  | 'CORS_OR_NETWORK_FAILED'
  | 'CANVAS_ERROR';

export class MapExportError extends Error {
  public readonly code: MapExportErrorCode;
  public readonly basemapId: OpenBasemapId;
  public readonly alternatives: OpenBasemapId[];

  constructor(
    message: string,
    code: MapExportErrorCode,
    basemapId: OpenBasemapId,
    alternatives: OpenBasemapId[]
  ) {
    super(message);
    this.name = 'MapExportError';
    this.code = code;
    this.basemapId = basemapId;
    this.alternatives = alternatives;
  }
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
export function injectPngDpi(pngBytes: Uint8Array, dpi = 300): Uint8Array {
  if (pngBytes.length < 33 || pngBytes[0] !== 0x89 || pngBytes[1] !== 0x50) {
    return pngBytes;
  }

  const ppm = Math.round(dpi / 0.0254); // 300 DPI -> 11811 px/m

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

  const parts: Uint8Array[] = [pngBytes.subarray(0, 8)];
  const view = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);
  let offset = 8;
  let inserted = false;

  while (offset + 12 <= pngBytes.length) {
    const length = view.getUint32(offset, false);
    const chunkEnd = offset + 12 + length;
    if (length > 0x7fffffff || chunkEnd > pngBytes.length || chunkEnd <= offset) break;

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
// 3. Carga concurrente de teselas ráster con CORS y renderizado vectorial WebGL
// ============================================================================

function loadImageWithCors(url: string, timeoutMs = 9000): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    let settled = false;

    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs);

    img.onload = () => {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        resolve(img);
      }
    };

    img.onerror = () => {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        resolve(null);
      }
    };

    img.src = url;
  });
}

async function runWithConcurrency<T>(
  tasks: Array<() => Promise<T>>,
  concurrency = 6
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

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => resolve());
    } else {
      window.setTimeout(resolve, 16);
    }
  });
}

/**
 * Renderiza un mapa vectorial OpenFreeMap con MapLibre GL JS a alta resolución
 * (pixelRatio >= 2) en un lienzo WebGL fuera de pantalla y lo copia sobre el canvas 2D destino.
 */
async function renderVectorBasemapToCanvas(params: {
  ctx: CanvasRenderingContext2D;
  basemapId: OpenBasemapId;
  styleUrl: string;
  centerMerc: Coordinates;
  tileZoom: number;
  spanXAtZ: number;
  mapX: number;
  mapY: number;
  mapW: number;
  mapH: number;
  outputScale?: number;
}): Promise<void> {
  const {
    ctx,
    basemapId,
    styleUrl,
    centerMerc,
    tileZoom,
    spanXAtZ,
    mapX,
    mapY,
    mapW,
    mapH,
    outputScale = 1,
  } = params;

  if (!isWebGLSupported()) {
    throw new MapExportError(
      'Tu navegador no dispone de aceleración WebGL para exportar capas vectoriales de OpenFreeMap.',
      'WEBGL_UNAVAILABLE',
      basemapId,
      ['osm', 'topo']
    );
  }

  const maxTex = getWebGLMaxTextureSize();
  const maxDimCap = outputScale > 1 ? 6144 : 4096;
  const safeMaxDim = maxTex > 0 ? Math.min(maxTex, maxDimCap) : 4096;

  // Escala física efectiva respetando límites de textura WebGL sin perder nitidez de impresión
  const targetW = mapW * outputScale;
  const targetH = mapH * outputScale;
  const maxTargetDim = Math.max(targetW, targetH);
  const physicalScale = maxTargetDim > safeMaxDim ? safeMaxDim / maxTargetDim : 1;
  const physicalW = Math.max(512, Math.round(targetW * physicalScale));
  const physicalH = Math.max(384, Math.round(targetH * physicalScale));

  // Usar pixelRatio alto para obtener trazos y etiquetas nítidas proporcionales a 300/600 DPI
  const pixelRatio = outputScale > 1 ? 3 : physicalW >= 1800 ? 2 : 1.5;
  const renderCssW = Math.round(physicalW / pixelRatio);
  const renderCssH = Math.round(physicalH / pixelRatio);

  // Fórmula exacta de equivalencia entre Web Mercator (256px) y MapLibre GL (512px)
  const mlZoom = Math.max(
    0,
    Math.min(20, tileZoom + Math.log2(renderCssW / (2 * spanXAtZ)))
  );

  ensureMaplibreWorkerConfigured();
  const maplibregl = await import('maplibre-gl');

  const offscreenDiv = document.createElement('div');
  offscreenDiv.setAttribute('aria-hidden', 'true');
  offscreenDiv.style.position = 'fixed';
  offscreenDiv.style.left = '-20000px';
  offscreenDiv.style.top = '-20000px';
  offscreenDiv.style.width = `${renderCssW}px`;
  offscreenDiv.style.height = `${renderCssH}px`;
  offscreenDiv.style.opacity = '0';
  offscreenDiv.style.pointerEvents = 'none';
  offscreenDiv.style.overflow = 'hidden';
  document.body.appendChild(offscreenDiv);

  let glMap: import('maplibre-gl').Map | null = null;

  try {
    await yieldToMainThread();

    glMap = new maplibregl.Map({
      container: offscreenDiv,
      style: styleUrl,
      center: [centerMerc.lng, centerMerc.lat],
      zoom: mlZoom,
      interactive: false,
      attributionControl: false,
      fadeDuration: 0,
      pixelRatio,
      canvasContextAttributes: {
        preserveDrawingBuffer: true,
        antialias: true,
      },
    });

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let styleLoaded = false;

      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeoutId);
        if (err) reject(err);
        else resolve();
      };

      const timeoutId = window.setTimeout(() => {
        if (styleLoaded) {
          // Si el estilo ya cargó y solo quedó algún recurso pendiente menor, continuar con captura
          finish();
        } else {
          finish(
            new MapExportError(
              'Tiempo de espera agotado al renderizar la capa vectorial de OpenFreeMap en alta resolución.',
              'VECTOR_RENDER_FAILED',
              basemapId,
              ['osm', 'topo']
            )
          );
        }
      }, 18000);

      glMap!.on('style.load', () => {
        styleLoaded = true;
      });

      glMap!.once('idle', () => {
        finish();
      });

      glMap!.on('error', (ev: { error?: { message?: string } }) => {
        const msg = ev?.error?.message || '';
        if (
          !styleLoaded &&
          (msg.includes('Failed to fetch') ||
            msg.includes('NetworkError') ||
            msg.includes('WebGL') ||
            msg.includes('404') ||
            msg.includes('403'))
        ) {
          finish(
            new MapExportError(
              'No se pudo descargar o renderizar el estilo vectorial de OpenFreeMap para la exportación.',
              'VECTOR_RENDER_FAILED',
              basemapId,
              ['osm', 'topo']
            )
          );
        }
      });
    });

    // Garantizar al menos un frame de pintura WebGL completo antes de copiar
    await yieldToMainThread();
    glMap.triggerRepaint();
    await yieldToMainThread();

    const glCanvas = glMap.getCanvas();
    if (!glCanvas || glCanvas.width === 0 || glCanvas.height === 0) {
      throw new MapExportError(
        'El lienzo WebGL no generó imagen válida para esta capa vectorial.',
        'VECTOR_RENDER_FAILED',
        basemapId,
        ['osm', 'topo']
      );
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(glCanvas, mapX, mapY, mapW, mapH);
  } catch (err) {
    if (err instanceof MapExportError) {
      throw err;
    }
    throw new MapExportError(
      'No fue posible capturar la capa vectorial con WebGL en este navegador.',
      'VECTOR_RENDER_FAILED',
      basemapId,
      ['osm', 'topo']
    );
  } finally {
    try {
      glMap?.remove();
    } catch {
      // Ignorar errores al liberar contexto WebGL
    }
    if (offscreenDiv.parentNode) {
      offscreenDiv.parentNode.removeChild(offscreenDiv);
    }
  }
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

  const totalSec = Math.round(absVal * 3600);
  const deg = Math.floor(totalSec / 3600);
  const min = Math.floor((totalSec % 3600) / 60);
  const sec = totalSec % 60;

  if (stepDeg >= 1 / 60 && sec === 0) {
    return `${deg}°${String(min).padStart(2, '0')}' ${dir}`;
  }
  return `${deg}°${String(min).padStart(2, '0')}'${String(sec).padStart(2, '0')}" ${dir}`;
}

function drawCompassRose(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number
) {
  ctx.save();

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

  ctx.beginPath();
  ctx.arc(cx, cy, radius * 0.92, 0, Math.PI * 2);
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#64748b';
  ctx.stroke();

  for (let deg = 0; deg < 360; deg += 15) {
    const rad = ((deg - 90) * Math.PI) / 180;
    const isMajor = deg % 45 === 0;
    const rOuter = radius * 0.92;
    const rInner = isMajor ? radius * 0.8 : radius * 0.85;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(rad) * rInner, cy + Math.sin(rad) * rInner);
    ctx.lineTo(cx + Math.cos(rad) * rOuter, cy + Math.sin(rad) * rOuter);
    ctx.lineWidth = isMajor ? 2.5 : 1.5;
    ctx.strokeStyle = isMajor ? '#0f172a' : '#94a3b8';
    ctx.stroke();
  }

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

  const interRadius = radius * 0.68;
  const interHalfWidth = radius * 0.14;
  [45, 135, 225, 315].forEach((ang) => {
    drawStarPoint(ang, interRadius, interHalfWidth, '#475569', '#e2e8f0');
  });

  const cardRadius = radius * 0.96;
  const cardHalfWidth = radius * 0.2;
  drawStarPoint(0, cardRadius * 1.04, cardHalfWidth, '#059669', '#0f172a');
  drawStarPoint(90, cardRadius, cardHalfWidth, '#0f172a', '#ffffff');
  drawStarPoint(180, cardRadius, cardHalfWidth, '#0f172a', '#ffffff');
  drawStarPoint(270, cardRadius, cardHalfWidth, '#0f172a', '#ffffff');

  ctx.beginPath();
  ctx.arc(cx, cy, radius * 0.08, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#0f172a';
  ctx.stroke();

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

function drawScaleBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  metersPerCanvasPx: number,
  targetDpi = 300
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

  const metersPerPaperPx = 0.0254 / targetDpi;
  const rawScaleDenom = metersPerCanvasPx / metersPerPaperPx;
  const roundedDenom =
    rawScaleDenom >= 100000
      ? Math.round(rawScaleDenom / 10000) * 10000
      : rawScaleDenom >= 10000
      ? Math.round(rawScaleDenom / 1000) * 1000
      : Math.round(rawScaleDenom / 100) * 100;

  ctx.save();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.shadowColor = 'rgba(15, 23, 42, 0.22)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 3;
  ctx.fillRect(x, y - boxHeight, boxWidth, boxHeight);
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#0f172a';
  ctx.strokeRect(x, y - boxHeight, boxWidth, boxHeight);

  ctx.fillStyle = '#0f172a';
  ctx.font = '700 22px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(
    `Escala aprox. 1:${roundedDenom.toLocaleString('es-MX')}`,
    x + padX,
    y - boxHeight + padY - 4
  );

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

function drawMapPin(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  fillColor: string,
  label?: string
) {
  ctx.save();

  ctx.beginPath();
  ctx.ellipse(x, y, 16, 7, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.35)';
  ctx.fill();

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

  ctx.beginPath();
  ctx.arc(x, cy, 7.5, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();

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
// 5. Motor Unificado de Renderizado Cartográfico (Ráster, Vectorial y Sin fondo)
// ============================================================================

export interface RenderedMapResult {
  canvas: HTMLCanvasElement;
  attribution: string;
  basemapLabel: string;
  licenseNote?: string;
  labelsWarning?: string;
}

export async function renderCartographicMapCanvas(
  options: ExportMapPngOptions & {
    canvasWidth?: number;
    canvasHeight?: number;
    targetDpi?: number;
    compactLayout?: boolean;
  }
): Promise<RenderedMapResult> {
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
    canvasWidth = 3000,
    canvasHeight = 2100,
    targetDpi = 300,
    compactLayout = false,
    showLabelsOverlay = false,
    labelsConfig,
    aoi,
    aoiStyle,
  } = options;

  const effectiveLabelsConfig: GeographicLabelsConfig =
    labelsConfig ?? createDefaultGeographicLabelsConfig(showLabelsOverlay);

  const CANVAS_W = canvasWidth;
  const CANVAS_H = canvasHeight;

  const MARGIN_LEFT = showGrid ? (compactLayout ? 175 : 215) : 60;
  const MARGIN_RIGHT = showGrid ? (compactLayout ? 175 : 215) : 60;
  const MARGIN_TOP = compactLayout
    ? showGrid
      ? 95
      : 40
    : showScaleAndMetadata
    ? 220
    : showGrid
    ? 130
    : 80;
  const MARGIN_BOTTOM = compactLayout
    ? showGrid
      ? 110
      : 50
    : showScaleAndMetadata
    ? 220
    : showGrid
    ? 130
    : 80;

  const MAP_X = MARGIN_LEFT;
  const MAP_Y = MARGIN_TOP;
  const MAP_W = CANVAS_W - MARGIN_LEFT - MARGIN_RIGHT;
  const MAP_H = CANVAS_H - MARGIN_TOP - MARGIN_BOTTOM;

  const dpiScale = Math.max(1, targetDpi / 300);

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(CANVAS_W * dpiScale);
  canvas.height = Math.round(CANVAS_H * dpiScale);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new MapExportError(
      'No fue posible inicializar el contexto gráfico Canvas 2D.',
      'CANVAS_ERROR',
      mapType,
      ['osm']
    );
  }

  ctx.scale(dpiScale, dpiScale);

  // Fondo blanco puro de lámina cartográfica
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

  const basemap = getBasemapDefinition(mapType);

  // Determinar extensión geográfica exacta de la zona visible
  let centerLat = viewport.center.lat;
  let centerLng = viewport.center.lng;
  const baseZoom = Math.max(2, Math.min(basemap.maxZoom, viewport.zoom || 11));

  let worldSpanX: number;
  if (viewport.bounds && viewport.bounds.east > viewport.bounds.west) {
    const pNW = latLngToWorldPx(viewport.bounds.north, viewport.bounds.west, baseZoom);
    const pSE = latLngToWorldPx(viewport.bounds.south, viewport.bounds.east, baseZoom);
    worldSpanX = Math.max(64, Math.abs(pSE.x - pNW.x));
    const midMerc = worldPxToLatLng((pNW.x + pSE.x) / 2, (pNW.y + pSE.y) / 2, baseZoom);
    centerLat = midMerc.lat;
    centerLng = midMerc.lng;
  } else {
    worldSpanX = 950;
  }

  // Calcular zoom de trabajo óptimo respetando políticas de uso de servidores ráster/DEM
  const desiredScaleFactor = (MAP_W * dpiScale) / worldSpanX;
  const zoomBoost = Math.log2(desiredScaleFactor);
  const maxAllowedTileZoom =
    basemap.kind === 'raster' || basemap.kind === 'hypsometric'
      ? basemap.maxNativeZoom
      : basemap.maxZoom;
  let tileZoom = Math.min(maxAllowedTileZoom, Math.max(2, Math.round(baseZoom + zoomBoost)));

  const computeTileBounds = (z: number) => {
    const scaleRatio = Math.pow(2, z - baseZoom);
    const spanXAtZ = worldSpanX * scaleRatio;
    const pxScale = MAP_W / spanXAtZ;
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
      spanXAtZ,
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
  // Tope conservador para respetar políticas de uso de teselas abiertas (OSM/DEM/EOX)
  const maxTilesBudget =
    basemap.kind === 'raster' || basemap.kind === 'hypsometric'
      ? dpiScale > 1
        ? 96
        : 64
      : 128;
  while (layout.tileCount > maxTilesBudget && tileZoom > 2) {
    tileZoom -= 1;
    layout = computeTileBounds(tileZoom);
  }

  const maxTileIdx = Math.pow(2, tileZoom) - 1;

  const latLngToCanvas = (lat: number, lng: number) => {
    const wp = latLngToWorldPx(lat, lng, tileZoom);
    return {
      x: MAP_X + (wp.x - layout.minWorldX) * layout.pxScale,
      y: MAP_Y + (wp.y - layout.minWorldY) * layout.pxScale,
    };
  };

  // Recortar área cartográfica interior y renderizar la capa base correspondiente
  ctx.save();
  ctx.beginPath();
  ctx.rect(MAP_X, MAP_Y, MAP_W, MAP_H);
  ctx.clip();

  if (basemap.kind === 'vector' && basemap.styleUrl) {
    ctx.fillStyle = basemap.isDark ? '#0f172a' : '#f1f5f9';
    ctx.fillRect(MAP_X, MAP_Y, MAP_W, MAP_H);

    const centerMerc = worldPxToLatLng(
      (layout.minWorldX + layout.maxWorldX) / 2,
      (layout.minWorldY + layout.maxWorldY) / 2,
      tileZoom
    );

    await renderVectorBasemapToCanvas({
      ctx,
      basemapId: basemap.id,
      styleUrl: basemap.styleUrl,
      centerMerc,
      tileZoom,
      spanXAtZ: layout.spanXAtZ,
      mapX: MAP_X,
      mapY: MAP_Y,
      mapW: MAP_W,
      mapH: MAP_H,
      outputScale: dpiScale,
    });
  } else if (basemap.kind === 'hypsometric' && basemap.buildTileUrl) {
    ctx.fillStyle = '#e5ece0';
    ctx.fillRect(MAP_X, MAP_Y, MAP_W, MAP_H);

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

    const buildDemUrl = basemap.buildTileUrl;
    const loadedDemTiles = await runWithConcurrency(
      jobs.map((job) => async () => {
        const wrappedX = ((job.tx % (maxTileIdx + 1)) + (maxTileIdx + 1)) % (maxTileIdx + 1);
        const img = await loadImageWithCors(buildDemUrl(tileZoom, wrappedX, job.ty));
        return { job, img };
      }),
      6
    );

    let successCount = 0;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    for (const { job, img } of loadedDemTiles) {
      if (img) {
        successCount += 1;
        const hypsoCanvas = renderTerrariumTileToHypsometricCanvas(img, tileZoom, job.ty);
        ctx.drawImage(hypsoCanvas, job.drawX, job.drawY, job.drawSize + 0.75, job.drawSize + 0.75);
      }
    }

    if (jobs.length > 0 && successCount === 0) {
      ctx.restore();
      throw new MapExportError(
        'No fue posible descargar las teselas de elevación MDE para la exportación topográfica hipsométrica. Puedes usar una capa alternativa compatible.',
        'CORS_OR_NETWORK_FAILED',
        basemap.id,
        ['osm', 'positron']
      );
    }
  } else if (basemap.kind === 'raster' && basemap.buildTileUrl) {
    ctx.fillStyle = basemap.isDark ? '#0f172a' : '#e2e8f0';
    ctx.fillRect(MAP_X, MAP_Y, MAP_W, MAP_H);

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

    const buildUrl = basemap.buildTileUrl;
    const loadedTiles = await runWithConcurrency(
      jobs.map((job) => async () => {
        const wrappedX = ((job.tx % (maxTileIdx + 1)) + (maxTileIdx + 1)) % (maxTileIdx + 1);
        const img = await loadImageWithCors(buildUrl(tileZoom, wrappedX, job.ty));
        return { job, img };
      }),
      6
    );

    let successCount = 0;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    for (const { job, img } of loadedTiles) {
      if (img) {
        successCount += 1;
        ctx.drawImage(img, job.drawX, job.drawY, job.drawSize + 0.75, job.drawSize + 0.75);
      }
    }

    if (jobs.length > 0 && successCount === 0) {
      ctx.restore();
      const alternatives: OpenBasemapId[] =
        basemap.id === 'osm' ? ['positron', 'topo'] : ['osm', 'topo'];
      throw new MapExportError(
        `No fue posible descargar las teselas de "${basemap.label}" con permisos CORS para exportación. Puedes usar una capa alternativa compatible.`,
        'CORS_OR_NETWORK_FAILED',
        basemap.id,
        alternatives
      );
    }
  }

  // Superponer capa transparente de toponimia, vías y límites para Topográfico e Híbrido
  if (basemap.buildOverlayTileUrl) {
    const overlayZoom = Math.min(tileZoom, basemap.overlayMaxNativeZoom ?? 14);
    const overlayMaxIdx = Math.pow(2, overlayZoom) - 1;
    const overlayScaleFactor = Math.pow(2, tileZoom - overlayZoom);
    const ovMinX = Math.floor(layout.minWorldX / (TILE_SIZE * overlayScaleFactor));
    const ovMaxX = Math.floor(layout.maxWorldX / (TILE_SIZE * overlayScaleFactor));
    const ovMinY = Math.floor(layout.minWorldY / (TILE_SIZE * overlayScaleFactor));
    const ovMaxY = Math.floor(layout.maxWorldY / (TILE_SIZE * overlayScaleFactor));

    const ovJobs: Array<{ tx: number; ty: number; drawX: number; drawY: number; drawSize: number }> = [];
    for (let tx = ovMinX; tx <= ovMaxX; tx++) {
      for (let ty = ovMinY; ty <= ovMaxY; ty++) {
        if (ty < 0 || ty > overlayMaxIdx) continue;
        const worldTileSize = TILE_SIZE * overlayScaleFactor;
        const drawX = MAP_X + (tx * worldTileSize - layout.minWorldX) * layout.pxScale;
        const drawY = MAP_Y + (ty * worldTileSize - layout.minWorldY) * layout.pxScale;
        const drawSize = worldTileSize * layout.pxScale;
        ovJobs.push({ tx, ty, drawX, drawY, drawSize });
      }
    }

    const buildOvUrl = basemap.buildOverlayTileUrl;
    const loadedOverlays = await runWithConcurrency(
      ovJobs.map((job) => async () => {
        const wrappedX = ((job.tx % (overlayMaxIdx + 1)) + (overlayMaxIdx + 1)) % (overlayMaxIdx + 1);
        const img = await loadImageWithCors(buildOvUrl(overlayZoom, wrappedX, job.ty));
        return { job, img };
      }),
      6
    );

    ctx.save();
    ctx.globalAlpha = basemap.overlayOpacity ?? 0.85;
    for (const { job, img } of loadedOverlays) {
      if (img) {
        ctx.drawImage(img, job.drawX, job.drawY, job.drawSize + 0.75, job.drawSize + 0.75);
      }
    }
    ctx.restore();
  }

  // Calcular límites geográficos reales del recuadro exportado
  const nwCoord = worldPxToLatLng(layout.minWorldX, layout.minWorldY, tileZoom);
  const seCoord = worldPxToLatLng(layout.maxWorldX, layout.maxWorldY, tileZoom);

  const westLng = nwCoord.lng;
  const eastLng = seCoord.lng;
  const northLat = nwCoord.lat;
  const southLat = seCoord.lat;

  // Superponer capa vectorial transparente de etiquetas OpenFreeMap encima de las capas generadas
  let labelsWarning: string | undefined;
  let labelsRendered = false;
  if (effectiveLabelsConfig.enabled) {
    const labelsResult = await renderOpenFreeMapLabelsCanvas({
      bounds: {
        north: northLat,
        south: southLat,
        east: eastLng,
        west: westLng,
      },
      targetWidth: MAP_W,
      targetHeight: MAP_H,
      config: effectiveLabelsConfig,
    });
    if (labelsResult.canvas) {
      ctx.save();
      ctx.drawImage(labelsResult.canvas, MAP_X, MAP_Y, MAP_W, MAP_H);
      ctx.restore();
      labelsRendered = true;
    } else if (labelsResult.warning) {
      labelsWarning = labelsResult.warning;
    }
  }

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
    ctx.strokeStyle = basemap.isDark
      ? 'rgba(255, 255, 255, 0.45)'
      : 'rgba(15, 23, 42, 0.30)';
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
    ctx.strokeStyle = basemap.isDark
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

  // Dibujar contorno del Área de estudio (AOI) activo si existe
  if (aoi && aoi.polygons.length > 0) {
    drawAoiBoundaryOnCanvas(ctx, aoi, aoiStyle, latLngToCanvas, compactLayout ? 4 : 5);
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

  // Estrella de Orientación (Rosa de los Vientos)
  if (showCompassRose) {
    const roseRadius = compactLayout ? 72 : 92;
    const roseOffset = compactLayout ? 115 : 145;
    drawCompassRose(ctx, MAP_X + MAP_W - roseOffset, MAP_Y + roseOffset, roseRadius);
  }

  // Escala Gráfica y Leyenda Hipsométrica (cuando aplica)
  if (showScaleAndMetadata) {
    const metersPerTilePx =
      (156543.03392 * Math.cos((centerLat * Math.PI) / 180)) / Math.pow(2, tileZoom);
    const metersPerCanvasPx = metersPerTilePx / layout.pxScale;
    // El sistema de coordenadas lógicas está fijado a 300 px/pulgada (escalado por ctx.scale a 600 DPI)
    drawScaleBar(ctx, MAP_X + 36, MAP_Y + MAP_H - 36, metersPerCanvasPx, 300);

    if (basemap.kind === 'hypsometric') {
      drawHypsometricLegend(ctx, MAP_X + MAP_W - 36, MAP_Y + MAP_H - 36, compactLayout);
    }
  }

  ctx.restore(); // Fin de clip del área del mapa

  // ==========================================================================
  // 6. Marco Cartográfico Doble + Marcas y Etiquetas de Cuadrícula (4 bordes)
  // ==========================================================================

  ctx.lineWidth = 3.5;
  ctx.strokeStyle = '#0f172a';
  ctx.strokeRect(MAP_X, MAP_Y, MAP_W, MAP_H);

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
    ctx.font = compactLayout
      ? '600 18px ui-monospace, SFMono-Regular, Menlo, monospace'
      : '600 22px ui-monospace, SFMono-Regular, Menlo, monospace';

    for (const lng of meridians) {
      const { x } = latLngToCanvas(centerLat, lng);
      const label = formatGridCoordinate(lng, false, gridFormat, lngStep);

      ctx.beginPath();
      ctx.moveTo(x, MAP_Y);
      ctx.lineTo(x, MAP_Y - framePad - 8);
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(label, x, MAP_Y - framePad - 14);

      ctx.beginPath();
      ctx.moveTo(x, MAP_Y + MAP_H);
      ctx.lineTo(x, MAP_Y + MAP_H + framePad + 8);
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(label, x, MAP_Y + MAP_H + framePad + 14);
    }

    for (const lat of parallels) {
      const { y } = latLngToCanvas(lat, centerLng);
      const label = formatGridCoordinate(lat, true, gridFormat, latStep);

      ctx.beginPath();
      ctx.moveTo(MAP_X, y);
      ctx.lineTo(MAP_X - framePad - 8, y);
      ctx.stroke();

      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, MAP_X - framePad - 14, y);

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
  // 7. Encabezado Cartográfico y Ficha Técnica Inferior (modo lámina PNG)
  // ==========================================================================
  if (showScaleAndMetadata && !compactLayout) {
    const placeTitle = report?.localityName
      ? `${report.localityName}${report.administrativeArea ? `, ${report.administrativeArea}` : ''}${report.country ? ` — ${report.country}` : ''}`
      : `Zona Geográfica (${selectedPoint.lat.toFixed(5)}°, ${selectedPoint.lng.toFixed(5)}°)`;

    ctx.fillStyle = '#0f172a';
    ctx.font = '800 42px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(`MAPA DE UBICACIÓN: ${placeTitle.toUpperCase()}`, MAP_X - framePad, 44);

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

    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(MAP_X - framePad, 144);
    ctx.lineTo(MAP_X + MAP_W + framePad, 144);
    ctx.stroke();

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
    const demFooterLine =
      basemap.kind === 'hypsometric'
        ? 'Sistema de Referencia: WGS84 (EPSG:4326 / EPSG:3857)  ·  Fuente MDE: AWS Terrain Tiles (SRTM/GMTED/ETOPO1)  ·  Resolución MDE: ~30 m (global)'
        : 'Sistema de Referencia: WGS84 (EPSG:4326 / Web Mercator EPSG:3857)';
    ctx.fillText(demFooterLine, MAP_X - framePad, footerTopY + 18);

    ctx.fillStyle = '#475569';
    ctx.font = '500 19px system-ui, -apple-system, sans-serif';
    const elevSourceNote =
      basemap.kind !== 'hypsometric' && report?.elevation?.source
        ? `  •  MDE altitud: ${report.elevation.source} (~30–90 m)`
        : '';
    const labelsAttrNote =
      labelsRendered && !basemap.attributionText.includes('OpenFreeMap')
        ? `  •  ${OPENFREEMAP_LABELS_OVERLAY.attributionText}`
        : '';
    ctx.fillText(
      `${basemap.attributionText}${labelsAttrNote}${elevSourceNote}  •  Cuadrícula (${gridFormat === 'dms' ? 'GMS' : 'Grados Decimales'})`,
      MAP_X - framePad,
      footerTopY + 52
    );

    ctx.textAlign = 'right';
    ctx.fillStyle = '#334155';
    ctx.font = '500 18px system-ui, -apple-system, sans-serif';
    ctx.fillText(
      'Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)',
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

  const finalAttribution =
    labelsRendered && !basemap.attributionText.includes('OpenFreeMap')
      ? `${basemap.attributionText} • ${OPENFREEMAP_LABELS_OVERLAY.attributionText}`
      : basemap.attributionText;

  return {
    canvas,
    attribution: finalAttribution,
    basemapLabel: basemap.label,
    licenseNote: basemap.licenseNote,
    labelsWarning,
  };
}

/**
 * Genera un Data URL PNG de alta resolución del mapa actual para incrustar en informes PDF
 * manteniendo atribuciones cartográficas, cuadrícula, rosa de los vientos y escala gráfica.
 */
export async function renderMapDataUrlForPdf(
  options: ExportMapPngOptions
): Promise<{
  dataUrl: string;
  aspectRatio: number;
  attribution: string;
  basemapLabel: string;
  licenseNote?: string;
  labelsWarning?: string;
}> {
  // 2100 × 1380 px equivale a ~300 DPI efectivos al imprimirse en un bloque de 182 mm de ancho en hoja A4
  const width = 2100;
  const height = 1380;

  const rendered = await renderCartographicMapCanvas({
    ...options,
    canvasWidth: width,
    canvasHeight: height,
    targetDpi: 300,
    compactLayout: true,
    showGrid: true,
    showCompassRose: true,
    showScaleAndMetadata: true,
  });

  try {
    const dataUrl = rendered.canvas.toDataURL('image/png');
    return {
      dataUrl,
      aspectRatio: width / height,
      attribution: rendered.attribution,
      basemapLabel: rendered.basemapLabel,
      licenseNote: rendered.licenseNote,
      labelsWarning: rendered.labelsWarning,
    };
  } catch {
    const alternatives: OpenBasemapId[] =
      options.mapType === 'osm' ? ['positron', 'topo'] : ['osm', 'topo'];
    throw new MapExportError(
      'El navegador bloqueó la lectura del lienzo por restricciones CORS de esta capa base.',
      'CORS_OR_NETWORK_FAILED',
      options.mapType,
      alternatives
    );
  }
}

/**
 * Exporta una lámina cartográfica PNG de 10" × 7" a 300 DPI (3000 × 2100 px) o
 * 600 DPI (6000 × 4200 px) reales con metadatos pHYs exactos y soporte para capas
 * ráster, hipsométrica y vectorial OpenFreeMap.
 */
export async function exportMapToPng300Dpi(
  options: ExportMapPngOptions
): Promise<{ labelsWarning?: string }> {
  const { report, selectedPoint } = options;
  const effectiveDpi: ExportPngDpi = options.dpi === 600 ? 600 : 300;

  const { canvas, labelsWarning } = await renderCartographicMapCanvas({
    ...options,
    canvasWidth: 3000,
    canvasHeight: 2100,
    targetDpi: effectiveDpi,
    compactLayout: false,
  });

  let rawBlob: Blob;
  try {
    rawBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('No fue posible codificar la imagen PNG del mapa.'));
      }, 'image/png');
    });
  } catch {
    const alternatives: OpenBasemapId[] =
      options.mapType === 'osm' ? ['positron', 'topo'] : ['osm', 'topo'];
    throw new MapExportError(
      'El navegador restringió la exportación del lienzo por política CORS de la capa seleccionada.',
      'CORS_OR_NETWORK_FAILED',
      options.mapType,
      alternatives
    );
  }

  const rawBuffer = await rawBlob.arrayBuffer();
  const dpiPngBytes = injectPngDpi(new Uint8Array(rawBuffer), effectiveDpi);
  const finalBlob = new Blob([dpiPngBytes], { type: 'image/png' });

  const safeName = (
    report?.localityName || `zona_${selectedPoint.lat.toFixed(3)}_${selectedPoint.lng.toFixed(3)}`
  )
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase();

  const fileName = `mapa_${effectiveDpi}dpi_${safeName || 'territorio'}.png`;
  const url = URL.createObjectURL(finalBlob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { labelsWarning };
}
