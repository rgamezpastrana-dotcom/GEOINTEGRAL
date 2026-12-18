import type * as maplibregl from 'maplibre-gl';
import type { Coordinates, OpenBasemapId } from '../../types';
import type {
  ElevationSourceType,
  Terrain3DConfig,
  TerrainLayerConfig,
} from '../../types/terrain';
import { getBasemapDefinition } from '../../config/basemaps';
import {
  TERRAIN_PALETTES,
  getTerrainLayerDefinition,
} from './palettes';

export interface Camera3DTelemetry {
  zoom: number;
  pitch: number;
  bearing: number;
  exaggeration: number;
}

export interface Export3DViewParams {
  map: maplibregl.Map;
  coordinates: Coordinates;
  localityName?: string | null;
  mapType: OpenBasemapId;
  sourceType: ElevationSourceType;
  localDemName?: string | null;
  layerConfig: TerrainLayerConfig;
  terrain3DConfig: Terrain3DConfig;
  showLabelsOverlay?: boolean;
}

export interface Export3DViewResult {
  filename: string;
  width: number;
  height: number;
  bytes: number;
}

const CARDINAL_LABELS_ES = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'] as const;

export function normalizeBearingDegrees(bearing: number): number {
  if (!Number.isFinite(bearing)) return 0;
  let normalized = ((bearing + 180) % 360 + 360) % 360 - 180;
  if (Object.is(normalized, -0) || normalized === -180) {
    normalized = normalized === -180 ? 180 : 0;
  }
  return normalized;
}

export function bearingToCardinalEs(bearing: number): string {
  const azimuth360 = ((Number.isFinite(bearing) ? bearing : 0) % 360 + 360) % 360;
  const idx = Math.round(azimuth360 / 45) % 8;
  return CARDINAL_LABELS_ES[idx];
}

export function format3DCameraSummary(telemetry: Camera3DTelemetry): string {
  const zoom = Number.isFinite(telemetry.zoom) ? telemetry.zoom.toFixed(1) : '0.0';
  const pitch = Math.round(Number.isFinite(telemetry.pitch) ? telemetry.pitch : 0);
  const bearing = Math.round(normalizeBearingDegrees(telemetry.bearing));
  const cardinal = bearingToCardinalEs(bearing);
  const exaggeration = Number.isFinite(telemetry.exaggeration)
    ? telemetry.exaggeration.toFixed(1)
    : '1.0';

  return `Zoom ${zoom} · Inclinación ${pitch}° · Azimut ${bearing}° (${cardinal}) · Exageración ${exaggeration}×`;
}

export function build3DExportFilename(
  localityName: string | null | undefined,
  coordinates: Coordinates,
  now: Date = new Date()
): string {
  const rawSlug = (localityName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);

  const latStr = coordinates.lat.toFixed(4);
  const lngStr = coordinates.lng.toFixed(4);
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');

  const namePart = rawSlug ? `${rawSlug}-` : '';
  return `geointegral-vista-3d-${namePart}${latStr}_${lngStr}-${yyyy}${mm}${dd}.png`;
}

function waitForFreshMapFrame(map: maplibregl.Map, timeoutMs = 450): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timerId);
      resolve();
    };

    const timerId = window.setTimeout(finish, timeoutMs);

    try {
      map.once('render', () => {
        window.requestAnimationFrame(finish);
      });
      map.triggerRepaint();
    } catch {
      window.requestAnimationFrame(finish);
    }
  });
}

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

function draw3DNorthArrow(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  centerY: number,
  radius: number,
  bearingDeg: number
): void {
  ctx.save();
  ctx.translate(centerX, centerY);

  // Fondo circular semitransparente
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, radius * 0.05);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.65)';
  ctx.stroke();

  // Rotar según el azimut actual del visor 3D
  ctx.rotate((-bearingDeg * Math.PI) / 180);

  const tip = radius * 0.62;
  const side = radius * 0.22;

  // Aguja Norte (esmeralda)
  ctx.beginPath();
  ctx.moveTo(0, -tip);
  ctx.lineTo(side, 0);
  ctx.lineTo(0, -radius * 0.12);
  ctx.lineTo(-side, 0);
  ctx.closePath();
  ctx.fillStyle = '#10b981';
  ctx.fill();

  // Aguja Sur (gris claro)
  ctx.beginPath();
  ctx.moveTo(0, tip);
  ctx.lineTo(side, 0);
  ctx.lineTo(0, radius * 0.12);
  ctx.lineTo(-side, 0);
  ctx.closePath();
  ctx.fillStyle = '#cbd5e1';
  ctx.fill();

  // Etiqueta N
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 ${Math.round(radius * 0.34)}px ui-sans-serif, system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('N', 0, -radius * 0.8);

  ctx.restore();
}

function drawLegendOverlay(
  ctx: CanvasRenderingContext2D,
  mapX: number,
  mapY: number,
  mapW: number,
  mapH: number,
  scale: number,
  layerConfig: TerrainLayerConfig,
  drapeThematicLayer: boolean,
  isHypsometricBasemap: boolean
): void {
  const showThematic = layerConfig.activeLayer !== 'none' && drapeThematicLayer;
  if (!showThematic && !isHypsometricBasemap) return;

  const boxW = Math.round(250 * scale);
  const boxH = Math.round((showThematic && layerConfig.activeLayer === 'contours' ? 76 : 72) * scale);
  const margin = Math.round(18 * scale);
  const bx = mapX + mapW - boxW - margin;
  const by = mapY + mapH - boxH - margin;

  ctx.save();
  drawRoundedRect(ctx, bx, by, boxW, boxH, 10 * scale);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
  ctx.fill();
  ctx.lineWidth = Math.max(1, 1.2 * scale);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.7)';
  ctx.stroke();

  const pad = Math.round(12 * scale);

  if (showThematic) {
    const def = getTerrainLayerDefinition(layerConfig.activeLayer);
    if (!def) {
      ctx.restore();
      return;
    }

    ctx.fillStyle = '#0f172a';
    ctx.font = `700 ${Math.round(12 * scale)}px ui-sans-serif, system-ui, sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(def.shortLabel, bx + pad, by + pad);

    if (def.unit) {
      ctx.fillStyle = '#475569';
      ctx.font = `600 ${Math.round(11 * scale)}px ui-monospace, SFMono-Regular, monospace`;
      ctx.textAlign = 'right';
      ctx.fillText(def.unit, bx + boxW - pad, by + pad);
    }

    if (layerConfig.activeLayer === 'contours') {
      const lineY1 = by + Math.round(38 * scale);
      const lineY2 = by + Math.round(56 * scale);
      ctx.strokeStyle = '#5c3418';
      ctx.lineWidth = Math.max(2, 2.5 * scale);
      ctx.beginPath();
      ctx.moveTo(bx + pad, lineY1);
      ctx.lineTo(bx + pad + 26 * scale, lineY1);
      ctx.stroke();

      ctx.fillStyle = '#334155';
      ctx.font = `500 ${Math.round(10.5 * scale)}px ui-sans-serif, system-ui, sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        `Maestra (cada ${layerConfig.contourIntervalM * layerConfig.majorContourMultiple} m)`,
        bx + pad + 34 * scale,
        lineY1
      );

      ctx.strokeStyle = '#8b5e34';
      ctx.lineWidth = Math.max(1, 1.3 * scale);
      ctx.beginPath();
      ctx.moveTo(bx + pad, lineY2);
      ctx.lineTo(bx + pad + 26 * scale, lineY2);
      ctx.stroke();
      ctx.fillText(
        `Secundaria (cada ${layerConfig.contourIntervalM} m)`,
        bx + pad + 34 * scale,
        lineY2
      );
    } else {
      const palette = TERRAIN_PALETTES[layerConfig.paletteId] ?? TERRAIN_PALETTES.imhof;
      const barX = bx + pad;
      const barY = by + Math.round(32 * scale);
      const barW = boxW - pad * 2;
      const barH = Math.round(13 * scale);

      const grad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
      for (const stop of palette.stops) {
        grad.addColorStop(
          Math.max(0, Math.min(1, stop.t)),
          `rgb(${stop.r}, ${stop.g}, ${stop.b})`
        );
      }
      ctx.fillStyle = grad;
      ctx.fillRect(barX, barY, barW, barH);
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.7)';
      ctx.lineWidth = Math.max(1, scale);
      ctx.strokeRect(barX, barY, barW, barH);

      const minVal =
        layerConfig.domainMin !== null ? layerConfig.domainMin : def.defaultDomain[0];
      const maxVal =
        layerConfig.domainMax !== null ? layerConfig.domainMax : def.defaultDomain[1];
      const midVal = Number(((minVal + maxVal) / 2).toFixed(1));

      const labelY = barY + barH + Math.round(6 * scale);
      ctx.fillStyle = '#334155';
      ctx.font = `600 ${Math.round(10 * scale)}px ui-monospace, SFMono-Regular, monospace`;
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.fillText(String(minVal), barX, labelY);
      ctx.textAlign = 'center';
      ctx.fillText(String(midVal), barX + barW / 2, labelY);
      ctx.textAlign = 'right';
      ctx.fillText(String(maxVal), barX + barW, labelY);
    }
  } else if (isHypsometricBasemap) {
    ctx.fillStyle = '#0f172a';
    ctx.font = `700 ${Math.round(11.5 * scale)}px ui-sans-serif, system-ui, sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('Rampa hipsométrica (m s.n.m.)', bx + pad, by + pad);

    const barX = bx + pad;
    const barY = by + Math.round(32 * scale);
    const barW = boxW - pad * 2;
    const barH = Math.round(13 * scale);
    const grad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
    grad.addColorStop(0.0, '#1c6b48');
    grad.addColorStop(0.2, '#62a452');
    grad.addColorStop(0.45, '#d8c86a');
    grad.addColorStop(0.7, '#c77c43');
    grad.addColorStop(0.88, '#8d5336');
    grad.addColorStop(1.0, '#f3f4f6');
    ctx.fillStyle = grad;
    ctx.fillRect(barX, barY, barW, barH);
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.7)';
    ctx.lineWidth = Math.max(1, scale);
    ctx.strokeRect(barX, barY, barW, barH);

    const labelY = barY + barH + Math.round(6 * scale);
    ctx.fillStyle = '#334155';
    ctx.font = `600 ${Math.round(10 * scale)}px ui-monospace, SFMono-Regular, monospace`;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillText('0', barX, labelY);
    ctx.textAlign = 'center';
    ctx.fillText('1,300', barX + barW * 0.33, labelY);
    ctx.fillText('2,600', barX + barW * 0.67, labelY);
    ctx.textAlign = 'right';
    ctx.fillText('4,000+', barX + barW, labelY);
  }

  ctx.restore();
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('El navegador no pudo codificar la imagen PNG del visor 3D.'));
        }
      }, 'image/png');
    } catch (err) {
      reject(err);
    }
  });
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  window.setTimeout(() => {
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  }, 1500);
}

export async function export3DViewToPng(
  params: Export3DViewParams
): Promise<Export3DViewResult> {
  const {
    map,
    coordinates,
    localityName,
    mapType,
    sourceType,
    localDemName,
    layerConfig,
    terrain3DConfig,
    showLabelsOverlay = false,
  } = params;

  await waitForFreshMapFrame(map);

  const webglCanvas = map.getCanvas();
  if (!webglCanvas || webglCanvas.width === 0 || webglCanvas.height === 0) {
    throw new Error('El lienzo WebGL 3D todavía no tiene dimensiones válidas para exportar.');
  }

  const targetMapW = Math.min(2800, Math.max(1600, webglCanvas.width));
  const aspect = webglCanvas.height / webglCanvas.width;
  const targetMapH = Math.max(600, Math.round(targetMapW * aspect));
  const scale = targetMapW / 1600;

  const headerH = Math.round(64 * scale);
  const footerH = Math.round(52 * scale);
  const totalW = targetMapW;
  const totalH = headerH + targetMapH + footerH;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = totalW;
  outCanvas.height = totalH;

  const ctx = outCanvas.getContext('2d');
  if (!ctx) {
    throw new Error('No se pudo inicializar el contexto 2D para componer la imagen PNG.');
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  // Fondo general oscuro
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, totalW, totalH);

  // Encabezado cartográfico
  const padX = Math.round(24 * scale);
  ctx.fillStyle = '#10b981';
  ctx.font = `700 ${Math.round(12 * scale)}px ui-sans-serif, system-ui, sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('GeoATLAS · VISOR TERRENO 3D', padX, Math.round(12 * scale));

  const titleText = localityName?.trim()
    ? `Modelo Tridimensional de Relieve — ${localityName.trim()}`
    : 'Modelo Tridimensional de Relieve';
  ctx.fillStyle = '#f8fafc';
  ctx.font = `700 ${Math.round(18 * scale)}px ui-sans-serif, system-ui, sans-serif`;
  ctx.fillText(titleText, padX, Math.round(30 * scale));

  const latLabel = `${coordinates.lat >= 0 ? '+' : ''}${coordinates.lat.toFixed(5)}°`;
  const lngLabel = `${coordinates.lng >= 0 ? '+' : ''}${coordinates.lng.toFixed(5)}°`;
  ctx.fillStyle = '#e2e8f0';
  ctx.font = `600 ${Math.round(13 * scale)}px ui-monospace, SFMono-Regular, monospace`;
  ctx.textAlign = 'right';
  ctx.fillText(`${latLabel}, ${lngLabel} (WGS84)`, totalW - padX, Math.round(16 * scale));

  const timestampStr = new Date().toLocaleString('es-MX', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  ctx.fillStyle = '#94a3b8';
  ctx.font = `500 ${Math.round(11 * scale)}px ui-sans-serif, system-ui, sans-serif`;
  ctx.fillText(timestampStr, totalW - padX, Math.round(36 * scale));

  // Dibujar escena WebGL 3D capturada
  try {
    ctx.drawImage(webglCanvas, 0, headerH, targetMapW, targetMapH);
  } catch {
    throw new Error(
      'El navegador bloqueó la lectura del lienzo WebGL por restricciones de origen (CORS) con el mapa base activo. Cambia a OpenStreetMap, Topográfico o Positron e intenta de nuevo.'
    );
  }

  // Línea separadora sutil arriba y abajo del mapa
  ctx.fillStyle = 'rgba(148, 163, 184, 0.35)';
  ctx.fillRect(0, headerH, totalW, Math.max(1, Math.round(scale)));
  ctx.fillRect(0, headerH + targetMapH, totalW, Math.max(1, Math.round(scale)));

  const liveZoom = map.getZoom();
  const livePitch = map.getPitch();
  const liveBearing = map.getBearing();

  // Rosa de orientación rotada al azimut real
  const compassRadius = Math.round(34 * scale);
  draw3DNorthArrow(
    ctx,
    totalW - Math.round(24 * scale) - compassRadius,
    headerH + Math.round(24 * scale) + compassRadius,
    compassRadius,
    liveBearing
  );

  // Leyenda temática o hipsométrica si aplica
  const basemapDef = getBasemapDefinition(mapType);
  drawLegendOverlay(
    ctx,
    0,
    headerH,
    targetMapW,
    targetMapH,
    scale,
    layerConfig,
    terrain3DConfig.drapeThematicLayer,
    basemapDef.kind === 'hypsometric'
  );

  // Pie cartográfico con telemetría 3D y fuentes
  const footerY = headerH + targetMapH;
  const cameraSummary = format3DCameraSummary({
    zoom: liveZoom,
    pitch: livePitch,
    bearing: liveBearing,
    exaggeration: terrain3DConfig.exaggeration,
  });

  const demLabel =
    sourceType === 'local-geotiff' && localDemName
      ? `MDE local: ${localDemName}`
      : 'MDE global: AWS Terrarium 30 m';

  ctx.fillStyle = '#e2e8f0';
  ctx.font = `600 ${Math.round(11.5 * scale)}px ui-monospace, SFMono-Regular, monospace`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(cameraSummary, padX, footerY + Math.round(10 * scale));

  ctx.textAlign = 'right';
  ctx.fillStyle = '#cbd5e1';
  ctx.font = `500 ${Math.round(10.5 * scale)}px ui-sans-serif, system-ui, sans-serif`;
  ctx.fillText(
    'Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)',
    totalW - padX,
    footerY + Math.round(10 * scale)
  );

  ctx.textAlign = 'left';
  ctx.fillStyle = '#94a3b8';
  ctx.font = `500 ${Math.round(10.5 * scale)}px ui-sans-serif, system-ui, sans-serif`;
  ctx.fillText(demLabel, padX, footerY + Math.round(29 * scale));

  ctx.textAlign = 'right';
  ctx.fillStyle = '#94a3b8';
  ctx.font = `500 ${Math.round(10 * scale)}px ui-sans-serif, system-ui, sans-serif`;
  const labelsAttr = showLabelsOverlay ? ' · Etiquetas OpenFreeMap / © OSM' : '';
  ctx.fillText(
    `Fuentes abiertas: ${basemapDef.attributionText}${labelsAttr} · MapLibre GL JS`,
    totalW - padX,
    footerY + Math.round(29 * scale)
  );

  let blob: Blob;
  try {
    blob = await canvasToPngBlob(outCanvas);
  } catch {
    throw new Error(
      'No fue posible exportar la imagen PNG del visor 3D debido a restricciones de seguridad del navegador con las teselas activas.'
    );
  }

  const filename = build3DExportFilename(localityName, coordinates);
  triggerBlobDownload(blob, filename);

  return {
    filename,
    width: totalW,
    height: totalH,
    bytes: blob.size,
  };
}
