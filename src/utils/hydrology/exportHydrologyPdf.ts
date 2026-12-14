import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { Coordinates, LocationReport, OpenBasemapId } from '../../types';
import type {
  ConaguaBasinMatch,
  GlofasDischargeData,
  LocalHydroNetworkSummary,
} from '../../types/hydrology';
import { renderMapDataUrlForPdf, type MapViewportSnapshot } from '../exportMapPng';

interface ExportHydrologyPdfParams {
  coordinates: Coordinates;
  report: LocationReport | null;
  basinMatch: ConaguaBasinMatch | null;
  network: LocalHydroNetworkSummary | null;
  discharge: GlofasDischargeData;
  activeBasemap: OpenBasemapId;
  viewport: MapViewportSnapshot;
}

function renderDischargeChartDataUrl(discharge: GlofasDischargeData): string | null {
  if (discharge.status !== 'success' || discharge.series.length < 2) return null;
  const values = discharge.series
    .map((p) => p.dischargeM3s)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  if (values.length < 2) return null;

  const width = 1200;
  const height = 380;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  const pad = { top: 44, right: 32, bottom: 56, left: 76 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const maxVal = Math.max(...values, 0.1) * 1.15;

  // Title
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText('Caudal Fluvial Diario Modelado — Copernicus GloFAS v4 (m³/s)', pad.left, 28);

  // Grid lines
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1;
  ctx.font = '14px monospace';
  ctx.fillStyle = '#475569';
  const ySteps = 4;
  for (let i = 0; i <= ySteps; i += 1) {
    const val = (maxVal * i) / ySteps;
    const y = pad.top + plotH - (plotH * i) / ySteps;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + plotW, y);
    ctx.stroke();
    ctx.textAlign = 'right';
    ctx.fillText(val.toFixed(1), pad.left - 10, y + 5);
  }

  // Forecast shading
  const series = discharge.series;
  const firstForecastIdx = series.findIndex((p) => p.isForecast);
  if (firstForecastIdx >= 0) {
    const fx = pad.left + (firstForecastIdx / (series.length - 1)) * plotW;
    ctx.fillStyle = 'rgba(14, 165, 233, 0.08)';
    ctx.fillRect(fx, pad.top, pad.left + plotW - fx, plotH);
    ctx.strokeStyle = '#0284c7';
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(fx, pad.top);
    ctx.lineTo(fx, pad.top + plotH);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Line + fill
  ctx.beginPath();
  let started = false;
  let lastX = pad.left;
  series.forEach((pt, idx) => {
    if (pt.dischargeM3s === null) return;
    const x = pad.left + (idx / (series.length - 1)) * plotW;
    const y = pad.top + plotH - (pt.dischargeM3s / maxVal) * plotH;
    if (!started) {
      ctx.moveTo(x, y);
      started = true;
    } else {
      ctx.lineTo(x, y);
    }
    lastX = x;
  });
  ctx.strokeStyle = '#0369a1';
  ctx.lineWidth = 3;
  ctx.stroke();

  if (started) {
    ctx.lineTo(lastX, pad.top + plotH);
    ctx.lineTo(pad.left, pad.top + plotH);
    ctx.closePath();
    ctx.fillStyle = 'rgba(2, 132, 199, 0.14)';
    ctx.fill();
  }

  // X labels
  ctx.fillStyle = '#475569';
  ctx.font = '13px monospace';
  ctx.textAlign = 'center';
  const labelIndices = [0, Math.floor(series.length / 3), Math.floor((2 * series.length) / 3), series.length - 1];
  for (const idx of labelIndices) {
    const pt = series[idx];
    if (!pt) continue;
    const x = pad.left + (idx / (series.length - 1)) * plotW;
    ctx.fillText(pt.date, x, height - 20);
  }

  // Axes
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(pad.left, pad.top);
  ctx.lineTo(pad.left, pad.top + plotH);
  ctx.lineTo(pad.left + plotW, pad.top + plotH);
  ctx.stroke();

  return canvas.toDataURL('image/png');
}

export async function exportHydrologyPdf({
  coordinates,
  report,
  basinMatch,
  network,
  discharge,
  activeBasemap,
  viewport,
}: ExportHydrologyPdfParams): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;

  const localityName = report?.localityName || 'Sitio Territorial';

  // Encabezado institucional
  doc.setFillColor(12, 74, 110); // sky-900
  doc.rect(0, 0, pageWidth, 28, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('ANÁLISIS TERRITORIAL — REPORTE HIDROLÓGICO (300 DPI)', margin, 12);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(
    `Sitio: ${localityName}  |  WGS84: ${coordinates.lat.toFixed(5)}°, ${coordinates.lng.toFixed(5)}°  |  ${new Date().toLocaleDateString('es-MX')}`,
    margin,
    19
  );
  doc.setFontSize(8);
  doc.setTextColor(186, 230, 253);
  doc.text(
    'Cuencas Oficiales CONAGUA (DOF 2020) • Red Hidrográfica y Cuerpos de Agua (OSM) • Caudal Modelado (GloFAS v4)',
    margin,
    24.5
  );

  let y = 34;

  // 1. Mapa cartográfico a 300 DPI (respaldo seguro si falla CORS)
  try {
    const mapImg = await renderMapDataUrlForPdf({
      viewport,
      selectedPoint: coordinates,
      mapType: activeBasemap,
      report,
    });
    const mapH = Math.min(82, contentWidth / mapImg.aspectRatio);
    doc.addImage(mapImg.dataUrl, 'PNG', margin, y, contentWidth, mapH);
    doc.setDrawColor(203, 213, 225);
    doc.rect(margin, y, contentWidth, mapH);
    y += mapH + 3;
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Mapa base: ${mapImg.basemapLabel} (${mapImg.attribution}). Nota: capas WMS externas sin CORS no se incrustan en el lienzo ráster.`,
      margin,
      y
    );
    y += 6;
  } catch {
    doc.setFontSize(8.5);
    doc.setTextColor(180, 83, 9);
    doc.text(
      'Nota: No fue posible incrustar la imagen del mapa base por restricciones CORS de la capa seleccionada.',
      margin,
      y
    );
    y += 7;
  }

  // 2. Ficha Hidrológica Oficial CONAGUA
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('1. Encuadre Hidrológico Oficial CONAGUA (DOF 21 de septiembre de 2020)', margin, y);
  y += 3;

  const conaguaRows: string[][] = basinMatch
    ? [
        ['Región Hidrológica (RH)', `${basinMatch.region.code} — ${basinMatch.region.name} (Vertiente: ${basinMatch.region.vertiente})`],
        ['Región Hidrológico-Administrativa (RHA)', `${basinMatch.rha.roman} — ${basinMatch.rha.name}`],
        ['Cuenca Hidrológica Oficial', `[${basinMatch.basin.id}] ${basinMatch.basin.nom}`],
        [
          'Subcuenca / Unidad DOF',
          basinMatch.hasDistinctSubbasin
            ? `[${basinMatch.basin.subId}] ${basinMatch.basin.subNom}`
            : `[${basinMatch.basin.subId}] ${basinMatch.basin.subNom} (misma unidad que la cuenca en DOF 2020)`,
        ],
        ['Condición de Disponibilidad Superficial', basinMatch.basin.clasif],
        [
          'Volumen Disponible Medio Anual',
          basinMatch.basin.volDisp !== null ? `${basinMatch.basin.volDisp.toFixed(3)} hm³/año` : 'No reportado',
        ],
        [
          'Superficie / Perímetro de la Cuenca',
          `${basinMatch.basin.areaKm2 !== null ? `${basinMatch.basin.areaKm2.toLocaleString('es-MX')} km²` : 'N/D'}  /  ${basinMatch.basin.perimKm !== null ? `${basinMatch.basin.perimKm.toLocaleString('es-MX')} km` : 'N/D'}`,
        ],
        ['Fuente y Fecha DOF', `${basinMatch.datasetSource} — DOF ${basinMatch.datasetDofDate}`],
      ]
    : [
        [
          'Cobertura CONAGUA',
          'La coordenada seleccionada se ubica fuera de los 757 polígonos de cuencas hidrológicas oficiales de México (CONAGUA DOF 2020).',
        ],
      ];

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [['Parámetro Hidrológico', 'Valor Oficial / Descripción']],
    body: conaguaRows,
    theme: 'grid',
    headStyles: { fillColor: [3, 105, 161], fontSize: 8.5, textColor: 255 },
    bodyStyles: { fontSize: 8, textColor: [30, 41, 59] },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 62 } },
  });

  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;

  // 3. Resumen de Red Hidrográfica Local y Cuerpos de Agua (OSM Overpass)
  if (y > pageHeight - 55) {
    doc.addPage();
    y = 18;
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('2. Red Hidrográfica Local y Cuerpos de Agua (OpenStreetMap / Overpass API)', margin, y);
  y += 3;

  if (network) {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [['Indicador Local', 'Valor', 'Indicador Local', 'Valor']],
      body: [
        [
          'Radio de búsqueda',
          `${network.radiusKm} km (${network.searchAreaKm2} km²)`,
          'Tramos de corriente detectados',
          `${network.waterways.length} (${network.riverCount} ríos, ${network.streamCount} arroyos, ${network.canalCount} canales/drenes)`,
        ],
        [
          'Longitud total de cauces (OSM)',
          `${network.totalWaterwayLengthKm} km`,
          'Densidad de drenaje estimada',
          `${network.estimatedDrainageDensityKmPerKm2} km/km² (sobre red OSM)`,
        ],
        [
          'Cuerpos de agua y presas',
          `${network.waterBodyCount} (${network.damOrReservoirCount} presas/embalses)`,
          'Cauce más cercano',
          network.nearestWaterway
            ? `${network.nearestWaterway.name} (${network.nearestWaterway.distanceKm} km ${network.nearestWaterway.bearingCompass})`
            : 'Ninguno en el radio',
        ],
      ],
      theme: 'grid',
      headStyles: { fillColor: [14, 116, 144], fontSize: 8 },
      bodyStyles: { fontSize: 7.8 },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;

    if (network.waterways.length > 0) {
      autoTable(doc, {
        startY: y,
        margin: { left: margin, right: margin },
        head: [['Corriente / Cauce (Top 18)', 'Tipo', 'Régimen', 'Long. (km)', 'Dist. (km)', 'Rumbo']],
        body: network.waterways.slice(0, 18).map((w) => [
          w.name,
          w.kindLabel,
          w.intermittent === 'perennial'
            ? 'Perenne'
            : w.intermittent === 'intermittent'
              ? 'Intermitente'
              : 'N/E',
          w.lengthKm.toFixed(2),
          w.distanceKm.toFixed(2),
          `${w.bearingDeg}° (${w.bearingCompass})`,
        ]),
        theme: 'striped',
        headStyles: { fillColor: [2, 132, 199], fontSize: 7.8 },
        bodyStyles: { fontSize: 7.5 },
      });
      y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;
    }

    if (network.waterBodies.length > 0) {
      autoTable(doc, {
        startY: y,
        margin: { left: margin, right: margin },
        head: [['Cuerpo de Agua / Presa (Top 15)', 'Categoría', 'Área aprox. (ha)', 'Dist. (km)', 'Rumbo']],
        body: network.waterBodies.slice(0, 15).map((wb) => [
          wb.name,
          wb.kindLabel,
          wb.areaHa !== null ? wb.areaHa.toLocaleString('es-MX') : 'N/D',
          wb.distanceKm.toFixed(2),
          `${wb.bearingDeg}° (${wb.bearingCompass})`,
        ]),
        theme: 'striped',
        headStyles: { fillColor: [15, 118, 110], fontSize: 7.8 },
        bodyStyles: { fontSize: 7.5 },
      });
      y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;
    }
  } else {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text('Sin datos de red hidrográfica local cargados al momento de exportar.', margin, y + 4);
    y += 10;
  }

  // 4. Caudal Fluvial Modelado GloFAS v4
  const chartUrl = renderDischargeChartDataUrl(discharge);
  if (chartUrl) {
    if (y > pageHeight - 75) {
      doc.addPage();
      y = 18;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text('3. Caudal Fluvial Modelado — Copernicus EMS GloFAS v4', margin, y);
    y += 4;
    const chartH = 52;
    doc.addImage(chartUrl, 'PNG', margin, y, contentWidth, chartH);
    y += chartH + 4;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `Último registro: ${discharge.latestDischargeM3s ?? 'N/D'} m³/s | Media 30 d: ${discharge.mean30dM3s ?? 'N/D'} m³/s | Máx. 30 d: ${discharge.max30dM3s ?? 'N/D'} m³/s. ${discharge.disclaimer}`,
      margin,
      y,
      { maxWidth: contentWidth }
    );
    y += 10;
  }

  // 5. Notas metodológicas y fuentes
  if (y > pageHeight - 40) {
    doc.addPage();
    y = 18;
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Fuentes y Alcance Técnico', margin, y);
  y += 4;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  const notes = [
    '• Cuencas, Regiones Hidrológicas (RH) y RHA: CONAGUA (Acuerdo DOF 21 sep 2020), extraído de CONAFOR SNIGF IDEFOR (geonode:cuencas_disp2020_ll).',
    '• Capas cartográficas WMS opcionales: CONAFOR IDEFOR (Cuencas 2020 y Red Hidrográfica 1:250,000) e INEGI SIATL Antares (Etiquetas de Áreas de Captación).',
    '• Red hidrográfica y cuerpos de agua locales: consulta en vivo OpenStreetMap vía Overpass API (cobertura dependiente de cartografía abierta).',
    '• Limitación verificada en cliente estático (sin servidor proxy): los portales directos de CONAGUA (sigagis/sina/sinav30) bloquean peticiones de navegador por WAF Imperva Incapsula y ausencia de CORS, por lo que presas en tiempo real SINA y estaciones BANDAS no son consultables directamente.',
  ];
  for (const line of notes) {
    const split = doc.splitTextToSize(line, contentWidth);
    doc.text(split, margin, y);
    y += split.length * 3.8 + 1;
  }

  const safeName = localityName.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  doc.save(`reporte_hidrologico_300dpi_${safeName || 'sitio'}.pdf`);
}
