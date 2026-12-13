import { writeArrayBuffer } from 'geotiff';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { Coordinates, OpenBasemapId } from '../../types';
import type {
  ContourPolyline,
  ElevationSourceType,
  PointMorphometryResult,
  SurfaceAnalysisResult,
  SurfaceGeometrySelection,
  SurfaceRasterExportSnapshot,
  TerrainLayerConfig,
  TopographicProfileResult,
} from '../../types/terrain';
import { getBasemapDefinition } from '../../config/basemaps';
import { toDMS } from '../geo';
import {
  MapExportError,
  type MapViewportSnapshot,
} from '../exportMapPng';
import type { LocalDemDataset } from './geotiffLoader';
import { renderThematicOverlayCanvas } from './leafletTerrainOverlay';
import { getTerrainLayerDefinition, TERRAIN_PALETTES } from './palettes';
import { isDataViewRangeError, TerrainDiagnosticError } from './terrainDiagnostics';
import { haversineDistanceMeters, webMercatorMetersPerPixel } from './terrainMath';
import {
  extractContoursForBounds,
  getAwsTerrariumMetadata,
} from './terrainService';
import {
  lngLatToTileFloat,
  tileFloatToLngLat,
  TERRARIUM_TILE_SIZE,
} from './terrariumTileStore';

function triggerBlobDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1200);
}

function formatDateTag(): string {
  return new Date().toISOString().slice(0, 10);
}

function escapeCsv(val: string | number | null | undefined): string {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Exporta un objeto GeoJSON (polígono de superficie, trayectoria de perfil o curvas de nivel).
 */
export function exportGeoJsonObject(
  geoJson: Record<string, unknown>,
  baseName: string
): void {
  const blob = new Blob([JSON.stringify(geoJson, null, 2)], {
    type: 'application/geo+json;charset=utf-8',
  });
  triggerBlobDownload(blob, `${baseName}_${formatDateTag()}.geojson`);
}

/**
 * Convierte curvas de nivel extraídas en una FeatureCollection GeoJSON y la descarga.
 */
export function exportContoursGeoJson(
  contours: ContourPolyline[],
  sourceName: string,
  intervalM: number
): void {
  const fc = {
    type: 'FeatureCollection',
    name: 'curvas_de_nivel',
    properties: {
      fuente: sourceName,
      equidistancia_m: intervalM,
      crs: 'EPSG:4326',
    },
    features: contours.map((c) => ({
      type: 'Feature',
      properties: {
        elevacion_m: c.elevationM,
        tipo: c.isMajor ? 'maestra' : 'secundaria',
      },
      geometry: {
        type: 'LineString',
        coordinates: c.points.map(([lat, lng]) => [
          Number(lng.toFixed(6)),
          Number(lat.toFixed(6)),
        ]),
      },
    })),
  };
  exportGeoJsonObject(fc, `curvas_nivel_${intervalM}m`);
}

/**
 * Exporta un resultado ráster Float32 como archivo GeoTIFF estándar (EPSG:4326) compatible con QGIS/GDAL.
 */
export async function exportSurfaceRasterToGeoTiff(
  snapshot: SurfaceRasterExportSnapshot
): Promise<void> {
  const { width, height, bounds, values, noDataValue, layerId } = snapshot;
  const expectedLen = width * height;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    !(values instanceof Float32Array) ||
    values.buffer.byteLength === 0 ||
    values.length !== expectedLen
  ) {
    throw new TerrainDiagnosticError({
      url: `relieve_${layerId}.tif`,
      source: 'GeoTIFF / COG Local',
      format: 'GeoTIFF / COG',
      stage: 'export',
      byteLength: values?.byteLength ?? 0,
      reason: `Matriz ráster inconsistente para exportación GeoTIFF (${width}×${height}, recibidos ${values?.length ?? 0} píxeles, esperados ${expectedLen}).`,
    });
  }

  const pixelScaleX = (bounds.east - bounds.west) / width;
  const pixelScaleY = (bounds.north - bounds.south) / height;

  const metadata = {
    height,
    width,
    BitsPerSample: [32],
    SampleFormat: [3], // IEEE Float32
    SamplesPerPixel: 1,
    PhotometricInterpretation: 1,
    ModelPixelScale: [pixelScaleX, pixelScaleY, 0],
    ModelTiepoint: [0, 0, 0, bounds.west, bounds.north, 0],
    GTModelTypeGeoKey: 2, // Geographic WGS84
    GTRasterTypeGeoKey: 1, // PixelIsArea
    GeographicTypeGeoKey: 4326,
    GDAL_NODATA: String(noDataValue),
  };

  let arrayBuffer: ArrayBuffer;
  try {
    arrayBuffer = await writeArrayBuffer(values, metadata);
  } catch (err) {
    throw new TerrainDiagnosticError({
      url: `relieve_${layerId}.tif`,
      source: 'GeoTIFF / COG Local',
      format: 'GeoTIFF / COG',
      stage: 'export',
      reason: isDataViewRangeError(err)
        ? 'Error de límites de DataView al escribir el archivo GeoTIFF de salida.'
        : `No fue posible generar el archivo GeoTIFF: ${err instanceof Error ? err.message : String(err)}`,
      technicalDetail: err instanceof Error ? err.message : String(err),
    });
  }

  const blob = new Blob([arrayBuffer], { type: 'image/tiff' });
  triggerBlobDownload(blob, `relieve_${layerId}_${formatDateTag()}.tif`);
}

/**
 * Exporta la ficha de consulta puntual morfométrica a CSV (UTF-8 con BOM).
 */
export function exportPointMorphometryCsv(point: PointMorphometryResult): void {
  const rows: Array<[string, string, string]> = [
    ['Parámetro', 'Valor', 'Unidad / Nota'],
    ['Latitud (WGS84)', point.coordinates.lat.toFixed(6), 'grados decimales'],
    ['Longitud (WGS84)', point.coordinates.lng.toFixed(6), 'grados decimales'],
    ['GMS', point.dms.fullFormatted, 'grados minutos segundos'],
    ['UTM Este (X)', point.utm.easting.toFixed(2), `m (Zona ${point.utm.zone}${point.utm.hemisphere})`],
    ['UTM Norte (Y)', point.utm.northing.toFixed(2), `m (Hemisferio ${point.utm.hemisphere})`],
    ['Altitud', point.elevationM !== null ? point.elevationM.toFixed(2) : 'N/D', 'm s.n.m.'],
    ['Pendiente (grados)', point.slopeDeg !== null ? point.slopeDeg.toFixed(2) : 'N/D', `° (${point.slopeClass})`],
    ['Pendiente (porcentaje)', point.slopePct !== null ? point.slopePct.toFixed(2) : 'N/D', '%'],
    ['Orientación de ladera', point.aspectDeg !== null ? `${point.aspectDeg.toFixed(1)}° (${point.aspectCompass})` : point.aspectCompass, 'azimut geográfico'],
    ['Rugosidad (TRI)', point.tri !== null ? point.tri.toFixed(2) : 'N/D', `m (${point.triClass})`],
    ['Posición Topográfica (TPI)', point.tpi !== null ? point.tpi.toFixed(2) : 'N/D', `m (${point.tpiClass})`],
    ['Curvatura general', point.curvatureGeneral !== null ? point.curvatureGeneral.toFixed(4) : 'N/D', '100/m'],
    ['Curvatura de perfil', point.curvatureProfile !== null ? point.curvatureProfile.toFixed(4) : 'N/D', '100/m'],
    ['Curvatura en planta', point.curvaturePlan !== null ? point.curvaturePlan.toFixed(4) : 'N/D', `100/m (${point.curvatureClass})`],
    ['Fuente MDE', point.sourceName, point.crsLabel],
    ['Resolución espacial', point.spatialResolutionM !== null ? point.spatialResolutionM.toFixed(2) : 'N/D', 'm/píxel'],
  ];

  const csv = '\uFEFF' + rows.map((r) => r.map(escapeCsv).join(',')).join('\n');
  triggerBlobDownload(
    new Blob([csv], { type: 'text/csv;charset=utf-8;' }),
    `morfometria_puntual_${formatDateTag()}.csv`
  );
}

/**
 * Exporta las estadísticas completas del análisis de superficies a CSV.
 */
export function exportSurfaceStatsCsv(surface: SurfaceAnalysisResult): void {
  const lines: string[] = [];
  lines.push('SECCIÓN,VARIABLE,VALOR,UNIDAD / NOTA');
  lines.push(`Metadatos,Geometría,${escapeCsv(surface.geometryLabel)},`);
  lines.push(`Metadatos,Fuente MDE,${escapeCsv(surface.sourceName)},${escapeCsv(surface.crsLabel)}`);
  lines.push(`Metadatos,Superficie,${surface.areaKm2.toFixed(4)},km² (${surface.areaHa.toFixed(2)} ha)`);
  lines.push(`Metadatos,Resolución efectiva,${surface.cellSizeMeters.toFixed(2)},m/píxel`);
  lines.push(`Metadatos,Píxeles válidos / NoData,${surface.validPixels} / ${surface.noDataPixels},de ${surface.totalPixels} totales`);

  if (surface.elevationStats) {
    const e = surface.elevationStats;
    lines.push(`Elevación,Mínima,${e.min.toFixed(2)},m`);
    lines.push(`Elevación,Máxima,${e.max.toFixed(2)},m`);
    lines.push(`Elevación,Media,${e.mean.toFixed(2)},m`);
    lines.push(`Elevación,Mediana,${e.median.toFixed(2)},m`);
    lines.push(`Elevación,Desviación estándar,${e.stdDev.toFixed(2)},m`);
    lines.push(`Elevación,Desnivel (rango),${e.range.toFixed(2)},m`);
  }

  if (surface.slopeDegStats) {
    const s = surface.slopeDegStats;
    lines.push(`Pendiente,Media,${s.mean.toFixed(2)},° (${surface.slopePctMean?.toFixed(2) ?? 'N/D'} %)`);
    lines.push(`Pendiente,Mediana,${s.median.toFixed(2)},°`);
    lines.push(`Pendiente,Máxima,${s.max.toFixed(2)},°`);
    lines.push(`Pendiente,Desviación estándar,${s.stdDev.toFixed(2)},°`);
  }

  if (surface.triStats) {
    lines.push(`Rugosidad (TRI),Media,${surface.triStats.mean.toFixed(2)},m`);
    lines.push(`Rugosidad (TRI),Máxima,${surface.triStats.max.toFixed(2)},m`);
  }
  if (surface.hypsometricIntegral !== null) {
    lines.push(`Hipsometría,Integral Hipsométrica (HI),${surface.hypsometricIntegral.toFixed(4)},adimensional (0–1)`);
  }

  lines.push('');
  lines.push('HISTOGRAMA ALTITUDINAL,RANGO,PÍXELES,PORCENTAJE (%)');
  surface.elevationHistogram.forEach((b) => {
    lines.push(`Elevación,${escapeCsv(b.label)},${b.count},${b.percent.toFixed(2)}`);
  });

  lines.push('');
  lines.push('DISTRIBUCIÓN DE PENDIENTES,CLASE,PÍXELES,PORCENTAJE (%)');
  surface.slopeDistribution.forEach((b) => {
    lines.push(`Pendiente,${escapeCsv(b.label)},${b.count},${b.percent.toFixed(2)}`);
  });

  lines.push('');
  lines.push('ROSA DE ORIENTACIONES,SECTOR,PÍXELES,PORCENTAJE (%)');
  surface.aspectDistribution.forEach((a) => {
    lines.push(`Orientación,${escapeCsv(a.label)},${a.count},${a.percent.toFixed(2)}`);
  });

  const csv = '\uFEFF' + lines.join('\n');
  triggerBlobDownload(
    new Blob([csv], { type: 'text/csv;charset=utf-8;' }),
    `analisis_superficie_relieve_${formatDateTag()}.csv`
  );
}

/**
 * Exporta las muestras y segmentos de un perfil topográfico a CSV.
 */
export function exportProfileCsv(profile: TopographicProfileResult): void {
  const lines: string[] = [];
  lines.push('RESUMEN DEL PERFIL TOPOGRÁFICO,VALOR,UNIDAD');
  lines.push(`Fuente MDE,${escapeCsv(profile.sourceName)},${escapeCsv(profile.crsLabel)}`);
  lines.push(`Distancia horizontal,${profile.totalHorizontalM.toFixed(2)},m`);
  lines.push(`Distancia real 3D,${profile.total3DM.toFixed(2)},m`);
  lines.push(`Elevación mínima,${profile.minElevationM?.toFixed(2) ?? 'N/D'},m`);
  lines.push(`Elevación máxima,${profile.maxElevationM?.toFixed(2) ?? 'N/D'},m`);
  lines.push(`Ascenso acumulado,${profile.elevationGainM.toFixed(2)},m`);
  lines.push(`Descenso acumulado,${profile.elevationLossM.toFixed(2)},m`);
  lines.push(`Pendiente media,${profile.meanSlopeDeg?.toFixed(2) ?? 'N/D'},°`);
  lines.push(`Pendiente máxima,${profile.maxSlopeDeg?.toFixed(2) ?? 'N/D'},°`);
  lines.push('');
  lines.push('MUESTRA,LATITUD,LONGITUD,DIST_HORIZONTAL_M,DIST_3D_M,ELEVACION_M,PENDIENTE_DEG,PENDIENTE_PCT');

  profile.samples.forEach((s) => {
    lines.push(
      [
        s.index + 1,
        s.lat.toFixed(6),
        s.lng.toFixed(6),
        s.distanceHorizontalM.toFixed(2),
        s.distance3DM.toFixed(2),
        s.elevationM !== null ? s.elevationM.toFixed(2) : '',
        s.slopeDeg !== null ? s.slopeDeg.toFixed(2) : '',
        s.slopePct !== null ? s.slopePct.toFixed(2) : '',
      ].join(',')
    );
  });

  const csv = '\uFEFF' + lines.join('\n');
  triggerBlobDownload(
    new Blob([csv], { type: 'text/csv;charset=utf-8;' }),
    `perfil_topografico_${formatDateTag()}.csv`
  );
}

/**
 * Dibuja un gráfico de perfil topográfico de alta calidad en un Canvas para descarga PNG o inserción en PDF.
 */
export function renderProfileChartCanvas(
  profile: TopographicProfileResult,
  width = 1400,
  height = 640
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Encabezado
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, width, 64);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 20px system-ui, -apple-system, sans-serif';
  ctx.fillText('Perfil Topográfico — Relieve y Análisis Topográfico', 28, 30);
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '12px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    `Fuente: ${profile.sourceName} · CRS: ${profile.crsLabel} · Resolución: ~${profile.cellSizeMeters.toFixed(1)} m`,
    28,
    50
  );

  // Tarjetas de resumen
  const kpis = [
    ['Dist. Horizontal', `${(profile.totalHorizontalM / 1000).toFixed(2)} km`],
    ['Dist. 3D Superficie', `${(profile.total3DM / 1000).toFixed(2)} km`],
    ['Altitud Mín / Máx', `${profile.minElevationM?.toFixed(0) ?? 'N/D'} / ${profile.maxElevationM?.toFixed(0) ?? 'N/D'} m`],
    ['Ascenso / Descenso', `+${profile.elevationGainM.toFixed(0)} m / -${profile.elevationLossM.toFixed(0)} m`],
    ['Pendiente Media / Máx', `${profile.meanSlopeDeg?.toFixed(1) ?? 'N/D'}° / ${profile.maxSlopeDeg?.toFixed(1) ?? 'N/D'}°`],
  ];
  const kpiW = (width - 56 - 48) / kpis.length;
  kpis.forEach(([label, val], idx) => {
    const x = 28 + idx * (kpiW + 12);
    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    ctx.fillRect(x, 78, kpiW, 48);
    ctx.strokeRect(x, 78, kpiW, 48);
    ctx.fillStyle = '#64748b';
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.fillText(label, x + 10, 96);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 14px ui-monospace, monospace';
    ctx.fillText(val, x + 10, 116);
  });

  // Área de gráfica
  const padL = 82;
  const padR = 36;
  const padT = 148;
  const padB = 74;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  ctx.fillStyle = '#fcfcfd';
  ctx.strokeStyle = '#cbd5e1';
  ctx.fillRect(padL, padT, plotW, plotH);
  ctx.strokeRect(padL, padT, plotW, plotH);

  const minE = profile.minElevationM ?? 0;
  const maxE = profile.maxElevationM ?? 100;
  const spanE = Math.max(10, maxE - minE);
  const yMin = minE - spanE * 0.08;
  const yMax = maxE + spanE * 0.1;
  const maxD = Math.max(1, profile.totalHorizontalM);

  // Grilla Y y etiquetas
  ctx.font = '11px ui-monospace, monospace';
  const yTicks = 6;
  for (let i = 0; i <= yTicks; i++) {
    const t = i / yTicks;
    const val = yMin + t * (yMax - yMin);
    const y = padT + plotH - t * plotH;
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();

    ctx.fillStyle = '#475569';
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.round(val)} m`, padL - 10, y + 4);
  }

  // Grilla X y etiquetas
  const xTicks = 6;
  for (let i = 0; i <= xTicks; i++) {
    const t = i / xTicks;
    const distM = t * maxD;
    const x = padL + t * plotW;
    ctx.strokeStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, padT + plotH);
    ctx.stroke();

    ctx.fillStyle = '#475569';
    ctx.textAlign = 'center';
    const label = maxD >= 2000 ? `${(distM / 1000).toFixed(2)} km` : `${Math.round(distM)} m`;
    ctx.fillText(label, x, padT + plotH + 22);
  }

  // Relleno y línea de perfil (saltando tramos NoData)
  const toX = (d: number) => padL + (d / maxD) * plotW;
  const toY = (z: number) => padT + plotH - ((z - yMin) / (yMax - yMin)) * plotH;

  let run: Array<{ x: number; y: number }> = [];
  const flushRun = () => {
    if (run.length < 2) {
      run = [];
      return;
    }
    const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
    grad.addColorStop(0, 'rgba(5, 150, 105, 0.32)');
    grad.addColorStop(1, 'rgba(5, 150, 105, 0.04)');

    ctx.beginPath();
    ctx.moveTo(run[0].x, padT + plotH);
    run.forEach((p) => ctx.lineTo(p.x, p.y));
    ctx.lineTo(run[run.length - 1].x, padT + plotH);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.beginPath();
    run.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.strokeStyle = '#047857';
    ctx.lineWidth = 2.8;
    ctx.stroke();
    run = [];
  };

  for (const s of profile.samples) {
    if (s.elevationM === null) {
      flushRun();
    } else {
      run.push({ x: toX(s.distanceHorizontalM), y: toY(s.elevationM) });
    }
  }
  flushRun();

  // Pie de página
  ctx.textAlign = 'left';
  ctx.fillStyle = '#64748b';
  ctx.font = '11px system-ui, sans-serif';
  ctx.fillText(
    'Coordenadas y Análisis Territorial · Relieve y Análisis Topográfico · R. Gámez-Pastrana — Universidad Veracruzana',
    28,
    height - 18
  );

  return canvas;
}

export function exportProfileChartPng(profile: TopographicProfileResult): void {
  const canvas = renderProfileChartCanvas(profile, 1500, 680);
  canvas.toBlob((blob) => {
    if (blob) triggerBlobDownload(blob, `perfil_topografico_${formatDateTag()}.png`);
  }, 'image/png');
}

/**
 * Exporta el reporte técnico PDF completo de Análisis de Superficies.
 */
export function exportSurfaceReportPdf(surface: SurfaceAnalysisResult): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'letter' });

  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 216, 28, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('Reporte Morfométrico de Superficie', 14, 12);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(203, 213, 225);
  doc.text('Módulo Relieve y Análisis Topográfico · R. Gámez-Pastrana — Universidad Veracruzana', 14, 19);
  doc.text(`Emitido: ${new Date().toLocaleDateString('es-MX')}`, 165, 19);

  doc.setTextColor(30, 41, 59);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.text(`Área analizada: ${surface.geometryLabel}`, 14, 36);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Fuente MDE: ${surface.sourceName} | CRS: ${surface.crsLabel}`, 14, 41);
  doc.text(
    `Superficie: ${surface.areaKm2.toFixed(3)} km² (${surface.areaHa.toFixed(1)} ha) | Resolución efectiva: ~${surface.cellSizeMeters.toFixed(1)} m/píxel | Píxeles válidos: ${surface.validPixels.toLocaleString('es-MX')} (NoData excluidos: ${surface.noDataPixels})`,
    14,
    46
  );

  const summaryRows: Array<[string, string, string, string, string]> = [];
  if (surface.elevationStats) {
    const e = surface.elevationStats;
    summaryRows.push([
      'Elevación (m s.n.m.)',
      e.min.toFixed(1),
      e.mean.toFixed(1),
      e.median.toFixed(1),
      `${e.max.toFixed(1)} (DE ±${e.stdDev.toFixed(1)})`,
    ]);
  }
  if (surface.slopeDegStats) {
    const s = surface.slopeDegStats;
    summaryRows.push([
      'Pendiente (°)',
      s.min.toFixed(1),
      `${s.mean.toFixed(1)} (${surface.slopePctMean?.toFixed(1) ?? 'N/D'}%)`,
      s.median.toFixed(1),
      `${s.max.toFixed(1)} (DE ±${s.stdDev.toFixed(1)})`,
    ]);
  }
  if (surface.triStats) {
    const t = surface.triStats;
    summaryRows.push([
      'Rugosidad TRI (m)',
      t.min.toFixed(2),
      t.mean.toFixed(2),
      t.median.toFixed(2),
      `${t.max.toFixed(2)} (DE ±${t.stdDev.toFixed(2)})`,
    ]);
  }
  if (surface.hypsometricIntegral !== null) {
    summaryRows.push([
      'Integral Hipsométrica (HI)',
      '—',
      surface.hypsometricIntegral.toFixed(3),
      '—',
      surface.hypsometricIntegral > 0.6
        ? 'Relieve joven / convexo'
        : surface.hypsometricIntegral > 0.35
          ? 'Relieve maduro'
          : 'Relieve evolucionado / cóncavo',
    ]);
  }

  autoTable(doc, {
    startY: 51,
    head: [['Variable', 'Mínimo', 'Media', 'Mediana', 'Máximo / Nota']],
    body: summaryRows,
    styles: { fontSize: 8.5, cellPadding: 2.5 },
    headStyles: { fillColor: [15, 23, 42] },
  });

  const afterSummaryY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 100;

  autoTable(doc, {
    startY: afterSummaryY + 6,
    head: [['Clase de Pendiente', 'Píxeles', 'Superficie (%)']],
    body: surface.slopeDistribution.map((s) => [
      s.label,
      s.count.toLocaleString('es-MX'),
      `${s.percent.toFixed(1)} %`,
    ]),
    styles: { fontSize: 8, cellPadding: 2 },
    headStyles: { fillColor: [5, 150, 105] },
    margin: { right: 112 },
  });

  autoTable(doc, {
    startY: afterSummaryY + 6,
    head: [['Orientación', 'Píxeles', '%']],
    body: surface.aspectDistribution.map((a) => [
      a.label,
      a.count.toLocaleString('es-MX'),
      `${a.percent.toFixed(1)} %`,
    ]),
    styles: { fontSize: 8, cellPadding: 2 },
    headStyles: { fillColor: [51, 65, 85] },
    margin: { left: 112 },
  });

  const bottomY = Math.max(
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 190,
    205
  );
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    'Nota metodológica: Gradientes calculados mediante el operador de Horn (1981) usando distancias horizontales reales en metros (corregidas por latitud / proyección CRS), excluyendo valores NoData. La resolución espacial no equivale a exactitud vertical.',
    14,
    Math.min(262, bottomY + 10),
    { maxWidth: 188 }
  );

  doc.save(`reporte_superficie_relieve_${formatDateTag()}.pdf`);
}

/**
 * Exporta el reporte técnico PDF completo de un Perfil Topográfico (incluye gráfica renderizada y tabla de tramos).
 */
export function exportProfileReportPdf(profile: TopographicProfileResult): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'letter' });

  const chartCanvas = renderProfileChartCanvas(profile, 1400, 620);
  const chartDataUrl = chartCanvas.toDataURL('image/png');

  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 216, 26, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('Reporte de Perfil Topográfico', 14, 11);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  doc.text('Coordenadas y Análisis Territorial · R. Gámez-Pastrana — Universidad Veracruzana', 14, 18);

  doc.addImage(chartDataUrl, 'PNG', 14, 32, 188, 83);

  autoTable(doc, {
    startY: 121,
    head: [['Tramo', 'Inicio (m)', 'Fin (m)', 'Long. Horiz. (m)', 'Long. 3D (m)', 'ΔZ (m)', 'Pendiente']],
    body: profile.segments.map((seg) => [
      `#${seg.index}`,
      seg.fromDistanceM.toFixed(0),
      seg.toDistanceM.toFixed(0),
      seg.horizontalLengthM.toFixed(0),
      seg.surfaceLength3DM.toFixed(0),
      seg.deltaElevationM !== null ? `${seg.deltaElevationM >= 0 ? '+' : ''}${seg.deltaElevationM.toFixed(1)}` : 'N/D',
      seg.slopeDeg !== null
        ? `${seg.slopeDeg.toFixed(1)}° (${seg.slopePct?.toFixed(1) ?? '0'}%)`
        : 'Sin datos',
    ]),
    styles: { fontSize: 8, cellPadding: 2.2 },
    headStyles: { fillColor: [15, 23, 42] },
  });

  const endY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 220;
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Fuente: ${profile.sourceName} · CRS: ${profile.crsLabel} · Resolución espacial: ~${profile.cellSizeMeters.toFixed(1)} m/píxel · Muestras válidas: ${profile.validSamplesCount} (NoData: ${profile.noDataSamplesCount}).`,
    14,
    Math.min(262, endY + 8),
    { maxWidth: 188 }
  );

  doc.save(`reporte_perfil_topografico_${formatDateTag()}.pdf`);
}

function loadTileImg(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), 10000);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });
}

function drawCompassRose(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  ctx.arc(0, 0, radius + 14, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#334155';
  ctx.stroke();

  // Aguja Norte
  ctx.beginPath();
  ctx.moveTo(0, -radius);
  ctx.lineTo(radius * 0.24, 0);
  ctx.lineTo(0, -radius * 0.2);
  ctx.closePath();
  ctx.fillStyle = '#0f172a';
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(0, -radius);
  ctx.lineTo(-radius * 0.24, 0);
  ctx.lineTo(0, -radius * 0.2);
  ctx.closePath();
  ctx.fillStyle = '#64748b';
  ctx.fill();

  // Aguja Sur
  ctx.beginPath();
  ctx.moveTo(0, radius);
  ctx.lineTo(radius * 0.2, 0);
  ctx.lineTo(-radius * 0.2, 0);
  ctx.closePath();
  ctx.fillStyle = '#cbd5e1';
  ctx.fill();

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 20px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('N', 0, -radius - 18);
  ctx.restore();
}

export interface ExportReliefMapPngOptions {
  viewport: MapViewportSnapshot;
  selectedPoint: Coordinates;
  mapType: OpenBasemapId;
  sourceType: ElevationSourceType;
  localDem: LocalDemDataset | null;
  layerConfig: TerrainLayerConfig;
  surfaceSelection: SurfaceGeometrySelection | null;
  profileVertices: Coordinates[];
  showGrid: boolean;
  showCompassRose: boolean;
  showScaleAndMetadata: boolean;
  gridFormat: 'dms' | 'dd';
}

/**
 * Exporta una lámina cartográfica PNG a 300 DPI integrando:
 * mapa base abierto + capa temática de relieve + curvas de nivel + geometrías de estudio +
 * escala gráfica + rosa de los vientos + leyenda temática dinámica + fuente, resolución y CRS.
 */
export async function exportReliefMapToPng300Dpi(
  opts: ExportReliefMapPngOptions
): Promise<void> {
  const {
    viewport,
    selectedPoint,
    mapType,
    sourceType,
    localDem,
    layerConfig,
    surfaceSelection,
    profileVertices,
    showGrid,
    showCompassRose,
    showScaleAndMetadata,
    gridFormat,
  } = opts;

  const basemap = getBasemapDefinition(mapType);
  const layerDef = getTerrainLayerDefinition(layerConfig.activeLayer);
  const demMeta =
    sourceType === 'local-geotiff' && localDem
      ? localDem.metadata
      : getAwsTerrariumMetadata(viewport.center.lat, viewport.zoom);

  // Dimensiones reales apropiadas para impresión 300 DPI (~25 × 17.5 cm -> 2950 × 2060 px)
  const sheetW = 2950;
  const sheetH = 2060;
  const headerH = 148;
  const footerH = showScaleAndMetadata ? 176 : 92;
  const padX = 118;
  const mapX = padX;
  const mapY = headerH + 62;
  const mapW = sheetW - padX * 2;
  const mapH = sheetH - mapY - footerH - 54;

  const canvas = document.createElement('canvas');
  canvas.width = sheetW;
  canvas.height = sheetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No se pudo inicializar el lienzo de exportación.');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, sheetW, sheetH);

  // Encabezado cartográfico
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, sheetW, headerH);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 42px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    `Mapa Temático de Relieve: ${layerDef?.label ?? 'Modelo Digital de Elevación'}`,
    padX,
    66
  );
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '24px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    `Fuente MDE: ${demMeta.name}  ·  CRS: ${demMeta.crsCode}  ·  Base: ${basemap.label}  ·  R. Gámez-Pastrana — Universidad Veracruzana`,
    padX,
    112
  );

  // Proyección Web Mercator exacta del encuadre del mapa
  const zoom = Math.max(4, Math.min(15, Math.round(viewport.zoom) + 1));
  const centerTile = lngLatToTileFloat(viewport.center.lng, viewport.center.lat, zoom);
  const halfW = mapW / 2;
  const halfH = mapH / 2;
  const centerPxX = centerTile.tx * TERRARIUM_TILE_SIZE;
  const centerPxY = centerTile.ty * TERRARIUM_TILE_SIZE;

  const minPxX = centerPxX - halfW;
  const maxPxX = centerPxX + halfW;
  const minPxY = centerPxY - halfH;
  const maxPxY = centerPxY + halfH;

  const nwGeo = tileFloatToLngLat(minPxX / TERRARIUM_TILE_SIZE, minPxY / TERRARIUM_TILE_SIZE, zoom);
  const seGeo = tileFloatToLngLat(maxPxX / TERRARIUM_TILE_SIZE, maxPxY / TERRARIUM_TILE_SIZE, zoom);
  const exportBounds = {
    north: Math.min(84.5, nwGeo.lat),
    south: Math.max(-84.5, seGeo.lat),
    west: nwGeo.lng,
    east: seGeo.lng,
  };

  const geoToMapXY = (lat: number, lng: number): [number, number] => {
    const t = lngLatToTileFloat(lng, lat, zoom);
    return [
      mapX + (t.tx * TERRARIUM_TILE_SIZE - minPxX),
      mapY + (t.ty * TERRARIUM_TILE_SIZE - minPxY),
    ];
  };

  // Recorte al marco del mapa
  ctx.save();
  ctx.beginPath();
  ctx.rect(mapX, mapY, mapW, mapH);
  ctx.clip();

  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(mapX, mapY, mapW, mapH);

  // 1. Dibujar mapa base ráster (OSM / Satélite / Híbrido; si el activo es vectorial Positron usar OSM como respaldo ráster nítido y libre de CORS)
  const effectiveBase = basemap.kind === 'raster' && basemap.buildTileUrl ? basemap : getBasemapDefinition('osm');
  const tX0 = Math.floor(minPxX / TERRARIUM_TILE_SIZE);
  const tX1 = Math.floor(maxPxX / TERRARIUM_TILE_SIZE);
  const tY0 = Math.floor(minPxY / TERRARIUM_TILE_SIZE);
  const tY1 = Math.floor(maxPxY / TERRARIUM_TILE_SIZE);

  const tileTasks: Array<{ tx: number; ty: number }> = [];
  for (let ty = tY0; ty <= tY1; ty++) {
    for (let tx = tX0; tx <= tX1; tx++) {
      tileTasks.push({ tx, ty });
    }
  }

  let loadedBaseTiles = 0;
  const nTiles = Math.pow(2, zoom);
  for (let i = 0; i < tileTasks.length; i += 8) {
    const batch = tileTasks.slice(i, i + 8);
    await Promise.all(
      batch.map(async ({ tx, ty }) => {
        if (ty < 0 || ty >= nTiles || !effectiveBase.buildTileUrl) return;
        const wrappedX = ((tx % nTiles) + nTiles) % nTiles;
        const img = await loadTileImg(effectiveBase.buildTileUrl(zoom, wrappedX, ty));
        if (img) {
          loadedBaseTiles += 1;
          const dx = mapX + tx * TERRARIUM_TILE_SIZE - minPxX;
          const dy = mapY + ty * TERRARIUM_TILE_SIZE - minPxY;
          ctx.drawImage(img, dx, dy, TERRARIUM_TILE_SIZE, TERRARIUM_TILE_SIZE);
        }
      })
    );
  }

  if (loadedBaseTiles === 0 && basemap.kind === 'raster') {
    throw new MapExportError(
      'El proveedor del mapa base no permitió descargar las teselas por CORS. Seleccione OSM o Topográfico para exportar.',
      'CORS_OR_NETWORK_FAILED',
      mapType,
      ['osm', 'topo']
    );
  }

  // 2. Superponer capa temática de relieve renderizada con rigor métrico
  if (layerConfig.activeLayer !== 'none' && layerConfig.activeLayer !== 'contours') {
    const thematic = await renderThematicOverlayCanvas(
      exportBounds,
      layerConfig,
      sourceType,
      localDem,
      360_000
    );
    if (thematic) {
      const [tlX, tlY] = geoToMapXY(thematic.bounds.north, thematic.bounds.west);
      const [brX, brY] = geoToMapXY(thematic.bounds.south, thematic.bounds.east);
      ctx.save();
      ctx.globalAlpha = layerConfig.opacity;
      ctx.drawImage(thematic.canvas, tlX, tlY, brX - tlX, brY - tlY);
      ctx.restore();
    }
  }

  // 3. Curvas de nivel vectoriales (maestras, secundarias y etiquetas) si la capa activa es curvas de nivel
  if (layerConfig.activeLayer === 'contours') {
    const contours = await extractContoursForBounds(
      exportBounds,
      layerConfig.contourIntervalM,
      layerConfig.majorContourMultiple,
      sourceType,
      localDem
    );
    for (const c of contours) {
      ctx.beginPath();
      c.points.forEach(([lat, lng], idx) => {
        const [px, py] = geoToMapXY(lat, lng);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.strokeStyle = c.isMajor ? '#5c3418' : '#8b5e34';
      ctx.lineWidth = c.isMajor ? 3 : 1.5;
      ctx.globalAlpha = Math.max(0.35, layerConfig.opacity);
      ctx.stroke();

      if (layerConfig.showContourLabels && c.isMajor && c.labelPoint) {
        const [lx, ly] = geoToMapXY(c.labelPoint[0], c.labelPoint[1]);
        const txt = `${Math.round(c.elevationM)} m`;
        ctx.globalAlpha = 1;
        ctx.font = 'bold 18px ui-monospace, monospace';
        const tw = ctx.measureText(txt).width;
        ctx.fillStyle = 'rgba(255,255,255,0.88)';
        ctx.fillRect(lx - tw / 2 - 5, ly - 13, tw + 10, 22);
        ctx.fillStyle = '#451a03';
        ctx.textAlign = 'center';
        ctx.fillText(txt, lx, ly + 4);
      }
    }
    ctx.globalAlpha = 1;
  }

  // 4. Geometrías de estudio (polígono de superficie, trayectoria de perfil y punto seleccionado)
  if (surfaceSelection) {
    for (const ring of surfaceSelection.rings) {
      ctx.beginPath();
      ring.forEach(([lng, lat], idx) => {
        const [px, py] = geoToMapXY(lat, lng);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.fillStyle = 'rgba(16, 185, 129, 0.16)';
      ctx.fill();
      ctx.strokeStyle = '#047857';
      ctx.lineWidth = 4;
      ctx.stroke();
    }
  }

  if (profileVertices.length >= 2) {
    ctx.beginPath();
    profileVertices.forEach((v, idx) => {
      const [px, py] = geoToMapXY(v.lat, v.lng);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 6;
    ctx.stroke();
  }

  // Marcador de punto de análisis
  const [ptX, ptY] = geoToMapXY(selectedPoint.lat, selectedPoint.lng);
  ctx.beginPath();
  ctx.arc(ptX, ptY, 13, 0, Math.PI * 2);
  ctx.fillStyle = '#059669';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();

  // 5. Rosa de los vientos
  if (showCompassRose) {
    drawCompassRose(ctx, mapX + mapW - 86, mapY + 96, 44);
  }

  // 6. Leyenda temática dinámica integrada dentro del mapa
  if (layerDef) {
    const legW = 470;
    const legH = 148;
    const legX = mapX + mapW - legW - 28;
    const legY = mapY + mapH - legH - 28;

    ctx.fillStyle = 'rgba(255,255,255,0.94)';
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2;
    ctx.fillRect(legX, legY, legW, legH);
    ctx.strokeRect(legX, legY, legW, legH);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 22px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(
      `${layerDef.shortLabel}${layerDef.unit ? ` (${layerDef.unit})` : ''}`,
      legX + 18,
      legY + 34
    );

    if (layerConfig.activeLayer === 'contours') {
      ctx.fillStyle = '#475569';
      ctx.font = '18px system-ui, sans-serif';
      ctx.fillText(
        `Maestra cada ${layerConfig.contourIntervalM * layerConfig.majorContourMultiple} m · Secundaria cada ${layerConfig.contourIntervalM} m`,
        legX + 18,
        legY + 76
      );
    } else {
      const palette = TERRAIN_PALETTES[layerConfig.paletteId] ?? TERRAIN_PALETTES.imhof;
      const barX = legX + 18;
      const barY = legY + 52;
      const barW = legW - 36;
      const barH = 26;
      const grad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
      palette.stops.forEach((s) => {
        grad.addColorStop(s.t, `rgb(${s.r},${s.g},${s.b})`);
      });
      ctx.fillStyle = grad;
      ctx.fillRect(barX, barY, barW, barH);
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(barX, barY, barW, barH);

      const minV = layerConfig.domainMin ?? layerDef.defaultDomain[0];
      const maxV = layerConfig.domainMax ?? layerDef.defaultDomain[1];
      const midV = (minV + maxV) / 2;

      ctx.fillStyle = '#334155';
      ctx.font = 'bold 18px ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(`${minV}`, barX, barY + 50);
      ctx.textAlign = 'center';
      ctx.fillText(`${Number(midV.toFixed(1))}`, barX + barW / 2, barY + 50);
      ctx.textAlign = 'right';
      ctx.fillText(`${maxV}`, barX + barW, barY + 50);
    }

    ctx.textAlign = 'left';
    ctx.fillStyle = '#64748b';
    ctx.font = '15px system-ui, sans-serif';
    ctx.fillText(
      `Opacidad: ${Math.round(layerConfig.opacity * 100)}% · Res.: ~${(demMeta.approxResolutionMeters ?? webMercatorMetersPerPixel(viewport.center.lat, zoom)).toFixed(1)} m/px`,
      legX + 18,
      legY + legH - 16
    );
  }

  ctx.restore();

  // Marco y cuadrícula de coordenadas
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 3;
  ctx.strokeRect(mapX, mapY, mapW, mapH);

  if (showGrid) {
    const gridLines = 4;
    ctx.font = '18px ui-monospace, monospace';
    ctx.fillStyle = '#334155';
    for (let i = 1; i < gridLines; i++) {
      const t = i / gridLines;
      const gx = mapX + t * mapW;
      const gy = mapY + t * mapH;
      const lngVal = exportBounds.west + t * (exportBounds.east - exportBounds.west);
      const latVal = exportBounds.north - t * (exportBounds.north - exportBounds.south);

      ctx.strokeStyle = 'rgba(15, 23, 42, 0.22)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([8, 8]);
      ctx.beginPath();
      ctx.moveTo(gx, mapY);
      ctx.lineTo(gx, mapY + mapH);
      ctx.moveTo(mapX, gy);
      ctx.lineTo(mapX + mapW, gy);
      ctx.stroke();
      ctx.setLineDash([]);

      const lngLabel =
        gridFormat === 'dd'
          ? `${lngVal.toFixed(3)}°`
          : toDMS(lngVal, false).formatted;
      const latLabel =
        gridFormat === 'dd'
          ? `${latVal.toFixed(3)}°`
          : toDMS(latVal, true).formatted;

      ctx.textAlign = 'center';
      ctx.fillText(lngLabel, gx, mapY - 14);
      ctx.fillText(lngLabel, gx, mapY + mapH + 26);

      ctx.save();
      ctx.translate(mapX - 18, gy);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText(latLabel, 0, 0);
      ctx.restore();
    }
  }

  // Pie técnico con escala gráfica, CRS, resolución y atribuciones (sin mostrar dimensiones px ni texto "300 DPI")
  if (showScaleAndMetadata) {
    const footY = mapY + mapH + 56;
    const widthM = haversineDistanceMeters(
      viewport.center.lat,
      exportBounds.west,
      viewport.center.lat,
      exportBounds.east
    );
    const targetScaleM = widthM * 0.18;
    const niceSteps = [100, 250, 500, 1000, 2000, 5000, 10000, 25000, 50000, 100000];
    const barM = niceSteps.reduce((prev, curr) =>
      Math.abs(curr - targetScaleM) < Math.abs(prev - targetScaleM) ? curr : prev
    );
    const barPx = Math.max(120, Math.min(480, (barM / widthM) * mapW));

    // Escala gráfica alternada
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(mapX, footY + 12, barPx / 2, 14);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(mapX + barPx / 2, footY + 12, barPx / 2, 14);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2;
    ctx.strokeRect(mapX, footY + 12, barPx, 14);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 20px ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.fillText('0', mapX, footY + 52);
    ctx.textAlign = 'right';
    ctx.fillText(barM >= 1000 ? `${barM / 1000} km` : `${barM} m`, mapX + barPx, footY + 52);

    ctx.textAlign = 'left';
    ctx.font = '20px system-ui, sans-serif';
    ctx.fillStyle = '#334155';
    ctx.fillText(
      `SRC: ${demMeta.crsCode} (${demMeta.crsName}) · Resolución espacial: ~${(demMeta.approxResolutionMeters ?? webMercatorMetersPerPixel(viewport.center.lat, zoom)).toFixed(1)} m/píxel`,
      mapX + barPx + 42,
      footY + 26
    );
    ctx.font = '18px system-ui, sans-serif';
    ctx.fillStyle = '#64748b';
    ctx.fillText(
      `Atribución: ${demMeta.attribution} | ${effectiveBase.attributionText}`,
      mapX + barPx + 42,
      footY + 56
    );
  }

  await new Promise<void>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('No fue posible codificar la imagen PNG.'));
        return;
      }
      triggerBlobDownload(blob, `mapa_relieve_${layerConfig.activeLayer}_${formatDateTag()}.png`);
      resolve();
    }, 'image/png');
  });
}
