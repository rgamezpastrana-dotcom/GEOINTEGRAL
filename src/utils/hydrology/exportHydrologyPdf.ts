import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { Coordinates, LocationReport, OpenBasemapId } from '../../types';
import type {
  ConaguaBasinMatch,
  GlofasDischargeData,
  HydroOverlayConfig,
  LocalHydroNetworkSummary,
  UserImportedHydroLayer,
} from '../../types/hydrology';
import type { MapViewportSnapshot } from '../exportMapPng';
import { renderHydrologyMapCanvas } from './exportHydrologyMap';

interface ExportHydrologyPdfParams {
  coordinates: Coordinates;
  report: LocationReport | null;
  basinMatch: ConaguaBasinMatch | null;
  network: LocalHydroNetworkSummary | null;
  discharge: GlofasDischargeData;
  overlayConfig: HydroOverlayConfig;
  importedLayer: UserImportedHydroLayer | null;
  activeBasemap: OpenBasemapId;
  viewport: MapViewportSnapshot;
}

function renderDischargeChartDataUrl(discharge: GlofasDischargeData): string | null {
  if (discharge.status !== 'success' || discharge.series.length < 2) return null;
  const allVals = discharge.series
    .flatMap((p) => [p.dischargeM3s, p.p75M3s, p.maxM3s])
    .filter((v): v is number => v !== null && Number.isFinite(v));
  if (allVals.length < 2) return null;

  const width = 1200;
  const height = 400;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  const pad = { top: 48, right: 32, bottom: 56, left: 76 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const maxVal = Math.max(...allVals, 0.1) * 1.12;

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText(
    'Caudal Fluvial Diario Modelado — Copernicus GloFAS v4 (m³/s) con Banda P25–P75',
    pad.left,
    28
  );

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

  const series = discharge.series;
  const xFor = (idx: number) => pad.left + (idx / (series.length - 1)) * plotW;
  const yFor = (val: number) => pad.top + plotH - (val / maxVal) * plotH;

  // Forecast shading
  const firstForecastIdx = series.findIndex((p) => p.isForecast);
  if (firstForecastIdx >= 0) {
    const fx = xFor(firstForecastIdx);
    ctx.fillStyle = 'rgba(14, 165, 233, 0.08)';
    ctx.fillRect(fx, pad.top, pad.left + plotW - fx, plotH);
    ctx.strokeStyle = '#0284c7';
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(fx, pad.top);
    ctx.lineTo(fx, pad.top + plotH);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#0369a1';
    ctx.font = 'bold 13px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('Pronóstico modelado', fx + 8, pad.top + 18);
  }

  // Banda de incertidumbre P25 - P75
  const bandPts = series
    .map((p, idx) => ({ idx, p25: p.p25M3s, p75: p.p75M3s }))
    .filter((b) => b.p25 !== null && b.p75 !== null);
  if (bandPts.length >= 2) {
    ctx.beginPath();
    bandPts.forEach((b, i) => {
      const x = xFor(b.idx);
      const y = yFor(b.p75 as number);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    for (let i = bandPts.length - 1; i >= 0; i -= 1) {
      const b = bandPts[i];
      ctx.lineTo(xFor(b.idx), yFor(b.p25 as number));
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(14, 165, 233, 0.22)';
    ctx.fill();
  }

  // Línea principal
  ctx.beginPath();
  let started = false;
  series.forEach((pt, idx) => {
    if (pt.dischargeM3s === null) return;
    const x = xFor(idx);
    const y = yFor(pt.dischargeM3s);
    if (!started) {
      ctx.moveTo(x, y);
      started = true;
    } else {
      ctx.lineTo(x, y);
    }
  });
  ctx.strokeStyle = '#0369a1';
  ctx.lineWidth = 3;
  ctx.stroke();

  // Etiquetas eje X
  ctx.fillStyle = '#475569';
  ctx.font = '13px monospace';
  ctx.textAlign = 'center';
  const labelIndices = [0, Math.floor(series.length / 3), Math.floor((2 * series.length) / 3), series.length - 1];
  for (const idx of labelIndices) {
    const pt = series[idx];
    if (!pt) continue;
    ctx.fillText(pt.date, xFor(idx), height - 20);
  }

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
  overlayConfig,
  importedLayer,
  activeBasemap,
  viewport,
}: ExportHydrologyPdfParams): Promise<{ wmsCorsNotice: string | null }> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  const localityName = report?.localityName || 'Sitio Territorial';

  // Encabezado
  doc.setFillColor(12, 74, 110);
  doc.rect(0, 0, pageWidth, 28, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('ANÁLISIS TERRITORIAL — REPORTE HIDROLÓGICO (300 DPI)', margin, 11.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  doc.text(
    `Sitio: ${localityName}  |  WGS84: ${coordinates.lat.toFixed(5)}°, ${coordinates.lng.toFixed(5)}°  |  ${new Date().toLocaleDateString('es-MX')}`,
    margin,
    18.5
  );
  doc.setFontSize(7.8);
  doc.setTextColor(186, 230, 253);
  doc.text(
    `CONAGUA DOF ${basinMatch?.selectedYear ?? 2023} (y ref. histórica 2020) • Red OSM Recortada • Cuerpos de Agua (Islas Excluidas) • GloFAS v4`,
    margin,
    24
  );

  let y = 33;
  let wmsCorsNotice: string | null = null;

  // 1. Mapa cartográfico hidrológico dedicado a 300 DPI
  try {
    const mapImg = await renderHydrologyMapCanvas({
      coordinates,
      localityName,
      viewport,
      activeBasemap,
      basinMatch,
      network,
      discharge,
      overlayConfig,
      importedLayer,
      width: 2100,
      height: 1400,
    });
    wmsCorsNotice = mapImg.wmsCorsNotice;
    const mapH = Math.min(92, contentWidth / mapImg.aspectRatio);
    doc.addImage(mapImg.dataUrl, 'PNG', margin, y, contentWidth, mapH);
    doc.setDrawColor(203, 213, 225);
    doc.rect(margin, y, contentWidth, mapH);
    y += mapH + 3.5;
    if (wmsCorsNotice) {
      doc.setFontSize(7.2);
      doc.setTextColor(180, 83, 9);
      const splitNotice = doc.splitTextToSize(wmsCorsNotice, contentWidth);
      doc.text(splitNotice, margin, y);
      y += splitNotice.length * 3.2 + 2;
    }
  } catch {
    doc.setFontSize(8.2);
    doc.setTextColor(180, 83, 9);
    doc.text(
      'Nota: No fue posible incrustar el lienzo del mapa base por restricciones de red/CORS.',
      margin,
      y
    );
    y += 6;
  }

  // 2. Encuadre Hidrológico Oficial CONAGUA
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text(
    `1. Encuadre Hidrológico Oficial CONAGUA (Edición seleccionada: DOF ${basinMatch?.activeAvailability.fechaDof ?? '2023'})`,
    margin,
    y
  );
  y += 2.5;

  const conaguaRows: string[][] = basinMatch
    ? [
        ['Calidad de identificación espacial', basinMatch.identificationQualityLabel],
        ['Región Hidrológica (RH)', `${basinMatch.region.code} — ${basinMatch.region.name} (Vertiente: ${basinMatch.region.vertiente})`],
        ['Región Hidrológico-Administrativa (RHA)', `${basinMatch.rha.roman} — ${basinMatch.rha.name}`],
        ['Cuenca Hidrológica Oficial', `[${basinMatch.basin.id}] ${basinMatch.basin.nom}`],
        [
          'Unidad DOF 2020 (no SIATL 1:50,000)',
          `[${basinMatch.basin.subId}] ${basinMatch.basin.subNom} (atributo de gestión del catálogo CONAGUA; NO equivale a subcuenca SIATL 1:50,000)`,
        ],
        [
          `Disponibilidad DOF ${basinMatch.selectedYear} (${basinMatch.activeAvailability.fechaDof})`,
          `${basinMatch.activeAvailability.clasif} — ${
            basinMatch.activeAvailability.volDisp !== null
              ? `${basinMatch.activeAvailability.volDisp.toFixed(3)} hm³/año`
              : 'N/D'
          }${basinMatch.activeAvailability.grouped ? ' (publicación conjunta de subregión, Tratado 1944)' : ''}`,
        ],
        [
          'Referencia histórica DOF 21 sep 2020 vs. DOF 28 dic 2023',
          `2020: ${basinMatch.availability2020?.volDisp !== null && basinMatch.availability2020?.volDisp !== undefined ? `${basinMatch.availability2020.volDisp.toFixed(3)} hm³/año (${basinMatch.availability2020.clasif})` : 'N/D'}  |  2023: ${basinMatch.availability2023?.volDisp !== null && basinMatch.availability2023?.volDisp !== undefined ? `${basinMatch.availability2023.volDisp.toFixed(3)} hm³/año (${basinMatch.availability2023.clasif})` : 'N/D'}`,
        ],
        [
          'Superficie / Perímetro y escala cartográfica',
          `${basinMatch.basin.areaKm2?.toLocaleString('es-MX') ?? 'N/D'} km² / ${basinMatch.basin.perimKm?.toLocaleString('es-MX') ?? 'N/D'} km — Cartografía generalizada (~${basinMatch.topologyAudit?.approxToleranceMeters ?? 610} m), 0/757 geometrías inválidas`,
        ],
      ]
    : [
        [
          'Cobertura CONAGUA',
          'La coordenada se ubica fuera de las 757 cuencas oficiales de México (sin asignación aproximada).',
        ],
      ];

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [['Parámetro Hidrológico', 'Valor Oficial / Trazabilidad']],
    body: conaguaRows,
    theme: 'grid',
    headStyles: { fillColor: [3, 105, 161], fontSize: 8.2, textColor: 255 },
    bodyStyles: { fontSize: 7.6, textColor: [30, 41, 59] },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 62 } },
  });

  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 7;

  // 3. Red Hidrográfica Recortada y Cuerpos de Agua (coherente con CSV y GeoJSON)
  if (y > pageHeight - 58) {
    doc.addPage();
    y = 18;
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('2. Red Hidrográfica Recortada al Área de Estudio y Cuerpos de Agua (OSM)', margin, y);
  y += 2.5;

  if (network) {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [['Indicador (100% estadísticas, coherente con CSV/GeoJSON)', 'Valor', 'Indicador', 'Valor']],
      body: [
        [
          'Área del círculo de estudio',
          `r = ${network.radiusKm} km (${network.searchAreaKm2.toFixed(2)} km²)`,
          'Segmentos OSM / Corrientes identificadas',
          network.waterwaysAvailable
            ? `${network.waterwaySegmentsCount} seg. / ${network.identifiedWaterwaysCount} corr. (${network.distinctNamedStreamsCount} con nombre)`
            : 'N/D (error en subconsulta)',
        ],
        [
          'Longitud recortada dentro del círculo',
          network.totalWaterwayLengthKm !== null
            ? `${network.totalWaterwayLengthKm.toFixed(3)} km (sin recorte: ${(network.totalUnclippedWayLengthKm ?? 0).toFixed(2)} km)`
            : 'N/D (error en subconsulta)',
          'Densidad de red cartografiada OSM',
          network.estimatedDrainageDensityKmPerKm2 !== null
            ? `${network.estimatedDrainageDensityKmPerKm2.toFixed(3)} km/km² (no exhaustiva vs. SIATL/MDE)`
            : 'N/D (error en subconsulta)',
        ],
        [
          'Cuerpos de agua (recup. / mapa / exp.)',
          network.waterBodiesAvailable
            ? `${network.retrievedWaterBodiesCount} / ${network.displayedWaterBodiesCount} / ${network.exportedWaterBodiesCount}`
            : 'N/D (error en subconsulta)',
          'Cauce más cercano (punto-segmento)',
          !network.waterwaysAvailable
            ? 'N/D (error)'
            : network.nearestWaterway
              ? `${network.nearestWaterway.name} (${network.nearestWaterway.distanceKm.toFixed(3)} km)`
              : 'Ninguno',
        ],
      ],
      theme: 'grid',
      headStyles: { fillColor: [14, 116, 144], fontSize: 7.8 },
      bodyStyles: { fontSize: 7.4 },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 5;

    if (network.waterways.length > 0) {
      autoTable(doc, {
        startY: y,
        margin: { left: margin, right: margin },
        head: [['Corriente / Cauce', 'Tipo', 'Long. en círculo (km)', 'Long. OSM (km)', 'Dist. mín. (km)', 'Rumbo']],
        body: network.waterways.slice(0, 22).map((w) => [
          w.name,
          w.kindLabel,
          w.lengthInsideCircleKm.toFixed(3),
          w.totalOsmWayLengthKm.toFixed(2),
          w.distanceKm.toFixed(3),
          w.bearingCompass,
        ]),
        theme: 'striped',
        headStyles: { fillColor: [2, 132, 199], fontSize: 7.4 },
        bodyStyles: { fontSize: 7.1 },
      });
      y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 5;
    }

    if (network.waterBodies.length > 0) {
      autoTable(doc, {
        startY: y,
        margin: { left: margin, right: margin },
        head: [['Cuerpo de Agua / Presa', 'Categoría', 'Geometría', 'Área neta (ha)', 'Islas (ha)', 'Dist. perím. / centro (km)']],
        body: network.waterBodies.slice(0, 18).map((wb) => [
          wb.name,
          wb.kindLabel,
          wb.geometryKind,
          wb.areaHa !== null ? wb.areaHa.toLocaleString('es-MX') : 'N/D',
          wb.holesAreaHa > 0 ? `-${wb.holesAreaHa.toFixed(2)}` : '0',
          `${wb.distanceToPerimeterKm.toFixed(3)} / ${wb.distanceToCenterKm.toFixed(3)}`,
        ]),
        theme: 'striped',
        headStyles: { fillColor: [15, 118, 110], fontSize: 7.4 },
        bodyStyles: { fontSize: 7.1 },
      });
      y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 7;
    }
  }

  // 4. Caudales Modelados GloFAS v4
  const chartUrl = renderDischargeChartDataUrl(discharge);
  if (chartUrl) {
    if (y > pageHeight - 84) {
      doc.addPage();
      y = 18;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text('3. Caudal Fluvial Diario Modelado — Copernicus EMS GloFAS v4', margin, y);
    y += 3;
    doc.addImage(chartUrl, 'PNG', margin, y, contentWidth, 54);
    y += 57;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.4);
    doc.setTextColor(51, 65, 85);
    const glofasLine = `Histórico modelado (${discharge.validPastDays}/${discharge.totalPastDays} días válidos): último ${discharge.latestDischargeM3s ?? 'N/D'} m³/s (P25–P75: ${discharge.latestP25M3s ?? 'N/D'}–${discharge.latestP75M3s ?? 'N/D'}), media 30 d ${discharge.mean30dM3s ?? 'N/D'} m³/s, máx ${discharge.max30dM3s ?? 'N/D'} m³/s | Pronóstico modelado (${discharge.validForecastDays}/${discharge.totalForecastDays} días válidos): media ${discharge.forecastMeanM3s ?? 'N/D'} m³/s, máx ${discharge.forecastMaxM3s ?? 'N/D'} m³/s | Celda GloFAS a ${discharge.distanceToGridKm ?? 'N/D'} km (${discharge.bearingToGridCompass ?? ''}).`;
    const splitG = doc.splitTextToSize(glofasLine, contentWidth);
    doc.text(splitG, margin, y);
    y += splitG.length * 3.5 + 2;
    doc.setTextColor(180, 83, 9);
    const splitWarn = doc.splitTextToSize(`${discharge.disclaimer} ${discharge.floodRiskDisclaimer}`, contentWidth);
    doc.text(splitWarn, margin, y);
    y += splitWarn.length * 3.4 + 4;
  }

  // 5. Fuentes y limitaciones
  if (y > pageHeight - 36) {
    doc.addPage();
    y = 18;
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text('Fuentes Oficiales y Alcance Metodológico', margin, y);
  y += 4;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.3);
  doc.setTextColor(71, 85, 105);
  const notes = [
    '• Disponibilidad oficial CONAGUA: Acuerdo DOF 28/12/2023 (código 5712948, 757/757 cuencas, NOM-011-CONAGUA-2015) y referencia histórica DOF 21/09/2020 (vía CONAFOR SNIGF IDEFOR geonode:cuencas_disp2020_ll).',
    '• Topología: 757 cuencas validadas con 0 geometrías inválidas (simplificación preservando topología ~0.0055° / ~610 m, RFC 7946). Uso regional/exploratorio; para ingeniería o deslinde legal usar cartografía oficial sin generalizar.',
    '• Red y cuerpos de agua: OpenStreetMap Overpass API con recorte analítico exacto al círculo de análisis, distancias punto-segmento y reconstrucción multipolígono con resta de islas.',
    '• Restricción de portales directos CONAGUA (sigagis/sina/sinav30): bloqueados para navegador estático por WAF Imperva Incapsula y ausencia de CORS (presas SINA en tiempo real y estaciones BANDAS no consultables sin servidor proxy).',
  ];
  for (const line of notes) {
    const split = doc.splitTextToSize(line, contentWidth);
    doc.text(split, margin, y);
    y += split.length * 3.4 + 1;
  }

  const safeName = localityName.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  doc.save(`reporte_hidrologico_300dpi_${safeName || 'sitio'}.pdf`);
  return { wmsCorsNotice };
}
