import { ClimateSourceMetadata, EnriquetaGarciaClimate, MonthlyClimate } from '../types';

const BIBLIOGRAPHIC_REFERENCE =
  'García, E. (2004). Modificaciones al Sistema de Clasificación Climática de Köppen (para adaptarlo a las condiciones de la República Mexicana). Serie Libros, Núm. 6, 5a ed., Instituto de Geografía, UNAM.';

/**
 * Algoritmo de clasificación climática según el Sistema de Köppen modificado por Enriqueta García
 * (Instituto de Geografía, UNAM).
 *
 * Reglas revisadas frente a García (2004):
 * - Hemisferio consciente: invierno = Ene–Feb–Mar (HN) o Jul–Ago–Sep (HS);
 *   verano = Jun–Sep (HN) o Dic–Mar (HS); marcha Ganges (g) = mes más cálido antes del solsticio.
 * - Umbrales de régimen pluviométrico diferenciados:
 *   * Para Grupo B (secos):
 *       w  (< 18 % lluvia invernal)        -> r = 20 · (T + 14) mm
 *       x' (18 % a 36 % lluvia invernal)   -> r = 20 · (T + 7) mm
 *       s  (> 36 % lluvia invernal)        -> r = 20 · T mm
 *     BW si P < r/2; BS0 si P/T < 22.9; BS1 si P/T >= 22.9.
 *     Subtipos térmicos de B: (h') T>22 y Tmin>18; h' T>22 y Tmin<=18; h 18<=T<=22;
 *     k 12<=T<18 (o T<18 y Tmax>=18); k' T<12 y Tmax<18.
 *   * Para Grupos A, A(C), (A)C, C, C(E):
 *       (w)  < 5.0 % lluvia invernal
 *       w    5.0 % a 10.2 % lluvia invernal
 *       (x') > 10.2 % lluvia invernal dentro de régimen estival
 *       s    > 36 % lluvia invernal (o predominancia invernal mediterránea)
 * - Grupo E: EF (mes más cálido < 0 °C) y ET(H) (0 <= mes más cálido < 10 °C o T media < 5 °C).
 * - Grupo A vs A(C) vs (A)C vs C vs C(E):
 *     A    : T_min >= 18 °C y T_anual > 22 °C
 *     A(C) : T_min >= 18 °C y 18 °C <= T_anual <= 22 °C (semicálido del grupo A)
 *     (A)C : T_anual > 18 °C y T_min < 18 °C (semicálido del grupo C)
 *     C    : 12 °C <= T_anual <= 18 °C
 *     C(E) : 5 °C <= T_anual < 12 °C y T_max >= 10 °C
 */
export function classifyEnriquetaGarcia(
  annualMeanTemp: number,
  annualPrecip: number,
  monthly: MonthlyClimate[],
  lat: number,
  lng: number,
  elevationMeters: number | null,
  localityName: string,
  sourceMetadata?: ClimateSourceMetadata
): EnriquetaGarciaClimate {
  const isNorthernHemisphere = lat >= 0;
  const hemisphere: 'N' | 'S' = isNorthernHemisphere ? 'N' : 'S';

  // Meses ordenados de Enero (0) a Diciembre (11)
  const precips = monthly.map((m) => m.precipitationMm);
  const means = monthly.map((m) => m.tempAvg);

  const minTemp = Math.min(...means);
  const maxTemp = Math.max(...means);
  const maxTempMonthIdx = means.indexOf(maxTemp);

  const thermalOscillation = Math.round((maxTemp - minTemp) * 10) / 10;

  // 1. Cociente P/T (Precipitación total anual en mm / Temperatura media anual en °C)
  const safeMeanTemp = annualMeanTemp <= 0 ? 0.1 : annualMeanTemp;
  const ptQuotient = Math.round((annualPrecip / safeMeanTemp) * 10) / 10;

  // 2. Porcentaje de lluvia invernal (Ene-Feb-Mar en HN; Jul-Ago-Sep en HS según García, 2004)
  const winterIndices = isNorthernHemisphere ? [0, 1, 2] : [6, 7, 8];
  const extendedWinterIndices = isNorthernHemisphere ? [11, 0, 1, 2] : [5, 6, 7, 8];
  const summerIndices = isNorthernHemisphere ? [5, 6, 7, 8] : [11, 0, 1, 2];

  const winterPrecip3m = winterIndices.reduce((acc, idx) => acc + (precips[idx] || 0), 0);
  const winterPrecip4m = extendedWinterIndices.reduce((acc, idx) => acc + (precips[idx] || 0), 0);
  const summerPrecip = summerIndices.reduce((acc, idx) => acc + (precips[idx] || 0), 0);

  const winterRainPercentage =
    annualPrecip > 0 ? Math.round((winterPrecip3m / annualPrecip) * 1000) / 10 : 0;

  const driestSummerMonth = Math.min(...summerIndices.map((idx) => precips[idx] || 0));
  const wettestWinterMonth = Math.max(...extendedWinterIndices.map((idx) => precips[idx] || 0));

  // Régimen de lluvias de invierno (s): > 36% en los 3 meses invernales o clara dominancia mediterránea
  const isMediterraneanWinterRain =
    annualPrecip > 0 &&
    (winterRainPercentage > 36.0 ||
      (Math.abs(lat) > 27 &&
        (winterPrecip4m / annualPrecip > 0.45 ||
          (winterPrecip4m > summerPrecip && wettestWinterMonth > driestSummerMonth * 3))));

  // Régimen para Grupo B según García (2004, p. 25):
  //   s  (> 36 % lluvia invernal)      -> r = 20 * T
  //   x' (18 % a 36 % lluvia invernal) -> r = 20 * (T + 7)
  //   w  (< 18 % lluvia invernal)      -> r = 20 * (T + 14)
  const bRegimeType: 's' | 'w' | 'x' = isMediterraneanWinterRain
    ? 's'
    : winterRainPercentage >= 18.0
      ? 'x'
      : 'w';

  // Régimen para Grupos A, A(C), (A)C, C, C(E) según García (2004):
  //   < 5.0 %        -> (w)
  //   5.0 % a 10.2 % -> w (sin sufijo adicional)
  //   > 10.2 %       -> (x')
  let winterRainCategory = '';
  let summerWinterSuffix = '';
  const winterWindowLabel = isNorthernHemisphere ? 'Ene–Mar' : 'Jul–Sep';

  if (isMediterraneanWinterRain) {
    summerWinterSuffix = '';
    winterRainCategory = `s - Lluvias de invierno (tipo mediterráneo, ${winterRainPercentage}% en ${winterWindowLabel})`;
  } else if (winterRainPercentage < 5.0) {
    summerWinterSuffix = '(w)';
    winterRainCategory = `(w) - Lluvias de verano con porcentaje de lluvia invernal menor al 5% (${winterWindowLabel})`;
  } else if (winterRainPercentage <= 10.2) {
    summerWinterSuffix = '';
    winterRainCategory = `w - Lluvias de verano con porcentaje de lluvia invernal entre 5.0% y 10.2% (${winterWindowLabel})`;
  } else if (winterRainPercentage < 18.0) {
    summerWinterSuffix = "(x')";
    winterRainCategory = `(x') - Lluvias de verano con aporte invernal entre 10.2% y 18.0% (${winterWindowLabel})`;
  } else {
    summerWinterSuffix = "(x')";
    winterRainCategory = `(x') - Régimen intermedio con aporte invernal entre 18.0% y 36.0% (${winterWindowLabel})`;
  }

  // 3. Marcha de la temperatura tipo Ganges (g):
  // El mes más cálido ocurre antes del solsticio de verano (abril/mayo en HN; octubre/noviembre en HS)
  const gangesRegime = isNorthernHemisphere
    ? maxTempMonthIdx === 3 || maxTempMonthIdx === 4
    : maxTempMonthIdx === 9 || maxTempMonthIdx === 10;

  // 4. Sequía intraestival o canícula (w''):
  // Dos máximos pluviométricos estivales separados por un descenso relativo en mitad del verano
  const earlySummer = precips[summerIndices[0]] || 0;
  const midSummer1 = precips[summerIndices[1]] || 0;
  const midSummer2 = precips[summerIndices[2]] || 0;
  const lateSummer = precips[summerIndices[3]] || 0;
  const canicula =
    !isMediterraneanWinterRain &&
    earlySummer > 30 &&
    lateSummer > 30 &&
    ((midSummer1 < earlySummer * 0.9 && midSummer1 < lateSummer * 0.9) ||
      (midSummer2 < earlySummer * 0.9 && midSummer2 < lateSummer * 0.9));

  // 5. Categoría de oscilación térmica anual según Enriqueta García (2004)
  let thermalOscillationCategory = '';
  let oscSymbol = '';
  if (thermalOscillation < 5.0) {
    thermalOscillationCategory = 'i - Isotermal (oscilación anual < 5 °C)';
    oscSymbol = 'i';
  } else if (thermalOscillation <= 7.0) {
    thermalOscillationCategory = "i' - Poco extremoso (oscilación entre 5 °C y 7 °C)";
    oscSymbol = "(i')";
  } else if (thermalOscillation <= 14.0) {
    thermalOscillationCategory = 'e - Extremoso (oscilación entre 7 °C y 14 °C)';
    oscSymbol = '(e)';
  } else {
    thermalOscillationCategory = "e' - Muy extremoso (oscilación > 14 °C)";
    oscSymbol = "(e')";
  }

  // 6. Tipo de verano según Köppen–García (2004)
  let summerType = '';
  let summerSymbol = '';
  if (maxTemp > 22.0) {
    summerType = 'a - Verano cálido (temperatura media del mes más cálido > 22 °C)';
    summerSymbol = 'a';
  } else {
    const monthsOver10 = means.filter((t) => t > 10.0).length;
    if (monthsOver10 >= 4) {
      summerType = "b' - Verano fresco y largo (mes más cálido ≤ 22 °C, ≥ 4 meses > 10 °C)";
      summerSymbol = "(b')";
    } else {
      summerType = 'c - Verano corto y fresco (< 4 meses > 10 °C)';
      summerSymbol = 'c';
    }
  }

  // 7. Determinación del Grupo Climático y Subtipos de Humedad de Enriqueta García
  let mainGroup = '';
  let moistureSubtype = '';
  let formula = '';
  let climateName = '';
  let detailedDescription = '';

  const minMonthPrecip = Math.min(...precips);

  // Límite de aridez de Köppen–García (r en mm) utilizando los umbrales específicos de Grupo B:
  //   w  (< 18 % inv.)  -> r = 20 * (T + 14)
  //   x' (18–36 % inv.) -> r = 20 * (T + 7)
  //   s  (> 36 % inv.)  -> r = 20 * T
  const aridityLimitMm =
    bRegimeType === 's'
      ? 20 * safeMeanTemp
      : bRegimeType === 'x'
        ? 20 * (safeMeanTemp + 7)
        : 20 * (safeMeanTemp + 14);

  const isIceCap = maxTemp < 0.0;
  const isPolarCold = maxTemp < 10.0 || annualMeanTemp < 5.0;
  const isAridGroupB = !isPolarCold && annualPrecip < aridityLimitMm;

  // Evaluación jerárquica: E -> B -> C(E) -> A / A(C) -> (A)C -> C
  if (isIceCap) {
    mainGroup = 'E - Climas Muy Fríos (Nieve y Hielo Perpetuo)';
    moistureSubtype = 'EF';
    formula = `EF${oscSymbol}`;
    climateName = 'Muy frío de hielo perpetuo / glaciar (EF)';
    detailedDescription = `Clima muy frío con temperatura media del mes más cálido inferior a 0 °C (${maxTemp} °C) y media anual de ${annualMeanTemp} °C.`;
  } else if (isPolarCold) {
    mainGroup = 'E - Climas Fríos de Alta Montaña / Tundra';
    moistureSubtype = 'ET(H)';
    const regFlag = bRegimeType === 's' ? 's' : bRegimeType === 'x' ? "(x')" : 'w';
    formula = `ET(H)${regFlag}${oscSymbol}`;
    climateName = 'Frío de alta montaña / Tundra alpina (ET(H))';
    detailedDescription = `Clima frío de alta montaña (temperatura media anual de ${annualMeanTemp} °C y mes más cálido de ${maxTemp} °C), con heladas frecuentes y vegetación alpina o de tundra.`;
  } else if (isAridGroupB) {
    mainGroup = 'B - Climas Secos (Áridos y Semisecos)';

    const bRegimeCode = bRegimeType === 's' ? 's' : bRegimeType === 'x' ? "(x')" : 'w';
    const bRegimeText =
      bRegimeType === 's'
        ? 'con lluvias en invierno'
        : bRegimeType === 'x'
          ? 'con lluvias escasas todo el año / régimen intermedio'
          : 'con lluvias en verano';

    // Subtipos térmicos en climas B según García (2004, p. 29):
    //   (h') : muy cálido (T_anual > 22 °C y T_min > 18 °C)
    //   h'   : cálido (T_anual > 22 °C y T_min <= 18 °C)
    //   h    : semicálido (18 °C <= T_anual <= 22 °C)
    //   k    : templado (12 °C <= T_anual < 18 °C o T_anual < 18 °C con T_max >= 18 °C)
    //   k'   : semifrío (T_anual < 12 °C y T_max < 18 °C)
    let thermalCode = '';
    let thermalText = '';
    if (annualMeanTemp > 22.0 && minTemp > 18.0) {
      thermalCode = "(h')";
      thermalText = 'muy cálido';
    } else if (annualMeanTemp > 22.0) {
      thermalCode = "h'";
      thermalText = 'cálido';
    } else if (annualMeanTemp >= 18.0) {
      thermalCode = 'h';
      thermalText = 'semicálido';
    } else if (annualMeanTemp < 12.0 && maxTemp < 18.0) {
      thermalCode = "k'";
      thermalText = 'semifrío';
    } else {
      thermalCode = 'k';
      thermalText = 'templado';
    }

    let dryness = '';
    if (annualPrecip < aridityLimitMm / 2) {
      dryness = 'BW';
      moistureSubtype = `BW - Muy seco / Desértico (P < ${Math.round(aridityLimitMm / 2)} mm)`;
      climateName = `Muy seco ${thermalText} ${bRegimeText}`;
    } else if (ptQuotient < 22.9) {
      dryness = 'BS0';
      moistureSubtype = 'BS0 - Seco (el más seco de los esteparios, P/T < 22.9)';
      climateName = `Seco ${thermalText} ${bRegimeText}`;
    } else {
      dryness = 'BS1';
      moistureSubtype = 'BS1 - Semiseco (el menos seco de los esteparios, P/T ≥ 22.9)';
      climateName = `Semiseco ${thermalText} ${bRegimeText}`;
    }

    const dryWinterSuffix = bRegimeType === 'w' && winterRainPercentage < 5.0 ? '(w)' : '';
    formula = `${dryness}${thermalCode}${bRegimeCode}${dryWinterSuffix}${oscSymbol}${gangesRegime ? 'g' : ''}`;
    detailedDescription = `Clima ${climateName}, con precipitación anual (${annualPrecip} mm) inferior al límite de aridez de Köppen–García (${Math.round(aridityLimitMm)} mm), cociente P/T de ${ptQuotient} mm/°C y oscilación térmica ${thermalOscillationCategory.toLowerCase()}.`;
  } else if (annualMeanTemp < 12.0) {
    // Grupo C(E): Semifrío (5 °C <= T_anual < 12 °C y mes más cálido >= 10 °C)
    mainGroup = 'C(E) - Climas Semifríos';
    if (isMediterraneanWinterRain) {
      moistureSubtype = 'C(E)s';
      climateName = 'Semifrío subhúmedo con lluvias en invierno';
    } else if (minMonthPrecip >= 40 && annualPrecip >= 1200) {
      moistureSubtype = 'C(E)(f)';
      climateName = 'Semifrío húmedo con lluvias todo el año';
    } else if (ptQuotient < 43.2) {
      moistureSubtype = 'C(E)(w0)';
      climateName = 'Semifrío subhúmedo con lluvias en verano, el más seco de los subhúmedos';
    } else if (ptQuotient <= 55.3) {
      moistureSubtype = 'C(E)(w1)';
      climateName = 'Semifrío subhúmedo con lluvias en verano, de humedad media';
    } else {
      moistureSubtype = 'C(E)(w2)';
      climateName = 'Semifrío subhúmedo con lluvias en verano, el más húmedo de los subhúmedos';
    }
    formula = `${moistureSubtype}${summerWinterSuffix}${summerSymbol}${oscSymbol}${gangesRegime ? 'g' : ''}`;
    detailedDescription = `Clima ${climateName} (media anual de ${annualMeanTemp} °C), característico de serranías elevadas y zonas montañosas con veranos frescos e inviernos fríos.`;
  } else if (minTemp >= 18.0) {
    // Grupo A (Cálido: T_anual > 22 °C) y A(C) (Semicálido del grupo A: 18 <= T_anual <= 22 °C)
    const isSemiwarmA = annualMeanTemp <= 22.0;
    const prefix = isSemiwarmA ? 'A(C)' : 'A';
    const thermalLabel = isSemiwarmA ? 'Semicálido (del grupo A)' : 'Cálido';
    mainGroup = isSemiwarmA
      ? 'A(C) - Semicálidos del Grupo A (T media 18–22 °C, mes más frío ≥ 18 °C)'
      : 'A - Climas Cálidos (T media > 22 °C, mes más frío ≥ 18 °C)';

    const monzonicLimit = Math.max(0, 100 - annualPrecip / 25);

    if (minMonthPrecip >= 60) {
      moistureSubtype = `${prefix}f`;
      climateName = `${thermalLabel} húmedo con lluvias todo el año`;
      formula = `${prefix}f${summerWinterSuffix === "(x')" ? "(x')" : ''}${oscSymbol}${gangesRegime ? 'g' : ''}`;
    } else if (minMonthPrecip >= monzonicLimit) {
      moistureSubtype = `${prefix}m`;
      climateName = `${thermalLabel} húmedo con abundantes lluvias en verano (monzónico)`;
      formula = `${prefix}m${summerWinterSuffix}${oscSymbol}${gangesRegime ? 'g' : ''}`;
    } else {
      if (ptQuotient < 43.2) {
        moistureSubtype = `${prefix}w0`;
        climateName = `${thermalLabel} subhúmedo con lluvias en verano, el más seco de los subhúmedos`;
      } else if (ptQuotient <= 55.3) {
        moistureSubtype = `${prefix}w1`;
        climateName = `${thermalLabel} subhúmedo con lluvias en verano, de humedad media`;
      } else {
        moistureSubtype = `${prefix}w2`;
        climateName = `${thermalLabel} subhúmedo con lluvias en verano, el más húmedo de los subhúmedos`;
      }
      formula = `${moistureSubtype}${summerWinterSuffix}${canicula ? "w''" : ''}${oscSymbol}${gangesRegime ? 'g' : ''}`;
    }

    detailedDescription = `Clima ${climateName}. Régimen térmico ${thermalLabel.toLowerCase()} (media anual de ${annualMeanTemp} °C y mes más frío de ${minTemp} °C), con cociente P/T de ${ptQuotient} mm/°C y oscilación ${thermalOscillationCategory.toLowerCase()}.`;
  } else if (annualMeanTemp > 18.0 && minTemp < 18.0) {
    // Grupo (A)C: Semicálidos del grupo C (T media > 18 °C y mes más frío < 18 °C)
    mainGroup = '(A)C - Semicálidos del Grupo C (Transición cálido-templada)';

    if (isMediterraneanWinterRain) {
      moistureSubtype = '(A)Cs';
      climateName = 'Semicálido con lluvias en invierno';
    } else if (minMonthPrecip >= 40 && annualPrecip >= 1500) {
      moistureSubtype = '(A)C(fm)';
      climateName = 'Semicálido húmedo con lluvias abundantes todo el año';
    } else if (annualPrecip >= 1400 && minMonthPrecip < 40 && ptQuotient > 55.3) {
      moistureSubtype = '(A)C(m)';
      climateName = 'Semicálido húmedo con abundantes lluvias en verano';
    } else if (ptQuotient < 43.2) {
      moistureSubtype = '(A)C(w0)';
      climateName = 'Semicálido subhúmedo con lluvias en verano, el más seco de los subhúmedos';
    } else if (ptQuotient <= 55.3) {
      moistureSubtype = '(A)C(w1)';
      climateName = 'Semicálido subhúmedo con lluvias en verano, de humedad media';
    } else {
      moistureSubtype = '(A)C(w2)';
      climateName = 'Semicálido subhúmedo con lluvias en verano, el más húmedo de los subhúmedos';
    }

    formula = `${moistureSubtype}${summerWinterSuffix}${summerSymbol === 'a' ? '' : summerSymbol}${canicula ? "w''" : ''}${oscSymbol}${gangesRegime ? 'g' : ''}`;
    detailedDescription = `Clima ${climateName} (media anual de ${annualMeanTemp} °C y mes más frío de ${minTemp} °C), típico de vertientes montañosas y valles semicálidos, con cociente P/T de ${ptQuotient} mm/°C.`;
  } else {
    // Grupo C: Templados (T media anual entre 12 °C y 18 °C)
    mainGroup = 'C - Climas Templados';

    if (isMediterraneanWinterRain) {
      moistureSubtype = 'Cs';
      climateName = 'Templado subhúmedo con lluvias en invierno (tipo mediterráneo)';
    } else if (minMonthPrecip >= 40 && annualPrecip >= 1200) {
      moistureSubtype = 'C(f)';
      climateName = 'Templado húmedo con lluvias todo el año';
    } else if (annualPrecip >= 1100 && minMonthPrecip < 40 && ptQuotient > 55.3) {
      moistureSubtype = 'C(m)';
      climateName = 'Templado húmedo con abundantes lluvias en verano';
    } else if (ptQuotient < 43.2) {
      moistureSubtype = 'C(w0)';
      climateName = 'Templado subhúmedo con lluvias en verano, el más seco de los subhúmedos';
    } else if (ptQuotient <= 55.3) {
      moistureSubtype = 'C(w1)';
      climateName = 'Templado subhúmedo con lluvias en verano, de humedad media';
    } else {
      moistureSubtype = 'C(w2)';
      climateName = 'Templado subhúmedo con lluvias en verano, el más húmedo de los subhúmedos';
    }

    formula = `${moistureSubtype}${summerWinterSuffix}${summerSymbol}${canicula ? "w''" : ''}${oscSymbol}${gangesRegime ? 'g' : ''}`;
    detailedDescription = `Clima ${climateName} (media anual de ${annualMeanTemp} °C y precipitación anual de ${annualPrecip} mm), con cociente P/T de ${ptQuotient} mm/°C y oscilación térmica ${thermalOscillationCategory.toLowerCase()}.`;
  }

  // 8. Redacción de la Nota del sitio reflejando exactamente la fuente, modelo y resolución activa
  const siteCoordText = `${Math.abs(lat).toFixed(4)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lng).toFixed(4)}° ${lng >= 0 ? 'E' : 'O'}`;
  const elevationText = elevationMeters !== null ? `${elevationMeters} m.s.n.m.` : 'cota no disponible';
  const sourceDetail = sourceMetadata
    ? `Fuente: ${sourceMetadata.providerName} [modelo: ${sourceMetadata.modelId}] (${sourceMetadata.period}, resolución ${sourceMetadata.spatialResolution}${
        sourceMetadata.gridElevationMeters !== null
          ? `, cota de celda: ${sourceMetadata.gridElevationMeters} m`
          : ''
      }).`
    : 'Normal climatológica 1991–2020 (30 años OMM).';

  const stationSiteNote = `Normal climatológica para ${siteCoordText} (${localityName || 'sitio analizado'}, altitud puntual ${elevationText}). ${sourceDetail} Clasificado con el Sistema de Köppen modificado por Enriqueta García (García, 2004, IGg-UNAM).`;

  return {
    formula,
    climateName,
    mainGroup,
    moistureSubtype,
    winterRainPercentage,
    winterRainCategory,
    ptQuotient,
    thermalOscillation,
    thermalOscillationCategory,
    summerType,
    gangesRegime,
    canicula,
    detailedDescription,
    stationSiteNote,
    aridityLimitMm: Math.round(aridityLimitMm * 10) / 10,
    hemisphere,
    bibliographicReference: BIBLIOGRAPHIC_REFERENCE,
  };
}
