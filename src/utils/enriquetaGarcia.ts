import { ClimateSourceMetadata, EnriquetaGarciaClimate, MonthlyClimate } from '../types';

/**
 * Algoritmo de clasificación climática según el Sistema de Köppen modificado por Enriqueta García
 * para la República Mexicana (Instituto de Geografía, UNAM / CONABIO / INEGI).
 *
 * Referencias bibliográficas fundamentales:
 * 1. García, E. (2004). "Modificaciones al Sistema de Clasificación Climática de Köppen
 *    (para adaptarlo a las condiciones de la República Mexicana)". Serie Libros, Núm. 6.
 *    Instituto de Geografía, Universidad Nacional Autónoma de México. 5a. edición.
 * 2. CONABIO / INEGI (2008). Catálogo de Climas de la República Mexicana según Enriqueta García.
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
  // Meses ordenados de Enero (0) a Diciembre (11)
  const precips = monthly.map((m) => m.precipitationMm);
  const means = monthly.map((m) => m.tempAvg);

  const minTemp = Math.min(...means);
  const maxTemp = Math.max(...means);
  const minTempMonthIdx = means.indexOf(minTemp);
  const maxTempMonthIdx = means.indexOf(maxTemp);

  const thermalOscillation = Math.round((maxTemp - minTemp) * 10) / 10;

  // 1. Cociente P/T (Precipitación total anual en mm / Temperatura media anual en °C)
  const safeMeanTemp = annualMeanTemp <= 0 ? 0.1 : annualMeanTemp;
  const ptQuotient = Math.round((annualPrecip / safeMeanTemp) * 10) / 10;

  // 2. Porcentaje de lluvia invernal (Ene-Feb-Mar según Enriqueta García, 2004)
  // y determinación del régimen pluviométrico estacional
  const winterPrecipJanMar = (precips[0] || 0) + (precips[1] || 0) + (precips[2] || 0);
  const winterPrecipDecMar = winterPrecipJanMar + (precips[11] || 0);

  const winterRainPercentage =
    annualPrecip > 0 ? Math.round((winterPrecipJanMar / annualPrecip) * 1000) / 10 : 0;

  // Régimen mediterráneo / lluvias de invierno (s): característico del noroeste de México
  // (>36% de lluvia anual en invierno Ene-Mar o predominancia invernal marcada con verano seco)
  const summerPrecip = (precips[5] || 0) + (precips[6] || 0) + (precips[7] || 0) + (precips[8] || 0);
  const driestSummerMonth = Math.min(precips[5] || 0, precips[6] || 0, precips[7] || 0, precips[8] || 0);
  const wettestWinterMonth = Math.max(precips[11] || 0, precips[0] || 0, precips[1] || 0, precips[2] || 0);

  const isMediterraneanWinterRain =
    annualPrecip > 0 &&
    (winterRainPercentage > 36.0 ||
      (lat > 27 &&
        (winterPrecipDecMar / annualPrecip > 0.45 ||
          (winterPrecipDecMar > summerPrecip && wettestWinterMonth > driestSummerMonth * 3))));

  // Régimen intermedio (x'): lluvias repartidas / aportación invernal notable (> 10.2% en verano o > 18% en B)
  // En climas A y C con lluvias de verano (Enriqueta García, 2004):
  //   < 5.0%        -> (w)  [invierno muy seco, menor al 5%]
  //   5.0% a 10.2%  -> w    [régimen estándar de lluvias en verano]
  //   > 10.2%       -> (x') [lluvia invernal superior al 10.2% dentro de régimen estival]
  let winterRainCategory = '';
  let summerWinterSuffix = ''; // Sufijo aplicado en grupos A, (A)C y C
  let regimeType: 's' | 'w' | 'x' = 'w';

  if (isMediterraneanWinterRain) {
    regimeType = 's';
    summerWinterSuffix = '';
    winterRainCategory = `s - Lluvias de invierno (tipo mediterráneo, ${winterRainPercentage}% en Ene–Mar)`;
  } else if (winterRainPercentage < 5.0) {
    regimeType = 'w';
    summerWinterSuffix = '(w)';
    winterRainCategory = '(w) - Lluvias de verano con porcentaje de lluvia invernal menor al 5%';
  } else if (winterRainPercentage <= 10.2) {
    regimeType = 'w';
    summerWinterSuffix = '';
    winterRainCategory = 'w - Lluvias de verano con porcentaje de lluvia invernal entre 5.0% y 10.2%';
  } else if (winterRainPercentage <= 18.0) {
    regimeType = 'x';
    summerWinterSuffix = "(x')";
    winterRainCategory = "(x') - Lluvias de verano con porcentaje de lluvia invernal entre 10.2% y 18.0%";
  } else {
    regimeType = 'x';
    summerWinterSuffix = "(x')";
    winterRainCategory = "(x') - Régimen intermedio con lluvias repartidas y aporte invernal superior al 18%";
  }

  // 3. Marcha de la temperatura tipo Ganges (g)
  // El mes más cálido se presenta antes del solsticio de verano (abril o mayo en el hemisferio norte)
  const gangesRegime = lat >= 0 && (maxTempMonthIdx === 3 || maxTempMonthIdx === 4);

  // 4. Sequía intraestival o canícula (w'')
  // Disminución relativa de precipitación en julio (6) o agosto (7) respecto a junio (5) y septiembre (8)
  const precipJun = precips[5] || 0;
  const precipJul = precips[6] || 0;
  const precipAgo = precips[7] || 0;
  const precipSep = precips[8] || 0;
  const canicula =
    !isMediterraneanWinterRain &&
    ((precipJul < precipJun * 0.9 && precipJul < precipSep * 0.9 && precipJun > 30 && precipSep > 30) ||
      (precipAgo < precipJun * 0.9 && precipAgo < precipSep * 0.9 && precipJun > 30 && precipSep > 30));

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

  // 6. Tipo de verano según Enriqueta García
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

  // A. Límite de Aridez de Köppen–García (r en mm) para determinar Grupo B (Secos):
  //   Régimen de lluvias de verano (w):       r = 20 * (T + 14) mm
  //   Régimen intermedio / repartido (x'):    r = 20 * (T + 7) mm
  //   Régimen de lluvias de invierno (s):     r = 20 * T mm
  // Límite BW (muy seco) vs BS (seco/semiseco): P < r / 2
  // Subdivisión BS0 vs BS1 de Enriqueta García: P/T <= 22.9 -> BS0 (seco); P/T > 22.9 -> BS1 (semiseco)
  const aridityLimitMm =
    regimeType === 's'
      ? 20 * safeMeanTemp
      : regimeType === 'x'
        ? 20 * (safeMeanTemp + 7)
        : 20 * (safeMeanTemp + 14);

  const isPolarCold = maxTemp < 10.0 || annualMeanTemp < 5.0;
  const isAridGroupB = !isPolarCold && annualPrecip < aridityLimitMm;

  // Evaluación jerárquica oficial: E -> B -> C(E) -> A -> (A)C -> C
  if (isPolarCold) {
    mainGroup = 'E - Climas Fríos de Alta Montaña / Tundra Alpina';
    moistureSubtype = 'ET(H)';
    const regFlag = regimeType === 's' ? 's' : regimeType === 'x' ? "(x')" : 'w';
    formula = `ET(H)${regFlag}${oscSymbol}`;
    climateName = 'Frío de alta montaña / Tundra alpina (ET(H))';
    detailedDescription = `Clima frío de alta montaña (temperatura media anual de ${annualMeanTemp} °C y mes más cálido de ${maxTemp} °C), con heladas frecuentes y vegetación alpina o de páramo de altura.`;
  } else if (isAridGroupB) {
    mainGroup = 'B - Climas Secos (Áridos y Semisecos)';

    const bRegimeCode = regimeType === 's' ? 's' : regimeType === 'x' ? "(x')" : 'w';
    const bRegimeText =
      regimeType === 's'
        ? 'con lluvias en invierno'
        : regimeType === 'x'
          ? 'con lluvias escasas todo el año / régimen intermedio'
          : 'con lluvias en verano';

    // Térmica en climas B según García:
    //   (h') : muy cálido (T media > 22 °C y mes más frío > 18 °C, o T media >= 22 °C)
    //   h    : cálido / semicálido (T media >= 18 °C y < 22 °C)
    //   k    : templado (T media < 18 °C)
    let thermalCode = '';
    let thermalText = '';
    if (annualMeanTemp >= 22.0) {
      thermalCode = "(h')";
      thermalText = 'muy cálido';
    } else if (annualMeanTemp >= 18.0) {
      thermalCode = 'h';
      thermalText = 'cálido';
    } else {
      thermalCode = 'k';
      thermalText = 'templado';
    }

    let dryness = '';
    if (annualPrecip < aridityLimitMm / 2) {
      dryness = 'BW';
      moistureSubtype = `BW - Muy seco / Desértico (P < ${Math.round(aridityLimitMm / 2)} mm)`;
      climateName = `Muy seco ${thermalText} ${bRegimeText}`;
    } else if (ptQuotient <= 22.9) {
      dryness = 'BS0';
      moistureSubtype = 'BS0 - Seco (el más seco de los esteparios, P/T ≤ 22.9)';
      climateName = `Seco ${thermalText} ${bRegimeText}`;
    } else {
      dryness = 'BS1';
      moistureSubtype = 'BS1 - Semiseco (el menos seco de los esteparios, P/T > 22.9)';
      climateName = `Semiseco ${thermalText} ${bRegimeText}`;
    }

    const dryWinterSuffix = regimeType === 'w' && winterRainPercentage < 5.0 ? '(w)' : '';
    formula = `${dryness}${thermalCode}${bRegimeCode}${dryWinterSuffix}${oscSymbol}${gangesRegime ? 'g' : ''}`;
    detailedDescription = `Clima ${climateName}, con precipitación anual (${annualPrecip} mm) inferior al límite de aridez de Köppen–García (${Math.round(aridityLimitMm)} mm), cociente P/T de ${ptQuotient} mm/°C y oscilación térmica ${thermalOscillationCategory.toLowerCase()}.`;
  } else if (annualMeanTemp < 12.0) {
    // Grupo C(E): Semifrío (T media anual entre 5 °C y 12 °C, mes más cálido > 10 °C)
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
    // Grupo A: Climas Cálidos (temperatura media del mes más frío >= 18 °C)
    mainGroup = 'A - Climas Cálidos';
    const monzonicLimit = Math.max(0, 100 - annualPrecip / 25);

    if (minMonthPrecip >= 60) {
      moistureSubtype = 'Af';
      climateName = 'Cálido húmedo con lluvias todo el año';
      formula = `Af${summerWinterSuffix === "(x')" ? "(x')" : ''}${oscSymbol}${gangesRegime ? 'g' : ''}`;
    } else if (minMonthPrecip >= monzonicLimit) {
      moistureSubtype = 'Am';
      climateName = 'Cálido húmedo con abundantes lluvias en verano (monzónico)';
      formula = `Am${summerWinterSuffix}${oscSymbol}${gangesRegime ? 'g' : ''}`;
    } else {
      if (ptQuotient < 43.2) {
        moistureSubtype = 'Aw0';
        climateName = 'Cálido subhúmedo con lluvias en verano, el más seco de los subhúmedos';
      } else if (ptQuotient <= 55.3) {
        moistureSubtype = 'Aw1';
        climateName = 'Cálido subhúmedo con lluvias en verano, de humedad media';
      } else {
        moistureSubtype = 'Aw2';
        climateName = 'Cálido subhúmedo con lluvias en verano, el más húmedo de los subhúmedos';
      }
      formula = `${moistureSubtype}${summerWinterSuffix}${canicula ? "w''" : ''}${oscSymbol}${gangesRegime ? 'g' : ''}`;
    }

    detailedDescription = `Clima ${climateName}. Régimen térmico cálido (media anual de ${annualMeanTemp} °C y mes más frío de ${minTemp} °C), con cociente P/T de ${ptQuotient} mm/°C y oscilación ${thermalOscillationCategory.toLowerCase()}.`;
  } else if (annualMeanTemp > 18.0 && minTemp < 18.0) {
    // Grupo (A)C: Semicálidos del grupo C (T media > 18 °C y mes más frío < 18 °C)
    mainGroup = '(A)C - Semicálidos (Transición cálido-templada)';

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

  // 8. Redacción de la Nota del sitio reflejando exactamente la fuente y resolución activa
  const siteCoordText = `${Math.abs(lat).toFixed(4)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lng).toFixed(4)}° ${lng >= 0 ? 'E' : 'O'}`;
  const elevationText = elevationMeters !== null ? `${elevationMeters} m.s.n.m.` : 'cota no disponible';
  const sourceDetail = sourceMetadata
    ? `Fuente: ${sourceMetadata.providerName} (${sourceMetadata.period}, resolución ${sourceMetadata.spatialResolution}${
        sourceMetadata.gridElevationMeters !== null
          ? `, cota de celda: ${sourceMetadata.gridElevationMeters} m`
          : ''
      }).`
    : 'Normal climatológica 1991–2020 (30 años OMM).';

  const stationSiteNote = `Normal climatológica para ${siteCoordText} (${localityName || 'sitio analizado'}, altitud puntual ${elevationText}). ${sourceDetail} Clasificado con el Sistema de Köppen modificado por Enriqueta García (Instituto de Geografía, UNAM / CONABIO / INEGI).`;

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
  };
}
