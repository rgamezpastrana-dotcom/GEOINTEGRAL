import type { ClimateSourceMetadata, MonthlyClimate } from '../../types';
import type {
  AllEt0MethodsResult,
  AridityAnalysis,
  AridityIndexResult,
  AridityThresholdBand,
  ConsecutiveMonthPeriod,
  Et0Method,
  Et0SeriesResult,
  KoppenGeigerClassification,
  OmbrothermicAnalysis,
  OmbrothermicMonthData,
  WaterBalanceAnalysis,
  WaterBalanceMonth,
} from '../../types/bioclimate';

const MONTH_SHORT_NAMES = [
  'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
  'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic',
];

/** Días promedio por mes en el periodo OMM 1991–2020 (incluye 8 años bisiestos -> 28.267 días en febrero) */
export const WMO_DAYS_IN_MONTH = [31, 28.267, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

/** Día juliano medio de cada mes (Allen et al., FAO-56, Tabla 2.5) */
const MID_MONTH_DOY = [15, 45, 74, 105, 135, 166, 196, 227, 258, 288, 319, 349] as const;

const DEG2RAD = Math.PI / 180;

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

// ============================================================================
// 1. CLASIFICACIÓN CLIMÁTICA INTERNACIONAL KÖPPEN-GEIGER (Peel et al., 2007)
//    Independiente de Enriqueta García y de los índices de aridez.
// ============================================================================

export function classifyKoppenGeiger(
  monthly: MonthlyClimate[],
  lat: number
): KoppenGeigerClassification | null {
  if (!Array.isArray(monthly) || monthly.length !== 12) return null;

  for (const m of monthly) {
    if (!Number.isFinite(m.tempAvg) || !Number.isFinite(m.precipitationMm) || m.precipitationMm < 0) {
      return null;
    }
  }

  const hemisphere: 'N' | 'S' = lat >= 0 ? 'N' : 'S';
  // Semestre cálido (verano) y frío (invierno) según Peel et al. (2007):
  // HN: Verano = Abr–Sep (3..8), Invierno = Oct–Mar (9..11, 0..2)
  // HS: Verano = Oct–Mar (9..11, 0..2), Invierno = Abr–Sep (3..8)
  const summerIndices = hemisphere === 'N' ? [3, 4, 5, 6, 7, 8] : [9, 10, 11, 0, 1, 2];
  const winterIndices = hemisphere === 'N' ? [9, 10, 11, 0, 1, 2] : [3, 4, 5, 6, 7, 8];

  const temps = monthly.map((m) => m.tempAvg);
  const precips = monthly.map((m) => m.precipitationMm);

  const totalDays = WMO_DAYS_IN_MONTH.reduce((acc, d) => acc + d, 0);
  const mat =
    temps.reduce((acc, t, i) => acc + t * WMO_DAYS_IN_MONTH[i], 0) / totalDays;
  const map = precips.reduce((acc, p) => acc + p, 0);

  const tHot = Math.max(...temps);
  const tCold = Math.min(...temps);
  const tMon10 = temps.filter((t) => t >= 10).length;

  const pDry = Math.min(...precips);
  const pSummer = summerIndices.reduce((acc, idx) => acc + precips[idx], 0);
  const pWinter = winterIndices.reduce((acc, idx) => acc + precips[idx], 0);
  const pSDry = Math.min(...summerIndices.map((idx) => precips[idx]));
  const pSWet = Math.max(...summerIndices.map((idx) => precips[idx]));
  const pWDry = Math.min(...winterIndices.map((idx) => precips[idx]));
  const pWWet = Math.max(...winterIndices.map((idx) => precips[idx]));

  // Umbral de aridez P_threshold (mm) de Köppen-Geiger (Peel et al., 2007, Tabla 1)
  let pThreshold: number;
  if (map > 0 && pWinter >= 0.7 * map) {
    pThreshold = 20 * mat;
  } else if (map > 0 && pSummer >= 0.7 * map) {
    pThreshold = 20 * mat + 280;
  } else {
    pThreshold = 20 * mat + 140;
  }
  pThreshold = Math.max(0, pThreshold);

  const ref = 'Peel, M. C., Finlayson, B. L. & McMahon, T. A. (2007). Updated world map of the Köppen-Geiger climate classification. Hydrol. Earth Syst. Sci., 11, 1633–1644.';

  // 1. Grupo E (Polar): T_hot < 10 °C (tiene prioridad sobre B según Peel et al., 2007)
  if (tHot < 10) {
    const isEF = tHot <= 0;
    const code = isEF ? 'EF' : 'ET';
    return {
      code,
      name: isEF ? 'Polar glacial / Hielo perpetuo' : 'Polar de tundra',
      mainGroup: 'E',
      mainGroupLabel: 'E — Polar / Alta Montaña (Tmáx < 10 °C)',
      precipSubgroup: isEF ? 'F (glaciación permanente)' : 'T (tundra)',
      tempSubgroup: isEF ? 'T_mes más cálido ≤ 0 °C' : '0 °C < T_mes más cálido < 10 °C',
      aridityThresholdMm: round1(pThreshold),
      hemisphere,
      description: isEF
        ? 'Todos los meses registran temperatura media igual o inferior a 0 °C, con predominio de nieve y hielo permanente.'
        : 'El mes más cálido supera 0 °C pero se mantiene por debajo de 10 °C, característico de tundra polar o pisos alpinos.',
      bibliographicReference: ref,
    };
  }

  // 2. Grupo B (Árido / Seco): MAP < P_threshold
  if (map < pThreshold) {
    const isBW = map < 0.5 * pThreshold;
    const thirdLetter = mat >= 18 ? 'h' : 'k';
    const code = `B${isBW ? 'W' : 'S'}${thirdLetter}`;
    const nameMap: Record<string, string> = {
      BWh: 'Árido desértico cálido',
      BWk: 'Árido desértico frío',
      BSh: 'Semiárido estepario cálido',
      BSk: 'Semiárido estepario frío',
    };
    return {
      code,
      name: nameMap[code],
      mainGroup: 'B',
      mainGroupLabel: 'B — Seco / Árido (P < P_umbral)',
      precipSubgroup: isBW ? 'W (Desértico: P < 0.5·P_umbral)' : 'S (Estepario: 0.5·P_umbral ≤ P < P_umbral)',
      tempSubgroup: thirdLetter === 'h' ? 'h (Cálido: TMA ≥ 18 °C)' : 'k (Frío: TMA < 18 °C)',
      aridityThresholdMm: round1(pThreshold),
      hemisphere,
      description: `Precipitación anual (${round1(map)} mm) inferior al umbral de aridez de Köppen-Geiger (${round1(pThreshold)} mm) con temperatura media anual de ${round1(mat)} °C.`,
      bibliographicReference: ref,
    };
  }

  // 3. Grupo A (Tropical): T_cold >= 18 °C
  if (tCold >= 18) {
    let second = 'w';
    let precipLabel = 'w (Sabana tropical, estación seca invernal)';
    let name = 'Tropical de sabana con estación seca invernal';
    if (pDry >= 60) {
      second = 'f';
      precipLabel = 'f (Ecuatorial / Húmedo todo el año: P_min ≥ 60 mm)';
      name = 'Tropical ecuatorial lluvioso';
    } else if (pDry >= 100 - map / 25) {
      second = 'm';
      precipLabel = 'm (Monzónico: P_min ≥ 100 − P/25)';
      name = 'Tropical monzónico';
    } else if (pSDry < 60 && pSDry < pWDry) {
      second = 's';
      precipLabel = 's (Sabana tropical, estación seca en semestre cálido)';
      name = 'Tropical de sabana con verano seco';
    }
    const code = `A${second}`;
    return {
      code,
      name,
      mainGroup: 'A',
      mainGroupLabel: 'A — Tropical (T_mes más frío ≥ 18 °C)',
      precipSubgroup: precipLabel,
      tempSubgroup: 'Térmicamente isotropical (todos los meses ≥ 18 °C)',
      aridityThresholdMm: round1(pThreshold),
      hemisphere,
      description: `Clima tropical con temperatura del mes más frío de ${round1(tCold)} °C y precipitación anual de ${round1(map)} mm (mes más seco: ${round1(pDry)} mm).`,
      bibliographicReference: ref,
    };
  }

  // 4. Grupos C (Templado: 0 < T_cold < 18) y D (Continental: T_cold <= 0) según Peel et al. (2007)
  const mainGroup: 'C' | 'D' = tCold > 0 ? 'C' : 'D';
  let second: 's' | 'w' | 'f' = 'f';
  let precipSubgroup = 'f (Sin estación seca definida)';
  if (pSDry < 40 && pSDry < pWWet / 3) {
    second = 's';
    precipSubgroup = 's (Verano seco: P_sdry < 40 mm y < P_wwet/3)';
  } else if (pWDry < pSWet / 10) {
    second = 'w';
    precipSubgroup = 'w (Invierno seco: P_wdry < P_swet/10)';
  }

  let third: 'a' | 'b' | 'c' | 'd' = 'c';
  let tempSubgroup = 'c (Verano frío: 1–3 meses ≥ 10 °C)';
  if (tHot >= 22) {
    third = 'a';
    tempSubgroup = 'a (Verano cálido: T_hot ≥ 22 °C)';
  } else if (tMon10 >= 4) {
    third = 'b';
    tempSubgroup = 'b (Verano templado: ≥ 4 meses ≥ 10 °C)';
  } else if (mainGroup === 'D' && tCold < -38) {
    third = 'd';
    tempSubgroup = 'd (Invierno extremadamente frío: T_cold < −38 °C)';
  }

  const code = `${mainGroup}${second}${third}`;
  const groupWord = mainGroup === 'C' ? 'Templado' : 'Continental / Frío';
  const precipWord =
    second === 'f'
      ? 'sin estación seca'
      : second === 'w'
        ? 'con invierno seco'
        : 'con verano seco (mediterráneo)';
  const summerWord =
    third === 'a'
      ? 'y verano cálido'
      : third === 'b'
        ? 'y verano templado'
        : third === 'd'
          ? 'e invierno muy frío'
          : 'y verano fresco/subpolar';

  return {
    code,
    name: `${groupWord} ${precipWord} ${summerWord}`,
    mainGroup,
    mainGroupLabel:
      mainGroup === 'C'
        ? 'C — Templado (0 °C < T_mes más frío < 18 °C)'
        : 'D — Continental / Frío (T_mes más frío ≤ 0 °C, T_máx ≥ 10 °C)',
    precipSubgroup,
    tempSubgroup,
    aridityThresholdMm: round1(pThreshold),
    hemisphere,
    description: `Clasificación internacional Köppen-Geiger (Peel et al., 2007): T_frío = ${round1(tCold)} °C, T_cálido = ${round1(tHot)} °C, precipitación anual = ${round1(map)} mm.`,
    bibliographicReference: ref,
  };
}

// ============================================================================
// 2. DETECCIÓN CÍCLICA DE PERIODOS CONSECUTIVOS (incluye cruce Dic → Ene)
// ============================================================================

export function detectCyclicPeriods(
  flags: boolean[],
  monthNames: string[] = MONTH_SHORT_NAMES
): ConsecutiveMonthPeriod[] {
  if (flags.length !== 12) return [];

  const trueCount = flags.filter(Boolean).length;
  if (trueCount === 0) return [];

  if (trueCount === 12) {
    return [
      {
        startMonthIndex: 0,
        endMonthIndex: 11,
        startMonth: monthNames[0],
        endMonth: monthNames[11],
        lengthMonths: 12,
        wrapsYearBoundary: false,
        label: `${monthNames[0]}–${monthNames[11]} (12 meses, año completo)`,
      },
    ];
  }

  // Iniciar el recorrido desde el primer mes en FALSE para que cualquier bloque que cruce Dic->Ene quede unido
  const firstFalseIdx = flags.findIndex((f) => !f);
  const periods: ConsecutiveMonthPeriod[] = [];

  let inRun = false;
  let runStart = -1;
  let runLen = 0;

  for (let offset = 0; offset < 12; offset++) {
    const idx = (firstFalseIdx + offset) % 12;
    if (flags[idx]) {
      if (!inRun) {
        inRun = true;
        runStart = idx;
        runLen = 1;
      } else {
        runLen += 1;
      }
    } else if (inRun) {
      const endIdx = (runStart + runLen - 1) % 12;
      const wraps = runStart > endIdx;
      const startName = monthNames[runStart];
      const endName = monthNames[endIdx];
      periods.push({
        startMonthIndex: runStart,
        endMonthIndex: endIdx,
        startMonth: startName,
        endMonth: endName,
        lengthMonths: runLen,
        wrapsYearBoundary: wraps,
        label:
          runLen === 1
            ? `${startName} (1 mes)`
            : `${startName}–${endName} (${runLen} meses${wraps ? ', cruza Dic–Ene' : ''})`,
      });
      inRun = false;
      runLen = 0;
    }
  }

  if (inRun) {
    const endIdx = (runStart + runLen - 1) % 12;
    const wraps = runStart > endIdx;
    const startName = monthNames[runStart];
    const endName = monthNames[endIdx];
    periods.push({
      startMonthIndex: runStart,
      endMonthIndex: endIdx,
      startMonth: startName,
      endMonth: endName,
      lengthMonths: runLen,
      wrapsYearBoundary: wraps,
      label:
        runLen === 1
          ? `${startName} (1 mes)`
          : `${startName}–${endName} (${runLen} meses${wraps ? ', cruza Dic–Ene' : ''})`,
    });
  }

  // Ordenar cronológicamente por mes de inicio (o primero el periodo que cruza Dic–Ene)
  periods.sort((a, b) => a.startMonthIndex - b.startMonthIndex);
  return periods;
}

// ============================================================================
// 3. ANÁLISIS OMBROTÉRMICO (BAGNOULS-GAUSSEN P = 2T & WALTER-LIETH)
// ============================================================================

export function computeOmbrothermicAnalysis(monthly: MonthlyClimate[]): OmbrothermicAnalysis | null {
  if (!Array.isArray(monthly) || monthly.length !== 12) return null;

  const months: OmbrothermicMonthData[] = [];
  const equalityBoundaryMonths: string[] = [];
  let hasSubZeroMonths = false;

  for (let i = 0; i < 12; i++) {
    const m = monthly[i];
    if (!Number.isFinite(m.tempAvg) || !Number.isFinite(m.precipitationMm) || m.precipitationMm < 0) {
      return null;
    }
    const label = m.month || MONTH_SHORT_NAMES[i];
    const twoT = round2(2 * m.tempAvg);
    const isSubZeroTemp = m.tempAvg < 0;
    if (isSubZeroTemp) hasSubZeroMonths = true;

    // Criterio Bagnouls-Gaussen (1953): mes seco si P <= 2T.
    // Nota de dominio: si T < 0 °C, 2T < 0 mientras P >= 0, por lo que P > 2T y el mes NO se clasifica
    // como ombrotérmicamente seco (en condiciones bajo cero la limitación es térmica, no de sequedad P <= 2T).
    // En la frontera exacta P = 2T (incluyendo T = 0 °C y P = 0 mm), la condición P <= 2T lo incluye como mes seco.
    const diff = twoT - m.precipitationMm;
    const isEqualityBoundary = Math.abs(diff) < 1e-6;
    const isDry = !isSubZeroTemp && m.precipitationMm <= 2 * m.tempAvg + 1e-9;
    if (isEqualityBoundary) equalityBoundaryMonths.push(label);

    const ombrothermicDeficitMm = isSubZeroTemp
      ? 0
      : round1(Math.max(0, 2 * m.tempAvg - m.precipitationMm));

    const walterLiethRegime: 'dry' | 'humid' | 'perhumid' = isDry
      ? 'dry'
      : m.precipitationMm > 100
        ? 'perhumid'
        : 'humid';

    months.push({
      monthIndex: i,
      month: label,
      tempAvg: round1(m.tempAvg),
      precipitationMm: round1(m.precipitationMm),
      twoT: round1(twoT),
      isDry,
      isEqualityBoundary,
      isSubZeroTemp,
      ombrothermicDeficitMm,
      walterLiethRegime,
    });
  }

  const dryFlags = months.map((m) => m.isDry);
  const dryMonthsCount = dryFlags.filter(Boolean).length;
  const nonDryMonthsCount = 12 - dryMonthsCount;
  const dryMonthsPercentage = round1((dryMonthsCount / 12) * 100);

  const dryPeriods = detectCyclicPeriods(
    dryFlags,
    months.map((m) => m.month)
  );
  const maxConsecutiveDryMonths = dryPeriods.reduce(
    (max, p) => Math.max(max, p.lengthMonths),
    0
  );

  const cumulativeOmbrothermicDeficitMm = round1(
    months.reduce((acc, m) => acc + m.ombrothermicDeficitMm, 0)
  );

  let peakDeficitMonth: OmbrothermicAnalysis['peakDeficitMonth'] = null;
  for (const m of months) {
    if (
      m.ombrothermicDeficitMm > 0 &&
      (peakDeficitMonth === null || m.ombrothermicDeficitMm > peakDeficitMonth.deficitMm)
    ) {
      peakDeficitMonth = {
        monthIndex: m.monthIndex,
        month: m.month,
        deficitMm: m.ombrothermicDeficitMm,
      };
    }
  }

  return {
    months,
    dryMonthsCount,
    nonDryMonthsCount,
    dryMonthsPercentage,
    dryPeriodsCount: dryPeriods.length,
    dryPeriods,
    maxConsecutiveDryMonths,
    peakDeficitMonth,
    cumulativeOmbrothermicDeficitMm,
    hasSubZeroMonths,
    equalityBoundaryMonths,
    methodologyNote:
      'Criterio ombrotérmico de Bagnouls y Gaussen (1953) con relación de escalas P = 2T (P en mm, T media en °C). Se clasifica como mes seco todo aquel con P ≤ 2T (incluyendo la frontera exacta P = 2T). Para temperaturas medias T < 0 °C, 2T es negativo y P ≥ 0, por lo que no se clasifica como seco ni genera déficit ombrotérmico positivo (limitación térmica invernal).',
    physicalDeficitDisclaimer:
      'Aviso metodológico: El déficit ombrotérmico (máx[0, 2T − P]) es un índice bioclimático empírico derivado únicamente de temperatura y precipitación; NO representa un déficit hídrico físico ni sustituye el balance basado en evapotranspiración de referencia (ET₀) o balance hídrico del suelo.',
  };
}

// ============================================================================
// 4. EVAPOTRANSPIRACIÓN (FAO-56 Open-Meteo, Thornthwaite, Hargreaves-Samani)
//    Sin sustituciones silenciosas entre métodos.
// ============================================================================

/**
 * Calcula radiación extraterrestre Ra (mm/día equivalente de agua evaporada) y duración astronómica
 * media del día N (horas) para una latitud y día juliano dados (Allen et al., FAO-56, Ec. 21–25).
 */
export function computeExtraterrestrialRadiationAndDaylight(
  latDeg: number,
  dayOfYear: number
): { raMmPerDay: number; daylightHours: number } {
  // Limitar latitud a ±66.5° para evitar singularidades polares en acos(-tan(phi)*tan(delta))
  const clampedLat = Math.max(-66.4, Math.min(66.4, latDeg));
  const phi = clampedLat * DEG2RAD;
  const dr = 1 + 0.033 * Math.cos(((2 * Math.PI) / 365) * dayOfYear);
  const delta = 0.409 * Math.sin(((2 * Math.PI) / 365) * dayOfYear - 1.39);
  const x = Math.max(-1, Math.min(1, -Math.tan(phi) * Math.tan(delta)));
  const omegaS = Math.acos(x);

  const gsc = 0.082; // MJ m-2 min-1
  const raMj =
    ((24 * 60) / Math.PI) *
    gsc *
    dr *
    (omegaS * Math.sin(phi) * Math.sin(delta) +
      Math.cos(phi) * Math.cos(delta) * Math.sin(omegaS));

  // Conversión 1 MJ m-2 día-1 = 0.408 mm día-1 (lambda = 2.45 MJ kg-1)
  const raMmPerDay = Math.max(0, raMj * 0.408);
  const daylightHours = (24 / Math.PI) * omegaS;

  return { raMmPerDay, daylightHours };
}

/**
 * Construye las 3 series independientes de evapotranspiración:
 * 1) FAO-56 Penman-Monteith (ET₀ de referencia) directa de Open-Meteo Historical Archive (1991–2020).
 * 2) Thornthwaite (1948) — ETP empírica basada en temperatura media y fotoperiodo por latitud.
 * 3) Hargreaves-Samani (1985) — ETP basada en Tmedia, Tmáx, Tmín y radiación extraterrestre Ra.
 * Nunca sustituye silenciosamente un método por otro.
 */
export function computeAllEt0Methods(
  monthly: MonthlyClimate[],
  lat: number,
  sourceMetadata?: ClimateSourceMetadata
): AllEt0MethodsResult {
  const periodLabel = sourceMetadata?.period || 'Normal OMM 1991–2020 (30 años)';
  const has12Months = Array.isArray(monthly) && monthly.length === 12;

  // --- 1. FAO-56 Penman-Monteith (Open-Meteo et0_fao_evapotranspiration) ---
  let faoResult: Et0SeriesResult;
  if (!has12Months) {
    faoResult = {
      method: 'open_meteo_fao',
      label: 'FAO-56 Penman-Monteith (Open-Meteo ET₀)',
      shortLabel: 'FAO-56 (Open-Meteo)',
      quantityKind: 'reference_et0',
      quantityLabel: 'ET₀ de referencia (FAO-56)',
      status: 'unavailable',
      unavailableReason: 'No se dispone de los 12 meses de normales climatológicas.',
      monthlyMm: Array(12).fill(null),
      annualMm: null,
      period: periodLabel,
      source: 'Open-Meteo Historical Archive (et0_fao_evapotranspiration)',
      equationSummary: 'FAO-56 Penman-Monteith (acumulados mensuales por año → normales multianuales 1991–2020)',
      limitationNote:
        'ET₀ representa la evapotranspiración de referencia de un cultivo hipotético bien regado, NO la evapotranspiración real (ETa) del ecosistema.',
    };
  } else {
    const faoMonthly = monthly.map((m) =>
      typeof m.et0FaoMm === 'number' && Number.isFinite(m.et0FaoMm) && m.et0FaoMm >= 0
        ? round1(m.et0FaoMm)
        : null
    );
    const validYears = monthly.map((m) =>
      typeof m.validYearsEt0 === 'number' && Number.isFinite(m.validYearsEt0)
        ? m.validYearsEt0
        : null
    );
    const allFaoPresent = faoMonthly.every((v): v is number => v !== null);
    const nonNullYears = validYears.filter((y): y is number => y !== null);

    faoResult = {
      method: 'open_meteo_fao',
      label: 'FAO-56 Penman-Monteith (Open-Meteo ET₀)',
      shortLabel: 'FAO-56 (Open-Meteo)',
      quantityKind: 'reference_et0',
      quantityLabel: 'ET₀ de referencia (FAO-56)',
      status: allFaoPresent ? 'available' : 'unavailable',
      unavailableReason: allFaoPresent
        ? null
        : sourceMetadata?.isFallback
          ? 'La fuente activa de respaldo (NASA POWER / MERRA-2) no provee la variable diaria et0_fao_evapotranspiration de Open-Meteo. Seleccione explícitamente Thornthwaite o Hargreaves-Samani si desea una estimación alternativa.'
          : 'La serie histórica de Open-Meteo no devolvió suficientes años válidos de et0_fao_evapotranspiration para los 12 meses.',
      monthlyMm: faoMonthly,
      annualMm: allFaoPresent
        ? round1((faoMonthly as number[]).reduce((acc, v) => acc + v, 0))
        : null,
      validYearsMonthly: validYears,
      validYearsRange:
        nonNullYears.length === 12
          ? { min: Math.min(...nonNullYears), max: Math.max(...nonNullYears) }
          : null,
      period: periodLabel,
      source: `Open-Meteo Historical Archive (${sourceMetadata?.modelId || 'era5_seamless'} · et0_fao_evapotranspiration)`,
      equationSummary: 'FAO-56 Penman-Monteith diario acumulado mensualmente por año y promediado en 1991–2020',
      limitationNote:
        'ET₀ es evapotranspiración de referencia (superficie de pasto estándar bien abastecida de agua), NO evapotranspiración real (ETa).',
    };
  }

  // --- 2. Thornthwaite (1948) ---
  let thornthwaiteResult: Et0SeriesResult;
  if (
    !has12Months ||
    monthly.some((m) => !Number.isFinite(m.tempAvg)) ||
    !Number.isFinite(lat)
  ) {
    thornthwaiteResult = {
      method: 'thornthwaite',
      label: 'Thornthwaite (1948) — ETP Térmica',
      shortLabel: 'Thornthwaite',
      quantityKind: 'potential_etp',
      quantityLabel: 'ETP estimada (Thornthwaite)',
      status: 'unavailable',
      unavailableReason: 'Faltan normales mensuales válidas de temperatura media.',
      monthlyMm: Array(12).fill(null),
      annualMm: null,
      period: periodLabel,
      source: `Derivada de normales de temperatura media (${sourceMetadata?.providerName || 'reanálisis activo'})`,
      equationSummary: 'ETP = 16·(10·T/I)^a · (N/12)·(d/30), con I = Σ(max(0,T)/5)^1.514',
      limitationNote:
        'Método empírico basado solo en temperatura y fotoperiodo; suele subestimar la demanda evaporativa en climas áridos/ventosos y no equivale a ETa.',
    };
  } else {
    const heatIndexI = monthly.reduce((acc, m) => {
      if (m.tempAvg <= 0) return acc;
      return acc + Math.pow(m.tempAvg / 5, 1.514);
    }, 0);

    if (heatIndexI <= 0) {
      thornthwaiteResult = {
        method: 'thornthwaite',
        label: 'Thornthwaite (1948) — ETP Térmica',
        shortLabel: 'Thornthwaite',
        quantityKind: 'potential_etp',
        quantityLabel: 'ETP estimada (Thornthwaite)',
        status: 'unavailable',
        unavailableReason:
          'Índice de calor anual I = 0 (todos los meses con T media ≤ 0 °C); fuera del dominio válido de Thornthwaite.',
        monthlyMm: Array(12).fill(null),
        annualMm: null,
        period: periodLabel,
        source: `Derivada de normales de temperatura media (${sourceMetadata?.providerName || 'reanálisis activo'})`,
        equationSummary: 'ETP = 16·(10·T/I)^a · (N/12)·(d/30), con I = Σ(max(0,T)/5)^1.514',
        limitationNote:
          'Método empírico basado solo en temperatura y fotoperiodo; no es aplicable cuando todos los meses permanecen ≤ 0 °C.',
      };
    } else {
      const a =
        6.75e-7 * Math.pow(heatIndexI, 3) -
        7.71e-5 * Math.pow(heatIndexI, 2) +
        1.792e-2 * heatIndexI +
        0.49239;

      const monthlyThorn: number[] = monthly.map((m, idx) => {
        if (m.tempAvg <= 0) return 0;
        const days = WMO_DAYS_IN_MONTH[idx];
        const { daylightHours } = computeExtraterrestrialRadiationAndDaylight(lat, MID_MONTH_DOY[idx]);
        const kFactor = (daylightHours / 12) * (days / 30);
        // Corrección estándar de Thornthwaite / Willmott (1985) para T >= 26.5 °C
        const unadjusted =
          m.tempAvg < 26.5
            ? 16 * Math.pow((10 * m.tempAvg) / heatIndexI, a)
            : -415.85 + 32.24 * m.tempAvg - 0.43 * m.tempAvg * m.tempAvg;
        return round1(Math.max(0, unadjusted * kFactor));
      });

      const annualThorn = round1(monthlyThorn.reduce((acc, v) => acc + v, 0));

      thornthwaiteResult = {
        method: 'thornthwaite',
        label: 'Thornthwaite (1948) — ETP Térmica',
        shortLabel: 'Thornthwaite',
        quantityKind: 'potential_etp',
        quantityLabel: 'ETP estimada (Thornthwaite)',
        status: 'available',
        unavailableReason: null,
        monthlyMm: monthlyThorn,
        annualMm: annualThorn,
        period: periodLabel,
        source: `Calculada desde Tmedia mensual (${sourceMetadata?.providerName || 'reanálisis activo'}) y latitud ${lat.toFixed(2)}°`,
        equationSummary: `ETP = 16·(10·T/I)^a · (N/12)·(d/30) [I = ${round1(heatIndexI)}, a = ${round3(a)}]`,
        limitationNote:
          'Estimación térmica empírica (no es ET₀ FAO-56 ni ETa real); tiende a subestimar ETP en regiones áridas con baja humedad relativa o viento intenso.',
      };
    }
  }

  // --- 3. Hargreaves-Samani (1985) ---
  let hargreavesResult: Et0SeriesResult;
  const hasValidTempRange =
    has12Months &&
    Number.isFinite(lat) &&
    monthly.every(
      (m) =>
        Number.isFinite(m.tempAvg) &&
        Number.isFinite(m.tempMax) &&
        Number.isFinite(m.tempMin) &&
        m.tempMax >= m.tempMin
    );

  if (!hasValidTempRange) {
    hargreavesResult = {
      method: 'hargreaves_samani',
      label: 'Hargreaves-Samani (1985) — ETP Radiativo-Térmica',
      shortLabel: 'Hargreaves-Samani',
      quantityKind: 'potential_etp',
      quantityLabel: 'ETP estimada (Hargreaves-Samani)',
      status: 'unavailable',
      unavailableReason:
        'Se requieren normales mensuales válidas de temperatura media, máxima y mínima (Tmáx ≥ Tmín) para los 12 meses.',
      monthlyMm: Array(12).fill(null),
      annualMm: null,
      period: periodLabel,
      source: `Derivada de Tmedia, Tmáx, Tmín y radiación extraterrestre Ra`,
      equationSummary: 'ET0 = 0.0023 · Ra · (Tmedia + 17.8) · √(Tmáx − Tmín) · días',
      limitationNote:
        'Estimación empírica basada en radiación extraterrestre y amplitud térmica diurna; no incorpora viento ni humedad relativa explícitamente.',
    };
  } else {
    const usesEstimatedTempRange =
      sourceMetadata?.tempRangeMethod === 'diurnal_range_derived' ||
      monthly.some((m) => m.isTempRangeEstimated);

    const monthlyHarg: number[] = monthly.map((m, idx) => {
      if (m.tempAvg + 17.8 <= 0) return 0;
      const days = WMO_DAYS_IN_MONTH[idx];
      const { raMmPerDay } = computeExtraterrestrialRadiationAndDaylight(lat, MID_MONTH_DOY[idx]);
      const td = Math.max(0, m.tempMax - m.tempMin);
      const dailyEt = 0.0023 * raMmPerDay * (m.tempAvg + 17.8) * Math.sqrt(td);
      return round1(Math.max(0, dailyEt * days));
    });

    const annualHarg = round1(monthlyHarg.reduce((acc, v) => acc + v, 0));

    if (annualHarg <= 0) {
      hargreavesResult = {
        method: 'hargreaves_samani',
        label: 'Hargreaves-Samani (1985) — ETP Radiativo-Térmica',
        shortLabel: 'Hargreaves-Samani',
        quantityKind: 'potential_etp',
        quantityLabel: 'ETP estimada (Hargreaves-Samani)',
        status: 'unavailable',
        unavailableReason:
          'Todos los meses registran Tmedia ≤ −17.8 °C o amplitud térmica nula; fuera del dominio válido de Hargreaves-Samani.',
        monthlyMm: Array(12).fill(null),
        annualMm: null,
        period: periodLabel,
        source: `Calculada desde Tmedia/Tmáx/Tmín (${sourceMetadata?.providerName || 'reanálisis activo'}) y Ra(lat=${lat.toFixed(2)}°)`,
        equationSummary: 'ETP = 0.0023 · Ra · (Tmedia + 17.8) · √(Tmáx − Tmín) · días',
        limitationNote:
          'Fuera del dominio térmico válido para Hargreaves-Samani.',
        usesEstimatedTempRange,
      };
    } else {
      hargreavesResult = {
        method: 'hargreaves_samani',
        label: 'Hargreaves-Samani (1985) — ETP Radiativo-Térmica',
        shortLabel: 'Hargreaves-Samani',
        quantityKind: 'potential_etp',
        quantityLabel: 'ETP estimada (Hargreaves-Samani)',
        status: 'available',
        unavailableReason: null,
        monthlyMm: monthlyHarg,
        annualMm: annualHarg,
        period: periodLabel,
        source: `Calculada desde Tmedia/Tmáx/Tmín (${sourceMetadata?.providerName || 'reanálisis activo'}) y Ra(lat=${lat.toFixed(2)}°)`,
        equationSummary: 'ETP = 0.0023 · Ra · (Tmedia + 17.8) · √(Tmáx − Tmín) · días',
        limitationNote: usesEstimatedTempRange
          ? 'Atención: las temperaturas máxima y mínima proceden de estimaciones derivadas (NASA POWER T2M ± T2M_RANGE/2). Además, Hargreaves-Samani es una estimación empírica que no sustituye a ET₀ Penman-Monteith ni representa ETa real.'
          : 'Estimación empírica radiativo-térmica (no es ETa real); puede sobreestimar ligeramente en costas húmedas o subestimar en zonas muy ventosas respecto a FAO-56 Penman-Monteith.',
        usesEstimatedTempRange,
      };
    }
  }

  return {
    open_meteo_fao: faoResult,
    thornthwaite: thornthwaiteResult,
    hargreaves_samani: hargreavesResult,
  };
}

// ============================================================================
// 5. ÍNDICES DE ARIDEZ INDEPENDIENTES (De Martonne, Lang, UNEP)
// ============================================================================

export const DE_MARTONNE_BANDS: AridityThresholdBand[] = [
  { label: 'Hiperárido / Desértico', range: '< 5', colorHex: '#991b1b' },
  { label: 'Árido', range: '5 – < 10', colorHex: '#dc2626' },
  { label: 'Semiárido', range: '10 – < 20', colorHex: '#ea580c' },
  { label: 'Subhúmedo / Mediterráneo', range: '20 – < 30', colorHex: '#ca8a04' },
  { label: 'Húmedo', range: '30 – < 60', colorHex: '#16a34a' },
  { label: 'Perhúmedo', range: '≥ 60', colorHex: '#0284c7' },
];

export const LANG_BANDS: AridityThresholdBand[] = [
  { label: 'Árido / Desértico', range: '< 40', colorHex: '#dc2626' },
  { label: 'Semiárido / Estepario', range: '40 – < 60', colorHex: '#ea580c' },
  { label: 'Subhúmedo / Sabana-Bosque claro', range: '60 – < 100', colorHex: '#ca8a04' },
  { label: 'Húmedo / Bosque denso', range: '100 – < 160', colorHex: '#16a34a' },
  { label: 'Perhúmedo', range: '≥ 160', colorHex: '#0284c7' },
];

export const UNEP_BANDS: AridityThresholdBand[] = [
  { label: 'Hiperárido', range: '< 0.05', colorHex: '#991b1b' },
  { label: 'Árido', range: '0.05 – < 0.20', colorHex: '#dc2626' },
  { label: 'Semiárido', range: '0.20 – < 0.50', colorHex: '#ea580c' },
  { label: 'Subhúmedo seco', range: '0.50 – < 0.65', colorHex: '#ca8a04' },
  { label: 'Fuera de las categorías de tierras secas', range: '≥ 0.65', colorHex: '#0284c7' },
];

export function classifyUnepAridityIndex(ia: number): {
  category: string;
  categoryCode: string;
  colorHex: string;
  scalePosition01: number;
} {
  if (ia < 0.05) {
    return {
      category: 'Hiperárido',
      categoryCode: 'HA',
      colorHex: '#991b1b',
      scalePosition01: clamp01((ia / 0.05) * 0.15),
    };
  }
  if (ia < 0.2) {
    return {
      category: 'Árido',
      categoryCode: 'A',
      colorHex: '#dc2626',
      scalePosition01: clamp01(0.15 + ((ia - 0.05) / 0.15) * 0.2),
    };
  }
  if (ia < 0.5) {
    return {
      category: 'Semiárido',
      categoryCode: 'SA',
      colorHex: '#ea580c',
      scalePosition01: clamp01(0.35 + ((ia - 0.2) / 0.3) * 0.25),
    };
  }
  if (ia < 0.65) {
    return {
      category: 'Subhúmedo seco',
      categoryCode: 'SHS',
      colorHex: '#ca8a04',
      scalePosition01: clamp01(0.6 + ((ia - 0.5) / 0.15) * 0.15),
    };
  }
  return {
    category: 'Fuera de las categorías de tierras secas',
    categoryCode: 'NH',
    colorHex: '#0284c7',
    scalePosition01: clamp01(0.75 + Math.min(1, (ia - 0.65) / 1.35) * 0.25),
  };
}

export function computeDeMartonneIndex(
  annualPrecipMm: number | null,
  annualMeanTempC: number | null,
  sourceDescription: string
): AridityIndexResult {
  const base = {
    id: 'de_martonne' as const,
    name: 'Índice de Aridez de De Martonne',
    symbol: 'IDM',
    equation: 'IDM = P / (T + 10)',
    units: 'mm · °C⁻¹',
    validDomainDescription: 'Válido únicamente para P ≥ 0 mm y temperatura media anual T > −10 °C (denominador T + 10 > 0).',
    sourceDescription,
    reference: 'De Martonne, E. (1926). Une nouvelle fonction climatologique: L’indice d’aridité. La Météorologie, 2, 449–458.',
    thresholds: DE_MARTONNE_BANDS,
  };

  if (
    annualPrecipMm === null ||
    annualMeanTempC === null ||
    !Number.isFinite(annualPrecipMm) ||
    !Number.isFinite(annualMeanTempC) ||
    annualPrecipMm < 0
  ) {
    return {
      ...base,
      value: null,
      status: 'missing_data',
      category: null,
      categoryCode: null,
      colorHex: '#64748b',
      scalePosition01: null,
      invalidReason: 'Datos anuales de precipitación o temperatura no disponibles.',
    };
  }

  const denom = annualMeanTempC + 10;
  if (denom <= 0) {
    return {
      ...base,
      value: null,
      status: 'invalid_domain',
      category: null,
      categoryCode: null,
      colorHex: '#64748b',
      scalePosition01: null,
      invalidReason: `Fuera de dominio válido: T + 10 = ${round1(denom)} °C (≤ 0). No se calcula IDM para temperaturas medias anuales ≤ −10 °C.`,
    };
  }

  const val = round2(annualPrecipMm / denom);
  let category: string;
  let categoryCode: string;
  let colorHex: string;
  let scalePosition01: number;

  if (val < 5) {
    category = 'Hiperárido / Desértico';
    categoryCode = 'HA';
    colorHex = '#991b1b';
    scalePosition01 = clamp01((val / 5) * 0.14);
  } else if (val < 10) {
    category = 'Árido';
    categoryCode = 'A';
    colorHex = '#dc2626';
    scalePosition01 = clamp01(0.14 + ((val - 5) / 5) * 0.14);
  } else if (val < 20) {
    category = 'Semiárido';
    categoryCode = 'SA';
    colorHex = '#ea580c';
    scalePosition01 = clamp01(0.28 + ((val - 10) / 10) * 0.2);
  } else if (val < 30) {
    category = 'Subhúmedo / Mediterráneo';
    categoryCode = 'SH';
    colorHex = '#ca8a04';
    scalePosition01 = clamp01(0.48 + ((val - 20) / 10) * 0.16);
  } else if (val < 60) {
    category = 'Húmedo';
    categoryCode = 'H';
    colorHex = '#16a34a';
    scalePosition01 = clamp01(0.64 + ((val - 30) / 30) * 0.22);
  } else {
    category = 'Perhúmedo';
    categoryCode = 'PH';
    colorHex = '#0284c7';
    scalePosition01 = clamp01(0.86 + Math.min(1, (val - 60) / 60) * 0.14);
  }

  return {
    ...base,
    value: val,
    status: 'valid',
    category,
    categoryCode,
    colorHex,
    scalePosition01,
    invalidReason: null,
  };
}

export function computeLangIndex(
  annualPrecipMm: number | null,
  annualMeanTempC: number | null,
  sourceDescription: string
): AridityIndexResult {
  const base = {
    id: 'lang' as const,
    name: 'Índice Pluviométrico de Lang',
    symbol: 'IL',
    equation: 'IL = P / T',
    units: 'mm · °C⁻¹',
    validDomainDescription: 'Válido únicamente para P ≥ 0 mm y temperatura media anual T > 0 °C (denominador estrictamente positivo).',
    sourceDescription,
    reference: 'Lang, R. (1915, 1920). Verwitterung und Bodenbildung als Einführung in die Bodenkunde. Schweizerbart, Stuttgart.',
    thresholds: LANG_BANDS,
  };

  if (
    annualPrecipMm === null ||
    annualMeanTempC === null ||
    !Number.isFinite(annualPrecipMm) ||
    !Number.isFinite(annualMeanTempC) ||
    annualPrecipMm < 0
  ) {
    return {
      ...base,
      value: null,
      status: 'missing_data',
      category: null,
      categoryCode: null,
      colorHex: '#64748b',
      scalePosition01: null,
      invalidReason: 'Datos anuales de precipitación o temperatura no disponibles.',
    };
  }

  if (annualMeanTempC <= 0) {
    return {
      ...base,
      value: null,
      status: 'invalid_domain',
      category: null,
      categoryCode: null,
      colorHex: '#64748b',
      scalePosition01: null,
      invalidReason: `Fuera de dominio válido: T = ${round1(annualMeanTempC)} °C (≤ 0 °C). El índice de Lang no es aplicable cuando T ≤ 0 °C.`,
    };
  }

  const val = round2(annualPrecipMm / annualMeanTempC);
  let category: string;
  let categoryCode: string;
  let colorHex: string;
  let scalePosition01: number;

  if (val < 40) {
    category = 'Árido / Desértico';
    categoryCode = 'A';
    colorHex = '#dc2626';
    scalePosition01 = clamp01((val / 40) * 0.22);
  } else if (val < 60) {
    category = 'Semiárido / Estepario';
    categoryCode = 'SA';
    colorHex = '#ea580c';
    scalePosition01 = clamp01(0.22 + ((val - 40) / 20) * 0.2);
  } else if (val < 100) {
    category = 'Subhúmedo / Sabana-Bosque claro';
    categoryCode = 'SH';
    colorHex = '#ca8a04';
    scalePosition01 = clamp01(0.42 + ((val - 60) / 40) * 0.22);
  } else if (val < 160) {
    category = 'Húmedo / Bosque denso';
    categoryCode = 'H';
    colorHex = '#16a34a';
    scalePosition01 = clamp01(0.64 + ((val - 100) / 60) * 0.22);
  } else {
    category = 'Perhúmedo';
    categoryCode = 'PH';
    colorHex = '#0284c7';
    scalePosition01 = clamp01(0.86 + Math.min(1, (val - 160) / 140) * 0.14);
  }

  return {
    ...base,
    value: val,
    status: 'valid',
    category,
    categoryCode,
    colorHex,
    scalePosition01,
    invalidReason: null,
  };
}

export function computeUnepAridityIndex(
  annualPrecipMm: number | null,
  et0Series: Et0SeriesResult
): AridityIndexResult {
  const base = {
    id: 'unep' as const,
    name: 'Índice de Aridez UNEP',
    symbol: 'IA',
    equation: 'IA = P / ETP',
    units: 'Adimensional (mm · mm⁻¹)',
    validDomainDescription: 'Válido únicamente para P ≥ 0 mm y ETP (o ET₀) anual > 0 mm en el mismo periodo climatológico.',
    sourceDescription: `Precipitación anual (${et0Series.period}) ÷ ${et0Series.label}`,
    reference: 'UNEP (1992, 1997). World Atlas of Desertification. United Nations Environment Programme, Nairobi / Arnold, Londres.',
    thresholds: UNEP_BANDS,
  };

  if (
    annualPrecipMm === null ||
    !Number.isFinite(annualPrecipMm) ||
    annualPrecipMm < 0 ||
    et0Series.status !== 'available' ||
    et0Series.annualMm === null
  ) {
    return {
      ...base,
      value: null,
      status: 'missing_data',
      category: null,
      categoryCode: null,
      colorHex: '#64748b',
      scalePosition01: null,
      invalidReason:
        et0Series.unavailableReason ||
        'No se dispone de evapotranspiración anual válida para el método seleccionado.',
    };
  }

  if (et0Series.annualMm <= 0) {
    return {
      ...base,
      value: null,
      status: 'invalid_domain',
      category: null,
      categoryCode: null,
      colorHex: '#64748b',
      scalePosition01: null,
      invalidReason: `Fuera de dominio válido: ETP anual = ${et0Series.annualMm} mm (≤ 0).`,
    };
  }

  const val = round3(annualPrecipMm / et0Series.annualMm);
  const classified = classifyUnepAridityIndex(val);

  return {
    ...base,
    value: val,
    status: 'valid',
    category: classified.category,
    categoryCode: classified.categoryCode,
    colorHex: classified.colorHex,
    scalePosition01: classified.scalePosition01,
    invalidReason: null,
  };
}

export function computeAridityAnalysis(
  annualPrecipMm: number | null,
  annualMeanTempC: number | null,
  et0Series: Et0SeriesResult,
  sourceDescription: string
): AridityAnalysis {
  return {
    deMartonne: computeDeMartonneIndex(annualPrecipMm, annualMeanTempC, sourceDescription),
    lang: computeLangIndex(annualPrecipMm, annualMeanTempC, sourceDescription),
    unep: computeUnepAridityIndex(annualPrecipMm, et0Series),
    et0MethodUsed: et0Series.method,
    et0MethodLabel: et0Series.label,
    et0AnnualMm: et0Series.status === 'available' ? et0Series.annualMm : null,
    aridityVsDroughtNote:
      'Distinción conceptual obligatoria: La aridez climática es una característica estructural y permanente del clima de una región evaluada sobre normales multianuales (30 años, p. ej. 1991–2020), mientras que la sequía meteorológica es una anomalía temporal y transitoria de déficit de precipitación respecto a la normal de cualquier clima (incluidos climas húmedos). Asimismo, los índices de De Martonne, Lang y UNEP responden a formulaciones distintas y no deben equipararse entre sí ni confundirse con las clasificaciones de Köppen-Geiger o Enriqueta García.',
  };
}

// ============================================================================
// 6. BALANCE HÍDRICO CLIMÁTICO (BH = P − ETP)
// ============================================================================

export function computeClimaticWaterBalance(
  monthly: MonthlyClimate[],
  et0Series: Et0SeriesResult
): WaterBalanceAnalysis {
  const soilBalanceDisclaimer =
    'Alcance metodológico: El balance hídrico climático (BH = P − ETP) compara únicamente el aporte pluvial mensual con la demanda evaporativa atmosférica potencial/de referencia. NO constituye un balance hídrico completo del suelo, ya que no modela capacidad de campo, reserva útil edáfica, infiltración, escorrentía superficial, percolación profunda ni evapotranspiración real (ETa).';

  const has12 = Array.isArray(monthly) && monthly.length === 12;
  const annualPrecipMm = has12
    ? round1(monthly.reduce((acc, m) => acc + (Number.isFinite(m.precipitationMm) ? m.precipitationMm : 0), 0))
    : 0;

  if (!has12 || et0Series.status !== 'available' || et0Series.annualMm === null) {
    return {
      method: et0Series.method,
      methodLabel: et0Series.label,
      quantityLabel: et0Series.quantityLabel,
      available: false,
      unavailableReason:
        et0Series.unavailableReason ||
        'No se dispone de datos mensuales válidos de evapotranspiración para calcular el balance hídrico climático.',
      months: has12
        ? monthly.map((m, idx) => ({
            monthIndex: idx,
            month: m.month || MONTH_SHORT_NAMES[idx],
            precipitationMm: round1(m.precipitationMm),
            etpMm: null,
            balanceMm: null,
            potentialDeficitMm: null,
            potentialSurplusMm: null,
            hasDeficit: false,
          }))
        : [],
      annualPrecipMm,
      annualEtpMm: null,
      annualCumulativeDeficitMm: null,
      annualCumulativeSurplusMm: null,
      annualClimateBalanceMm: null,
      deficitMonthsCount: null,
      deficitPeriods: [],
      maxConsecutiveDeficitMonths: null,
      soilBalanceDisclaimer,
    };
  }

  const months: WaterBalanceMonth[] = monthly.map((m, idx) => {
    const etp = et0Series.monthlyMm[idx];
    if (etp === null || !Number.isFinite(etp) || !Number.isFinite(m.precipitationMm)) {
      return {
        monthIndex: idx,
        month: m.month || MONTH_SHORT_NAMES[idx],
        precipitationMm: round1(m.precipitationMm),
        etpMm: null,
        balanceMm: null,
        potentialDeficitMm: null,
        potentialSurplusMm: null,
        hasDeficit: false,
      };
    }
    const bh = round1(m.precipitationMm - etp);
    const deficit = round1(Math.max(0, etp - m.precipitationMm));
    const surplus = round1(Math.max(0, m.precipitationMm - etp));
    return {
      monthIndex: idx,
      month: m.month || MONTH_SHORT_NAMES[idx],
      precipitationMm: round1(m.precipitationMm),
      etpMm: round1(etp),
      balanceMm: bh,
      potentialDeficitMm: deficit,
      potentialSurplusMm: surplus,
      hasDeficit: etp > m.precipitationMm + 1e-9,
    };
  });

  const allComplete = months.every((m) => m.balanceMm !== null);
  if (!allComplete) {
    return {
      method: et0Series.method,
      methodLabel: et0Series.label,
      quantityLabel: et0Series.quantityLabel,
      available: false,
      unavailableReason: 'Existen meses sin datos válidos de evapotranspiración o precipitación.',
      months,
      annualPrecipMm,
      annualEtpMm: null,
      annualCumulativeDeficitMm: null,
      annualCumulativeSurplusMm: null,
      annualClimateBalanceMm: null,
      deficitMonthsCount: null,
      deficitPeriods: [],
      maxConsecutiveDeficitMonths: null,
      soilBalanceDisclaimer,
    };
  }

  const annualEtpMm = round1(months.reduce((acc, m) => acc + (m.etpMm as number), 0));
  const annualCumulativeDeficitMm = round1(
    months.reduce((acc, m) => acc + (m.potentialDeficitMm as number), 0)
  );
  const annualCumulativeSurplusMm = round1(
    months.reduce((acc, m) => acc + (m.potentialSurplusMm as number), 0)
  );
  const annualClimateBalanceMm = round1(annualPrecipMm - annualEtpMm);
  const deficitFlags = months.map((m) => m.hasDeficit);
  const deficitMonthsCount = deficitFlags.filter(Boolean).length;
  const deficitPeriods = detectCyclicPeriods(
    deficitFlags,
    months.map((m) => m.month)
  );
  const maxConsecutiveDeficitMonths = deficitPeriods.reduce(
    (max, p) => Math.max(max, p.lengthMonths),
    0
  );

  return {
    method: et0Series.method,
    methodLabel: et0Series.label,
    quantityLabel: et0Series.quantityLabel,
    available: true,
    unavailableReason: null,
    months,
    annualPrecipMm,
    annualEtpMm,
    annualCumulativeDeficitMm,
    annualCumulativeSurplusMm,
    annualClimateBalanceMm,
    deficitMonthsCount,
    deficitPeriods,
    maxConsecutiveDeficitMonths,
    soilBalanceDisclaimer,
  };
}

export function getDefaultEt0Method(et0Methods: AllEt0MethodsResult): Et0Method {
  // Por rigor metodológico, la opción predeterminada es siempre FAO-56 Penman-Monteith (Open-Meteo).
  // No sustituimos silenciosamente por otro método si FAO-56 no está disponible: se muestra N/D y el usuario elige explícitamente.
  void et0Methods;
  return 'open_meteo_fao';
}
