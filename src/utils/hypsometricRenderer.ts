import L from 'leaflet';

export interface HypsometricStop {
  elevationM: number;
  r: number;
  g: number;
  b: number;
  label?: string;
}

/**
 * Rampa hipsométrica cartográfica clásica (estilo Eduard Imhof / Atlas Nacional)
 * de baja saturación y transiciones suaves para lectura cómoda y alta fidelidad impresa.
 */
export const HYPSOMETRIC_LAND_STOPS: readonly HypsometricStop[] = [
  { elevationM: 0, r: 199, g: 220, b: 194, label: '0 m' },       // Verde salvia muy suave (costa)
  { elevationM: 150, r: 215, g: 229, b: 199 },                   // Verde oliva pálido (llanura baja)
  { elevationM: 400, r: 232, g: 236, b: 204, label: '400 m' },   // Crema verdoso suave (piedemonte)
  { elevationM: 800, r: 241, g: 232, b: 197 },                   // Arena cálida clara (valles / meseta)
  { elevationM: 1300, r: 233, g: 213, b: 173, label: '1,300 m' },// Ocre desaturado (altiplano)
  { elevationM: 1900, r: 222, g: 191, b: 151 },                  // Tierra clara / siena suave
  { elevationM: 2600, r: 208, g: 168, b: 136, label: '2,600 m' },// Terracota pálida (montaña)
  { elevationM: 3400, r: 196, g: 160, b: 147 },                  // Pardo rosado apagado (sierra alta)
  { elevationM: 4300, r: 213, g: 204, b: 208, label: '4,300 m' },// Gris lavanda suave (alta montaña)
  { elevationM: 5200, r: 244, g: 246, b: 248, label: '5,200+ m' },// Blanco nieve limpio (cumbres)
];

const HYPSOMETRIC_SEA_STOPS: readonly HypsometricStop[] = [
  { elevationM: -4000, r: 176, g: 204, b: 222 },
  { elevationM: -500, r: 193, g: 216, b: 231 },
  { elevationM: 0, r: 210, g: 228, b: 239 },
];

export const HYPSOMETRIC_CSS_GRADIENT = (() => {
  const maxE = HYPSOMETRIC_LAND_STOPS[HYPSOMETRIC_LAND_STOPS.length - 1].elevationM;
  const stops = HYPSOMETRIC_LAND_STOPS.map((s) => {
    const pct = Math.round((s.elevationM / maxE) * 100);
    return `rgb(${s.r}, ${s.g}, ${s.b}) ${pct}%`;
  });
  return `linear-gradient(to right, ${stops.join(', ')})`;
})();

function sampleRamp(
  elevation: number,
  stops: readonly HypsometricStop[]
): [number, number, number] {
  if (elevation <= stops[0].elevationM) {
    return [stops[0].r, stops[0].g, stops[0].b];
  }
  const last = stops[stops.length - 1];
  if (elevation >= last.elevationM) {
    return [last.r, last.g, last.b];
  }

  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (elevation >= a.elevationM && elevation <= b.elevationM) {
      const t = (elevation - a.elevationM) / (b.elevationM - a.elevationM);
      return [
        a.r + (b.r - a.r) * t,
        a.g + (b.g - a.g) * t,
        a.b + (b.b - a.b) * t,
      ];
    }
  }
  return [last.r, last.g, last.b];
}

function getContourIntervals(zoom: number): { minor: number; major: number } {
  if (zoom <= 6) return { minor: 500, major: 2000 };
  if (zoom <= 8) return { minor: 250, major: 1000 };
  if (zoom <= 10) return { minor: 100, major: 500 };
  if (zoom <= 12) return { minor: 50, major: 250 };
  return { minor: 20, major: 100 };
}

function tileYToLatRad(tileY: number, zoom: number): number {
  const n = Math.PI - (2 * Math.PI * (tileY + 0.5)) / Math.pow(2, zoom);
  return Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

/**
 * Decodifica una tesela Terrarium RGB (AWS Open Data SRTM/GMTED/ETOPO1) y la renderiza
 * con rampa hipsométrica desaturada, sombreado analítico suave (NW 315°) y curvas de nivel.
 */
export function renderTerrariumTileToHypsometricCanvas(
  sourceImg: CanvasImageSource,
  zoom: number,
  tileY: number,
  targetCanvas?: HTMLCanvasElement
): HTMLCanvasElement {
  const size = 256;
  const canvas = targetCanvas || document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return canvas;

  ctx.drawImage(sourceImg, 0, 0, size, size);
  const imgData = ctx.getImageData(0, 0, size, size);
  const src = imgData.data;

  const elevations = new Float32Array(size * size);
  for (let i = 0, p = 0; i < elevations.length; i++, p += 4) {
    // Fórmula oficial Mapzen/AWS Terrarium: elevación (m) = (R * 256 + G + B / 256) - 32768
    elevations[i] = src[p] * 256 + src[p + 1] + src[p + 2] / 256 - 32768;
  }

  // Metros reales por píxel en la latitud media de la tesela para pendiente analítica precisa
  const latRad = tileYToLatRad(tileY, zoom);
  const metersPerPx = Math.max(
    1,
    (156543.03392 * Math.cos(latRad)) / Math.pow(2, zoom)
  );

  // Dirección de iluminación cartográfica clásica (Noroeste 315°, altura solar 45°)
  const azimuthRad = (315 * Math.PI) / 180;
  const altitudeRad = (45 * Math.PI) / 180;
  const sinAlt = Math.sin(altitudeRad);
  const cosAlt = Math.cos(altitudeRad);
  // Exageración vertical moderada según escala para conservar relieve suave sin saturación
  const zFactor = zoom <= 7 ? 2.2 : zoom <= 10 ? 1.5 : 1.15;
  const { minor: minorInterval, major: majorInterval } = getContourIntervals(zoom);
  const drawContours = zoom >= 7;

  const out = new Uint8ClampedArray(src.length);

  for (let y = 0; y < size; y++) {
    const yUp = y > 0 ? y - 1 : 0;
    const yDown = y < size - 1 ? y + 1 : size - 1;

    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const p = idx * 4;
      const elev = elevations[idx];

      let r: number;
      let g: number;
      let b: number;

      if (elev <= 0.1) {
        [r, g, b] = sampleRamp(elev, HYPSOMETRIC_SEA_STOPS);
      } else {
        [r, g, b] = sampleRamp(elev, HYPSOMETRIC_LAND_STOPS);

        // Sombreado analítico suave (Horn 3x3 simplificado)
        const xLeft = x > 0 ? x - 1 : 0;
        const xRight = x < size - 1 ? x + 1 : size - 1;

        const dzdx =
          ((elevations[y * size + xRight] - elevations[y * size + xLeft]) * zFactor) /
          (2 * metersPerPx);
        const dzdy =
          ((elevations[yDown * size + x] - elevations[yUp * size + x]) * zFactor) /
          (2 * metersPerPx);

        const slope = Math.atan(Math.sqrt(dzdx * dzdx + dzdy * dzdy));
        const aspect = Math.atan2(dzdy, -dzdx);

        let shade =
          sinAlt * Math.cos(slope) +
          cosAlt * Math.sin(slope) * Math.cos(azimuthRad - aspect);
        shade = Math.max(0, Math.min(1, shade));

        // Modulación lumínica delicada (~±15%) alrededor del punto neutro (~0.707)
        const lightFactor = 0.87 + shade * 0.20;
        r *= lightFactor;
        g *= lightFactor;
        b *= lightFactor;

        // Curvas de nivel sutiles (menores y maestras) en tierra firme
        if (drawContours && x < size - 1 && y < size - 1) {
          const eRight = elevations[idx + 1];
          const eDown = elevations[idx + size];

          if (eRight > 0.1 && eDown > 0.1) {
            const majorHere = Math.floor(elev / majorInterval);
            const isMajor =
              majorHere !== Math.floor(eRight / majorInterval) ||
              majorHere !== Math.floor(eDown / majorInterval);

            if (isMajor) {
              // Curva maestra sepia sutil
              const alpha = 0.34;
              r = r * (1 - alpha) + 84 * alpha;
              g = g * (1 - alpha) + 64 * alpha;
              b = b * (1 - alpha) + 46 * alpha;
            } else {
              const minorHere = Math.floor(elev / minorInterval);
              const isMinor =
                minorHere !== Math.floor(eRight / minorInterval) ||
                minorHere !== Math.floor(eDown / minorInterval);
              if (isMinor) {
                // Curva ordinaria muy discreta
                const alpha = 0.16;
                r = r * (1 - alpha) + 98 * alpha;
                g = g * (1 - alpha) + 78 * alpha;
                b = b * (1 - alpha) + 58 * alpha;
              }
            }
          }
        }
      }

      out[p] = Math.max(0, Math.min(255, Math.round(r)));
      out[p + 1] = Math.max(0, Math.min(255, Math.round(g)));
      out[p + 2] = Math.max(0, Math.min(255, Math.round(b)));
      out[p + 3] = 255;
    }
  }

  imgData.data.set(out);
  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

export interface LeafletHypsometricLayerOptions extends L.GridLayerOptions {
  terrariumUrlTemplate: string;
  maxNativeZoom?: number;
  onTileLoaded?: () => void;
  onTileFailed?: () => void;
}

/**
 * Capa personalizada de Leaflet que descarga teselas Terrarium DEM abiertas (sin API key)
 * y las convierte dinámicamente en cartografía topográfica con rampa hipsométrica suave.
 */
export function createLeafletHypsometricLayer(
  options: LeafletHypsometricLayerOptions
): L.GridLayer {
  const maxNativeZoom = options.maxNativeZoom ?? 15;

  const HypsometricGridLayer = L.GridLayer.extend({
    createTile(coords: L.Coords, done: L.DoneCallback) {
      const tile = document.createElement('canvas');
      tile.width = 256;
      tile.height = 256;

      // Si el usuario hace zoom más allá de maxNativeZoom, escalar limpiamente desde la tesela nativa padre
      const nativeZoom = Math.min(coords.z, maxNativeZoom);
      const scaleDiff = coords.z - nativeZoom;
      const factor = Math.pow(2, scaleDiff);
      const maxIndex = Math.pow(2, nativeZoom);
      const parentX = Math.floor(coords.x / factor);
      const wrappedX = ((parentX % maxIndex) + maxIndex) % maxIndex;
      const parentY = Math.floor(coords.y / factor);

      if (parentY < 0 || parentY >= maxIndex) {
        done(undefined, tile);
        return tile;
      }

      const url = options.terrariumUrlTemplate
        .replace('{z}', String(nativeZoom))
        .replace('{x}', String(wrappedX))
        .replace('{y}', String(parentY));

      const img = new Image();
      img.crossOrigin = 'anonymous';

      img.onload = () => {
        try {
          if (scaleDiff === 0) {
            renderTerrariumTileToHypsometricCanvas(img, nativeZoom, parentY, tile);
          } else {
            const parentCanvas = renderTerrariumTileToHypsometricCanvas(img, nativeZoom, parentY);
            const subX = coords.x - parentX * factor;
            const subY = coords.y - parentY * factor;
            const cropSize = 256 / factor;
            const ctx = tile.getContext('2d');
            if (ctx) {
              ctx.imageSmoothingEnabled = true;
              ctx.imageSmoothingQuality = 'high';
              ctx.drawImage(
                parentCanvas,
                subX * cropSize,
                subY * cropSize,
                cropSize,
                cropSize,
                0,
                0,
                256,
                256
              );
            }
          }
          options.onTileLoaded?.();
          done(undefined, tile);
        } catch (err) {
          options.onTileFailed?.();
          done(err as Error, tile);
        }
      };

      img.onerror = () => {
        options.onTileFailed?.();
        done(new Error('No se pudo cargar tesela DEM Terrarium'), tile);
      };

      img.src = url;
      return tile;
    },
  });

  return new (HypsometricGridLayer as unknown as new (opts: L.GridLayerOptions) => L.GridLayer)({
    tileSize: 256,
    maxZoom: options.maxZoom ?? 18,
    attribution: options.attribution,
    keepBuffer: 2,
    updateWhenIdle: false,
  });
}

const HYPSOMETRIC_PNG_CACHE = new Map<string, ArrayBuffer>();
const MAX_HYPSOMETRIC_PNG_CACHE = 128;

function setCachedHypsometricPng(key: string, buffer: ArrayBuffer): void {
  if (HYPSOMETRIC_PNG_CACHE.size >= MAX_HYPSOMETRIC_PNG_CACHE) {
    const oldestKey = HYPSOMETRIC_PNG_CACHE.keys().next().value;
    if (oldestKey !== undefined) {
      HYPSOMETRIC_PNG_CACHE.delete(oldestKey);
    }
  }
  HYPSOMETRIC_PNG_CACHE.set(key, buffer);
}

async function decodeBlobToCanvasImage(blob: Blob): Promise<{
  image: CanvasImageSource;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    return {
      image: bitmap,
      cleanup: () => bitmap.close(),
    };
  }
  const objectUrl = URL.createObjectURL(blob);
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('No se pudo decodificar la tesela PNG Terrarium.'));
    el.src = objectUrl;
  });
  return {
    image: img,
    cleanup: () => URL.revokeObjectURL(objectUrl),
  };
}

/**
 * Descarga una tesela DEM Terrarium y devuelve un PNG (ArrayBuffer) renderizado
 * con el mismo motor hipsométrico + sombreado analítico + curvas de nivel que la vista 2D.
 * Utilizado por el protocolo personalizado `hypsometric://` de MapLibre GL JS en modo 3D.
 */
export async function renderHypsometricTilePngBuffer(
  z: number,
  x: number,
  y: number,
  terrariumUrlTemplate: string,
  signal?: AbortSignal
): Promise<ArrayBuffer> {
  const maxIndex = Math.pow(2, z);
  const wrappedX = ((x % maxIndex) + maxIndex) % maxIndex;
  const cacheKey = `${z}/${wrappedX}/${y}`;

  const cached = HYPSOMETRIC_PNG_CACHE.get(cacheKey);
  if (cached) {
    return cached.slice(0);
  }

  const url = terrariumUrlTemplate
    .replace('{z}', String(z))
    .replace('{x}', String(wrappedX))
    .replace('{y}', String(y));

  const res = await fetch(url, { mode: 'cors', signal });
  if (!res.ok) {
    throw new Error(`Error HTTP ${res.status} al cargar tesela hipsométrica (${url})`);
  }

  const blob = await res.blob();
  if (signal?.aborted) {
    throw new DOMException('Solicitud de tesela hipsométrica abortada', 'AbortError');
  }

  const { image, cleanup } = await decodeBlobToCanvasImage(blob);
  let canvas: HTMLCanvasElement;
  try {
    canvas = renderTerrariumTileToHypsometricCanvas(image, z, y);
  } finally {
    cleanup();
  }

  const pngBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((outBlob) => {
      if (outBlob) resolve(outBlob);
      else reject(new Error('No se pudo serializar la tesela hipsométrica a PNG.'));
    }, 'image/png');
  });

  const buffer = await pngBlob.arrayBuffer();
  setCachedHypsometricPng(cacheKey, buffer);
  return buffer.slice(0);
}

/**
 * Dibuja una placa de leyenda hipsométrica (Escala de Altitud en m s.n.m.)
 * sobre el lienzo Canvas de exportación PNG 300 DPI / PDF.
 */
export function drawHypsometricLegend(
  ctx: CanvasRenderingContext2D,
  rightX: number,
  bottomY: number,
  compact = false
) {
  const barW = compact ? 340 : 440;
  const barH = compact ? 18 : 22;
  const padX = compact ? 20 : 26;
  const padY = compact ? 16 : 20;
  const boxW = barW + padX * 2;
  const boxH = compact ? 82 : 98;
  const x = rightX - boxW;
  const y = bottomY - boxH;

  ctx.save();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.93)';
  ctx.shadowColor = 'rgba(15, 23, 42, 0.22)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 3;
  ctx.fillRect(x, y, boxW, boxH);
  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#0f172a';
  ctx.strokeRect(x, y, boxW, boxH);

  ctx.fillStyle = '#0f172a';
  ctx.font = compact
    ? '700 17px system-ui, -apple-system, sans-serif'
    : '700 21px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('Rampa Hipsométrica (m s.n.m.)', x + padX, y + padY - 4);

  const barX = x + padX;
  const barY = y + (compact ? 38 : 48);
  const maxE = HYPSOMETRIC_LAND_STOPS[HYPSOMETRIC_LAND_STOPS.length - 1].elevationM;

  const grad = ctx.createLinearGradient(barX, barY, barX + barW, barY);
  for (const s of HYPSOMETRIC_LAND_STOPS) {
    grad.addColorStop(s.elevationM / maxE, `rgb(${s.r}, ${s.g}, ${s.b})`);
  }

  ctx.fillStyle = grad;
  ctx.fillRect(barX, barY, barW, barH);
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = '#334155';
  ctx.strokeRect(barX, barY, barW, barH);

  // Etiquetas de altitud clave
  const ticks: Array<{ elev: number; text: string; align: CanvasTextAlign }> = [
    { elev: 0, text: '0', align: 'left' },
    { elev: 1300, text: '1,300', align: 'center' },
    { elev: 2600, text: '2,600', align: 'center' },
    { elev: 3900, text: '3,900', align: 'center' },
    { elev: 5200, text: '5,200+ m', align: 'right' },
  ];

  ctx.fillStyle = '#334155';
  ctx.font = compact
    ? '600 14px ui-monospace, SFMono-Regular, monospace'
    : '600 17px ui-monospace, SFMono-Regular, monospace';
  ctx.textBaseline = 'top';

  for (const tick of ticks) {
    const tx = barX + (tick.elev / maxE) * barW;
    ctx.textAlign = tick.align;
    ctx.fillText(tick.text, tx, barY + barH + 5);
  }

  ctx.restore();
}
