import type { WorldClimBioCode, WorldClimRampKind } from '../../types/worldclim';
import { WORLDCLIM_VARIABLE_MAP } from '../../data/worldclimVariables';

type RgbStop = [number, number, number, number]; // [t (0..1), R, G, B]

const RAMPS: Record<WorldClimRampKind, readonly RgbStop[]> = {
  // Temperatura (°C): azul frío → cian → crema cálida → naranja → carmesí
  temperature: [
    [0.0, 29, 78, 168],
    [0.2, 56, 152, 212],
    [0.42, 166, 217, 174],
    [0.62, 253, 216, 118],
    [0.82, 238, 118, 52],
    [1.0, 153, 18, 34],
  ],
  // Amplitud / Estacionalidad térmica (BIO2, BIO3, BIO4, BIO7): índigo → teal → ámbar → magenta oscuro
  thermal_range: [
    [0.0, 44, 53, 130],
    [0.25, 42, 132, 168],
    [0.5, 134, 196, 128],
    [0.75, 245, 174, 58],
    [1.0, 178, 34, 92],
  ],
  // Precipitación (mm): arena árida → verde agua → azul medio → azul marino profundo
  precipitation: [
    [0.0, 245, 232, 189],
    [0.18, 198, 224, 168],
    [0.38, 118, 200, 188],
    [0.6, 48, 146, 196],
    [0.82, 24, 86, 166],
    [1.0, 12, 36, 108],
  ],
  // Estacionalidad de la precipitación (BIO15, CV %): verde húmedo uniforme → dorado → terracota → café oscuro
  precip_seasonality: [
    [0.0, 28, 118, 112],
    [0.3, 126, 192, 132],
    [0.58, 244, 206, 92],
    [0.82, 222, 116, 46],
    [1.0, 122, 38, 20],
  ],
};

export function getWorldClimRampStops(rampKind: WorldClimRampKind): readonly RgbStop[] {
  return RAMPS[rampKind];
}

export function sampleWorldClimColor(
  rampKind: WorldClimRampKind,
  tRaw: number
): [number, number, number] {
  const stops = RAMPS[rampKind];
  const t = Math.max(0, Math.min(1, tRaw));
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (t >= a[0] && t <= b[0]) {
      const span = b[0] - a[0] || 1;
      const f = (t - a[0]) / span;
      return [
        Math.round(a[1] + (b[1] - a[1]) * f),
        Math.round(a[2] + (b[2] - a[2]) * f),
        Math.round(a[3] + (b[3] - a[3]) * f),
      ];
    }
  }
  const last = stops[stops.length - 1];
  return [last[1], last[2], last[3]];
}

export function buildWorldClimCssGradient(code: WorldClimBioCode): string {
  const def = WORLDCLIM_VARIABLE_MAP[code];
  const stops = RAMPS[def.rampKind];
  const cssStops = stops
    .map(([t, r, g, b]) => `rgb(${r}, ${g}, ${b}) ${Math.round(t * 100)}%`)
    .join(', ');
  return `linear-gradient(to right, ${cssStops})`;
}

/**
 * Renderiza una matriz Float32 nativa (resolución original 30", sin suavizado artificial)
 * a una imagen PNG DataURL para superposición en Leaflet y exportación cartográfica.
 */
export function renderWorldClimRasterToDataUrl(params: {
  code: WorldClimBioCode;
  data: Float32Array;
  width: number;
  height: number;
  minValue: number;
  maxValue: number;
}): string {
  const { code, data, width, height, minValue, maxValue } = params;
  const def = WORLDCLIM_VARIABLE_MAP[code];

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('No fue posible inicializar el contexto Canvas 2D para el ráster WorldClim.');
  }

  const imageData = ctx.createImageData(width, height);
  const rgba = imageData.data;
  const span = maxValue - minValue;
  const useLogPrecip =
    def.rampKind === 'precipitation' && maxValue > 0 && maxValue / Math.max(1, minValue) > 12;
  const logMin = useLogPrecip ? Math.log1p(Math.max(0, minValue)) : 0;
  const logSpan = useLogPrecip ? Math.max(1e-6, Math.log1p(Math.max(0, maxValue)) - logMin) : 1;

  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    const p = i * 4;
    if (!Number.isFinite(v)) {
      rgba[p] = 0;
      rgba[p + 1] = 0;
      rgba[p + 2] = 0;
      rgba[p + 3] = 0;
      continue;
    }

    let t: number;
    if (useLogPrecip) {
      t = (Math.log1p(Math.max(0, v)) - logMin) / logSpan;
    } else {
      t = span > 1e-9 ? (v - minValue) / span : 0.5;
    }

    const [r, g, b] = sampleWorldClimColor(def.rampKind, t);
    rgba[p] = r;
    rgba[p + 1] = g;
    rgba[p + 2] = b;
    rgba[p + 3] = 255;
  }

  ctx.putImageData(imageData, 0, 0);
  return canvas.toDataURL('image/png');
}
