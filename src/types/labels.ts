export type LabelsThemeMode = 'dark-on-light' | 'light-on-dark';

export type LabelsCategoryKey = 'places' | 'roads' | 'water' | 'peaks';

export interface LabelsCategoryFlags {
  /** Países, estados/provincias, ciudades, municipios, localidades rurales y barrios */
  places: boolean;
  /** Carreteras principales, vías de acceso y escudos viales */
  roads: boolean;
  /** Ríos, lagos, embalses y cuerpos de agua */
  water: boolean;
  /** Montañas, cerros, volcanes y accidentes geográficos */
  peaks: boolean;
}

export interface GeographicLabelsConfig {
  enabled: boolean;
  categories: LabelsCategoryFlags;
  /** Factor multiplicador de tamaño de texto (0.75 a 1.50; predeterminado 1.0) */
  textScale: number;
  /** Opacidad global de las etiquetas (0.20 a 1.0; predeterminado 1.0) */
  opacity: number;
  /** Grosor del halo de contraste en píxeles (0 a 4; predeterminado 2) */
  haloWidth: number;
  /** Esquema cromático de contraste */
  theme: LabelsThemeMode;
}

export interface LabelsThemeColors {
  textColor: string;
  haloColor: string;
  haloBlur: number;
}

export const LABELS_THEME_PALETTES: Record<LabelsThemeMode, LabelsThemeColors> = {
  'dark-on-light': {
    textColor: '#263238',
    haloColor: '#FFFFFF',
    haloBlur: 0.5,
  },
  'light-on-dark': {
    textColor: '#FFFFFF',
    haloColor: '#0F172A',
    haloBlur: 0.5,
  },
};

export const LABELS_CATEGORY_META: ReadonlyArray<{
  key: LabelsCategoryKey;
  label: string;
  description: string;
}> = [
  {
    key: 'places',
    label: 'Localidades y divisiones administrativas',
    description: 'Países, estados, ciudades, municipios, comunidades y barrios',
  },
  {
    key: 'roads',
    label: 'Carreteras y vías',
    description: 'Autopistas, carreteras principales y escudos viales',
  },
  {
    key: 'water',
    label: 'Ríos y cuerpos de agua',
    description: 'Ríos, arroyos, lagos, presas, mares y océanos',
  },
  {
    key: 'peaks',
    label: 'Montañas y accidentes geográficos',
    description: 'Volcanes, cimas, cerros y elevaciones con altitud',
  },
];

export const DEFAULT_GEOGRAPHIC_LABELS_CONFIG: GeographicLabelsConfig = {
  enabled: false,
  categories: {
    places: true,
    roads: true,
    water: true,
    peaks: true,
  },
  textScale: 1.0,
  opacity: 1.0,
  haloWidth: 2,
  theme: 'dark-on-light',
};

export function createDefaultGeographicLabelsConfig(
  enabled = false
): GeographicLabelsConfig {
  return {
    enabled,
    categories: { ...DEFAULT_GEOGRAPHIC_LABELS_CONFIG.categories },
    textScale: DEFAULT_GEOGRAPHIC_LABELS_CONFIG.textScale,
    opacity: DEFAULT_GEOGRAPHIC_LABELS_CONFIG.opacity,
    haloWidth: DEFAULT_GEOGRAPHIC_LABELS_CONFIG.haloWidth,
    theme: DEFAULT_GEOGRAPHIC_LABELS_CONFIG.theme,
  };
}

export function clampLabelsConfig(config: GeographicLabelsConfig): GeographicLabelsConfig {
  return {
    enabled: Boolean(config.enabled),
    categories: {
      places: Boolean(config.categories.places),
      roads: Boolean(config.categories.roads),
      water: Boolean(config.categories.water),
      peaks: Boolean(config.categories.peaks),
    },
    textScale: Math.min(1.5, Math.max(0.75, Number.isFinite(config.textScale) ? config.textScale : 1)),
    opacity: Math.min(1, Math.max(0.2, Number.isFinite(config.opacity) ? config.opacity : 1)),
    haloWidth: Math.min(4, Math.max(0, Number.isFinite(config.haloWidth) ? config.haloWidth : 2)),
    theme: config.theme === 'light-on-dark' ? 'light-on-dark' : 'dark-on-light',
  };
}
