import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { LocationReport, NearbyLocality, OpenBasemapId } from '../types';
import { getBasemapDefinition } from '../config/basemaps';
import {
  MapExportError,
  MapViewportSnapshot,
  renderMapDataUrlForPdf,
} from './exportMapPng';
import {
  OUT_OF_MEXICO_GARCIA_NOTICE,
  isPointInMexicoTerritory,
} from './climateAndElevation';

export interface ExportPdfMapContext {
  viewport: MapViewportSnapshot;
  mapType: OpenBasemapId;
  selectedLocality?: NearbyLocality | null;
  labelsConfig?: import('../types/labels').GeographicLabelsConfig;
  aoi?: import('../types/aoi').StudyAreaAoi | null;
  aoiStyle?: import('../types/aoi').AoiStyleConfig;
}

/**
 * Exporta el reporte territorial completo a un archivo CSV estructurado con BOM UTF-8
 */
export function exportToCSV(report: LocationReport) {
  const sanitize = (str: string | number | undefined | null) => {
    if (str === undefined || str === null) return '""';
    const s = String(str).replace(/"/g, '""');
    return `"${s}"`;
  };

  const garcia = report.climate.garcia;
  const isOutsideMexico =
    report.climate.isMexicoTerritory === false ||
    report.climate.doubleVerification?.isMexicoTerritory === false ||
    !isPointInMexicoTerritory(report.coordinates.lat, report.coordinates.lng, report.country);

  const rows: string[][] = [
    ['INFORME DE ANÁLISIS GEOGRÁFICO, TERRITORIAL Y CLIMATOLÓGICO'],
    ['Créditos / Autoría', 'Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)'],
    ['Generado el', report.timestamp],
    [''],
    ['1. UBICACIÓN Y TOPONIMIA'],
    ['Nombre / Referencia', report.localityName || 'Sitio seleccionado'],
    ['Dirección Completa', report.address || 'Sin dirección urbana'],
    ['Área Administrativa', report.administrativeArea || 'N/A'],
    ['País', report.country || 'N/A'],
    [''],
    ['2. SISTEMA DE COORDENADAS'],
    ['Parámetro', 'Valor', 'Detalle'],
    ['Grados Decimales (Latitud)', report.coordinates.lat.toFixed(6), report.coordinates.lat >= 0 ? 'Norte' : 'Sur'],
    ['Grados Decimales (Longitud)', report.coordinates.lng.toFixed(6), report.coordinates.lng >= 0 ? 'Este' : 'Oeste'],
    ['DMS Latitud', report.dms.lat.formatted, `${report.dms.lat.degrees}° ${report.dms.lat.minutes}' ${report.dms.lat.seconds}" ${report.dms.lat.direction}`],
    ['DMS Longitud', report.dms.lng.formatted, `${report.dms.lng.degrees}° ${report.dms.lng.minutes}' ${report.dms.lng.seconds}" ${report.dms.lng.direction}`],
    ['DMS Completo', report.dms.fullFormatted, 'WGS84'],
    ['UTM Zona y Hemisferio', `${report.utm.zone}${report.utm.hemisphere}`, report.utm.hemisphere === 'N' ? 'Hemisferio Norte' : 'Hemisferio Sur'],
    ['UTM Coordenada X (Este)', `${report.utm.easting} m`, 'Falso Este 500,000 m'],
    ['UTM Coordenada Y (Norte)', `${report.utm.northing} m`, report.utm.hemisphere === 'N' ? 'Ecuador = 0 m' : 'Falso Norte 10,000,000 m'],
    ['UTM Meridiano Central', `${report.utm.centralMeridian}°`, 'Centro de huso'],
    ['Convergencia de Cuadrícula', `${report.utm.convergenceDeg}°`, 'Ángulo entre Norte de Cuadrícula y Norte Geográfico'],
    ['Factor de Escala Puntual (k)', report.utm.scaleFactor.toString(), 'Deformación lineal'],
    [''],
    ['3. TOPOGRAFÍA Y ALTITUD'],
    ['Altitud', report.elevation.elevationMeters !== null ? `${report.elevation.elevationMeters} m.s.n.m.` : 'No disponible', report.elevation.elevationMeters !== null ? `${Math.round(report.elevation.elevationMeters * 3.28084)} pies` : ''],
    ['Resolución / Fuente', 'Modelo Digital de Elevación SRTM/Copernicus (Open-Meteo)', report.elevation.status],
    [''],
    ['4. CLASIFICACIÓN CLIMÁTICA KÖPPEN ADAPTADA POR ENRIQUETA GARCÍA (MÉXICO)'],
    ...(isOutsideMexico
      ? [['Validez Territorial (Sistema E. García)', OUT_OF_MEXICO_GARCIA_NOTICE, 'Sistema calibrado exclusivamente para México']]
      : []),
    ['Fórmula de Enriqueta García', garcia?.formula || 'N/A', 'Nomenclatura oficial UNAM / INEGI'],
    ['Nombre del Clima', garcia?.climateName || report.climate.climateType, garcia?.detailedDescription || report.climate.description],
    ['Grupo Principal', garcia?.mainGroup || 'N/A', ''],
    ['Subtipo de Humedad', garcia?.moistureSubtype || 'N/A', ''],
    ['Cociente P/T', `${garcia?.ptQuotient ?? (report.climate.annualPrecipitation / (report.climate.annualMeanTemp || 1)).toFixed(1)} mm/°C`, 'Precipitación Anual / Temperatura Media'],
    ['Porcentaje Lluvia Invernal', `${garcia?.winterRainPercentage || 0} %`, garcia?.winterRainCategory || ''],
    ['Oscilación Térmica Anual', `${garcia?.thermalOscillation || 0} °C`, garcia?.thermalOscillationCategory || ''],
    ['Régimen de Verano', garcia?.summerType || 'N/A', ''],
    ['Marcha Ganges (g)', garcia?.gangesRegime ? 'Presente (mes más cálido antes del solsticio)' : 'Ausente', ''],
    ['Canícula / Sequía Intraestival (w\'\')', garcia?.canicula ? 'Presente (disminución de lluvias en julio/agosto)' : 'Ausente', ''],
    ['Fuente Climatológica Activa', report.climate.sourceMetadata?.providerName || 'No disponible', report.climate.sourceMetadata ? `Modelo: ${report.climate.sourceMetadata.modelId} | ${report.climate.sourceMetadata.period} | ${report.climate.sourceMetadata.spatialResolution}` : ''],
    ['Método T. Máx / T. Mín', report.climate.sourceMetadata?.tempRangeMethod === 'diurnal_range_derived' ? 'Estimación derivada (NASA POWER: T2M ± T2M_RANGE / 2)' : 'Promedio directo de extremos diarios (Open-Meteo)', ''],
    ['Humedad Relativa Media Anual', report.climate.avgHumidity !== null ? `${report.climate.avgHumidity} %` : 'N/D', 'Observada / reanálisis sin estimación sintética'],
    ['NOTA DEL SITIO (FUENTE DE VALORES)', report.climate.stationNote || garcia?.stationSiteNote || 'Normal climatológica OMM 1991–2020', ''],
    [''],
    ['5. DESGLOSE CLIMÁTICO MENSUAL (NORMALES OMM 1991-2020 / CLIMOGRAMA)'],
    [
      'Mes',
      'Temp. Media (°C)',
      report.climate.sourceMetadata?.tempRangeMethod === 'diurnal_range_derived' ? 'Temp. Máx Est. (°C)' : 'Temp. Máx Media (°C)',
      report.climate.sourceMetadata?.tempRangeMethod === 'diurnal_range_derived' ? 'Temp. Mín Est. (°C)' : 'Temp. Mín Media (°C)',
      'Precipitación (mm)',
      'Años válidos T',
      'Años válidos P',
      'Años válidos HR',
    ],
  ];

  for (const m of report.climate.monthly) {
    rows.push([
      m.month,
      m.tempAvg.toFixed(1),
      m.tempMax.toFixed(1),
      m.tempMin.toFixed(1),
      m.precipitationMm.toFixed(1),
      m.validYearsTemp !== undefined ? String(m.validYearsTemp) : 'N/D',
      m.validYearsPrecip !== undefined ? String(m.validYearsPrecip) : 'N/D',
      m.validYearsHumidity !== undefined ? String(m.validYearsHumidity) : 'N/D',
    ]);
  }
  if (report.climate.monthly.length === 12) {
    rows.push([
      'Media Anual / Total',
      report.climate.annualMeanTemp.toFixed(1),
      report.climate.annualMaxTemp.toFixed(1),
      report.climate.annualMinTemp.toFixed(1),
      report.climate.annualPrecipitation.toFixed(1),
      '',
      '',
      '',
    ]);
  }

  if (report.terrestrialRoute) {
    rows.push(['']);
    rows.push(['6. RUTA DE DESPLAZAMIENTO POR VÍA TERRESTRE']);
    if (report.terrestrialRoute.status === 'success') {
      rows.push(['Destino Terrestre', report.terrestrialRoute.destinationName]);
      rows.push(['Distancia Vial por Carretera', `${report.terrestrialRoute.distanceKm} km`]);
      rows.push(['Tiempo Estimado de Viaje', report.terrestrialRoute.durationText]);
      rows.push(['Factor de Sinuosidad Vial', report.terrestrialRoute.sinuosityFactor.toString(), 'Relación Distancia Carretera / Distancia Geodésica']);
      rows.push(['Principales Vías de Tránsito', report.terrestrialRoute.summaryRoads]);
    } else if (report.terrestrialRoute.status === 'no_route') {
      rows.push(['Estado', 'No existe conexión vial por vía terrestre transitable para vehículos']);
      rows.push(['Destino', report.terrestrialRoute.destinationName]);
      rows.push(['Detalle', report.terrestrialRoute.errorMessage || 'Sin ruta terrestre transitable']);
    }
  }

  rows.push(['']);
  rows.push(['7. LOCALIDADES MÁS CERCANAS']);
  rows.push(['Nombre', 'Categoría', 'Distancia Geodésica (km)', 'Rumbo (° Azimut)', 'Rosa de los Vientos', 'Rumbo Cuadrantal', 'Latitud', 'Longitud']);

  if (report.nearbyLocalities.length === 0) {
    rows.push(['No se identificaron poblaciones en el radio inmediato de búsqueda', '', '', '', '', '', '', '']);
  } else {
    for (const loc of report.nearbyLocalities) {
      rows.push([
        loc.name,
        loc.type,
        `${loc.distanceKm.toFixed(2)} km`,
        `${loc.bearingDeg.toFixed(1)}°`,
        loc.bearingCompass,
        loc.bearingQuadrant,
        loc.lat.toFixed(5),
        loc.lng.toFixed(5),
      ]);
    }
  }

  const csvContent = '\uFEFF' + rows.map((r) => r.map(sanitize).join(',')).join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const safeName = (report.localityName || 'reporte_coordenadas')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .toLowerCase();
  link.setAttribute('href', url);
  link.setAttribute('download', `analisis_territorial_${safeName}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Exporta el reporte técnico profesional a formato PDF incluyendo el mapa cartográfico
 * de alta resolución (compatible con capas vectoriales OpenFreeMap, ráster abiertas y Sin fondo),
 * sus atribuciones oficiales, Köppen-Enriqueta García y ruta terrestre.
 */
export async function exportToPDF(
  report: LocationReport,
  mapContext?: ExportPdfMapContext
): Promise<{ labelsWarning?: string }> {
  // 1. Si se proporciona contexto cartográfico, generar primero el mapa de alta resolución
  let renderedMap: {
    dataUrl: string;
    aspectRatio: number;
    attribution: string;
    basemapLabel: string;
    licenseNote?: string;
    labelsWarning?: string;
  } | null = null;

  if (mapContext) {
    renderedMap = await renderMapDataUrlForPdf({
      viewport: mapContext.viewport,
      selectedPoint: report.coordinates,
      mapType: mapContext.mapType,
      report,
      selectedLocality: mapContext.selectedLocality,
      terrestrialRoute: report.terrestrialRoute,
      labelsConfig: mapContext.labelsConfig,
      aoi: mapContext.aoi,
      aoiStyle: mapContext.aoiStyle,
    });
  }

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  let y = 16;
  const garcia = report.climate.garcia;
  const activeBasemapDef = mapContext ? getBasemapDefinition(mapContext.mapType) : null;

  // Encabezado Principal
  doc.setFillColor(15, 23, 42); // slate-900
  doc.rect(0, 0, pageWidth, 26, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text('INFORME TÉCNICO DE ANÁLISIS GEOGRÁFICO Y TERRITORIAL', margin, 9.5);

  doc.setFontSize(7.8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(203, 213, 225);
  doc.text('Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)', margin, 15);

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(148, 163, 184);
  doc.text(`Emitido: ${report.timestamp} | WGS84 | Sistema Köppen Modificado por Enriqueta García`, margin, 20);

  y = 33;

  let sectionNum = 1;

  // Sección de Mapa Cartográfico (Alta Resolución con cuadrícula, orientación y atribución)
  if (renderedMap) {
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(10.5);
    doc.setFont('helvetica', 'bold');
    doc.text('Mapa de ubicación cartográfica', margin, y);
    sectionNum += 1;
    y += 3.5;

    const imgW = pageWidth - margin * 2;
    const imgH = imgW / renderedMap.aspectRatio;

    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    doc.rect(margin - 0.5, y - 0.5, imgW + 1, imgH + 1);
    doc.addImage(renderedMap.dataUrl, 'PNG', margin, y, imgW, imgH, undefined, 'FAST');

    y += imgH + 4;

    doc.setFontSize(7);
    doc.setFont('helvetica', 'italic');
    doc.setTextColor(71, 85, 105);
    const attrLines = doc.splitTextToSize(
      `Atribución cartográfica: ${renderedMap.attribution} | Sistema WGS84 (EPSG:4326 / EPSG:3857).`,
      pageWidth - margin * 2
    );
    doc.text(attrLines, margin, y);
    y += attrLines.length * 3.2 + 4;
  }

  // Sección: Identificación del Sitio
  if (y > pageHeight - 70) {
    doc.addPage();
    y = 16;
  }

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(10.5);
  doc.setFont('helvetica', 'bold');
  doc.text(`${sectionNum}. Identificación y Topografía del Sitio`, margin, y);
  sectionNum += 1;
  y += 4.5;

  const siteRows: string[][] = [
    ['Localidad / Topónimo', report.localityName || 'Coordenada Geográfica Puntual'],
    ['Dirección Completa', report.address || 'Sin dirección urbana'],
    ['Entidad / Región', report.administrativeArea || report.country || 'N/A'],
    [
      'Altitud sobre el Nivel del Mar',
      report.elevation.elevationMeters !== null
        ? `${report.elevation.elevationMeters} m.s.n.m. (${Math.round(report.elevation.elevationMeters * 3.28084)} ft)`
        : 'Pendiente',
    ],
    ['Fuente de Cota Altimétrica', 'Modelo Digital de Elevación SRTM/Copernicus (Open-Meteo)'],
  ];

  if (activeBasemapDef) {
    siteRows.push(['Mapa Base Utilizado', `${activeBasemapDef.label} — ${activeBasemapDef.attributionText}`]);
  }

  autoTable(doc, {
    startY: y,
    head: [['Parámetro', 'Información']],
    body: siteRows,
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8 },
    bodyStyles: { fontSize: 7.5, textColor: [30, 41, 59] },
    columnStyles: { 0: { cellWidth: 55, fontStyle: 'bold' } },
    margin: { left: margin, right: margin },
  });

  y = (doc as any).lastAutoTable.finalY + 6;

  // Sección: Coordenadas
  if (y > pageHeight - 60) {
    doc.addPage();
    y = 16;
  }

  doc.setFontSize(10.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(`${sectionNum}. Coordenadas Geográficas (DD, DMS) y Proyectadas (UTM)`, margin, y);
  sectionNum += 1;
  y += 4.5;

  autoTable(doc, {
    startY: y,
    head: [['Sistema', 'Coordenadas', 'Parámetros Geodésicos']],
    body: [
      ['Grados Decimales (DD)', `Lat: ${report.coordinates.lat.toFixed(6)}°`, `Lng: ${report.coordinates.lng.toFixed(6)}°`],
      ['Grados Minutos Segundos (DMS)', `Lat: ${report.dms.lat.formatted}`, `Lng: ${report.dms.lng.formatted}`],
      ['UTM (Universal Transverse Mercator)', `Zona ${report.utm.zone}${report.utm.hemisphere}`, `X (Este): ${report.utm.easting.toLocaleString('es-ES')} m | Y (Norte): ${report.utm.northing.toLocaleString('es-ES')} m`],
      ['Geodesia Cuadrícula UTM', `Meridiano Central: ${report.utm.centralMeridian}°`, `Convergencia: ${report.utm.convergenceDeg}° | Escala k: ${report.utm.scaleFactor}`],
    ],
    theme: 'grid',
    headStyles: { fillColor: [5, 150, 105], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8 },
    bodyStyles: { fontSize: 7.5, textColor: [30, 41, 59] },
    columnStyles: { 0: { cellWidth: 48, fontStyle: 'bold' }, 1: { cellWidth: 58 } },
    margin: { left: margin, right: margin },
  });

  y = (doc as any).lastAutoTable.finalY + 6;

  // Sección: Clima según Köppen adaptado por Enriqueta García
  if (y > pageHeight - 75) {
    doc.addPage();
    y = 16;
  }

  doc.setFontSize(10.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(`${sectionNum}. Climatología: Sistema Köppen Adaptado por Enriqueta García (México)`, margin, y);
  sectionNum += 1;
  y += 4.5;

  const isOutsideMexicoPdf =
    report.climate.isMexicoTerritory === false ||
    report.climate.doubleVerification?.isMexicoTerritory === false ||
    !isPointInMexicoTerritory(report.coordinates.lat, report.coordinates.lng, report.country);

  if (isOutsideMexicoPdf) {
    doc.setFillColor(255, 241, 242);
    doc.setDrawColor(244, 63, 94);
    doc.roundedRect(margin, y, pageWidth - margin * 2, 8.5, 1.5, 1.5, 'FD');
    doc.setFontSize(7.8);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(159, 18, 57);
    doc.text(OUT_OF_MEXICO_GARCIA_NOTICE, margin + 3, y + 5.5);
    y += 11;
  }

  autoTable(doc, {
    startY: y,
    head: [['Variable Climatológica', 'Valor / Fórmula', 'Descripción Técnica']],
    body: [
      ['Fórmula Climática Oficial', garcia?.formula || 'C(w1)(w)ig', garcia?.climateName || report.climate.climateType],
      ['Balance P/T (Precip / Temp)', `${garcia?.ptQuotient || (report.climate.annualPrecipitation / (report.climate.annualMeanTemp || 1)).toFixed(1)} mm/°C`, `Lluvia anual: ${report.climate.annualPrecipitation} mm | Temp Media: ${report.climate.annualMeanTemp}°C`],
      ['Régimen de Lluvia Invernal', `${garcia?.winterRainPercentage || 0} %`, garcia?.winterRainCategory || 'Régimen de verano'],
      ['Oscilación Térmica Anual', `${garcia?.thermalOscillation || 0} °C`, garcia?.thermalOscillationCategory || 'Oscilación térmica'],
      ['Marcha Ganges y Canícula', `Ganges (g): ${garcia?.gangesRegime ? 'Sí' : 'No'}`, `Canícula (w''): ${garcia?.canicula ? 'Sí (sequía intraestival)' : 'No'}`],
    ],
    theme: 'grid',
    headStyles: { fillColor: [180, 83, 9], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8 },
    bodyStyles: { fontSize: 7.5, textColor: [30, 41, 59] },
    columnStyles: { 0: { cellWidth: 50, fontStyle: 'bold' }, 1: { cellWidth: 45 } },
    margin: { left: margin, right: margin },
  });

  y = (doc as any).lastAutoTable.finalY + 4;

  // Cuadro de Nota del Sitio
  if (y > pageHeight - 30) {
    doc.addPage();
    y = 16;
  }

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(margin, y, pageWidth - margin * 2, 14, 1.5, 1.5, 'FD');
  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(30, 41, 59);
  doc.text('Nota del sitio del cual se expresan los valores climatológicos:', margin + 3, y + 4.5);
  doc.setFont('helvetica', 'italic');
  doc.setTextColor(71, 85, 105);
  const splitNote = doc.splitTextToSize(
    report.climate.stationNote || garcia?.stationSiteNote || 'Normales climatológicas OMM 1991–2020.',
    pageWidth - margin * 2 - 6
  );
  doc.text(splitNote, margin + 3, y + 8.5);

  y += 18;

  if (y > 210) {
    doc.addPage();
    y = 16;
  }

  // Sección: Ruta Terrestre (si existe)
  if (report.terrestrialRoute) {
    doc.setFontSize(10.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(`${sectionNum}. Ruta de Desplazamiento por Vía Terrestre`, margin, y);
    sectionNum += 1;
    y += 4.5;

    const route = report.terrestrialRoute;
    const routeBody =
      route.status === 'success'
        ? [
            ['Destino Terrestre', route.destinationName],
            [
              'Distancia Vial por Carretera',
              `${route.distanceKm} km (Distancia geodésica: ${report.nearbyLocalities.find((l) => l.id === route.destinationId)?.distanceKm.toFixed(2) || 'N/D'} km)`,
            ],
            ['Tiempo Estimado en Vehículo', route.durationText],
            ['Factor de Sinuosidad Vial', `${route.sinuosityFactor} (Relación Ruta Carretera / Línea Recta)`],
            ['Red Carretera / Vías Principales', route.summaryRoads],
          ]
        : [
            ['Estado Vial', 'No existe conexión vial por vía terrestre transitable para vehículos entre ambos puntos.'],
            ['Destino', route.destinationName],
            ['Nota', route.errorMessage || 'Sin carretera transitable identificada'],
          ];

    autoTable(doc, {
      startY: y,
      head: [['Parámetro Vial', 'Detalle de la Ruta']],
      body: routeBody,
      theme: 'grid',
      headStyles: { fillColor: [37, 99, 235], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8 },
      bodyStyles: { fontSize: 7.5, textColor: [30, 41, 59] },
      columnStyles: { 0: { cellWidth: 50, fontStyle: 'bold' } },
      margin: { left: margin, right: margin },
    });

    y = (doc as any).lastAutoTable.finalY + 6;
  }

  if (y > 200) {
    doc.addPage();
    y = 16;
  }

  // Sección: Localidades Cercanas
  doc.setFontSize(10.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(`${sectionNum}. Localidades Más Cercanas (Distancia y Rumbo)`, margin, y);
  y += 4.5;

  const nearbyRows = report.nearbyLocalities.map((loc) => [
    loc.name,
    loc.type,
    `${loc.distanceKm.toFixed(2)} km`,
    `${loc.bearingDeg.toFixed(1)}°`,
    loc.bearingCompass,
    loc.bearingQuadrant,
  ]);

  autoTable(doc, {
    startY: y,
    head: [['Localidad', 'Tipo', 'Dist. Geodésica', 'Azimut', 'Rosa Vientos', 'Rumbo Cuadrantal']],
    body:
      nearbyRows.length > 0
        ? nearbyRows
        : [['No se registraron localidades en el radio de búsqueda.', '-', '-', '-', '-', '-']],
    theme: 'striped',
    headStyles: { fillColor: [79, 70, 229], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8 },
    bodyStyles: { fontSize: 7.5, textColor: [30, 41, 59] },
    margin: { left: margin, right: margin },
  });

  // Pie de página
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)',
      margin,
      pageHeight - 8
    );
    doc.text(`Página ${i} de ${totalPages}`, pageWidth - margin, pageHeight - 8, { align: 'right' });
  }

  const safeName = (report.localityName || 'reporte_coordenadas')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .toLowerCase();
  doc.save(`analisis_territorial_${safeName}.pdf`);
  return { labelsWarning: renderedMap?.labelsWarning };
}

export { MapExportError };
