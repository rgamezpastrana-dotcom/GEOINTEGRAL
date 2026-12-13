import { EnriquetaGarciaClimate, MonthlyClimate } from '../types';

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
  localityName: string
): EnriquetaGarciaClimate {
  // Meses ordenados de Enero (0) a Diciembre (11)
  const precips = monthly.map((m) => m.precipitationMm);
  const means = monthly.map((m) => m.tempAvg);

  const minTempMonthIdx = means.indexOf(Math.min(...means));
  const maxTempMonthIdx = means.indexOf(Math.max(...means));
  const minTemp = means[minTempMonthIdx];
  const maxTemp = means[maxTempMonthIdx];

  const thermalOscillation = Math.round((maxTemp - minTemp) * 10) / 10;

  // 1. Cociente P/T de Lang (Precipitación total anual en mm / Temperatura media anual en °C)
  const safeMeanTemp = annualMeanTemp <= 0 ? 0.1 : annualMeanTemp;
  const ptQuotient = Math.round((annualPrecip / safeMeanTemp) * 10) / 10;

  // 2. Porcentaje de lluvia invernal y determinación del régimen estacional
  // Enriqueta García evalúa los meses invernales: Ene (0), Feb (1), Mar (2) y Dic (11)
  const winterPrecipJanMar = (precips[0] || 0) + (precips[1] || 0) + (precips[2] || 0);
  const winterPrecipWithDec = winterPrecipJanMar + (precips[11] || 0);
  
  // Porcentaje de lluvia invernal estándar Ene-Feb-Mar según la fórmula clásica de García
  const winterRainPercentage = annualPrecip > 0
    ? Math.round((winterPrecipJanMar / annualPrecip) * 1000) / 10
    : 0;

  // Detección de régimen de lluvias de invierno (s) vs verano (w) vs intermedio (x')
  // Característico del noroeste de México (Baja California: Tijuana, Ensenada, Tecate):
  // Más del 36% de la lluvia anual cae en invierno (Dic-Mar) y el mes más seco de verano tiene < 30mm
  const summerPrecip = (precips[5] || 0) + (precips[6] || 0) + (precips[7] || 0) + (precips[8] || 0); // Jun-Sep
  const driestSummerMonth = Math.min(precips[5] || 0, precips[6] || 0, precips[7] || 0, precips[8] || 0);
  const wettestWinterMonth = Math.max(precips[11] || 0, precips[0] || 0, precips[1] || 0, precips[2] || 0);
  
  const isMediterraneanWinterRain =
    lat > 27 &&
    annualPrecip > 0 &&
    (winterPrecipWithDec / annualPrecip > 0.45 || (winterPrecipWithDec > summerPrecip && wettestWinterMonth > driestSummerMonth * 2.5));

  let winterRainCategory = '';
  let regimeSymbol = '';

  if (isMediterraneanWinterRain) {
    regimeSymbol = 's';
    winterRainCategory = `s - Lluvias de invierno (tipo mediterráneo / noroeste, ${Math.round((winterPrecipWithDec / annualPrecip) * 100)}% en invierno)`;
  } else if (winterRainPercentage < 5.0) {
    regimeSymbol = 'w';
    winterRainCategory = 'w - Lluvias de verano con lluvia invernal < 5%';
  } else if (winterRainPercentage <= 10.2) {
    regimeSymbol = '(w)';
    winterRainCategory = '(w) - Lluvias de verano con porcentaje de lluvia invernal entre 5.0% y 10.2%';
  } else if (winterRainPercentage > 10.2 && winterRainPercentage <= 18.0) {
    regimeSymbol = "(w')";
    winterRainCategory = "(w') - Lluvias de verano con precipitación invernal superior al 10.2%";
  } else {
    // Régimen intermedio o con lluvias repartidas
    regimeSymbol = "(x')";
    winterRainCategory = "(x') - Régimen intermedio con lluvias repartidas y notable aportación invernal (> 18%)";
  }

  // 3. Marcha de la temperatura tipo Ganges (g)
  // El mes más caliente se presenta antes del solsticio de verano (típicamente abril o mayo en México)
  const gangesRegime = maxTempMonthIdx === 3 || maxTempMonthIdx === 4; // Abril (3) o Mayo (4)

  // 4. Sequía intraestival o canícula (w'')
  // Se presenta disminución relativa de lluvia en julio (6) o agosto (7) respecto a junio (5) y septiembre (8)
  const precipJun = precips[5] || 0;
  const precipJul = precips[6] || 0;
  const precipAgo = precips[7] || 0;
  const precipSep = precips[8] || 0;
  const canicula =
    !isMediterraneanWinterRain &&
    ((precipJul < precipJun * 0.9 && precipJul < precipSep * 0.9 && precipJul > 15) ||
      (precipAgo < precipJun * 0.9 && precipAgo < precipSep * 0.9 && precipAgo > 15));

  // 5. Categoría de oscilación térmica anual según García
  let thermalOscillationCategory = '';
  let oscSymbol = '';
  if (thermalOscillation < 5.0) {
    thermalOscillationCategory = 'i - Isotermal (oscilación anual < 5°C)';
    oscSymbol = 'i';
  } else if (thermalOscillation <= 7.0) {
    thermalOscillationCategory = "i' - Poco extremoso (oscilación entre 5°C y 7°C)";
    oscSymbol = "i'";
  } else if (thermalOscillation <= 14.0) {
    thermalOscillationCategory = 'e - Extremoso (oscilación entre 7°C y 14°C)';
    oscSymbol = 'e';
  } else {
    thermalOscillationCategory = "e' - Muy extremoso (oscilación > 14°C)";
    oscSymbol = "e'";
  }

  // 6. Tipo de verano según García
  let summerType = '';
  let summerSymbol = '';
  if (maxTemp > 22.0) {
    summerType = 'a - Verano cálido (mes más cálido > 22°C)';
    summerSymbol = 'a';
  } else {
    // Al menos 4 meses con media > 10°C
    const monthsOver10 = means.filter((t) => t > 10).length;
    if (monthsOver10 >= 4) {
      summerType = "b' - Verano templado fresco prolongado";
      summerSymbol = "(b')";
    } else {
      summerType = 'c - Verano corto y fresco';
      summerSymbol = 'c';
    }
  }

  // 7. Determinación del Grupo Climático y Subtipos de Humedad de García
  let mainGroup = '';
  let moistureSubtype = '';
  let formula = '';
  let climateName = '';
  let detailedDescription = '';

  const minMonthPrecip = Math.min(...precips);

  // A. Límite de Aridez de García para determinar Grupo B (Secos)
  // Para régimen de verano (w): límite de aridez BS si P/T < 22.9
  // Para régimen de invierno (s): límite de aridez BS si P < 20*T o P/T < 20
  // Para régimen intermedio (x'): límite si P < 20*(T+7)
  let isAridGroupB = false;
  if (isMediterraneanWinterRain) {
    isAridGroupB = annualPrecip < 20 * safeMeanTemp || ptQuotient < 18.0;
  } else if (regimeSymbol === "(x')") {
    isAridGroupB = annualPrecip < 20 * (safeMeanTemp + 7) || ptQuotient < 22.0;
  } else {
    isAridGroupB = ptQuotient < 22.9 || annualPrecip < 20 * (safeMeanTemp + 14);
  }

  // Evaluación de Grupos
  if (isAridGroupB) {
    mainGroup = 'B - Climas Secos / Áridos y Semisecos';

    let dryness = '';
    let thermalSub = '';

    // Muy seco / desértico (BW) vs Seco estepario (BS)
    const bwThreshold = isMediterraneanWinterRain ? 10.0 : 11.4;
    if (ptQuotient < bwThreshold || annualPrecip < 180) {
      dryness = 'BW';
      if (annualMeanTemp >= 22) {
        thermalSub = "(h')";
        climateName = `Muy seco, muy cálido ${isMediterraneanWinterRain ? 'con lluvias en invierno' : 'con lluvias en verano'}`;
      } else if (annualMeanTemp >= 18) {
        thermalSub = isMediterraneanWinterRain ? 'hs' : 'hw';
        climateName = `Muy seco, cálido ${isMediterraneanWinterRain ? 'con lluvias en invierno' : 'con lluvias en verano'}`;
      } else {
        thermalSub = isMediterraneanWinterRain ? 'ks' : 'kw';
        climateName = `Muy seco, templado ${isMediterraneanWinterRain ? 'con lluvias en invierno' : 'con lluvias en verano'}`;
      }
      moistureSubtype = 'BW - Muy árido / Desértico';
    } else {
      // Subdivisión de García de los climas esteparios: BS0 (el más seco) y BS1 (semiárido)
      if (ptQuotient < 17.1 && !isMediterraneanWinterRain) {
        dryness = 'BS0';
        moistureSubtype = 'BS0 - Seco árido (el más seco de los esteparios)';
      } else {
        dryness = 'BS1';
        moistureSubtype = 'BS1 - Semiárido (el menos seco de los esteparios)';
      }

      if (annualMeanTemp >= 22) {
        thermalSub = isMediterraneanWinterRain ? "(h')s" : "(h')w";
        climateName = `${dryness === 'BS0' ? 'Seco muy cálido' : 'Semiseco muy cálido'} ${isMediterraneanWinterRain ? 'con lluvias en invierno' : 'con lluvias en verano'}`;
      } else if (annualMeanTemp >= 18) {
        thermalSub = isMediterraneanWinterRain ? 'hs' : 'hw';
        climateName = `${dryness === 'BS0' ? 'Seco cálido' : 'Semiseco cálido'} ${isMediterraneanWinterRain ? 'con lluvias en invierno' : 'con lluvias en verano'}`;
      } else {
        thermalSub = isMediterraneanWinterRain ? 'ks' : 'kw';
        climateName = `${dryness === 'BS0' ? 'Seco templado' : 'Semiseco templado'} ${isMediterraneanWinterRain ? 'con lluvias en invierno' : 'con lluvias en verano'}`;
      }
    }

    const regFlag = isMediterraneanWinterRain ? '' : (regimeSymbol === 'w' ? '' : regimeSymbol);
    formula = `${dryness}${thermalSub}${regFlag}${oscSymbol ? `${oscSymbol}` : ''}${gangesRegime ? 'g' : ''}`;
    detailedDescription = `Clima ${climateName}, caracterizado por un cociente P/T de ${ptQuotient} mm/°C, balance hídrico deficitario, oscilación térmica ${thermalOscillationCategory.toLowerCase()} y vegetación adaptada de matorral xerófilo o pastizal.`;
  }
  // B. Grupo E o Semifrío C(E) por altitud (> 3800 msnm o T media < 5°C)
  else if (annualMeanTemp < 5.0 || (elevationMeters && elevationMeters > 3800)) {
    mainGroup = 'E - Climas Fríos de Alta Montaña / Tundra Alpina';
    moistureSubtype = 'ET(H)';
    formula = `ET(H)${regimeSymbol === 'w' ? '' : regimeSymbol}${oscSymbol}`;
    climateName = 'Frío de alta montaña / Tundra alpina (ET(H))';
    detailedDescription = `Clima de cumbres volcánicas y alta montaña mexicana (ET(H)). Bajas temperaturas permanentes con régimen de heladas casi diarias y vegetación de zacatonal alpino.`;
  } else if (annualMeanTemp < 12.0 || (elevationMeters && elevationMeters >= 2800)) {
    mainGroup = 'C(E) - Semifríos';
    if (ptQuotient >= 55.3) {
      moistureSubtype = 'C(E)(w2)';
      climateName = 'Semifrío subhúmedo con lluvias en verano, el más húmedo de los subhúmedos';
    } else {
      moistureSubtype = 'C(E)(w1)';
      climateName = 'Semifrío subhúmedo con lluvias en verano, de humedad media';
    }
    const regFlag = regimeSymbol === 'w' ? '' : regimeSymbol;
    formula = `${moistureSubtype}${regFlag}${summerSymbol}${oscSymbol}${gangesRegime ? 'g' : ''}`;
    detailedDescription = `Clima semifrío de serranías elevadas y volcanes de México, con veranos frescos e inviernos fríos con heladas frecuentes.`;
  }
  // C. Grupo A: Cálido (T media >= 22°C y mes más frío >= 18°C)
  else if (annualMeanTemp >= 22.0 && minTemp >= 17.5) {
    mainGroup = 'A - Climas Cálidos';

    // Af / Am / Aw
    if (minMonthPrecip >= 60 || (minMonthPrecip >= 40 && annualPrecip >= 2000)) {
      moistureSubtype = 'Af';
      climateName = 'Cálido húmedo con lluvias todo el año';
      formula = `Af${regimeSymbol === 'w' ? '' : regimeSymbol}${oscSymbol}${gangesRegime ? 'g' : ''}`;
    } else if (annualPrecip >= 1500 && minMonthPrecip < 60) {
      moistureSubtype = 'Am';
      climateName = 'Cálido húmedo con abundantes lluvias en verano (monzónico)';
      formula = `Am${regimeSymbol === 'w' ? '' : regimeSymbol}${oscSymbol}${gangesRegime ? 'g' : ''}`;
    } else {
      // Subdivisión de Aw según Enriqueta García por cociente P/T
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
      const regFlag = regimeSymbol === 'w' ? '' : regimeSymbol;
      formula = `${moistureSubtype}${regFlag}${canicula ? "w''" : ''}${oscSymbol}${gangesRegime ? 'g' : ''}`;
    }

    detailedDescription = `Clima ${climateName}. Régimen térmico cálido homogéneo (media anual de ${annualMeanTemp}°C), con oscilación ${thermalOscillationCategory.toLowerCase()} y vegetación de selva o sabana tropical.`;
  }
  // D. Grupo (A)C: Semicálidos (T media > 18°C y mes más frío < 18°C)
  else if (annualMeanTemp > 18.0 && minTemp < 18.0) {
    mainGroup = '(A)C - Semicálidos (Transición cálido-templada)';

    if (annualPrecip >= 1600 && minMonthPrecip >= 40) {
      moistureSubtype = '(A)C(fm)';
      climateName = 'Semicálido húmedo con lluvias abundantes todo el año';
    } else if (annualPrecip >= 1400) {
      moistureSubtype = '(A)C(m)';
      climateName = 'Semicálido húmedo con abundantes lluvias en verano';
    } else {
      // Subdivisión subhúmeda de García por cociente P/T
      if (ptQuotient < 43.2) {
        moistureSubtype = '(A)C(w0)';
        climateName = 'Semicálido subhúmedo con lluvias en verano, el más seco de los subhúmedos';
      } else if (ptQuotient <= 55.3) {
        moistureSubtype = '(A)C(w1)';
        climateName = 'Semicálido subhúmedo con lluvias en verano, de humedad media';
      } else {
        moistureSubtype = '(A)C(w2)';
        climateName = 'Semicálido subhúmedo con lluvias en verano, el más húmedo de los subhúmedos';
      }
    }

    const regFlag = regimeSymbol === 'w' ? '' : regimeSymbol;
    formula = `${moistureSubtype}${regFlag}${summerSymbol}${canicula ? "w''" : ''}${oscSymbol}${gangesRegime ? 'g' : ''}`;
    detailedDescription = `Clima ${climateName}. Vertientes montañosas y valles protegidos de México (v. gr. Cuernavaca, Xalapa, Uruapan), con confort térmico y régimen pluviométrico estival.`;
  }
  // E. Grupo C: Templados (T media entre 12°C y 18°C)
  else {
    mainGroup = 'C - Climas Templados';

    if (isMediterraneanWinterRain) {
      moistureSubtype = 'Cs';
      climateName = 'Templado mediterráneo con verano seco y lluvias de invierno';
    } else if (annualPrecip >= 1200 && minMonthPrecip >= 40) {
      moistureSubtype = 'C(f)';
      climateName = 'Templado húmedo con lluvias todo el año';
    } else if (annualPrecip >= 1100 && minMonthPrecip < 40) {
      moistureSubtype = 'C(m)';
      climateName = 'Templado húmedo con abundantes lluvias en verano';
    } else {
      // Subdivisión subhúmeda de Enriqueta García para C(w) estrictamente por cociente P/T
      if (ptQuotient < 43.2) {
        moistureSubtype = 'C(w0)';
        climateName = 'Templado subhúmedo con lluvias en verano, el más seco de los subhúmedos';
      } else if (ptQuotient <= 55.3) {
        moistureSubtype = 'C(w1)';
        climateName = 'Templado subhúmedo con lluvias en verano, de humedad media';
      } else {
        moistureSubtype = 'C(w2)';
        climateName = 'Templado subhúmedo con lluvias en verano, el más húmedo de los subhúmedos';
      }
    }

    const regFlag = isMediterraneanWinterRain ? '' : (regimeSymbol === 'w' ? '' : regimeSymbol);
    formula = `${moistureSubtype}${regFlag}${summerSymbol}${canicula ? "w''" : ''}${oscSymbol}${gangesRegime ? 'g' : ''}`;
    detailedDescription = `Clima ${climateName}. Característico de los valles intermontanos y el Eje Neovolcánico Transversal de México (Valle de México, Puebla, Toluca, Altos de Jalisco, Valles de Oaxaca), con veranos templados e inviernos secos.`;
  }

  // 8. Redacción de la Nota del sitio del cual se expresan los valores
  const siteCoordText = `${Math.abs(lat).toFixed(4)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lng).toFixed(4)}° ${lng >= 0 ? 'E' : 'O'}`;
  const elevationText = elevationMeters !== null ? `${elevationMeters} m.s.n.m.` : 'cota estimada';
  
  const stationSiteNote = `Normal climatológica multi-anual consolidada para la celda reticular en ${siteCoordText} (${localityName || 'sitio analizado'}, ${elevationText}). Calculado bajo los criterios científicos del Sistema de Modificaciones al Sistema de Köppen de Enriqueta García (Instituto de Geografía, UNAM / CONABIO / INEGI).`;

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
