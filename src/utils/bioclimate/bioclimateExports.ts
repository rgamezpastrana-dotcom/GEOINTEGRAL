import type { LocationReport } from '../../types';
import type {
  AridityAnalysis,
  Et0Method,
  GlobalAridityV3Sample,
  OmbrothermicAnalysis,
  WaterBalanceAnalysis,
} from '../../types/bioclimate';
import {
  OUT_OF_MEXICO_GARCIA_NOTICE,
  isPointInMexicoTerritory,
} from '../climateAndElevation';
import {
  classifyKoppenGeiger,
  computeAllEt0Methods,
  computeAridityAnalysis,
  computeClimaticWaterBalance,
  computeOmbrothermicAnalysis,
} from './bioclimateAnalysis';

export interface BioclimateExportContext {
  selectedEt0Method: Et0Method;
  globalAriditySample?: GlobalAridityV3Sample | null;
}

const MONTH_FULL = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

function csvCell(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return '""';
  const s = String(val).replace(/"/g, '""');
  return `"${s}"`;
}

/**
 * Construye el contenido CSV estructurado (con BOM UTF-8 al descargar) del módulo
 * de Análisis Climatológico y Bioclimático, incluyendo metadatos completos, clasificaciones
 * independientes, indicadores ombrotérmicos, índices de aridez, métodos de ET₀, balance hídrico
 * climático mensual y referencia cartográfica opcional Global AI & PET v3.
 */
export function buildBioclimateCsvText(
  report: LocationReport,
  ctx: BioclimateExportContext
): string {
  const climate = report.climate;
  const meta = climate.sourceMetadata;
  const garcia = climate.garcia;
  const koppen =
    climate.koppenGeiger ?? classifyKoppenGeiger(climate.monthly, report.coordinates.lat);
  const ombro: OmbrothermicAnalysis | null =
    climate.ombrothermic ?? computeOmbrothermicAnalysis(climate.monthly);
  const et0Methods =
    climate.et0Methods ?? computeAllEt0Methods(climate.monthly, report.coordinates.lat, meta);
  const activeEt0 = et0Methods[ctx.selectedEt0Method];
  const sourceDesc = `${meta?.providerName || 'Reanálisis OMM'} (${meta?.modelId || 'N/D'}, ${meta?.period || '1991–2020'})`;
  const aridity: AridityAnalysis = computeAridityAnalysis(
    climate.monthly.length === 12 ? climate.annualPrecipitation : null,
    climate.monthly.length === 12 ? climate.annualMeanTemp : null,
    activeEt0,
    sourceDesc
  );
  const wb: WaterBalanceAnalysis = computeClimaticWaterBalance(climate.monthly, activeEt0);

  const isOutsideMexico =
    climate.isMexicoTerritory === false ||
    climate.doubleVerification?.isMexicoTerritory === false ||
    !isPointInMexicoTerritory(report.coordinates.lat, report.coordinates.lng, report.country);

  const rows: Array<Array<string | number | null | undefined>> = [
    ['INFORME BIOCLIMÁTICO Y CLIMATOLÓGICO — GeoATLAS'],
    ['Créditos / Autoría', 'Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)'],
    ['Fecha de generación', report.timestamp],
    [''],
    ['1. METADATOS DEL SITIO Y FUENTE CLIMATOLÓGICA'],
    ['Parámetro', 'Valor', 'Detalle / Observaciones'],
    ['Sitio / Localidad', report.localityName || 'Sitio analizado', report.administrativeArea || ''],
    ['País', report.country || 'N/D', isOutsideMexico ? 'Fuera de México' : 'República Mexicana'],
    ['Coordenadas WGS84 (Lat, Lng)', `${report.coordinates.lat.toFixed(6)}, ${report.coordinates.lng.toFixed(6)}`, report.dms.fullFormatted],
    ['UTM WGS84', report.utm.formatted, `Huso ${report.utm.zone}${report.utm.hemisphere}`],
    ['Altitud del sitio', report.elevation.elevationMeters !== null ? `${report.elevation.elevationMeters} m s.n.m.` : 'N/D', report.elevation.source],
    ['Fuente climatológica', meta?.providerName || 'N/D', meta?.dataset || ''],
    ['Modelo climático', meta?.modelId || 'N/D', `Resolución espacial: ${meta?.spatialResolution || 'N/D'}`],
    ['Periodo climatológico', meta?.period || 'Normal OMM 1991–2020', `Cota celda: ${meta?.gridElevationMeters ?? 'N/D'} m`],
    ['Método ET₀ / ETP activo', activeEt0.label, `${activeEt0.quantityLabel} · ${activeEt0.equationSummary}`],
    ['Limitaciones ET₀ / ETP', activeEt0.limitationNote, ''],
    [''],
    ['2. CLASIFICACIONES CLIMÁTICAS INDEPENDIENTES'],
    ['Sistema', 'Clave / Fórmula', 'Nombre / Validez / Referencia'],
    [
      'Köppen-Geiger Internacional',
      koppen?.code || 'N/D',
      koppen ? `${koppen.name} | Ref.: ${koppen.bibliographicReference}` : 'Sin datos suficientes',
    ],
    [
      'Köppen Modificado por Enriqueta García (México)',
      garcia?.formula || 'N/D',
      isOutsideMexico
        ? `${OUT_OF_MEXICO_GARCIA_NOTICE} | Extrapolación algorítmica: ${garcia?.climateName || 'N/D'}`
        : `${garcia?.climateName || climate.climateType} | UNAM / CONABIO / INEGI`,
    ],
    [''],
    ['3. INDICADORES OMBROTÉRMICOS (BAGNOULS-GAUSSEN P = 2T / WALTER-LIETH)'],
    ['Indicador', 'Valor', 'Nota Metodológica'],
    ['Meses secos (P ≤ 2T)', ombro ? ombro.dryMonthsCount : 'N/D', ombro ? `Meses no secos: ${ombro.nonDryMonthsCount}` : ''],
    ['Porcentaje anual de meses secos', ombro ? `${ombro.dryMonthsPercentage} %` : 'N/D', ''],
    ['Número de periodos secos', ombro ? ombro.dryPeriodsCount : 'N/D', ombro?.dryPeriods.map((p) => p.label).join(' ; ') || 'Sin periodos secos'],
    ['Duración máxima consecutiva', ombro ? `${ombro.maxConsecutiveDryMonths} meses` : 'N/D', 'Incluye continuidad Dic–Ene'],
    [
      'Mes de mayor déficit ombrotérmico',
      ombro?.peakDeficitMonth ? `${ombro.peakDeficitMonth.month} (${ombro.peakDeficitMonth.deficitMm} mm)` : 'Sin déficit (0 mm)',
      'máx(0, 2T − P)',
    ],
    ['Déficit ombrotérmico acumulado', ombro ? `${ombro.cumulativeOmbrothermicDeficitMm} mm` : 'N/D', ombro?.physicalDeficitDisclaimer || ''],
    [''],
    ['4. ÍNDICES DE ARIDEZ CLIMÁTICA (INDEPENDIENTES)'],
    ['Índice', 'Ecuación', 'Valor', 'Unidades', 'Categoría', 'Dominio / Estado'],
    [
      aridity.deMartonne.name,
      aridity.deMartonne.equation,
      aridity.deMartonne.value !== null ? aridity.deMartonne.value.toFixed(2) : 'N/D',
      aridity.deMartonne.units,
      aridity.deMartonne.category || 'N/D',
      aridity.deMartonne.invalidReason || aridity.deMartonne.validDomainDescription,
    ],
    [
      aridity.lang.name,
      aridity.lang.equation,
      aridity.lang.value !== null ? aridity.lang.value.toFixed(2) : 'N/D',
      aridity.lang.units,
      aridity.lang.category || 'N/D',
      aridity.lang.invalidReason || aridity.lang.validDomainDescription,
    ],
    [
      aridity.unep.name,
      aridity.unep.equation,
      aridity.unep.value !== null ? aridity.unep.value.toFixed(3) : 'N/D',
      aridity.unep.units,
      aridity.unep.category || 'N/D',
      aridity.unep.invalidReason || `Calculado con ${activeEt0.label}`,
    ],
    ['Nota aridez vs. sequía', aridity.aridityVsDroughtNote, '', '', '', ''],
    [''],
    ['5. BALANCE HÍDRICO CLIMÁTICO ANUAL (BH = P − ETP)'],
    ['Indicador', 'Valor', 'Observaciones'],
    ['Precipitación anual (P)', `${wb.annualPrecipMm.toFixed(1)} mm`, ''],
    ['Evapotranspiración anual (ET₀ / ETP)', wb.annualEtpMm !== null ? `${wb.annualEtpMm.toFixed(1)} mm` : 'N/D', activeEt0.label],
    ['Balance climático anual (P − ETP)', wb.annualClimateBalanceMm !== null ? `${wb.annualClimateBalanceMm.toFixed(1)} mm` : 'N/D', ''],
    ['Déficit climático potencial acumulado', wb.annualCumulativeDeficitMm !== null ? `${wb.annualCumulativeDeficitMm.toFixed(1)} mm` : 'N/D', 'Σ máx(0, ETP − P)'],
    ['Excedente climático potencial acumulado', wb.annualCumulativeSurplusMm !== null ? `${wb.annualCumulativeSurplusMm.toFixed(1)} mm` : 'N/D', 'Σ máx(0, P − ETP)'],
    ['Meses con déficit (ETP > P)', wb.deficitMonthsCount !== null ? wb.deficitMonthsCount : 'N/D', wb.deficitPeriods.map((p) => p.label).join(' ; ') || 'Sin periodos de déficit'],
    ['Limitación edáfica', wb.soilBalanceDisclaimer, ''],
    [''],
    ['6. SERIE MENSUAL COMPLETA (PRECIPITACIÓN, TEMPERATURA, EVAPOTRANSPIRACIÓN, OMBROTÉRMICO Y BALANCE CLIMÁTICO)'],
    [
      'Mes',
      'T. Máx (°C)',
      'T. Media (°C)',
      'T. Mín (°C)',
      'Precipitación P (mm)',
      '2T (mm-eq)',
      'Mes Seco (P≤2T)',
      'Déficit Ombrotérmico (mm)',
      'ET₀ FAO-56 Open-Meteo (mm)',
      'ETP Thornthwaite (mm)',
      'ETP Hargreaves-Samani (mm)',
      `ET Activa [${activeEt0.shortLabel}] (mm)`,
      'BH = P − ETP (mm)',
      'Déficit Pot. (mm)',
      'Excedente Pot. (mm)',
      'Años válidos (T/P/HR/ET0)',
    ],
  ];

  for (let i = 0; i < climate.monthly.length; i++) {
    const m = climate.monthly[i];
    const om = ombro?.months[i];
    const wbm = wb.months[i];
    const etFao = et0Methods.open_meteo_fao.monthlyMm[i];
    const etThorn = et0Methods.thornthwaite.monthlyMm[i];
    const etHarg = et0Methods.hargreaves_samani.monthlyMm[i];
    const etAct = activeEt0.monthlyMm[i];

    rows.push([
      MONTH_FULL[i] || m.month,
      m.tempMax.toFixed(1),
      m.tempAvg.toFixed(1),
      m.tempMin.toFixed(1),
      m.precipitationMm.toFixed(1),
      om ? om.twoT.toFixed(1) : 'N/D',
      om ? (om.isDry ? 'Sí' : 'No') : 'N/D',
      om ? om.ombrothermicDeficitMm.toFixed(1) : 'N/D',
      etFao !== null ? etFao.toFixed(1) : 'N/D',
      etThorn !== null ? etThorn.toFixed(1) : 'N/D',
      etHarg !== null ? etHarg.toFixed(1) : 'N/D',
      etAct !== null ? etAct.toFixed(1) : 'N/D',
      wbm?.balanceMm !== null && wbm?.balanceMm !== undefined ? wbm.balanceMm.toFixed(1) : 'N/D',
      wbm?.potentialDeficitMm !== null && wbm?.potentialDeficitMm !== undefined ? wbm.potentialDeficitMm.toFixed(1) : 'N/D',
      wbm?.potentialSurplusMm !== null && wbm?.potentialSurplusMm !== undefined ? wbm.potentialSurplusMm.toFixed(1) : 'N/D',
      `${m.validYearsTemp ?? 'N/D'}/${m.validYearsPrecip ?? 'N/D'}/${m.validYearsHumidity ?? 'N/D'}/${m.validYearsEt0 ?? 'N/D'}`,
    ]);
  }

  if (climate.monthly.length === 12) {
    rows.push([
      'ANUAL / MEDIA',
      climate.annualMaxTemp.toFixed(1),
      climate.annualMeanTemp.toFixed(1),
      climate.annualMinTemp.toFixed(1),
      climate.annualPrecipitation.toFixed(1),
      '—',
      ombro ? `${ombro.dryMonthsCount}/12 secos` : 'N/D',
      ombro ? ombro.cumulativeOmbrothermicDeficitMm.toFixed(1) : 'N/D',
      et0Methods.open_meteo_fao.annualMm !== null ? et0Methods.open_meteo_fao.annualMm.toFixed(1) : 'N/D',
      et0Methods.thornthwaite.annualMm !== null ? et0Methods.thornthwaite.annualMm.toFixed(1) : 'N/D',
      et0Methods.hargreaves_samani.annualMm !== null ? et0Methods.hargreaves_samani.annualMm.toFixed(1) : 'N/D',
      activeEt0.annualMm !== null ? activeEt0.annualMm.toFixed(1) : 'N/D',
      wb.annualClimateBalanceMm !== null ? wb.annualClimateBalanceMm.toFixed(1) : 'N/D',
      wb.annualCumulativeDeficitMm !== null ? wb.annualCumulativeDeficitMm.toFixed(1) : 'N/D',
      wb.annualCumulativeSurplusMm !== null ? wb.annualCumulativeSurplusMm.toFixed(1) : 'N/D',
      meta?.period || '1991–2020',
    ]);
  }

  if (ctx.globalAriditySample) {
    const g = ctx.globalAriditySample;
    rows.push(['']);
    rows.push(['7. REFERENCIA CARTOGRÁFICA OPCIONAL — GLOBAL ARIDITY INDEX & PET DATABASE v3 (1970–2000)']);
    rows.push(['Archivo / URL', g.fileNameOrUrl]);
    rows.push(['Periodo cartográfico', g.referencePeriod]);
    rows.push(['CRS / Resolución espacial', `${g.crsText} · ${g.spatialResolutionText}`]);
    rows.push(['Valor bruto / Factor de escala', `${g.rawValue ?? 'N/D'} × ${g.scaleFactor}`]);
    rows.push(['Valor físico escalado', g.isNoData || g.scaledValue === null ? 'NoData' : String(g.scaledValue)]);
    rows.push(['Categoría UNEP (1970–2000)', g.unepCategory || 'N/A']);
    rows.push(['Nota de contraste temporal', g.comparisonNote]);
  }

  return rows.map((r) => r.map(csvCell).join(',')).join('\n');
}

export function downloadBioclimateCsv(
  report: LocationReport,
  ctx: BioclimateExportContext
): void {
  const csvContent = '\uFEFF' + buildBioclimateCsvText(report, ctx);
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const slug =
    (report.localityName || 'sitio')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 32) || 'sitio';
  const a = document.createElement('a');
  a.href = url;
  a.download = `analisis_bioclimatico_${slug}_${report.coordinates.lat.toFixed(3)}_${report.coordinates.lng.toFixed(3)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
