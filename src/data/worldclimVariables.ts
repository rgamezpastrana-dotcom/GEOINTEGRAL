import type { WorldClimBioCode, WorldClimVariableDefinition } from '../types/worldclim';

export const WORLDCLIM_OFFICIAL_URLS = {
  mexicoGeoTiff: 'https://geodata.ucdavis.edu/climate/worldclim/2_1/tiles/iso/MEX_wc2.1_30s_bio.tif',
  worldclim21Docs: 'https://worldclim.org/data/worldclim21.html',
  bioclimDocs: 'https://www.worldclim.org/data/bioclim.html',
  citation:
    'Fick, S. E., & Hijmans, R. J. (2017). WorldClim 2: new 1-km spatial resolution climate surfaces for global land areas. International Journal of Climatology, 37(12), 4302–4315. https://doi.org/10.1002/joc.5086',
} as const;

export const WORLDCLIM_BIO_CODES: readonly WorldClimBioCode[] = [
  'BIO1',
  'BIO2',
  'BIO3',
  'BIO4',
  'BIO5',
  'BIO6',
  'BIO7',
  'BIO8',
  'BIO9',
  'BIO10',
  'BIO11',
  'BIO12',
  'BIO13',
  'BIO14',
  'BIO15',
  'BIO16',
  'BIO17',
  'BIO18',
  'BIO19',
] as const;

/**
 * Catálogo oficial completo de las 19 variables bioclimáticas WorldClim 2.1 (1970–2000, 30").
 * El orden de bandas (0..18) y los rangos nacionales provienen directamente de la inspección
 * verificada de MEX_wc2.1_30s_bio.tif (Float32, factor de escala 1, NoData = NaN).
 */
export const WORLDCLIM_VARIABLES: readonly WorldClimVariableDefinition[] = [
  // ======================== TEMPERATURA (BIO1 - BIO11) ========================
  {
    code: 'BIO1',
    bandIndex: 0,
    bandNumber: 1,
    gdalBandName: 'wc2.1_30s_bio_1',
    group: 'temperature',
    nameEs: 'Temperatura media anual',
    shortNameEs: 'Temp. media anual',
    nameEn: 'Annual Mean Temperature',
    unit: '°C',
    decimals: 2,
    descriptionEs:
      'Promedio de las temperaturas medias mensuales del periodo 1970–2000; sintetiza el régimen térmico general del sitio.',
    rampKind: 'temperature',
    nationalMin: 2.05,
    nationalMax: 28.75,
  },
  {
    code: 'BIO2',
    bandIndex: 1,
    bandNumber: 2,
    gdalBandName: 'wc2.1_30s_bio_2',
    group: 'temperature',
    nameEs: 'Oscilación térmica diurna media',
    shortNameEs: 'Rango diurno medio',
    nameEn: 'Mean Diurnal Range',
    unit: '°C',
    decimals: 2,
    descriptionEs:
      'Promedio mensual de la diferencia entre la temperatura máxima y la temperatura mínima diaria (media de [Tmáx − Tmín]).',
    rampKind: 'thermal_range',
    nationalMin: 3.74,
    nationalMax: 21.36,
  },
  {
    code: 'BIO3',
    bandIndex: 2,
    bandNumber: 3,
    gdalBandName: 'wc2.1_30s_bio_3',
    group: 'temperature',
    nameEs: 'Isotermalidad',
    shortNameEs: 'Isotermalidad',
    nameEn: 'Isothermality (BIO2/BIO7 × 100)',
    unit: '%',
    decimals: 2,
    descriptionEs:
      'Relación porcentual entre la oscilación diurna media (BIO2) y la oscilación térmica anual (BIO7). Valores altos indican menor contraste estacional relativo.',
    rampKind: 'thermal_range',
    nationalMin: 25.9,
    nationalMax: 88.15,
  },
  {
    code: 'BIO4',
    bandIndex: 3,
    bandNumber: 4,
    gdalBandName: 'wc2.1_30s_bio_4',
    group: 'temperature',
    nameEs: 'Estacionalidad de la temperatura',
    shortNameEs: 'Estacionalidad térmica',
    nameEn: 'Temperature Seasonality (SD × 100)',
    unit: '°C × 100 (DE)',
    decimals: 2,
    descriptionEs:
      'Desviación estándar de las 12 temperaturas medias mensuales multiplicada por 100. Mide la variabilidad térmica intraanual.',
    rampKind: 'thermal_range',
    nationalMin: 33.65,
    nationalMax: 853.5,
  },
  {
    code: 'BIO5',
    bandIndex: 4,
    bandNumber: 5,
    gdalBandName: 'wc2.1_30s_bio_5',
    group: 'temperature',
    nameEs: 'Temperatura máxima del mes más cálido',
    shortNameEs: 'Tmáx mes más cálido',
    nameEn: 'Max Temperature of Warmest Month',
    unit: '°C',
    decimals: 2,
    descriptionEs:
      'Temperatura máxima mensual más alta registrada en el ciclo anual normal (1970–2000); refleja el estrés térmico cálido extremo.',
    rampKind: 'temperature',
    nationalMin: 9.4,
    nationalMax: 43.9,
  },
  {
    code: 'BIO6',
    bandIndex: 5,
    bandNumber: 6,
    gdalBandName: 'wc2.1_30s_bio_6',
    group: 'temperature',
    nameEs: 'Temperatura mínima del mes más frío',
    shortNameEs: 'Tmín mes más frío',
    nameEn: 'Min Temperature of Coldest Month',
    unit: '°C',
    decimals: 2,
    descriptionEs:
      'Temperatura mínima mensual más baja del ciclo anual normal; indicador clave del límite térmico por frío y heladas.',
    rampKind: 'temperature',
    nationalMin: -8.4,
    nationalMax: 23.5,
  },
  {
    code: 'BIO7',
    bandIndex: 6,
    bandNumber: 7,
    gdalBandName: 'wc2.1_30s_bio_7',
    group: 'temperature',
    nameEs: 'Oscilación térmica anual',
    shortNameEs: 'Rango térmico anual',
    nameEn: 'Temperature Annual Range (BIO5 − BIO6)',
    unit: '°C',
    decimals: 2,
    descriptionEs:
      'Diferencia entre la temperatura máxima del mes más cálido (BIO5) y la mínima del mes más frío (BIO6); expresa la amplitud térmica extrema anual.',
    rampKind: 'thermal_range',
    nationalMin: 8.1,
    nationalMax: 40.9,
  },
  {
    code: 'BIO8',
    bandIndex: 7,
    bandNumber: 8,
    gdalBandName: 'wc2.1_30s_bio_8',
    group: 'temperature',
    nameEs: 'Temperatura media del trimestre más húmedo',
    shortNameEs: 'T. media trim. más húmedo',
    nameEn: 'Mean Temperature of Wettest Quarter',
    unit: '°C',
    decimals: 2,
    descriptionEs:
      'Temperatura media durante los 3 meses consecutivos con mayor precipitación acumulada; caracteriza las condiciones térmicas de la estación lluviosa.',
    rampKind: 'temperature',
    nationalMin: 1.98,
    nationalMax: 33.62,
  },
  {
    code: 'BIO9',
    bandIndex: 8,
    bandNumber: 9,
    gdalBandName: 'wc2.1_30s_bio_9',
    group: 'temperature',
    nameEs: 'Temperatura media del trimestre más seco',
    shortNameEs: 'T. media trim. más seco',
    nameEn: 'Mean Temperature of Driest Quarter',
    unit: '°C',
    decimals: 2,
    descriptionEs:
      'Temperatura media durante los 3 meses consecutivos más secos; relevante para evaluar estrés hídrico combinado con calor o frío.',
    rampKind: 'temperature',
    nationalMin: 1.42,
    nationalMax: 29.93,
  },
  {
    code: 'BIO10',
    bandIndex: 9,
    bandNumber: 10,
    gdalBandName: 'wc2.1_30s_bio_10',
    group: 'temperature',
    nameEs: 'Temperatura media del trimestre más cálido',
    shortNameEs: 'T. media trim. más cálido',
    nameEn: 'Mean Temperature of Warmest Quarter',
    unit: '°C',
    decimals: 2,
    descriptionEs:
      'Temperatura media durante los 3 meses consecutivos más cálidos del año.',
    rampKind: 'temperature',
    nationalMin: 2.77,
    nationalMax: 34.17,
  },
  {
    code: 'BIO11',
    bandIndex: 10,
    bandNumber: 11,
    gdalBandName: 'wc2.1_30s_bio_11',
    group: 'temperature',
    nameEs: 'Temperatura media del trimestre más frío',
    shortNameEs: 'T. media trim. más frío',
    nameEn: 'Mean Temperature of Coldest Quarter',
    unit: '°C',
    decimals: 2,
    descriptionEs:
      'Temperatura media durante los 3 meses consecutivos más fríos del año.',
    rampKind: 'temperature',
    nationalMin: -0.57,
    nationalMax: 27.85,
  },

  // ======================== PRECIPITACIÓN (BIO12 - BIO19) ========================
  {
    code: 'BIO12',
    bandIndex: 11,
    bandNumber: 12,
    gdalBandName: 'wc2.1_30s_bio_12',
    group: 'precipitation',
    nameEs: 'Precipitación anual',
    shortNameEs: 'Precipitación anual',
    nameEn: 'Annual Precipitation',
    unit: 'mm',
    decimals: 1,
    descriptionEs:
      'Suma acumulada de la precipitación mensual normal de los 12 meses del año (1970–2000).',
    rampKind: 'precipitation',
    nationalMin: 44,
    nationalMax: 5355,
  },
  {
    code: 'BIO13',
    bandIndex: 12,
    bandNumber: 13,
    gdalBandName: 'wc2.1_30s_bio_13',
    group: 'precipitation',
    nameEs: 'Precipitación del mes más húmedo',
    shortNameEs: 'P. mes más húmedo',
    nameEn: 'Precipitation of Wettest Month',
    unit: 'mm',
    decimals: 1,
    descriptionEs:
      'Precipitación total del mes más lluvioso del ciclo anual normal.',
    rampKind: 'precipitation',
    nationalMin: 9,
    nationalMax: 967,
  },
  {
    code: 'BIO14',
    bandIndex: 13,
    bandNumber: 14,
    gdalBandName: 'wc2.1_30s_bio_14',
    group: 'precipitation',
    nameEs: 'Precipitación del mes más seco',
    shortNameEs: 'P. mes más seco',
    nameEn: 'Precipitation of Driest Month',
    unit: 'mm',
    decimals: 1,
    descriptionEs:
      'Precipitación total del mes más seco del año; valores de 0 mm representan ausencia real de lluvia mensual.',
    rampKind: 'precipitation',
    nationalMin: 0,
    nationalMax: 172,
  },
  {
    code: 'BIO15',
    bandIndex: 14,
    bandNumber: 15,
    gdalBandName: 'wc2.1_30s_bio_15',
    group: 'precipitation',
    nameEs: 'Estacionalidad de la precipitación',
    shortNameEs: 'Estacionalidad lluvia',
    nameEn: 'Precipitation Seasonality (CV)',
    unit: '% (CV)',
    decimals: 2,
    descriptionEs:
      'Coeficiente de variación (%) de la precipitación mensual (desviación estándar / media × 100, con ajuste +1 en denominador según WorldClim).',
    rampKind: 'precip_seasonality',
    nationalMin: 8.61,
    nationalMax: 142.29,
  },
  {
    code: 'BIO16',
    bandIndex: 15,
    bandNumber: 16,
    gdalBandName: 'wc2.1_30s_bio_16',
    group: 'precipitation',
    nameEs: 'Precipitación del trimestre más húmedo',
    shortNameEs: 'P. trim. más húmedo',
    nameEn: 'Precipitation of Wettest Quarter',
    unit: 'mm',
    decimals: 1,
    descriptionEs:
      'Precipitación acumulada durante los 3 meses consecutivos más lluviosos del año.',
    rampKind: 'precipitation',
    nationalMin: 20,
    nationalMax: 2561,
  },
  {
    code: 'BIO17',
    bandIndex: 16,
    bandNumber: 17,
    gdalBandName: 'wc2.1_30s_bio_17',
    group: 'precipitation',
    nameEs: 'Precipitación del trimestre más seco',
    shortNameEs: 'P. trim. más seco',
    nameEn: 'Precipitation of Driest Quarter',
    unit: 'mm',
    decimals: 1,
    descriptionEs:
      'Precipitación acumulada durante los 3 meses consecutivos más secos del año; refleja la severidad del estiaje.',
    rampKind: 'precipitation',
    nationalMin: 0,
    nationalMax: 577,
  },
  {
    code: 'BIO18',
    bandIndex: 17,
    bandNumber: 18,
    gdalBandName: 'wc2.1_30s_bio_18',
    group: 'precipitation',
    nameEs: 'Precipitación del trimestre más cálido',
    shortNameEs: 'P. trim. más cálido',
    nameEn: 'Precipitation of Warmest Quarter',
    unit: 'mm',
    decimals: 1,
    descriptionEs:
      'Precipitación acumulada durante los 3 meses consecutivos más cálidos del año; determina la disponibilidad hídrica estival.',
    rampKind: 'precipitation',
    nationalMin: 3,
    nationalMax: 1557,
  },
  {
    code: 'BIO19',
    bandIndex: 18,
    bandNumber: 19,
    gdalBandName: 'wc2.1_30s_bio_19',
    group: 'precipitation',
    nameEs: 'Precipitación del trimestre más frío',
    shortNameEs: 'P. trim. más frío',
    nameEn: 'Precipitation of Coldest Quarter',
    unit: 'mm',
    decimals: 1,
    descriptionEs:
      'Precipitación acumulada durante los 3 meses consecutivos más fríos del año; indica aporte pluvial invernal.',
    rampKind: 'precipitation',
    nationalMin: 0,
    nationalMax: 976,
  },
] as const;

export const WORLDCLIM_VARIABLE_MAP: Record<WorldClimBioCode, WorldClimVariableDefinition> =
  WORLDCLIM_VARIABLES.reduce(
    (acc, item) => {
      acc[item.code] = item;
      return acc;
    },
    {} as Record<WorldClimBioCode, WorldClimVariableDefinition>
  );

export const WORLDCLIM_TEMP_VARIABLES = WORLDCLIM_VARIABLES.filter(
  (v) => v.group === 'temperature'
);

export const WORLDCLIM_PRECIP_VARIABLES = WORLDCLIM_VARIABLES.filter(
  (v) => v.group === 'precipitation'
);

export function formatWorldClimValue(
  code: WorldClimBioCode,
  value: number | null | undefined
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const def = WORLDCLIM_VARIABLE_MAP[code];
  // Evitar "-0.00" por precisión de punto flotante
  const normalized = Math.abs(value) < 1e-9 ? 0 : value;
  return normalized.toFixed(def.decimals);
}
