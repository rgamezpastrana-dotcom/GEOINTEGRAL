import type {
  TerrainLayerDefinition,
  TerrainLayerId,
  TerrainPaletteId,
} from '../../types/terrain';

export interface ColorStop {
  t: number; // 0..1
  r: number;
  g: number;
  b: number;
}

export interface PaletteDefinition {
  id: TerrainPaletteId;
  label: string;
  description: string;
  stops: readonly ColorStop[];
}

export const TERRAIN_PALETTES: Record<TerrainPaletteId, PaletteDefinition> = {
  imhof: {
    id: 'imhof',
    label: 'Hipsométrica Imhof',
    description: 'Rampa hipsométrica de alta saturación para máxima claridad altimétrica',
    stops: [
      { t: 0.0, r: 46, g: 148, b: 92 },
      { t: 0.14, r: 118, g: 192, b: 84 },
      { t: 0.30, r: 224, g: 222, b: 88 },
      { t: 0.48, r: 244, g: 176, b: 64 },
      { t: 0.66, r: 224, g: 112, b: 48 },
      { t: 0.82, r: 176, g: 68, b: 56 },
      { t: 0.93, r: 196, g: 156, b: 168 },
      { t: 1.0, r: 248, g: 250, b: 252 },
    ],
  },
  viridis: {
    id: 'viridis',
    label: 'Viridis (perceptual)',
    description: 'Uniforme perceptual apta para daltonismo e impresión en escala de grises',
    stops: [
      { t: 0.0, r: 68, g: 1, b: 84 },
      { t: 0.25, r: 59, g: 82, b: 139 },
      { t: 0.50, r: 33, g: 145, b: 140 },
      { t: 0.75, r: 94, g: 201, b: 98 },
      { t: 1.0, r: 253, g: 231, b: 37 },
    ],
  },
  magma: {
    id: 'magma',
    label: 'Magma (térmica)',
    description: 'Alto contraste de luminancia para resaltar rugosidad y relieves abruptos',
    stops: [
      { t: 0.0, r: 20, g: 14, b: 54 },
      { t: 0.28, r: 95, g: 24, b: 127 },
      { t: 0.55, r: 182, g: 54, b: 121 },
      { t: 0.80, r: 241, g: 126, b: 78 },
      { t: 1.0, r: 252, g: 244, b: 182 },
    ],
  },
  slope_risk: {
    id: 'slope_risk',
    label: 'Pendiente Geomorf.',
    description: 'Verde (llano) a ocre y carmín (escarpe pronunciado)',
    stops: [
      { t: 0.0, r: 235, g: 245, b: 223 },
      { t: 0.16, r: 191, g: 224, b: 162 },
      { t: 0.35, r: 246, g: 225, b: 132 },
      { t: 0.58, r: 234, g: 152, b: 76 },
      { t: 0.80, r: 204, g: 76, b: 52 },
      { t: 1.0, r: 125, g: 24, b: 38 },
    ],
  },
  spectral: {
    id: 'spectral',
    label: 'Espectral',
    description: 'Gradiente divergente amplio para contrastes de elevación o índices',
    stops: [
      { t: 0.0, r: 50, g: 136, b: 189 },
      { t: 0.25, r: 102, g: 194, b: 165 },
      { t: 0.50, r: 254, g: 224, b: 139 },
      { t: 0.75, r: 244, g: 109, b: 67 },
      { t: 1.0, r: 158, g: 1, b: 66 },
    ],
  },
  diverging_rdbu: {
    id: 'diverging_rdbu',
    label: 'Divergente Azul–Rojo',
    description: 'Centrada en cero: azul (cóncavo / valle), neutro (plano), rojo (convexo / cresta)',
    stops: [
      { t: 0.0, r: 33, g: 102, b: 172 },
      { t: 0.25, r: 116, g: 173, b: 209 },
      { t: 0.50, r: 247, g: 247, b: 245 },
      { t: 0.75, r: 244, g: 145, b: 106 },
      { t: 1.0, r: 178, g: 24, b: 43 },
    ],
  },
  aspect_cyclic: {
    id: 'aspect_cyclic',
    label: 'Cíclica de Orientación',
    description: 'Rampa circular continua 0°–360° (N azul, E ámbar, S rojo-ocre, O verde-teal)',
    stops: [
      { t: 0.0, r: 46, g: 115, b: 184 },   // N (0°)
      { t: 0.125, r: 78, g: 168, b: 198 }, // NE (45°)
      { t: 0.25, r: 234, g: 194, b: 84 },  // E (90°)
      { t: 0.375, r: 232, g: 138, b: 74 }, // SE (135°)
      { t: 0.50, r: 196, g: 76, b: 72 },   // S (180°)
      { t: 0.625, r: 152, g: 94, b: 156 }, // SO (225°)
      { t: 0.75, r: 68, g: 152, b: 122 },  // O (270°)
      { t: 0.875, r: 58, g: 134, b: 156 }, // NO (315°)
      { t: 1.0, r: 46, g: 115, b: 184 },   // N (360°)
    ],
  },
  grayscale: {
    id: 'grayscale',
    label: 'Escala de Grises',
    description: 'Monocromática neutra para sombreado analítico y superposición cartográfica',
    stops: [
      { t: 0.0, r: 32, g: 36, b: 42 },
      { t: 0.5, r: 148, g: 154, b: 162 },
      { t: 1.0, r: 246, g: 248, b: 250 },
    ],
  },
};

export const TERRAIN_LAYER_DEFINITIONS: readonly TerrainLayerDefinition[] = [
  {
    id: 'elevation',
    label: 'Elevación e hipsometría',
    shortLabel: 'Hipsometría',
    unit: 'm',
    defaultPalette: 'imhof',
    defaultDomain: [0, 4500],
    defaultBreaks: [0, 200, 600, 1200, 2000, 3000, 4200],
    algorithm: 'Decodificación directa de altitud del MDE (Terrarium o GeoTIFF) con rampa hipsométrica configurable.',
    formulaText: 'Z = R×256 + G + B/256 − 32768 (Terrarium) | Z = banda 1 (GeoTIFF)',
    reference: 'AWS Open Data Terrain Tiles (SRTM/GMTED/ETOPO1) / GeoTIFF 1.1',
    limitations: 'En AWS Terrain Tiles la resolución espacial varía con el zoom y la latitud; la exactitud vertical típica de SRTM (~6–16 m RMSE) es distinta a la resolución del píxel.',
  },
  {
    id: 'slope_deg',
    label: 'Pendiente en grados',
    shortLabel: 'Pendiente (°)',
    unit: '°',
    defaultPalette: 'slope_risk',
    defaultDomain: [0, 45],
    defaultBreaks: [0, 2, 5, 15, 30, 45],
    algorithm: 'Gradiente superficial 3×3 ponderado de Horn (1981) usando distancias horizontales reales en metros.',
    formulaText: 'θ = arctan(√((∂z/∂x)² + (∂z/∂y)²)) × (180/π)',
    reference: 'Horn, B. K. P. (1981). Hill shading and the reflectance map. Proc. IEEE, 69(1).',
    limitations: 'La pendiente depende fuertemente de la resolución espacial del MDE: celdas más gruesas suavizan escarpes locales.',
  },
  {
    id: 'slope_pct',
    label: 'Pendiente en porcentaje',
    shortLabel: 'Pendiente (%)',
    unit: '%',
    defaultPalette: 'slope_risk',
    defaultDomain: [0, 100],
    defaultBreaks: [0, 3, 8, 15, 30, 60, 100],
    algorithm: 'Relación entre el gradiente vertical y la distancia horizontal real en metros (Horn, 1981).',
    formulaText: 'S% = 100 × √((∂z/∂x)² + (∂z/∂y)²)',
    reference: 'Horn (1981); criterios geomorfológicos FAO / INEGI.',
    limitations: 'En paredes casi verticales (>45°), el porcentaje supera 100% y crece asintóticamente.',
  },
  {
    id: 'aspect',
    label: 'Orientación de laderas',
    shortLabel: 'Orientación',
    unit: '° Az',
    defaultPalette: 'aspect_cyclic',
    defaultDomain: [0, 360],
    defaultBreaks: [0, 45, 90, 135, 180, 225, 270, 315, 360],
    algorithm: 'Dirección azimutal de máxima pendiente descendente en sentido horario desde el Norte geográfico (0°–360°).',
    formulaText: 'Az = (90 − atan2(−∂z/∂y, ∂z/∂x) × 180/π + 360) mod 360',
    reference: 'Burrough & McDonnell (1998). Principles of Geographical Information Systems.',
    limitations: 'Indeterminada en superficies prácticamente planas (pendiente < 0.05°), clasificadas como "Plano".',
  },
  {
    id: 'hillshade',
    label: 'Sombreado del relieve',
    shortLabel: 'Sombreado',
    unit: '0–255',
    defaultPalette: 'grayscale',
    defaultDomain: [0, 255],
    defaultBreaks: [0, 64, 128, 192, 255],
    algorithm: 'Iluminación analítica lambertiana de una fuente direccional (por defecto azimut 315° NO, elevación 45°).',
    formulaText: 'HS = 255 × [cos(Z)·cos(θ) + sin(Z)·sin(θ)·cos(Az_sol − Az_ladera)]',
    reference: 'Horn (1981); Imhof, E. (1982). Cartographic Relief Presentation.',
    limitations: 'El sombreado unidireccional puede ocultar rasgos alineados con el azimut de iluminación.',
  },
  {
    id: 'multidirectional_hillshade',
    label: 'Sombreado multidireccional',
    shortLabel: 'Somb. Multi',
    unit: '0–255',
    defaultPalette: 'grayscale',
    defaultDomain: [0, 255],
    defaultBreaks: [0, 64, 128, 192, 255],
    algorithm: 'Combinación ponderada de iluminación desde 6 azimuts (225°, 270°, 315°, 360°, 45°, 90°) para evitar sombras ciegas.',
    formulaText: 'HS_multi = Σ w_i · HS(Az_i, Alt_i) / Σ w_i',
    reference: 'Mark, R. K. (1992). Multidirectional oblique-weighted shaded-relief image (USGS).',
    limitations: 'Ofrece excelente lectura geomorfológica general, pero atenúa contrastes direccionales finos frente a una fuente puntual.',
  },
  {
    id: 'contours',
    label: 'Curvas de nivel',
    shortLabel: 'Curvas Nivel',
    unit: 'm',
    defaultPalette: 'imhof',
    defaultDomain: [0, 4500],
    defaultBreaks: [0, 500, 1000, 2000, 3000, 4000],
    algorithm: 'Extracción de isolíneas mediante algoritmo Marching Squares con distinción entre curvas maestras y secundarias y rotulado de cota.',
    formulaText: 'Interpolación lineal de cruces de nivel Z = k · Δh sobre cada celda',
    reference: 'Lorensen & Cline (1987) / Cartografía topográfica estándar INEGI.',
    limitations: 'Equidistancias muy pequeñas en MDE de resolución media pueden revelar escalonamiento del modelo digital.',
  },
  {
    id: 'tri',
    label: 'Índice de rugosidad topográfica (TRI)',
    shortLabel: 'Rugosidad TRI',
    unit: 'm',
    defaultPalette: 'magma',
    defaultDomain: [0, 80],
    defaultBreaks: [0, 5, 15, 30, 60, 120],
    algorithm: 'Configurable entre TRI de Riley et al. (1999) —raíz de la suma de diferencias al cuadrado— y Rugosidad RMS —raíz de la media cuadrática sobre los vecinos válidos.',
    formulaText: 'TRI_Riley = √(Σ (z_i − z_0)²)  |  RMS = √((1/N) · Σ (z_i − z_0)²)',
    reference: 'Riley, S. J., DeGloria, S. D. & Elliot, R. (1999). Intermountain J. Sciences, 5(1-4).',
    limitations: 'Es sensible al tamaño de celda; TRI_Riley y RMS difieren por un factor √8 (≈2.828) en ventanas 3×3 completas. Se diferencia entre ventanas completas y bordes parciales.',
  },
  {
    id: 'tpi',
    label: 'Índice de posición topográfica (TPI)',
    shortLabel: 'Posición TPI',
    unit: 'm',
    defaultPalette: 'diverging_rdbu',
    defaultDomain: [-30, 30],
    defaultBreaks: [-25, -8, -2, 2, 8, 25],
    algorithm: 'Diferencia entre la elevación de la celda central y la elevación media de una vecindad multiescala configurable (radio r = 1, 2, 3, 5 o 10 celdas).',
    formulaText: 'TPI(r) = z_0 − (1/N) · Σ_{(dx,dy)∈[-r,r]²\\(0,0)} z(x+dx, y+dy)',
    reference: 'Weiss, A. D. (2001). Topographic Position and Landforms Analysis (ESRI).',
    limitations: 'Radios pequeños (r=1, 3×3) captan micro-geoformas locales; radios mayores (r=3..10) resaltan divisorias, laderas medias y valles amplios.',
  },
  {
    id: 'curvature_general',
    label: 'Curvatura general',
    shortLabel: 'Curv. General',
    unit: '100/m',
    defaultPalette: 'diverging_rdbu',
    defaultDomain: [-4, 4],
    defaultBreaks: [-3, -1, -0.2, 0.2, 1, 3],
    algorithm: 'Segunda derivada superficial total ajustada por superficie bicuadrática 3×3 en distancias reales en metros.',
    formulaText: 'C_gen = −2(D + E) × 100',
    reference: 'Zevenbergen, L. W. & Thorne, C. R. (1987). Earth Surface Processes and Landforms, 12.',
    limitations: 'Las segundas derivadas amplifican el ruido de alta frecuencia presente en MDE satelitales.',
  },
  {
    id: 'curvature_profile',
    label: 'Curvatura de perfil',
    shortLabel: 'Curv. Perfil',
    unit: '100/m',
    defaultPalette: 'diverging_rdbu',
    defaultDomain: [-3, 3],
    defaultBreaks: [-2, -0.6, -0.1, 0.1, 0.6, 2],
    algorithm: 'Curvatura en la dirección de máxima pendiente; controla la aceleración (convexa) o desaceleración (cóncava) del escurrimiento.',
    formulaText: 'C_prof = −2(D·G² + E·H² + F·G·H) / (G² + H²) × 100',
    reference: 'Zevenbergen & Thorne (1987); Moore et al. (1991).',
    limitations: 'Indefinida cuando el gradiente es nulo (G² + H² = 0); sensible a artefactos de cuantización del MDE.',
  },
  {
    id: 'curvature_plan',
    label: 'Curvatura en planta',
    shortLabel: 'Curv. Planta',
    unit: '100/m',
    defaultPalette: 'diverging_rdbu',
    defaultDomain: [-3, 3],
    defaultBreaks: [-2, -0.6, -0.1, 0.1, 0.6, 2],
    algorithm: 'Curvatura perpendicular a la pendiente máxima; controla la convergencia (vaguadas) o divergencia (divisorias) del flujo.',
    formulaText: 'C_plan = 2(D·H² + E·G² − F·G·H) / (G² + H²) × 100',
    reference: 'Zevenbergen & Thorne (1987); Wilson & Gallant (2000).',
    limitations: 'Requiere pendiente distinta de cero y MDE limpios para evitar falsas concavidades en terrazas planas.',
  },
];

export function getTerrainLayerDefinition(id: TerrainLayerId): TerrainLayerDefinition | null {
  if (id === 'none') return null;
  return TERRAIN_LAYER_DEFINITIONS.find((l) => l.id === id) ?? null;
}

export function samplePaletteColor(
  tInput: number,
  paletteId: TerrainPaletteId
): [number, number, number] {
  const palette = TERRAIN_PALETTES[paletteId] ?? TERRAIN_PALETTES.imhof;
  const stops = palette.stops;
  const t = Math.max(0, Math.min(1, tInput));

  if (t <= stops[0].t) return [stops[0].r, stops[0].g, stops[0].b];
  const last = stops[stops.length - 1];
  if (t >= last.t) return [last.r, last.g, last.b];

  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (t >= a.t && t <= b.t) {
      const f = (t - a.t) / Math.max(1e-9, b.t - a.t);
      return [
        Math.round(a.r + (b.r - a.r) * f),
        Math.round(a.g + (b.g - a.g) * f),
        Math.round(a.b + (b.b - a.b) * f),
      ];
    }
  }
  return [last.r, last.g, last.b];
}

/**
 * Clasifica un valor continuo en [0..1] ya sea de manera continua o por intervalos discretos personalizados.
 */
export function classifyValueToColor(
  value: number,
  paletteId: TerrainPaletteId,
  domainMin: number,
  domainMax: number,
  mode: 'continuous' | 'custom_intervals',
  customBreaks: number[]
): [number, number, number] {
  if (mode === 'custom_intervals' && customBreaks.length >= 2) {
    const sorted = customBreaks;
    const classes = sorted.length - 1;
    let classIdx = classes - 1;
    if (value <= sorted[0]) {
      classIdx = 0;
    } else {
      for (let i = 0; i < classes; i++) {
        if (value < sorted[i + 1]) {
          classIdx = i;
          break;
        }
      }
    }
    const t = classes <= 1 ? 0.5 : classIdx / (classes - 1);
    return samplePaletteColor(t, paletteId);
  }

  const span = domainMax - domainMin;
  const t = span > 1e-9 ? (value - domainMin) / span : 0.5;
  return samplePaletteColor(t, paletteId);
}

export function buildPaletteCssGradient(paletteId: TerrainPaletteId): string {
  const palette = TERRAIN_PALETTES[paletteId] ?? TERRAIN_PALETTES.imhof;
  const parts = palette.stops.map(
    (s) => `rgb(${s.r}, ${s.g}, ${s.b}) ${Math.round(s.t * 100)}%`
  );
  return `linear-gradient(to right, ${parts.join(', ')})`;
}
