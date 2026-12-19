import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { Coordinates, LocationReport, OpenBasemapId } from '../../types';
import type {
  ConaguaBasinMatch,
  GlofasDischargeData,
  HydroOverlayConfig,
  LocalHydroNetworkSummary,
  UserHydroLayerCategory,
  UserHydroVectorLayersMap,
  UserImportedHydroLayer,
} from '../../types/hydrology';
import type { MapViewportSnapshot } from '../exportMapPng';
import { getCategoryStatusLabel, HYDRO_SOURCE_CATALOG } from './hydroSourcesRegistry';
import { renderHydrologyMapCanvas } from './exportHydrologyMap';

interface ExportHydrologyPdfParams {
  coordinates: Coordinates;
  report: LocationReport | null;
  basinMatch: ConaguaBasinMatch | null;
  network: LocalHydroNetworkSummary | null;
  discharge: GlofasDischargeData;
  overlayConfig: HydroOverlayConfig;
  importedLayer: UserImportedHydroLayer | null;
  userVectorLayers?: UserHydroVectorLayersMap;
  userVectorLayerVisibility?: Record<UserHydroLayerCategory, boolean>;
  activeBasemap: OpenBasemapId;
  viewport: MapViewportSnapshot;
  labelsConfig?: import('../../types/labels').GeographicLabelsConfig;
  aoi?: import('../../types/aoi').StudyAreaAoi | null;
  aoiStyle?: import('../../types/aoi').AoiStyleConfig;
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
  userVectorLayers,
  userVectorLayerVisibility,
  activeBasemap,
  viewport,
  labelsConfig,
  aoi,
  aoiStyle,
}: ExportHydrologyPdfParams): Promise<{ wmsCorsNotice: string | null }> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  const localityName = report?.localityName || 'Sitio Territorial';
  const selectedSourceLabel = network?.selectedSourceMode
    ? HYDRO_SOURCE_CATALOG[network.selectedSourceMode].label
    : 'Archivos vectoriales del usuario';
  const wwSourceLabel = network?.waterwaysSource?.sourceLabel ?? 'No disponible';
  const wbSourceLabel = network?.waterBodiesSource?.sourceLabel ?? 'No disponible';

  const userLayerEntries: Array<{ label: string; layer: UserImportedHydroLayer; visible: boolean }> = [];
  if (userVectorLayers) {
    const defs: Array<{ key: UserHydroLayerCategory; label: string }> = [
      { key: 'basins', label: 'Cuencas' },
      { key: 'subbasins', label: 'Subcuencas' },
      { key: 'waterways', label: 'Red hídrica' },
      { key: 'waterBodies', label: 'Cuerpos de agua' },
    ];
    for (const d of defs) {
      const l = userVectorLayers[d.key];
      if (l) {
        userLayerEntries.push({
          label: d.label,
          layer: l,
          visible: userVectorLayerVisibility ? userVectorLayerVisibility[d.key] !== false : true,
        });
      }
    }
  }

  // Encabezado
  doc.setFillColor(12, 74, 110);
  doc.rect(0, 0, pageWidth, 28, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('GeoATLAS — REPORTE HIDROLÓGICO (300 DPI)', margin, 11.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(
    `Sitio: ${localityName}  |  WGS84: ${coordinates.lat.toFixed(5)}°, ${coordinates.lng.toFixed(5)}°  |  ${new Date().toLocaleDateString('es-MX')}`,
    margin,
    18.2
  );
  doc.setFontSize(7.4);
  doc.setTextColor(186, 230, 253);
  doc.text(
    `CONAGUA DOF ${basinMatch?.selectedYear ?? 2023} • Capas vectoriales del usuario (${userLayerEntries.length}) • GloFAS v4`.slice(0, 125),
    margin,
    23.8
  );

  let y = 33;
  let wmsCorsNotice: string | null = null;

  // 1. Mapa cartográfico hidrológico dedicado a 300 DPI
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('Mapa de ubicación cartográfica', margin, y);
  y += 3.5;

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
      userVectorLayers,
      userVectorLayerVisibility,
      width: 2100,
      height: 1400,
      labelsConfig,
      aoi,
      aoiStyle,
    });
    wmsCorsNotice = [mapImg.wmsCorsNotice, mapImg.labelsWarning].filter(Boolean).join(' ') || null;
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

  // 3. Red Hidrográfica / Capas Vectoriales del Usuario
  if (network) {
    if (y > pageHeight - 65) {
      doc.addPage();
      y = 18;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text(
      `2. Red Hidrográfica Recortada y Cuerpos de Agua — Fuente: ${selectedSourceLabel}`,
      margin,
      y
    );
    y += 2.5;
    const wwStatus = network.waterwaysStatus ?? (network.waterwaysAvailable ? 'success_with_results' : 'failed');
    const wbStatus = network.waterBodiesStatus ?? (network.waterBodiesAvailable ? 'success_with_results' : 'failed');

    // Tabla de estado, procedencia, escala, cobertura y limitaciones por categoría (sin mezclar fuentes)
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [['Categoría', 'Estado de consulta', 'Fuente efectiva / Fecha', 'Escala, cobertura y limitaciones']],
      body: [
        [
          'Red hidrográfica (corrientes)',
          getCategoryStatusLabel(wwStatus),
          `${wwSourceLabel} (${network.queriedAt})${network.waterwaysSource?.fallbackUsed ? ' [Respaldo auto]' : ''}`,
          `${network.waterwaysSource?.scaleOrResolution ?? 'N/D'} · ${network.waterwaysSource?.limitations ?? ''}`,
        ],
        [
          'Cuerpos de agua y presas',
          getCategoryStatusLabel(wbStatus),
          `${wbSourceLabel} (${network.queriedAt})${network.waterBodiesSource?.fallbackUsed ? ' [Respaldo auto]' : ''}`,
          `${network.waterBodiesSource?.scaleOrResolution ?? 'N/D'} · ${network.waterBodiesSource?.limitations ?? ''}`,
        ],
      ],
      theme: 'grid',
      headStyles: { fillColor: [15, 23, 42], fontSize: 7.4, textColor: 255 },
      bodyStyles: { fontSize: 7.0, textColor: [30, 41, 59] },
      columnStyles: { 0: { fontStyle: 'bold', cellWidth: 32 }, 1: { cellWidth: 30 }, 2: { cellWidth: 42 } },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 4;

    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [['Indicador (Estado y alcance por categoría)', 'Valor', 'Indicador', 'Valor']],
      body: [
        [
          'Área del círculo de estudio',
          `r = ${network.radiusKm} km (${network.searchAreaKm2.toFixed(2)} km²)`,
          'Segmentos / Corrientes identificadas',
          network.waterwaysAvailable
            ? `${network.waterwaySegmentsCount} seg. / ${network.identifiedWaterwaysCount} corr. (${network.distinctNamedStreamsCount} con nombre)`
            : `N/D (${getCategoryStatusLabel(wwStatus)})`,
        ],
        [
          'Longitud recortada dentro del círculo',
          network.totalWaterwayLengthKm !== null
            ? `${network.totalWaterwayLengthKm.toFixed(3)} km (sin recorte: ${(network.totalUnclippedWayLengthKm ?? 0).toFixed(2)} km)`
            : `N/D (${getCategoryStatusLabel(wwStatus)})`,
          'Densidad de red cartografiada',
          network.estimatedDrainageDensityKmPerKm2 !== null
            ? `${network.estimatedDrainageDensityKmPerKm2.toFixed(3)} km/km² (${wwSourceLabel})`
            : `N/D (${getCategoryStatusLabel(wwStatus)})`,
        ],
        [
          'Cuerpos de agua (recup. / mapa / exp.)',
          network.waterBodiesAvailable
            ? `${network.retrievedWaterBodiesCount} / ${network.displayedWaterBodiesCount} / ${network.exportedWaterBodiesCount}`
            : `N/D (${getCategoryStatusLabel(wbStatus)})`,
          'Cauce más cercano (punto-segmento)',
          !network.waterwaysAvailable
            ? `N/D (${getCategoryStatusLabel(wwStatus)})`
            : network.nearestWaterway
              ? `${network.nearestWaterway.name} (${network.nearestWaterway.distanceKm.toFixed(3)} km)`
              : 'Ninguno en radio',
        ],
      ],
      theme: 'grid',
      headStyles: { fillColor: [14, 116, 144], fontSize: 7.6 },
      bodyStyles: { fontSize: 7.2 },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 5;

    if (network.hydroBasinsMatch) {
      const hb = network.hydroBasinsMatch;
      autoTable(doc, {
        startY: y,
        margin: { left: margin, right: margin },
        head: [['Cuenca en fuente alternativa', 'ID / PFAF_ID', 'Área subcuenca', 'Área acumulada']],
        body: [
          [
            `${hb.name} (${hb.sourceLabel})`,
            `${hb.basinId}${hb.pfafId ? ` / PFAF ${hb.pfafId}` : ''}`,
            hb.subAreaKm2 !== null ? `${hb.subAreaKm2.toLocaleString('es-MX')} km²` : 'N/D',
            hb.upAreaKm2 !== null ? `${hb.upAreaKm2.toLocaleString('es-MX')} km²` : 'N/D',
          ],
        ],
        theme: 'grid',
        headStyles: { fillColor: [79, 70, 229], fontSize: 7.5 },
        bodyStyles: { fontSize: 7.2 },
      });
      y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 5;
    }

    if (network.waterways.length > 0) {
      autoTable(doc, {
        startY: y,
        margin: { left: margin, right: margin },
        head: [['Corriente / Cauce', 'Tipo', 'Long. en círculo (km)', 'Long. total (km)', 'Dist. mín. (km)', 'Fuente']],
        body: network.waterways.slice(0, 22).map((w) => [
          w.name,
          w.kindLabel,
          w.lengthInsideCircleKm.toFixed(3),
          w.totalOsmWayLengthKm.toFixed(2),
          w.distanceKm.toFixed(3),
          w.source,
        ]),
        theme: 'striped',
        headStyles: { fillColor: [2, 132, 199], fontSize: 7.2 },
        bodyStyles: { fontSize: 6.9 },
      });
      y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 5;
    }

    if (network.waterBodies.length > 0) {
      autoTable(doc, {
        startY: y,
        margin: { left: margin, right: margin },
        head: [['Cuerpo de Agua / Presa', 'Categoría', 'Geometría', 'Área neta (ha)', 'Islas (ha)', 'Dist. perím. / centro (km)', 'Fuente']],
        body: network.waterBodies.slice(0, 18).map((wb) => [
          wb.name,
          wb.kindLabel,
          wb.geometryKind,
          wb.areaHa !== null ? wb.areaHa.toLocaleString('es-MX') : 'N/D',
          wb.holesAreaHa > 0 ? `-${wb.holesAreaHa.toFixed(2)}` : '0',
          `${wb.distanceToPerimeterKm.toFixed(3)} / ${wb.distanceToCenterKm.toFixed(3)}`,
          wb.source,
        ]),
        theme: 'striped',
        headStyles: { fillColor: [15, 118, 110], fontSize: 7.2 },
        bodyStyles: { fontSize: 6.9 },
      });
      y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 7;
    }
  } else if (userLayerEntries.length > 0) {
    if (y > pageHeight - 55) {
      doc.addPage();
      y = 18;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text('2. Capas Vectoriales Hidrológicas Subidas por el Usuario', margin, y);
    y += 2.5;
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [['Categoría', 'Archivo', 'Formato', 'Elementos', 'Estado en mapa', 'Extensión WGS84']],
      body: userLayerEntries.map((item) => [
        item.label,
        item.layer.fileName,
        item.layer.format.toUpperCase(),
        item.layer.featureCount.toLocaleString('es-MX'),
        item.visible ? 'Visible' : 'Oculta',
        `${item.layer.bounds.south.toFixed(3)}°..${item.layer.bounds.north.toFixed(3)}° N, ${item.layer.bounds.west.toFixed(3)}°..${item.layer.bounds.east.toFixed(3)}° E`,
      ]),
      theme: 'grid',
      headStyles: { fillColor: [79, 70, 229], fontSize: 7.4, textColor: 255 },
      bodyStyles: { fontSize: 7.1, textColor: [30, 41, 59] },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 7;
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
  if (y > pageHeight - 44) {
    doc.addPage();
    y = 18;
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text('Fuentes Oficiales, Escalas y Limitaciones Metodológicas', margin, y);
  y += 4;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(71, 85, 105);
  const notes = network
    ? [
        '• Disponibilidad oficial CONAGUA: Acuerdo DOF 28/12/2023 (código 5712948, 757/757 cuencas, NOM-011-CONAGUA-2015) y referencia histórica DOF 21/09/2020 (vía CONAFOR SNIGF IDEFOR). Topología validada (0/757 inválidas, tol. ~610 m, uso regional/exploratorio).',
        `• Red hidrográfica (${wwSourceLabel}) y Cuerpos de agua (${wbSourceLabel}): recorte analítico exacto al círculo de estudio, distancias punto-segmento y resta de islas. Nunca se mezclan ni suman redes de fuentes distintas en la misma categoría.`,
        '• Rigor de estados: se distinguen explícitamente consultas exitosas con datos, vacías en el radio, fallidas, canceladas, fuera de cobertura y no configuradas; nunca se reportan ceros ante falta de información.',
      ]
    : [
        '• Disponibilidad oficial CONAGUA: Acuerdo DOF 28/12/2023 (código 5712948, 757/757 cuencas, NOM-011-CONAGUA-2015) y referencia histórica DOF 21/09/2020 (vía CONAFOR SNIGF IDEFOR). Topología validada (0/757 inválidas, tol. ~610 m, uso regional/exploratorio).',
        '• Capas vectoriales del usuario: procesamiento local en navegador de archivos GeoJSON, KML y FlatGeobuf (.fgb) para cuencas, subcuencas, red hídrica y cuerpos de agua en coordenadas WGS84.',
        '• Caudal fluvial modelado: Copernicus EMS GloFAS v4 (malla ~0.05° / ~5 km) vía Open-Meteo Flood API; dato modelado con banda intercuartil P25–P75, no sustituye estaciones hidrométricas CONAGUA (BANDAS).',
      ];
  for (const line of notes) {
    const split = doc.splitTextToSize(line, contentWidth);
    doc.text(split, margin, y);
    y += split.length * 3.4 + 1;
  }

  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)',
      margin,
      pageHeight - 8
    );
    doc.text(`Página ${p} de ${totalPages}`, pageWidth - margin, pageHeight - 8, { align: 'right' });
  }

  const safeName = localityName.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  doc.save(`reporte_hidrologico_300dpi_${safeName || 'sitio'}.pdf`);
  return { wmsCorsNotice };
}
