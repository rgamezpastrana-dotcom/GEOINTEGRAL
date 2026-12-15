import {
  ClimateCategoricalMatch,
  ClimateData,
  ClimateQuantitativeComparison,
  ClimateSourceMetadata,
  DoubleVerificationData,
  ElevationData,
  MonthlyClimate,
  NearbyLocality,
  StationVerification,
} from '../types';
import { calculateBearing, calculateDistanceKm, getCompassDirection, getQuadrantBearing } from './geo';
import { classifyEnriquetaGarcia } from './enriquetaGarcia';
import {
  classifyKoppenGeiger,
  computeAllEt0Methods,
  computeOmbrothermicAnalysis,
} from './bioclimate/bioclimateAnalysis';
import {
  INTERNAL_STATION_CATALOG_NOTICE,
  MEXICAN_CLIMATE_STATIONS,
  MexicanClimateStation,
} from '../data/mexicoStations';

/**
 * Obtiene la elevación en metros sobre el nivel del mar (m.s.n.m.)
 * mediante el modelo digital de elevación abierto Open-Meteo (SRTM / Copernicus).
 */
export async function getElevation(lat: number, lng: number): Promise<ElevationData> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(
      `https://api.open-meteo.com/v1/elevation?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}`,
      { signal: controller.signal }
    );
    clearTimeout(timeout);
    if (!res.ok) throw new Error('Fallo en API de elevación');
    const data = await res.json();
    if (data.elevation && data.elevation.length > 0 && Number.isFinite(data.elevation[0])) {
      return {
        elevationMeters: Math.round(data.elevation[0] * 10) / 10,
        resolutionMeters: 90,
        source: 'open-meteo',
        status: 'success',
      };
    }
  } catch (err) {
    clearTimeout(timeout);
    console.error('Error al obtener elevación:', err);
  }

  return {
    elevationMeters: null,
    resolutionMeters: null,
    source: 'estimated',
    status: 'error',
  };
}

const MONTH_NAMES = [
  'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
  'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic',
];

// Días promedio por mes en el periodo normal OMM 1991-2020 (incluye 8 años bisiestos -> 28.267 días en febrero)
const DAYS_IN_MONTH = [31, 28.267, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const TOTAL_YEAR_DAYS = DAYS_IN_MONTH.reduce((acc, d) => acc + d, 0);

interface RawClimateNormalResult {
  monthly: MonthlyClimate[];
  annualMean: number;
  annualMax: number;
  annualMin: number;
  annualPrecip: number;
  annualEt0FaoMm: number | null;
  avgHumidity: number | null;
  sourceMetadata: ClimateSourceMetadata;
}

const CLIMATE_CACHE_PREFIX = 'v4_wmo9120_bioclimate_';
const OPEN_METEO_CLIMATE_MODEL = 'era5_seamless';
const memoryClimateCache = new Map<string, RawClimateNormalResult>();
let openMeteoCooldownUntil = 0;

function daysInCalendarMonth(year: number, monthIdx: number): number {
  return new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
}

/**
 * Calcula los acumulados mensuales de cada año para `et0_fao_evapotranspiration` diaria
 * y posteriormente obtiene las normales mensuales multianuales (sin inventar valores faltantes).
 */
export function aggregateMonthlyEt0FromDailySeries(
  times: string[],
  et0Daily: Array<number | null | undefined>,
  minValidYearsPerMonth = 25
): {
  monthlyNormalsMm: Array<number | null>;
  validYearsPerMonth: number[];
  annualNormalMm: number | null;
} {
  // Mapa por mes calendario (0..11) -> mapa año -> { sum, count, expectedDays }
  const perMonthYear: Array<Map<number, { sum: number; count: number; expectedDays: number }>> =
    Array.from({ length: 12 }, () => new Map());

  const len = Math.min(times.length, et0Daily.length);
  for (let i = 0; i < len; i++) {
    const dateStr = times[i];
    if (!dateStr || dateStr.length < 7) continue;
    const year = parseInt(dateStr.slice(0, 4), 10);
    const monthIdx = parseInt(dateStr.slice(5, 7), 10) - 1;
    if (!Number.isFinite(year) || monthIdx < 0 || monthIdx > 11) continue;

    const val = et0Daily[i];
    if (typeof val !== 'number' || !Number.isFinite(val) || val < 0 || val > 40) continue;

    const monthMap = perMonthYear[monthIdx];
    let bucket = monthMap.get(year);
    if (!bucket) {
      bucket = { sum: 0, count: 0, expectedDays: daysInCalendarMonth(year, monthIdx) };
      monthMap.set(year, bucket);
    }
    bucket.sum += val;
    bucket.count += 1;
  }

  const monthlyNormalsMm: Array<number | null> = [];
  const validYearsPerMonth: number[] = [];

  for (let m = 0; m < 12; m++) {
    const annualSumsForMonth: number[] = [];
    for (const [, bucket] of perMonthYear[m]) {
      // Exigir que el mes esté prácticamente completo (máximo 2 días faltantes)
      if (bucket.count >= bucket.expectedDays - 2) {
        const monthlyTotal =
          bucket.count === bucket.expectedDays
            ? bucket.sum
            : (bucket.sum / bucket.count) * bucket.expectedDays;
        annualSumsForMonth.push(monthlyTotal);
      }
    }

    validYearsPerMonth.push(annualSumsForMonth.length);
    if (annualSumsForMonth.length >= minValidYearsPerMonth) {
      const meanMonthlyTotal =
        annualSumsForMonth.reduce((acc, v) => acc + v, 0) / annualSumsForMonth.length;
      monthlyNormalsMm.push(round1(meanMonthlyTotal));
    } else {
      monthlyNormalsMm.push(null);
    }
  }

  const allValid = monthlyNormalsMm.every((v): v is number => v !== null);
  const annualNormalMm = allValid
    ? round1((monthlyNormalsMm as number[]).reduce((acc, v) => acc + v, 0))
    : null;

  return {
    monthlyNormalsMm,
    validYearsPerMonth,
    annualNormalMm,
  };
}

function getCacheKey(lat: number, lng: number): string {
  // Celdas de ~0.02° (~2.2 km) para evitar consultas duplicadas conservando resolución local
  return `${CLIMATE_CACHE_PREFIX}${lat.toFixed(2)}_${lng.toFixed(2)}`;
}

function readCachedNormal(lat: number, lng: number): RawClimateNormalResult | null {
  const key = getCacheKey(lat, lng);
  const mem = memoryClimateCache.get(key);
  if (mem) return mem;
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RawClimateNormalResult;
    if (validateClimateNormals(parsed)) {
      memoryClimateCache.set(key, parsed);
      return parsed;
    }
  } catch {
    // Ignorar errores de almacenamiento en navegadores restringidos
  }
  return null;
}

function writeCachedNormal(lat: number, lng: number, value: RawClimateNormalResult): void {
  const key = getCacheKey(lat, lng);
  memoryClimateCache.set(key, value);
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignorar si la cuota de sessionStorage se llena
  }
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * Valida la integridad física y matemática de las 12 normales mensuales antes de emitir resultados.
 */
function validateClimateNormals(result: RawClimateNormalResult | null): result is RawClimateNormalResult {
  if (!result || !Array.isArray(result.monthly) || result.monthly.length !== 12) return false;

  for (const m of result.monthly) {
    if (
      !Number.isFinite(m.tempAvg) ||
      !Number.isFinite(m.tempMax) ||
      !Number.isFinite(m.tempMin) ||
      !Number.isFinite(m.precipitationMm)
    ) {
      return false;
    }
    if (m.tempMin < -90 || m.tempMax > 65 || m.tempMin > m.tempAvg + 0.2 || m.tempAvg > m.tempMax + 0.2) {
      return false;
    }
    if (m.precipitationMm < 0 || m.precipitationMm > 4000) {
      return false;
    }
  }

  if (
    !Number.isFinite(result.annualMean) ||
    !Number.isFinite(result.annualMax) ||
    !Number.isFinite(result.annualMin) ||
    !Number.isFinite(result.annualPrecip) ||
    result.annualPrecip < 0
  ) {
    return false;
  }

  if (result.avgHumidity !== null && (!Number.isFinite(result.avgHumidity) || result.avgHumidity < 0 || result.avgHumidity > 100)) {
    return false;
  }

  return true;
}

/**
 * FUENTE PRIMARIA: Normales Climatológicas Oficiales OMM 1991–2020 (30 años)
 * obtenidas del reanálisis ECMWF ERA5-Land / ERA5-Seamless vía Open-Meteo Historical Archive.
 * - Resolución nativa ~9 km (0.1°) con ajuste altimétrico DEM Copernicus (90 m)
 * - Promedios reales de temperatura máxima diaria, media diaria, mínima diaria, precipitación y humedad relativa
 */
async function fetchOpenMeteoWmoNormal(
  lat: number,
  lng: number
): Promise<RawClimateNormalResult | null> {
  if (Date.now() < openMeteoCooldownUntil) {
    return null;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 14000);

  try {
    const url =
      `https://archive-api.open-meteo.com/v1/archive` +
      `?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}` +
      `&start_date=1991-01-01&end_date=2020-12-31` +
      `&models=${OPEN_METEO_CLIMATE_MODEL}` +
      `&daily=temperature_2m_mean,temperature_2m_max,temperature_2m_min,precipitation_sum,relative_humidity_2m_mean,et0_fao_evapotranspiration` +
      `&timezone=auto`;

    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);

    if (res.status === 429) {
      // Pausar reintentos a Open-Meteo durante 65 s si se alcanza el límite por minuto
      openMeteoCooldownUntil = Date.now() + 65_000;
      console.warn('Open-Meteo Archive alcanzó el límite por minuto (HTTP 429); cambiando a respaldo NASA POWER 1991-2020.');
      return null;
    }

    if (!res.ok) throw new Error(`Open-Meteo Archive HTTP ${res.status}`);
    const data = await res.json();

    if (data.error || !data.daily || !Array.isArray(data.daily.time)) {
      throw new Error(data.reason || 'Estructura inválida en Open-Meteo Archive');
    }

    const times: string[] = data.daily.time;
    const means: Array<number | null> = data.daily.temperature_2m_mean ?? [];
    const maxs: Array<number | null> = data.daily.temperature_2m_max ?? [];
    const mins: Array<number | null> = data.daily.temperature_2m_min ?? [];
    const precips: Array<number | null> = data.daily.precipitation_sum ?? [];
    const humidities: Array<number | null> = data.daily.relative_humidity_2m_mean ?? [];
    const et0Daily: Array<number | null> = data.daily.et0_fao_evapotranspiration ?? [];
    const et0Agg = aggregateMonthlyEt0FromDailySeries(times, et0Daily, 25);

    const acc = Array.from({ length: 12 }, () => ({
      tCount: 0,
      meanSum: 0,
      maxSum: 0,
      minSum: 0,
      pCount: 0,
      precipSum: 0,
      rhCount: 0,
      rhSum: 0,
      validYearsTemp: new Set<string>(),
      validYearsPrecip: new Set<string>(),
      validYearsHumidity: new Set<string>(),
    }));

    for (let i = 0; i < times.length; i++) {
      const dateStr = times[i];
      if (!dateStr || dateStr.length < 7) continue;
      const yearStr = dateStr.slice(0, 4);
      const monthIdx = parseInt(dateStr.slice(5, 7), 10) - 1;
      if (monthIdx < 0 || monthIdx > 11) continue;

      const tAvg = means[i];
      const tMax = maxs[i];
      const tMin = mins[i];
      const pVal = precips[i];
      const rhVal = humidities[i];

      if (
        typeof tAvg === 'number' && Number.isFinite(tAvg) &&
        typeof tMax === 'number' && Number.isFinite(tMax) &&
        typeof tMin === 'number' && Number.isFinite(tMin)
      ) {
        acc[monthIdx].meanSum += tAvg;
        acc[monthIdx].maxSum += tMax;
        acc[monthIdx].minSum += tMin;
        acc[monthIdx].tCount += 1;
        acc[monthIdx].validYearsTemp.add(yearStr);
      }

      if (typeof pVal === 'number' && Number.isFinite(pVal) && pVal >= 0) {
        acc[monthIdx].precipSum += pVal;
        acc[monthIdx].pCount += 1;
        acc[monthIdx].validYearsPrecip.add(yearStr);
      }

      if (typeof rhVal === 'number' && Number.isFinite(rhVal) && rhVal >= 0 && rhVal <= 100) {
        acc[monthIdx].rhSum += rhVal;
        acc[monthIdx].rhCount += 1;
        acc[monthIdx].validYearsHumidity.add(yearStr);
      }
    }

    // Exigir cobertura mínima de 25 años válidos por mes en temperatura y precipitación
    for (let m = 0; m < 12; m++) {
      if (
        acc[m].tCount < 600 ||
        acc[m].pCount < 600 ||
        acc[m].validYearsTemp.size < 25 ||
        acc[m].validYearsPrecip.size < 25
      ) {
        throw new Error(
          `Cobertura insuficiente en mes ${m + 1} (T=${acc[m].validYearsTemp.size} años, P=${acc[m].validYearsPrecip.size} años)`
        );
      }
    }

    let weightedMeanSum = 0;
    let weightedMaxSum = 0;
    let weightedMinSum = 0;
    let weightedRhSum = 0;
    let weightedRhDays = 0;
    let unroundedAnnualPrecip = 0;

    const monthly: MonthlyClimate[] = acc.map((m, idx) => {
      const days = DAYS_IN_MONTH[idx];
      const rawAvg = m.meanSum / m.tCount;
      const rawMax = Math.max(rawAvg, m.maxSum / m.tCount);
      const rawMin = Math.min(rawAvg, m.minSum / m.tCount);
      // Escala exacta por tasa diaria media válida × días promedio del mes
      const rawPrecip = Math.max(0, (m.precipSum / m.pCount) * days);

      weightedMeanSum += rawAvg * days;
      weightedMaxSum += rawMax * days;
      weightedMinSum += rawMin * days;
      unroundedAnnualPrecip += rawPrecip;

      if (m.rhCount >= 300) {
        weightedRhSum += (m.rhSum / m.rhCount) * days;
        weightedRhDays += days;
      }

      return {
        month: MONTH_NAMES[idx],
        tempAvg: round1(rawAvg),
        tempMax: round1(rawMax),
        tempMin: round1(rawMin),
        precipitationMm: round1(rawPrecip),
        validYearsTemp: m.validYearsTemp.size,
        validYearsPrecip: m.validYearsPrecip.size,
        validYearsHumidity: m.validYearsHumidity.size,
        et0FaoMm: et0Agg.monthlyNormalsMm[idx],
        validYearsEt0: et0Agg.validYearsPerMonth[idx],
        isTempRangeEstimated: false,
      };
    });

    const avgHumidity = weightedRhDays > 0 ? Math.round(weightedRhSum / weightedRhDays) : null;
    const gridElevationMeters =
      typeof data.elevation === 'number' && Number.isFinite(data.elevation)
        ? Math.round(data.elevation)
        : null;

    const tempYearsArr = acc.map((m) => m.validYearsTemp.size);
    const precipYearsArr = acc.map((m) => m.validYearsPrecip.size);
    const humYearsArr = acc.map((m) => m.validYearsHumidity.size);
    const et0YearsArr = et0Agg.validYearsPerMonth;
    const et0FaoAvailable = et0Agg.annualNormalMm !== null;
    const minYears = Math.min(...tempYearsArr, ...precipYearsArr);

    const result: RawClimateNormalResult = {
      monthly,
      annualMean: round1(weightedMeanSum / TOTAL_YEAR_DAYS),
      annualMax: round1(weightedMaxSum / TOTAL_YEAR_DAYS),
      annualMin: round1(weightedMinSum / TOTAL_YEAR_DAYS),
      annualPrecip: round1(unroundedAnnualPrecip),
      annualEt0FaoMm: et0Agg.annualNormalMm,
      avgHumidity,
      sourceMetadata: {
        providerName: 'Open-Meteo Historical Archive (ECMWF ERA5-Seamless)',
        modelId: OPEN_METEO_CLIMATE_MODEL,
        dataset: 'Modelo explícito era5_seamless (ERA5-Land ~9 km en tierra / ERA5 ~25 km en costa) + ajuste DEM Copernicus 90 m · incluye et0_fao_evapotranspiration',
        period: 'Normal OMM 1991–2020 (30 años)',
        yearsCount: minYears,
        validYearsByVariable: {
          temperature: { min: Math.min(...tempYearsArr), max: Math.max(...tempYearsArr) },
          precipitation: { min: Math.min(...precipYearsArr), max: Math.max(...precipYearsArr) },
          humidity:
            avgHumidity !== null
              ? { min: Math.min(...humYearsArr), max: Math.max(...humYearsArr) }
              : null,
          et0: et0FaoAvailable
            ? { min: Math.min(...et0YearsArr), max: Math.max(...et0YearsArr) }
            : null,
        },
        spatialResolution: '~9 km (0.1° ERA5-Land) / ~25 km (ERA5 en celdas costeras)',
        gridElevationMeters,
        tempRangeMethod: 'direct_daily_mean',
        humidityAvailable: avgHumidity !== null,
        et0FaoAvailable,
        isFallback: false,
      },
    };

    return validateClimateNormals(result) ? result : null;
  } catch (err) {
    clearTimeout(timeout);
    console.warn('Open-Meteo era5_seamless (1991–2020) no disponible, intentando respaldo NASA POWER:', err);
    return null;
  }
}

/**
 * FUENTE DE RESPALDO: Normales Climatológicas Oficiales OMM 1991–2020 (30 años)
 * obtenidas de la serie mensual histórica NASA POWER / MERRA-2 (`temporal/monthly/point`).
 *
 * Nota metodológica crítica de integridad:
 * - En los endpoints mensual y climatológico de NASA POWER, `T2M_MAX` y `T2M_MIN` representan
 *   extremos absolutos del mes/periodo (no la media diaria de máximas/mínimas).
 * - Por rigor científico, se emplea `T2M` (temperatura media mensual) junto con `T2M_RANGE`
 *   (amplitud térmica diurna media mensual) para obtener T. Máx/Mín medias diarias simétricas
 *   (`T2M ± T2M_RANGE / 2`), rechazando estrictamente los valores de relleno `-999`.
 */
async function fetchNasaPowerWmoNormal(
  lat: number,
  lng: number
): Promise<RawClimateNormalResult | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const url =
      `https://power.larc.nasa.gov/api/temporal/monthly/point` +
      `?parameters=T2M,T2M_RANGE,PRECTOTCORR,RH2M` +
      `&community=AG&longitude=${lng.toFixed(4)}&latitude=${lat.toFixed(4)}` +
      `&start=1991&end=2020&format=JSON`;

    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);

    if (!res.ok) throw new Error(`NASA POWER HTTP ${res.status}`);

    const data = await res.json();
    const param = data.properties?.parameter;
    if (!param || !param.T2M || !param.T2M_RANGE || !param.PRECTOTCORR) {
      throw new Error('Estructura de parámetros NASA POWER incompleta');
    }

    const isValidNasaValue = (v: unknown): v is number =>
      typeof v === 'number' && Number.isFinite(v) && v > -900;

    let weightedMeanSum = 0;
    let weightedMaxSum = 0;
    let weightedMinSum = 0;
    let weightedRhSum = 0;
    let weightedRhDays = 0;
    let unroundedAnnualPrecip = 0;
    let minValidYears = 30;

    const monthly: MonthlyClimate[] = [];

    for (let mIdx = 0; mIdx < 12; mIdx++) {
      const mm = String(mIdx + 1).padStart(2, '0');
      const days = DAYS_IN_MONTH[mIdx];

      let tSum = 0;
      let rSum = 0;
      let tCount = 0;
      let pSum = 0;
      let pCount = 0;
      let rhSum = 0;
      let rhCount = 0;

      for (let year = 1991; year <= 2020; year++) {
        const key = `${year}${mm}`;
        const tVal = param.T2M[key];
        const rangeVal = param.T2M_RANGE[key];
        const pVal = param.PRECTOTCORR[key];
        const rhVal = param.RH2M ? param.RH2M[key] : undefined;

        if (isValidNasaValue(tVal) && isValidNasaValue(rangeVal) && rangeVal >= 0) {
          tSum += tVal;
          rSum += rangeVal;
          tCount += 1;
        }
        if (isValidNasaValue(pVal) && pVal >= 0) {
          pSum += pVal * days;
          pCount += 1;
        }
        if (isValidNasaValue(rhVal) && rhVal >= 0 && rhVal <= 100) {
          rhSum += rhVal;
          rhCount += 1;
        }
      }

      if (tCount < 20 || pCount < 20) {
        throw new Error(`NASA POWER con años insuficientes en el mes ${mm} (T=${tCount}, P=${pCount})`);
      }

      minValidYears = Math.min(minValidYears, tCount, pCount);

      const rawAvg = tSum / tCount;
      const rawHalfRange = (rSum / tCount) / 2;
      const rawMax = rawAvg + rawHalfRange;
      const rawMin = rawAvg - rawHalfRange;
      const rawPrecip = Math.max(0, pSum / pCount);

      weightedMeanSum += rawAvg * days;
      weightedMaxSum += rawMax * days;
      weightedMinSum += rawMin * days;
      unroundedAnnualPrecip += rawPrecip;

      if (rhCount >= 20) {
        weightedRhSum += (rhSum / rhCount) * days;
        weightedRhDays += days;
      }

      monthly.push({
        month: MONTH_NAMES[mIdx],
        tempAvg: round1(rawAvg),
        tempMax: round1(rawMax),
        tempMin: round1(rawMin),
        precipitationMm: round1(rawPrecip),
        validYearsTemp: tCount,
        validYearsPrecip: pCount,
        validYearsHumidity: rhCount,
        et0FaoMm: null,
        validYearsEt0: 0,
        isTempRangeEstimated: true,
      });
    }

    const avgHumidity = weightedRhDays > 0 ? Math.round(weightedRhSum / weightedRhDays) : null;
    const coords = data.geometry?.coordinates;
    const gridElevationMeters =
      Array.isArray(coords) && typeof coords[2] === 'number' && Number.isFinite(coords[2])
        ? Math.round(coords[2])
        : null;

    const tempYearsArr = monthly.map((m) => m.validYearsTemp ?? 0);
    const precipYearsArr = monthly.map((m) => m.validYearsPrecip ?? 0);
    const humYearsArr = monthly.map((m) => m.validYearsHumidity ?? 0);

    const result: RawClimateNormalResult = {
      monthly,
      annualMean: round1(weightedMeanSum / TOTAL_YEAR_DAYS),
      annualMax: round1(weightedMaxSum / TOTAL_YEAR_DAYS),
      annualMin: round1(weightedMinSum / TOTAL_YEAR_DAYS),
      annualPrecip: round1(unroundedAnnualPrecip),
      annualEt0FaoMm: null,
      avgHumidity,
      sourceMetadata: {
        providerName: 'NASA POWER / MERRA-2 (Respaldo Mensual)',
        modelId: 'merra2_power_monthly',
        dataset: 'NASA POWER MERRA-2 (serie mensual 1991–2020; Tmáx/Tmín estimadas por T2M ± T2M_RANGE/2; sin ET₀ FAO-56 directo)',
        period: 'Normal OMM 1991–2020 (30 años)',
        yearsCount: minValidYears,
        validYearsByVariable: {
          temperature: { min: Math.min(...tempYearsArr), max: Math.max(...tempYearsArr) },
          precipitation: { min: Math.min(...precipYearsArr), max: Math.max(...precipYearsArr) },
          humidity:
            avgHumidity !== null
              ? { min: Math.min(...humYearsArr), max: Math.max(...humYearsArr) }
              : null,
          et0: null,
        },
        spatialResolution: '~55 km (0.5° × 0.625°)',
        gridElevationMeters,
        tempRangeMethod: 'diurnal_range_derived',
        humidityAvailable: avgHumidity !== null,
        et0FaoAvailable: false,
        isFallback: true,
      },
    };

    return validateClimateNormals(result) ? result : null;
  } catch (err) {
    clearTimeout(timeout);
    console.error('Fallo en respaldo NASA POWER (1991–2020):', err);
    return null;
  }
}

/**
 * Encuentra la estación meteorológica oficial más cercana dentro de la red
 * de referencia del SMN / CONABIO / INEGI.
 */
function findNearestMexicanStation(
  lat: number,
  lng: number,
  elevationMeters?: number | null
): StationVerification | null {
  const inMexicoBox = lat >= 14.0 && lat <= 33.2 && lng >= -118.8 && lng <= -86.0;
  if (!inMexicoBox) {
    return null;
  }

  let nearestStation: MexicanClimateStation | null = null;
  let minDistance = Infinity;

  for (const s of MEXICAN_CLIMATE_STATIONS) {
    const dist = calculateDistanceKm(lat, lng, s.lat, s.lng);
    if (dist < minDistance) {
      minDistance = dist;
      nearestStation = s;
    }
  }

  if (!nearestStation || minDistance > 450) {
    return null;
  }

  const bearing = calculateBearing(lat, lng, nearestStation.lat, nearestStation.lng);
  const elevationDelta =
    elevationMeters !== null && elevationMeters !== undefined
      ? Math.round(elevationMeters - nearestStation.elevationMeters)
      : 0;

  return {
    stationId: nearestStation.id,
    stationName: nearestStation.name,
    state: nearestStation.state,
    municipality: nearestStation.municipality,
    distanceKm: Math.round(minDistance * 10) / 10,
    bearingDeg: bearing,
    bearingCompass: getCompassDirection(bearing),
    stationElevationMeters: nearestStation.elevationMeters,
    altitudeDeltaMeters: elevationDelta,
    officialFormula: nearestStation.officialFormula,
    officialClimateName: nearestStation.officialClimateName,
    annualMeanTemp: nearestStation.annualMeanTemp,
    annualPrecipitation: nearestStation.annualPrecipitation,
    ptQuotient: nearestStation.ptQuotient,
    winterRainPercentage: nearestStation.winterRainPercentage,
    thermalOscillation: nearestStation.thermalOscillation,
    sourceAgency: nearestStation.sourceAgency,
    notes: nearestStation.notes,
    catalogOrigin: nearestStation.catalogOrigin,
    documentaryReference: nearestStation.documentaryReference,
    climatologicalPeriod: nearestStation.climatologicalPeriod,
    sourceUrl: nearestStation.sourceUrl,
    consultedDate: nearestStation.consultedDate,
    provenanceStatus: nearestStation.provenanceStatus,
  };
}

export function extractClimateGroupCode(formula: string): string {
  const f = formula.trim().toLowerCase();
  if (f.startsWith('et') || f.startsWith('ef')) return 'E';
  if (f.startsWith('c(e)')) return 'C(E)';
  if (f.startsWith('(a)c')) return '(A)C';
  if (f.startsWith('a(c)')) return 'A(C)';
  if (f.startsWith('bw')) return 'BW';
  if (f.startsWith('bs')) return 'BS';
  if (f.startsWith('a')) return 'A';
  if (f.startsWith('c')) return 'C';
  return f.slice(0, 1).toUpperCase() || 'N/D';
}

function areAdjacentClimateGroups(group1: string, group2: string): boolean {
  const pairs: Array<[string, string]> = [
    ['C', '(A)C'],
    ['A', '(A)C'],
    ['A', 'A(C)'],
    ['A(C)', '(A)C'],
    ['C', 'C(E)'],
    ['C(E)', 'E'],
    ['BS', 'BW'],
  ];
  return pairs.some(([a, b]) => (group1 === a && group2 === b) || (group1 === b && group2 === a));
}

export const OUT_OF_MEXICO_GARCIA_NOTICE =
  'SITIO FUERA DEL TERRITORIO DONDE EL SISTEMA ADAPTADO ES VÁLIDO';

/**
 * Determina si una coordenada se encuentra dentro del territorio mexicano donde
 * es válido el sistema de clasificación climática de Köppen modificado por Enriqueta García.
 * Combina el cuadro delimitador geográfico de México con el país devuelto por geocodificación
 * inversa para descartar países vecinos dentro del mismo rectángulo (EE. UU., Guatemala, Belice, Cuba).
 */
export function isPointInMexicoTerritory(
  lat: number,
  lng: number,
  country?: string | null
): boolean {
  const inMexicoBbox = lat >= 14.3 && lat <= 32.75 && lng >= -118.5 && lng <= -86.5;
  if (!inMexicoBbox) return false;

  if (typeof country === 'string' && country.trim().length > 0) {
    const normalized = country
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();

    const isGenericLabel =
      normalized === 'internacional' ||
      normalized === 'zona geografica' ||
      normalized === 'n/a' ||
      normalized === 'desconocido';

    if (!isGenericLabel) {
      return (
        normalized === 'mexico' ||
        normalized === 'mex' ||
        normalized === 'mx' ||
        normalized.includes('mexico') ||
        normalized.includes('estados unidos mexicanos')
      );
    }
  }

  return true;
}

/**
 * Compara la normal OMM (1991–2020) calculada desde el reanálisis activo con la estación
 * más cercana del catálogo interno de referencia, separando estrictamente la coincidencia
 * categórica del grupo climático de las diferencias cuantitativas entre variables y sin
 * puntuaciones arbitrarias de concordancia.
 */
export function buildReferenceStationComparison(
  primaryGarcia: ReturnType<typeof classifyEnriquetaGarcia>,
  annualMeanTemp: number,
  annualPrecip: number,
  ptQuotient: number,
  sourceMetadata: ClimateSourceMetadata,
  station: StationVerification | null,
  lat: number,
  lng: number,
  elevationMeters?: number | null,
  country?: string | null
): DoubleVerificationData {
  const isMexicoTerritory = isPointInMexicoTerritory(lat, lng, country);
  const primaryGroupCode = extractClimateGroupCode(primaryGarcia.formula);

  const zeroInventionDisclaimer =
    `Protocolo de trazabilidad científica: Los valores del climograma y de las normales mensuales se calculan directamente a partir de series de reanálisis de 30 años (${sourceMetadata.providerName}, modelo ${sourceMetadata.modelId}, ${sourceMetadata.period}, resolución ${sourceMetadata.spatialResolution}), sin generar datos sintéticos. La comparación con estación utiliza un catálogo interno de referencia no certificado en línea.`;

  const primarySourcePayload = {
    name: sourceMetadata.providerName,
    modelId: sourceMetadata.modelId,
    period: sourceMetadata.period,
    spatialResolution: sourceMetadata.spatialResolution,
    gridElevationMeters: sourceMetadata.gridElevationMeters,
    annualMeanTemp,
    annualPrecipitation: annualPrecip,
    ptQuotient,
    formula: primaryGarcia.formula,
    climateName: primaryGarcia.climateName,
  };

  if (!isMexicoTerritory || !station) {
    return {
      status: 'international',
      verdictTitle: 'Sin estación de referencia en el catálogo interno',
      verdictDescription: `No existe una estación de referencia dentro del radio de cobertura del catálogo interno de México para este sitio. Los resultados corresponden exclusivamente a la serie de reanálisis (${sourceMetadata.providerName}, modelo ${sourceMetadata.modelId}, ${sourceMetadata.yearsCount} años válidos mínimos). No se asigna ningún indicador de concordancia.`,
      categoricalMatch: 'no_reference_station',
      categoricalMatchLabel: 'No aplicable (sin estación de referencia disponible)',
      primaryGroupCode,
      stationGroupCode: null,
      quantitativeComparison: null,
      isInternalCatalog: true,
      catalogDisclaimer: INTERNAL_STATION_CATALOG_NOTICE,
      isMexicoTerritory,
      primarySource: primarySourcePayload,
      stationSource: null,
      zeroInventionDisclaimer,
    };
  }

  const stationGroupCode = extractClimateGroupCode(station.officialFormula);
  const tempDiffC = round1(annualMeanTemp - station.annualMeanTemp);
  const precipDiffMm = round1(annualPrecip - station.annualPrecipitation);
  const precipDiffPct =
    station.annualPrecipitation > 0
      ? round1(((annualPrecip - station.annualPrecipitation) / station.annualPrecipitation) * 100)
      : null;
  const ptDiff = round1(ptQuotient - station.ptQuotient);

  const quantitativeComparison: ClimateQuantitativeComparison = {
    tempDiffC,
    precipDiffMm,
    precipDiffPct,
    ptDiff,
    altitudeDeltaMeters: station.altitudeDeltaMeters,
  };

  let categoricalMatch: ClimateCategoricalMatch;
  let categoricalMatchLabel: string;
  if (primaryGroupCode === stationGroupCode) {
    categoricalMatch = 'same_group';
    categoricalMatchLabel = `Coincidencia de grupo climático (${primaryGroupCode} = ${stationGroupCode})`;
  } else if (areAdjacentClimateGroups(primaryGroupCode, stationGroupCode)) {
    categoricalMatch = 'adjacent_group';
    categoricalMatchLabel = `Grupos climáticos adyacentes (${primaryGroupCode} vs. ${stationGroupCode})`;
  } else {
    categoricalMatch = 'different_group';
    categoricalMatchLabel = `Grupos climáticos distintos (${primaryGroupCode} vs. ${stationGroupCode})`;
  }

  let status: DoubleVerificationData['status'] = 'full_concordance';
  let verdictTitle = '';
  let verdictDescription = '';

  const altDiff = station.altitudeDeltaMeters;
  const gridAltDiff =
    sourceMetadata.gridElevationMeters !== null && elevationMeters !== null && elevationMeters !== undefined
      ? Math.abs(Math.round(elevationMeters - sourceMetadata.gridElevationMeters))
      : 0;

  const fmtSign = (val: number, unit: string) => `${val > 0 ? '+' : ''}${val.toFixed(1)} ${unit}`;
  const quantSummary = `ΔT = ${fmtSign(tempDiffC, '°C')}, ΔP = ${fmtSign(precipDiffMm, 'mm')}${
    precipDiffPct !== null ? ` (${precipDiffPct > 0 ? '+' : ''}${precipDiffPct.toFixed(1)}%)` : ''
  }`;

  if (primaryGroupCode === stationGroupCode) {
    status = 'full_concordance';
    verdictTitle = 'Comparación climática con estación de referencia: mismo grupo climático';
    verdictDescription = `El reanálisis (${sourceMetadata.modelId}) y la estación de referencia del catálogo interno ${station.stationName} (${station.state}, a ${station.distanceKm} km) coinciden categóricamente en el grupo climático ${primaryGroupCode}. Diferencias cuantitativas (reanálisis − estación): ${quantSummary}.`;
  } else if (Math.abs(altDiff) > 180 || gridAltDiff > 250) {
    status = 'topographic_variation';
    const effectiveDiff = Math.max(Math.abs(altDiff), gridAltDiff);
    const lapseDeg = round1(effectiveDiff * 0.0065);
    verdictTitle = 'Comparación climática con estación de referencia: contraste altimétrico';
    verdictDescription = `Clasificación categórica divergente (${primaryGroupCode} vs. ${stationGroupCode}) asociada a un desnivel de ${effectiveDiff} m (gradiente térmico adiabático orientativo ~${lapseDeg} °C) respecto a la estación ${station.stationName} (${station.stationElevationMeters} m s.n.m., a ${station.distanceKm} km). Diferencias cuantitativas: ${quantSummary}.`;
  } else {
    status = 'microclimate_transition';
    verdictTitle = 'Comparación climática con estación de referencia: transición climática o discrepancia local';
    verdictDescription = `Clasificación categórica distinta (${primaryGroupCode} [${primaryGarcia.formula}] vs. ${stationGroupCode} [${station.officialFormula}]) respecto a la estación de referencia del catálogo interno ${station.stationName} (a ${station.distanceKm} km). Diferencias cuantitativas: ${quantSummary}.`;
  }

  return {
    status,
    verdictTitle,
    verdictDescription,
    categoricalMatch,
    categoricalMatchLabel,
    primaryGroupCode,
    stationGroupCode,
    quantitativeComparison,
    isInternalCatalog: true,
    catalogDisclaimer: INTERNAL_STATION_CATALOG_NOTICE,
    isMexicoTerritory,
    primarySource: primarySourcePayload,
    stationSource: station,
    zeroInventionDisclaimer,
  };
}

/**
 * Obtiene normales climatológicas OMM 1991–2020 (30 años) validadas con DOBLE VERIFICACIÓN
 * y estricto protocolo de cero invención de datos.
 */
export async function getClimateData(
  lat: number,
  lng: number,
  elevationMeters?: number | null,
  localityName?: string,
  country?: string | null
): Promise<ClimateData> {
  try {
    // 0. Verificar caché de sesión para la celda espacial (~2 km)
    let climateResult = readCachedNormal(lat, lng);

    // 1. Fuente Primaria: Copernicus ERA5-Land / ERA5-Seamless 1991-2020 (~9 km + ajuste DEM)
    if (!climateResult) {
      climateResult = await fetchOpenMeteoWmoNormal(lat, lng);
    }

    // 2. Respaldo Secundario: NASA POWER / MERRA-2 serie mensual 1991-2020 (~55 km, T2M + T2M_RANGE)
    if (!climateResult) {
      climateResult = await fetchNasaPowerWmoNormal(lat, lng);
    }

    // 3. Si ambos fallan o no superan validación: REGLA DE ORO -> NO INVENTAR INFORMACIÓN
    if (!climateResult) {
      return {
        annualMeanTemp: 0,
        annualMaxTemp: 0,
        annualMinTemp: 0,
        annualPrecipitation: 0,
        avgHumidity: null,
        climateType: 'Información climatológica temporalmente inaccesible',
        description:
          'No fue posible obtener normales climatológicas validadas de los servidores de reanálisis (Copernicus ERA5-Land / NASA POWER). Por política de integridad científica, no se muestran datos ficticios o inventados.',
        monthly: [],
        stationNote: 'Error de conexión o validación con servidores de reanálisis. Sin datos inventados.',
        status: 'error',
        errorMessage:
          'No fue posible consultar las normales climatológicas OMM 1991–2020. Verifique su conexión e intente nuevamente en unos segundos.',
      };
    }

    writeCachedNormal(lat, lng, climateResult);

    const {
      monthly,
      annualMean,
      annualMax,
      annualMin,
      annualPrecip,
      annualEt0FaoMm,
      avgHumidity,
      sourceMetadata,
    } = climateResult;

    // 4. Clasificaciones climáticas independientes:
    //    (a) Sistema Internacional Köppen-Geiger (Peel et al., 2007)
    //    (b) Sistema Köppen modificado por Enriqueta García (UNAM / CONABIO / INEGI, México)
    const koppenGeiger = classifyKoppenGeiger(monthly, lat);
    const garcia = classifyEnriquetaGarcia(
      annualMean,
      annualPrecip,
      monthly,
      lat,
      lng,
      elevationMeters ?? null,
      localityName || '',
      sourceMetadata
    );

    // 4b. Análisis ombrotérmico (P = 2T) y series de evapotranspiración (FAO-56, Thornthwaite, Hargreaves-Samani)
    const ombrothermic = computeOmbrothermicAnalysis(monthly);
    const et0Methods = computeAllEt0Methods(monthly, lat, sourceMetadata);

    // 5. Verificar pertenencia al territorio mexicano y buscar estación cercana del catálogo interno
    const isMexicoTerritory = isPointInMexicoTerritory(lat, lng, country);
    const nearestStation = isMexicoTerritory
      ? findNearestMexicanStation(lat, lng, elevationMeters)
      : null;

    // 6. Comparación climática con estación de referencia (categórica y cuantitativa, sin puntajes arbitrarios)
    const doubleVerification = buildReferenceStationComparison(
      garcia,
      annualMean,
      annualPrecip,
      garcia.ptQuotient,
      sourceMetadata,
      nearestStation,
      lat,
      lng,
      elevationMeters,
      country
    );

    const { climateType, description } = classifyGeneralClimate(annualMean, annualPrecip, lat);

    return {
      annualMeanTemp: annualMean,
      annualMaxTemp: annualMax,
      annualMinTemp: annualMin,
      annualPrecipitation: annualPrecip,
      annualEt0FaoMm,
      avgHumidity,
      climateType,
      description,
      monthly,
      koppenGeiger,
      garcia,
      ombrothermic,
      et0Methods,
      doubleVerification,
      sourceMetadata,
      isMexicoTerritory,
      stationNote: garcia.stationSiteNote,
      status: 'success',
    };
  } catch (err) {
    console.error('Error durante la verificación climatológica:', err);
    return {
      annualMeanTemp: 0,
      annualMaxTemp: 0,
      annualMinTemp: 0,
      annualPrecipitation: 0,
      avgHumidity: null,
      climateType: 'Datos no disponibles',
      description:
        'Ocurrió una interrupción al comunicarse con los repositorios de datos climatológicos. En cumplimiento de la política de no invención de información, la clasificación no puede emitirse sin datos certificados.',
      monthly: [],
      stationNote: 'Sin datos sintéticos generados.',
      status: 'error',
      errorMessage: 'Fallo en la comunicación con las fuentes de reanálisis climatológico.',
    };
  }
}

/**
 * Clasificación bioclimática descriptiva general
 */
function classifyGeneralClimate(meanTemp: number, precipMm: number, lat: number) {
  const isTropicalZone = Math.abs(lat) <= 23.5;
  const isPolar = Math.abs(lat) >= 66.5;

  if (isPolar || meanTemp < 0) {
    return {
      climateType: 'Polar / Alta Montaña',
      description: 'Temperaturas medias bajo cero con vegetación de tundra o permafrost y escasa precipitación líquida.',
    };
  }

  if (precipMm < 250) {
    return {
      climateType: 'Árido / Desértico (BWh/BWk)',
      description: 'Extrema escasez de precipitaciones, alta oscilación térmica y balance hídrico marcadamente deficitario.',
    };
  }

  if (precipMm < 500) {
    return {
      climateType: 'Semiárido / Estepario (BSh/BSk)',
      description: 'Precipitación moderada a baja, con vegetación de matorral o pastizal y periodos secos prolongados.',
    };
  }

  if (isTropicalZone) {
    if (meanTemp >= 22) {
      if (precipMm > 1500) {
        return {
          climateType: 'Cálido Húmedo / Tropical Lluvioso (Af/Am)',
          description: 'Temperaturas elevadas todo el año con lluvias abundantes y vegetación de selva o bosque tropical.',
        };
      } else {
        return {
          climateType: 'Cálido Subhúmedo / Sabana (Aw)',
          description: 'Ambiente cálido con estación de lluvias bien definida durante el verano y temporada seca.',
        };
      }
    } else {
      return {
        climateType: 'Templado de Altura (Cwb)',
        description: 'Clima templado moderado por la altitud sobre el nivel del mar, con noches frescas y lluvias estivales.',
      };
    }
  } else {
    if (meanTemp >= 14 && meanTemp <= 20) {
      return {
        climateType: 'Templado Húmedo / Oceánico / Mediterráneo (Cfa/Csa)',
        description: 'Cuatro estaciones diferenciadas con confort higrotérmico y precipitaciones regulares.',
      };
    } else if (meanTemp < 14 && meanTemp >= 5) {
      return {
        climateType: 'Templado Frío / Continental (Dfb)',
        description: 'Inviernos fríos con heladas o nevadas y veranos moderadamente cálidos.',
      };
    }
  }

  return {
    climateType: 'Templado Subhúmedo',
    description: 'Régimen térmico templado con balance pluviométrico estacional y moderada humedad.',
  };
}

function normalizePlaceName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function isSameLocalityAsOrigin(
  candidateName: string,
  currentLocalityName: string | undefined,
  distanceKm: number
): boolean {
  if (distanceKm < 0.3) return true;
  if (!currentLocalityName || distanceKm > 3.5) return false;

  const normCandidate = normalizePlaceName(candidateName);
  const baseOrigin = normalizePlaceName(currentLocalityName.split(',')[0]);
  if (!baseOrigin || baseOrigin.length < 3) return false;

  if (normCandidate === baseOrigin) return true;
  // Variantes comunes en español (p. ej. "Xalapa" vs "Xalapa-Enríquez", "Ciudad de México" vs "Ciudad de Méjico")
  if (
    baseOrigin.length >= 5 &&
    (normCandidate.startsWith(`${baseOrigin}-`) ||
      normCandidate.startsWith(`${baseOrigin} `) ||
      baseOrigin.startsWith(`${normCandidate}-`) ||
      baseOrigin.startsWith(`${normCandidate} `))
  ) {
    return true;
  }
  if (normCandidate.replace(/j/g, 'x') === baseOrigin.replace(/j/g, 'x')) {
    return true;
  }
  return false;
}

function mapArcGisTypeToSpanish(rawType?: string, fallbackCategory?: string): string {
  const t = (rawType || '').toLowerCase();
  if (t === 'county' || t === 'subregion' || fallbackCategory === 'Subregion') {
    return 'Municipio / Cabecera';
  }
  if (t === 'city') return 'Ciudad / Localidad';
  if (t === 'village' || t === 'hamlet') return 'Pueblo / Localidad';
  if (t === 'neighborhood' || t === 'district') return 'Barrio / Sublocalidad';
  return 'Localidad';
}

function mapOsmPlaceValueToSpanish(osmValue?: string): string {
  switch ((osmValue || '').toLowerCase()) {
    case 'city':
      return 'Ciudad';
    case 'town':
      return 'Ciudad / Cabecera';
    case 'village':
      return 'Pueblo / Localidad';
    case 'hamlet':
      return 'Ranchería / Congregación';
    case 'isolated_dwelling':
      return 'Asentamiento Rural';
    case 'suburb':
    case 'quarter':
    case 'neighbourhood':
      return 'Barrio / Sublocalidad';
    case 'municipality':
      return 'Municipio';
    default:
      return 'Localidad';
  }
}

function mapWikidataTypeToSpanish(rawType?: string): string {
  const t = (rawType || '').toLowerCase();
  if (t.includes('ciudad') || t.includes('city') || t.includes('metrópoli')) return 'Ciudad';
  if (t.includes('municipio') || t.includes('municipality')) return 'Municipio / Cabecera';
  if (t.includes('villa') || t.includes('town')) return 'Villa / Poblado';
  if (t.includes('pueblo') || t.includes('village')) return 'Pueblo / Localidad';
  if (t.includes('aldea') || t.includes('hamlet') || t.includes('ranchería')) return 'Ranchería / Aldea';
  if (t.includes('barrio') || t.includes('suburb') || t.includes('neighbourhood')) return 'Barrio / Sublocalidad';
  return 'Localidad';
}

type RawLocalityCandidate = {
  id: string;
  name: string;
  type: string;
  county?: string;
  city?: string;
  lat: number;
  lng: number;
};

async function fetchArcGisNearby(
  lat: number,
  lng: number,
  category: 'City' | 'Subregion',
  maxLocations = 30
): Promise<RawLocalityCandidate[]> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);

  try {
    const url =
      `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates` +
      `?f=json&category=${encodeURIComponent(category)}` +
      `&location=${lng.toFixed(5)},${lat.toFixed(5)}` +
      `&maxLocations=${maxLocations}` +
      `&outFields=PlaceName,Type,Subregion,Region,Country`;

    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);

    if (!res.ok) return [];
    const data = await res.json();
    const candidates = Array.isArray(data?.candidates) ? data.candidates : [];

    const nonLocalityRegex = /^(estaci[oó]n de radio|parque\b|aeropuerto\b|hotel\b)/i;
    const parsed: RawLocalityCandidate[] = [];

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      const name = String(c?.attributes?.PlaceName || '').trim();
      const itemLat = Number(c?.location?.y);
      const itemLng = Number(c?.location?.x);

      if (!name || isNaN(itemLat) || isNaN(itemLng)) continue;
      if (/^\d{4,6}$/.test(name) || nonLocalityRegex.test(name)) continue;

      parsed.push({
        id: `arcgis-${category.toLowerCase()}-${i}-${itemLat.toFixed(4)}-${itemLng.toFixed(4)}`,
        name,
        type: mapArcGisTypeToSpanish(c?.attributes?.Type, category),
        county: c?.attributes?.Subregion ? String(c.attributes.Subregion).trim() : undefined,
        lat: itemLat,
        lng: itemLng,
      });
    }

    return parsed;
  } catch (err) {
    clearTimeout(timeout);
    console.warn(`ArcGIS nearby (${category}) no disponible:`, err);
    return [];
  }
}

async function fetchPhotonNearby(
  lat: number,
  lng: number,
  radiusKm: number,
  osmTags: string[],
  limit = 25
): Promise<RawLocalityCandidate[]> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);

  try {
    const tagParams = osmTags.map((t) => `osm_tag=${t}`).join('&');
    const url = `https://photon.komoot.io/reverse?lon=${lng.toFixed(5)}&lat=${lat.toFixed(5)}&radius=${radiusKm}&limit=${limit}&${tagParams}`;

    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);

    if (!res.ok) return [];
    const data = await res.json();
    const features = Array.isArray(data?.features) ? data.features : [];

    const parsed: RawLocalityCandidate[] = [];
    for (const f of features) {
      const props = f?.properties;
      const coords = f?.geometry?.coordinates;
      if (!props?.name || !Array.isArray(coords) || coords.length < 2) continue;

      const itemLng = Number(coords[0]);
      const itemLat = Number(coords[1]);
      if (isNaN(itemLat) || isNaN(itemLng)) continue;

      if (props.osm_value === 'postcode' || /^\d{4,6}$/.test(String(props.name).trim())) continue;

      parsed.push({
        id: `osm-${props.osm_type || 'N'}-${props.osm_id || `${itemLat.toFixed(4)}-${itemLng.toFixed(4)}`}`,
        name: String(props.name).trim(),
        type: mapOsmPlaceValueToSpanish(props.osm_value),
        county: props.county ? String(props.county).trim() : undefined,
        city: props.city ? String(props.city).trim() : undefined,
        lat: itemLat,
        lng: itemLng,
      });
    }

    return parsed;
  } catch (err) {
    clearTimeout(timeout);
    console.warn('Photon reverse search no disponible:', err);
    return [];
  }
}

async function fetchWikidataNearby(
  lat: number,
  lng: number,
  radiusKm = 35
): Promise<RawLocalityCandidate[]> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);

  try {
    const sparql = `
      SELECT DISTINCT ?place ?placeLabel ?typeLabel ?location WHERE {
        SERVICE wikibase:around {
          ?place wdt:P625 ?location .
          bd:serviceParam wikibase:center "Point(${lng.toFixed(5)} ${lat.toFixed(5)})"^^geo:wktLiteral .
          bd:serviceParam wikibase:radius "${radiusKm}" .
        }
        ?place wdt:P31 ?type .
        VALUES ?type {
          wd:Q515 wd:Q3957 wd:Q532 wd:Q5084 wd:Q486972
          wd:Q15284 wd:Q1549591 wd:Q2074737 wd:Q1852859 wd:Q20202352
        }
        SERVICE wikibase:label { bd:serviceParam wikibase:language "es,en". }
      }
      LIMIT 30
    `;

    const url = `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/sparql-results+json',
        'Api-User-Agent': 'GeoTerritorialApp/1.0 (Universidad Veracruzana)',
      },
    });
    clearTimeout(timeout);

    if (!res.ok) return [];
    const data = await res.json();
    const bindings = Array.isArray(data?.results?.bindings) ? data.results.bindings : [];

    const parsed: RawLocalityCandidate[] = [];
    for (const b of bindings) {
      const name = b?.placeLabel?.value;
      const loc = b?.location?.value;
      if (!name || !loc || /^Q\d+$/.test(name)) continue;

      const match = /Point\((-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\)/.exec(loc);
      if (!match) continue;

      const itemLng = parseFloat(match[1]);
      const itemLat = parseFloat(match[2]);
      if (isNaN(itemLat) || isNaN(itemLng)) continue;

      const qid = (b?.place?.value || '').split('/').pop() || `${itemLat}-${itemLng}`;
      parsed.push({
        id: `wd-${qid}`,
        name: String(name).trim(),
        type: mapWikidataTypeToSpanish(b?.typeLabel?.value),
        lat: itemLat,
        lng: itemLng,
      });
    }

    return parsed;
  } catch (err) {
    clearTimeout(timeout);
    console.warn('Wikidata nearby fallback no disponible:', err);
    return [];
  }
}

/**
 * Busca localidades cercanas al punto especificado con cobertura global y alta precisión en México.
 * 1. Primario (alta disponibilidad): Esri ArcGIS World Geocoder (ciudades, pueblos, rancherías y cabeceras municipales).
 * 2. Secundario: OpenStreetMap vía Photon Reverse API.
 * 3. Terciario: Wikidata SPARQL (entidades de asentamientos humanos reales).
 * 4. Cuaternario: Wikipedia Geosearch en español (respetando radio máx. 10 km, filtrado a poblaciones).
 */
export async function getNearbyLocalities(
  lat: number,
  lng: number,
  currentLocalityName?: string
): Promise<NearbyLocality[]> {
  const localities: NearbyLocality[] = [];

  const addCandidate = (candidate: RawLocalityCandidate) => {
    const dist = calculateDistanceKm(lat, lng, candidate.lat, candidate.lng);
    if (isSameLocalityAsOrigin(candidate.name, currentLocalityName, dist)) return;

    const normNew = normalizePlaceName(candidate.name);

    // Evitar duplicados en el mismo punto físico (< 0.45 km) incluso con variantes ortográficas
    const existingSameSpot = localities.find(
      (loc) => calculateDistanceKm(loc.lat, loc.lng, candidate.lat, candidate.lng) < 0.45
    );
    if (existingSameSpot) return;

    // Verificar duplicados por nombre similar dentro de un radio cercano (< 4 km)
    const existingSameName = localities.find((loc) => {
      const existingNorm = normalizePlaceName(loc.name.split(' (')[0]);
      return (
        existingNorm === normNew ||
        existingNorm.replace(/j/g, 'x') === normNew.replace(/j/g, 'x')
      );
    });

    if (existingSameName) {
      const sepKm = calculateDistanceKm(
        existingSameName.lat,
        existingSameName.lng,
        candidate.lat,
        candidate.lng
      );
      const isSubregionDuplicate =
        candidate.type === 'Municipio / Cabecera' || existingSameName.type === 'Municipio / Cabecera';
      if (sepKm < (isSubregionDuplicate ? 25.0 : 4.0)) return;
    }

    // Evitar mostrar el propio municipio del punto de origen como cabecera vecina
    if (
      candidate.type === 'Municipio / Cabecera' &&
      currentLocalityName &&
      normalizePlaceName(currentLocalityName.split(',')[0]) === normNew &&
      dist < 15.0
    ) {
      return;
    }

    const bearing = calculateBearing(lat, lng, candidate.lat, candidate.lng);
    let displayName = candidate.name;
    if (
      existingSameName &&
      candidate.county &&
      normalizePlaceName(candidate.county) !== normNew
    ) {
      displayName = `${candidate.name} (${candidate.county})`;
    }

    localities.push({
      id: candidate.id,
      name: displayName,
      type: candidate.type,
      lat: candidate.lat,
      lng: candidate.lng,
      distanceKm: dist,
      bearingDeg: bearing,
      bearingCompass: getCompassDirection(bearing),
      bearingQuadrant: getQuadrantBearing(bearing),
    });
  };

  // 1. Primario: Esri ArcGIS World Geocoder en paralelo (Localidades/Pueblos + Municipios/Cabeceras)
  const [arcgisCities, arcgisSubregions] = await Promise.all([
    fetchArcGisNearby(lat, lng, 'City', 30),
    fetchArcGisNearby(lat, lng, 'Subregion', 15),
  ]);

  // Procesar primero localidades puntuales (ciudades/pueblos) para conservar sus coordenadas exactas
  for (const item of arcgisCities) {
    addCandidate(item);
  }
  // Complementar con cabeceras municipales circundantes
  for (const item of arcgisSubregions) {
    addCandidate(item);
  }

  // 2. Respaldo secundario: OpenStreetMap (Photon) si ArcGIS devolvió pocas localidades
  if (localities.length < 6) {
    const photonMajor = await fetchPhotonNearby(
      lat,
      lng,
      45,
      ['place:city', 'place:town', 'place:village'],
      25
    );
    for (const item of photonMajor) {
      addCandidate(item);
    }
  }

  // 3. Respaldo terciario: Wikidata SPARQL (asentamientos humanos reales en 35 km)
  if (localities.length < 5) {
    const wikidataPlaces = await fetchWikidataNearby(lat, lng, 35);
    for (const item of wikidataPlaces) {
      addCandidate(item);
    }
  }

  // 4. Respaldo cuaternario: Wikipedia Geosearch en español (límite estricto de 10,000 m)
  if (localities.length < 3) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const wikiUrl = `https://es.wikipedia.org/w/api.php?action=query&generator=geosearch&ggscoord=${lat}|${lng}&ggsradius=10000&ggslimit=20&prop=coordinates|description&format=json&origin=*`;
      const res = await fetch(wikiUrl, { signal: controller.signal });
      clearTimeout(timeout);

      if (res.ok) {
        const data = await res.json();
        const pages = Object.values(data?.query?.pages || {}) as any[];
        const settlementRegex =
          /localidad|ciudad|municipio|pueblo|villa|capital|cabecera|aldea|comunidad|poblaci[oó]n|comuna|alcald[ií]a|parroquia|rancher[ií]a|ejido|asentamiento|distrito|suburbio|barrio|congregaci[oó]n/i;

        for (const page of pages) {
          const coord = page?.coordinates?.[0];
          const desc = String(page?.description || '');
          if (!coord || !page?.title) continue;
          if (!settlementRegex.test(desc)) continue;

          addCandidate({
            id: `wiki-${page.pageid}`,
            name: String(page.title).trim(),
            type: 'Población / Localidad',
            lat: Number(coord.lat),
            lng: Number(coord.lon),
          });
        }
      }
    } catch (err) {
      console.warn('Wikipedia nearby fallback no disponible:', err);
    }
  }

  // Equilibrar las localidades inmediatas más cercanas con las cabeceras municipales vecinas
  const immediate = localities
    .filter((l) => l.type !== 'Municipio / Cabecera')
    .sort((a, b) => a.distanceKm - b.distanceKm);
  const subregions = localities
    .filter((l) => l.type === 'Municipio / Cabecera')
    .sort((a, b) => a.distanceKm - b.distanceKm);

  const selected: NearbyLocality[] = [
    ...immediate.slice(0, 8),
    ...subregions.slice(0, 4),
  ];

  // Si sobran espacios hasta 12, completar con el resto ordenado por distancia
  if (selected.length < 12) {
    const selectedIds = new Set(selected.map((s) => s.id));
    const remaining = localities
      .filter((l) => !selectedIds.has(l.id))
      .sort((a, b) => a.distanceKm - b.distanceKm);
    selected.push(...remaining.slice(0, 12 - selected.length));
  }

  selected.sort((a, b) => a.distanceKm - b.distanceKm);
  return selected.slice(0, 12);
}
