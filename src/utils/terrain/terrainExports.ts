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
import {
  OPENFREEMAP_LABELS_OVERLAY,
  getBasemapDefinition,
} from '../../config/basemaps';
import {
  GeographicLabelsConfig,
  createDefaultGeographicLabelsConfig,
} from '../../types/labels';
import { renderOpenFreeMapLabelsCanvas } from '../labels/renderLabelsOverlayCanvas';
import { toDMS } from '../geo';
import type { AoiStyleConfig, StudyAreaAoi } from '../../types/aoi';
import { drawAoiBoundaryOnCanvas } from '../aoi/drawAoiOnCanvas';
import {
  injectPngDpi,
  MapExportError,
  type ExportPngDpi,
  type MapViewportSnapshot,
} from '../exportMapPng';
import type { LocalDemDataset } from './geotiffLoader';
import { renderThematicOverlayCanvas } from './leafletTerrainOverlay';
import { getTerrainLayerDefinition, TERRAIN_PALETTES } from './palettes';
import { isDataViewRangeError, TerrainDiagnosticError } from './terrainDiagnostics';
import {
  buildGeoTiffMetadataForSnapshot,
  reprojectWebMercatorSnapshotToWgs84,
} from './terrainAnalysisCore';
import { haversineDistanceMeters } from './terrainMath';
import {
  extractContoursForBounds,
  getAwsTerrariumMetadata,
} from './terrainService';
import {
  lngLatToTileFloat,
  tileFloatToLngLat,
  TERRARIUM_TILE_SIZE,
} from './terrariumTileStore';
import {
  renderAspectRoseCanvas,
  renderElevationHistogramCanvas,
  renderHypsometricCurveCanvas,
  renderSlopeDistributionCanvas,
} from './surfacePdfCharts';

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
 * Exporta un resultado ráster Float32 como archivo GeoTIFF estándar compatible con QGIS/GDAL.
 * Conserva el CRS nativo (EPSG:3857 para Terrarium o UTM/CCL nativo para GeoTIFFs proyectados)
 * o reproyecta efectivamente a EPSG:4326 cuando `options.reprojectToWgs84` es true.
 */
export async function exportSurfaceRasterToGeoTiff(
  snapshot: SurfaceRasterExportSnapshot,
  options?: { reprojectToWgs84?: boolean }
): Promise<void> {
  const effectiveSnapshot =
    options?.reprojectToWgs84 && snapshot.isProjected && snapshot.crsCode === 'EPSG:3857'
      ? reprojectWebMercatorSnapshotToWgs84(snapshot)
      : snapshot;

  const { width, height, values, layerId, crsCode } = effectiveSnapshot;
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

  const metadata = buildGeoTiffMetadataForSnapshot(effectiveSnapshot);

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

  const crsTag = crsCode.replace(/[^a-zA-Z0-9]+/g, '').toLowerCase();
  const blob = new Blob([arrayBuffer], { type: 'image/tiff' });
  triggerBlobDownload(blob, `relieve_${layerId}_${crsTag}_${formatDateTag()}.tif`);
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
    ['Rugosidad TRI de Riley (1999)', point.triRiley !== null ? point.triRiley.toFixed(2) : 'N/D', 'm (√Σ(zi−z0)²)'],
    ['Rugosidad RMS', point.triRms !== null ? point.triRms.toFixed(2) : 'N/D', 'm (√((1/N)Σ(zi−z0)²))'],
    ['Variante de rugosidad activa', point.roughnessVariant === 'tri_riley' ? 'TRI de Riley (1999)' : 'Rugosidad RMS', point.triClass],
    ['Posición Topográfica (TPI)', point.tpi !== null ? point.tpi.toFixed(2) : 'N/D', `m (radio ${point.tpiRadiusCells} cel.${point.tpiRadiusMeters ? ` ≈ ${point.tpiRadiusMeters.toFixed(0)} m` : ''} · ${point.tpiClass})`],
    ['Curvatura general', point.curvatureGeneral !== null ? point.curvatureGeneral.toFixed(4) : 'N/D', '100/m'],
    ['Curvatura de perfil', point.curvatureProfile !== null ? point.curvatureProfile.toFixed(4) : 'N/D', '100/m'],
    ['Curvatura en planta', point.curvaturePlan !== null ? point.curvaturePlan.toFixed(4) : 'N/D', `100/m (${point.curvatureClass})`],
    ['Completitud de ventana 3×3', point.windowCompleteness === 'complete_3x3' ? 'Ventana completa 3×3 (8 vecinos)' : `Diferencias parciales en borde (${point.validNeighborsCount}/8 vecinos)`, 'control geomorfométrico'],
    ['Fuente MDE', point.sourceName, point.crsLabel],
    ['Resolución nativa nominal del MDE', point.nativeResolutionM !== null ? point.nativeResolutionM.toFixed(2) : 'N/D', 'm/píxel'],
    ['Resolución efectiva de muestreo', point.spatialResolutionM !== null ? point.spatialResolutionM.toFixed(2) : 'N/D', 'm/píxel'],
    ['Exactitud vertical (nota técnica)', point.verticalAccuracyNote, 'no equivale a tamaño de píxel'],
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
  lines.push(`Metadatos,Geometría,${escapeCsv(surface.geometryLabel)},${surface.polygonCount} polígono(s) / ${surface.holeCount} hueco(s)`);
  lines.push(`Metadatos,Fuente MDE,${escapeCsv(surface.sourceName)},${escapeCsv(surface.crsLabel)}`);
  lines.push(`Metadatos,Superficie geométrica (unión menos huecos),${surface.areaKm2.toFixed(4)},km² (${surface.areaHa.toFixed(2)} ha)`);
  lines.push(`Metadatos,Superficie con cobertura ráster,${surface.rasterCoveredAreaKm2.toFixed(4)},km²`);
  lines.push(`Metadatos,Superficie con datos válidos,${surface.validDataAreaKm2.toFixed(4)},km²`);
  lines.push(`Metadatos,Cobertura válida,${surface.validCoveragePercent.toFixed(2)},%`);
  lines.push(`Metadatos,Resolución nativa nominal,${surface.nativeResolutionMeters !== null ? surface.nativeResolutionMeters.toFixed(2) : 'N/D'},m/píxel`);
  lines.push(`Metadatos,Resolución efectiva de muestreo,${surface.cellSizeMeters.toFixed(2)},m/píxel`);
  lines.push(`Metadatos,Píxeles válidos / NoData,${surface.validPixels} / ${surface.noDataPixels},de ${surface.totalPixels} totales`);
  lines.push(`Metadatos,Ventanas 3×3 completas / bordes parciales,${surface.completeWindowPixels} / ${surface.partialEdgePixels},píxeles morfométricos`);
  lines.push(`Metadatos,Exactitud vertical,${escapeCsv(surface.verticalAccuracyNote)},nota técnica`);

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

  if (surface.triRileyStats) {
    lines.push(`Rugosidad TRI de Riley (1999),Media,${surface.triRileyStats.mean.toFixed(2)},m`);
    lines.push(`Rugosidad TRI de Riley (1999),Máxima,${surface.triRileyStats.max.toFixed(2)},m`);
  }
  if (surface.triRmsStats) {
    lines.push(`Rugosidad RMS,Media,${surface.triRmsStats.mean.toFixed(2)},m`);
    lines.push(`Rugosidad RMS,Máxima,${surface.triRmsStats.max.toFixed(2)},m`);
  }
  if (surface.tpiMean !== null) {
    lines.push(`Posición Topográfica (TPI radio ${surface.tpiRadiusCells} cel.),Media,${surface.tpiMean.toFixed(2)},m`);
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
  lines.push(`Modalidad de análisis,${profile.profileMode === 'fast' ? 'Rápido' : 'Detallado'},`);
  lines.push(`Muestras totales / válidas / NoData,${profile.totalSamplesCount} / ${profile.validSamplesCount} / ${profile.noDataSamplesCount},muestras`);
  lines.push(`Separación real promedio,${profile.actualSpacingM.toFixed(2)},m${profile.requestedIntervalM ? ` (solicitado: ${profile.requestedIntervalM} m)` : ' (automático)'}`);
  lines.push(`Resolución nativa / efectiva,${profile.nativeResolutionMeters?.toFixed(2) ?? 'N/D'} / ${profile.cellSizeMeters.toFixed(2)},m/píxel`);
  lines.push(`Distancia horizontal total,${profile.totalHorizontalM.toFixed(2)},m`);
  lines.push(`Distancia 3D calculada (solo tramos con datos válidos),${profile.total3DM.toFixed(2)},m`);
  lines.push(`Distancia horizontal sin datos altimétricos,${profile.missingElevationHorizontalM.toFixed(2)},m (${profile.missingElevationSegmentsCount} segmentos elementales)`);
  lines.push(`Elevación mínima,${profile.minElevationM?.toFixed(2) ?? 'N/D'},m`);
  lines.push(`Elevación máxima,${profile.maxElevationM?.toFixed(2) ?? 'N/D'},m`);
  lines.push(`Ascenso acumulado,${profile.elevationGainM.toFixed(2)},m`);
  lines.push(`Descenso acumulado,${profile.elevationLossM.toFixed(2)},m`);
  lines.push(`Pendiente media,${profile.meanSlopeDeg?.toFixed(2) ?? 'N/D'},°`);
  lines.push(`Pendiente máxima,${profile.maxSlopeDeg?.toFixed(2) ?? 'N/D'},°`);
  lines.push('');
  lines.push('MUESTRA,LATITUD,LONGITUD,DIST_HORIZONTAL_M,DIST_3D_VALIDA_M,ELEVACION_M,PENDIENTE_DEG,PENDIENTE_PCT');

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
    `Fuente: ${profile.sourceName} · CRS: ${profile.crsLabel} · Muestreo: ${profile.totalSamplesCount} pts (~${profile.actualSpacingM.toFixed(1)} m) · Modo: ${profile.profileMode === 'fast' ? 'Rápido' : 'Detallado'}`,
    28,
    50
  );

  // Tarjetas de resumen
  const kpis = [
    ['Dist. Horizontal', `${(profile.totalHorizontalM / 1000).toFixed(2)} km`],
    [
      'Dist. 3D (tramos válidos)',
      profile.missingElevationHorizontalM > 0.5
        ? `${(profile.total3DM / 1000).toFixed(2)} km (NoData: ${(profile.missingElevationHorizontalM / 1000).toFixed(2)} km)`
        : `${(profile.total3DM / 1000).toFixed(2)} km`,
    ],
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
    'Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)',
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

export interface ExportSurfaceReportPdfOptions {
  surfaceSelection?: SurfaceGeometrySelection | null;
  mapType?: OpenBasemapId;
  sourceType?: ElevationSourceType;
  localDem?: LocalDemDataset | null;
  layerConfig?: TerrainLayerConfig;
  labelsConfig?: GeographicLabelsConfig;
}

/**
 * Renderiza un mapa cartográfico de alta resolución centrado en la zona delimitada
 * (mapa base abierto + capa temática activa opcional + polígono delimitado + cuadrícula +
 * rosa de los vientos + escala gráfica) para incrustar en el reporte PDF de superficie.
 */
async function renderSurfaceZoneMapCanvas(
  surface: SurfaceAnalysisResult,
  options: ExportSurfaceReportPdfOptions
): Promise<{ dataUrl: string; basemapLabel: string; layerLabel: string | null } | null> {
  const selection = options.surfaceSelection;
  const bounds = selection?.bounds ?? surface.rasterSnapshot?.bounds;
  if (!bounds) return null;

  const width = 1880;
  const height = 1100;
  const padL = 78;
  const padR = 26;
  const padT = 36;
  const padB = 46;
  const mapX = padL;
  const mapY = padT;
  const mapW = width - padL - padR;
  const mapH = height - padT - padB;

  const latSpan = Math.max(0.001, bounds.north - bounds.south);
  const lngSpan = Math.max(0.001, bounds.east - bounds.west);
  const paddedBounds = {
    north: Math.min(84.5, bounds.north + latSpan * 0.24),
    south: Math.max(-84.5, bounds.south - latSpan * 0.24),
    west: bounds.west - lngSpan * 0.24,
    east: bounds.east + lngSpan * 0.24,
  };

  const centerLat = (bounds.north + bounds.south) / 2;
  const centerLng = (bounds.east + bounds.west) / 2;
  const zoom = computeFitZoomForBounds(paddedBounds, mapW, mapH);

  const centerTile = lngLatToTileFloat(centerLng, centerLat, zoom);
  const centerPxX = centerTile.tx * TERRARIUM_TILE_SIZE;
  const centerPxY = centerTile.ty * TERRARIUM_TILE_SIZE;
  const minPxX = centerPxX - mapW / 2;
  const maxPxX = centerPxX + mapW / 2;
  const minPxY = centerPxY - mapH / 2;
  const maxPxY = centerPxY + mapH / 2;

  const nwGeo = tileFloatToLngLat(minPxX / TERRARIUM_TILE_SIZE, minPxY / TERRARIUM_TILE_SIZE, zoom);
  const seGeo = tileFloatToLngLat(maxPxX / TERRARIUM_TILE_SIZE, maxPxY / TERRARIUM_TILE_SIZE, zoom);
  const mapBounds = {
    north: Math.min(84.5, nwGeo.lat),
    south: Math.max(-84.5, seGeo.lat),
    west: nwGeo.lng,
    east: seGeo.lng,
  };

  const geoToXY = (lat: number, lng: number): [number, number] => {
    const t = lngLatToTileFloat(lng, lat, zoom);
    return [
      mapX + (t.tx * TERRARIUM_TILE_SIZE - minPxX),
      mapY + (t.ty * TERRARIUM_TILE_SIZE - minPxY),
    ];
  };

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Recorte interior del mapa
  ctx.save();
  ctx.beginPath();
  ctx.rect(mapX, mapY, mapW, mapH);
  ctx.clip();

  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(mapX, mapY, mapW, mapH);

  // 1. Teselas del mapa base (fallo silencioso si sin red/CORS)
  const requestedBasemap = getBasemapDefinition(options.mapType ?? 'osm');
  const effectiveBase =
    requestedBasemap.kind === 'raster' && requestedBasemap.buildTileUrl
      ? requestedBasemap
      : getBasemapDefinition('osm');

  const tX0 = Math.floor(minPxX / TERRARIUM_TILE_SIZE);
  const tX1 = Math.floor(maxPxX / TERRARIUM_TILE_SIZE);
  const tY0 = Math.floor(minPxY / TERRARIUM_TILE_SIZE);
  const tY1 = Math.floor(maxPxY / TERRARIUM_TILE_SIZE);
  const nTiles = Math.pow(2, zoom);

  const tileTasks: Array<{ tx: number; ty: number }> = [];
  for (let ty = tY0; ty <= tY1; ty++) {
    for (let tx = tX0; tx <= tX1; tx++) {
      tileTasks.push({ tx, ty });
    }
  }

  for (let i = 0; i < tileTasks.length; i += 8) {
    const batch = tileTasks.slice(i, i + 8);
    await Promise.all(
      batch.map(async ({ tx, ty }) => {
        if (ty < 0 || ty >= nTiles || !effectiveBase.buildTileUrl) return;
        const wrappedX = ((tx % nTiles) + nTiles) % nTiles;
        const img = await loadTileImg(effectiveBase.buildTileUrl(zoom, wrappedX, ty));
        if (img) {
          const dx = mapX + tx * TERRARIUM_TILE_SIZE - minPxX;
          const dy = mapY + ty * TERRARIUM_TILE_SIZE - minPxY;
          ctx.drawImage(img, dx, dy, TERRARIUM_TILE_SIZE + 0.5, TERRARIUM_TILE_SIZE + 0.5);
        }
      })
    );
  }

  // Capa de toponimia si es Híbrido
  if (effectiveBase.buildOverlayTileUrl) {
    const overlayZoom = Math.min(zoom, effectiveBase.overlayMaxNativeZoom ?? zoom);
    if (overlayZoom === zoom) {
      const overlayOpacity = effectiveBase.overlayOpacity ?? 0.85;
      for (let i = 0; i < tileTasks.length; i += 8) {
        const batch = tileTasks.slice(i, i + 8);
        await Promise.all(
          batch.map(async ({ tx, ty }) => {
            if (ty < 0 || ty >= nTiles || !effectiveBase.buildOverlayTileUrl) return;
            const wrappedX = ((tx % nTiles) + nTiles) % nTiles;
            const img = await loadTileImg(
              effectiveBase.buildOverlayTileUrl(zoom, wrappedX, ty)
            );
            if (img) {
              const dx = mapX + tx * TERRARIUM_TILE_SIZE - minPxX;
              const dy = mapY + ty * TERRARIUM_TILE_SIZE - minPxY;
              ctx.save();
              ctx.globalAlpha = overlayOpacity;
              ctx.drawImage(img, dx, dy, TERRARIUM_TILE_SIZE + 0.5, TERRARIUM_TILE_SIZE + 0.5);
              ctx.restore();
            }
          })
        );
      }
    }
  }

  // 2. Superponer capa temática de relieve si hay una activa
  const layerConfig = options.layerConfig;
  const sourceType = options.sourceType ?? 'aws-terrarium';
  const localDem = options.localDem ?? null;
  let renderedLayerLabel: string | null = null;

  if (layerConfig && layerConfig.activeLayer !== 'none') {
    const activeDef = getTerrainLayerDefinition(layerConfig.activeLayer);
    renderedLayerLabel = activeDef?.shortLabel ?? null;

    if (layerConfig.activeLayer === 'contours') {
      try {
        const contours = await extractContoursForBounds(
          mapBounds,
          layerConfig.contourIntervalM,
          layerConfig.majorContourMultiple,
          sourceType,
          localDem
        );
        for (const c of contours) {
          ctx.beginPath();
          c.points.forEach(([lat, lng], idx) => {
            const [px, py] = geoToXY(lat, lng);
            if (idx === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          });
          ctx.strokeStyle = c.isMajor ? '#5c3418' : '#8b5e34';
          ctx.lineWidth = c.isMajor ? 2.4 : 1.2;
          ctx.globalAlpha = Math.max(0.45, layerConfig.opacity);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      } catch {
        // Continuar sin curvas si falla la extracción
      }
    } else {
      try {
        const thematic = await renderThematicOverlayCanvas(
          mapBounds,
          layerConfig,
          sourceType,
          localDem,
          360_000
        );
        if (thematic) {
          const [tlX, tlY] = geoToXY(thematic.bounds.north, thematic.bounds.west);
          const [brX, brY] = geoToXY(thematic.bounds.south, thematic.bounds.east);
          ctx.save();
          ctx.globalAlpha = layerConfig.opacity;
          ctx.drawImage(thematic.canvas, tlX, tlY, brX - tlX, brY - tlY);
          ctx.restore();
        }
      } catch {
        // Continuar sin capa temática si falla el ráster
      }
    }
  }

  // 2b. Superponer etiquetas vectoriales OpenFreeMap si están activas
  if (options.labelsConfig?.enabled) {
    const labelsRes = await renderOpenFreeMapLabelsCanvas({
      bounds: mapBounds,
      targetWidth: mapW,
      targetHeight: mapH,
      config: options.labelsConfig,
    });
    if (labelsRes.canvas) {
      ctx.save();
      ctx.drawImage(labelsRes.canvas, mapX, mapY, mapW, mapH);
      ctx.restore();
    }
  }

  // 3. Polígono(s) de la zona delimitada (preservando huecos interiores con regla evenodd)
  const drawPolygons =
    selection?.polygons && selection.polygons.length > 0
      ? selection.polygons
      : selection?.rings?.map((outer) => ({ outer, holes: [] })) ?? [];

  if (drawPolygons.length > 0) {
    for (const poly of drawPolygons) {
      if (poly.outer.length < 2) continue;
      ctx.beginPath();
      poly.outer.forEach(([lng, lat], idx) => {
        const [px, py] = geoToXY(lat, lng);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      for (const hole of poly.holes) {
        if (hole.length < 3) continue;
        hole.forEach(([lng, lat], idx) => {
          const [px, py] = geoToXY(lat, lng);
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.closePath();
      }
      ctx.fillStyle = 'rgba(16, 185, 129, 0.22)';
      ctx.fill('evenodd');
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 8;
      ctx.stroke();
      ctx.strokeStyle = '#047857';
      ctx.lineWidth = 4;
      ctx.stroke();
    }
  } else {
    // Respaldo de rectángulo delimitador si solo se dispone de bounds
    const [tlX, tlY] = geoToXY(bounds.north, bounds.west);
    const [brX, brY] = geoToXY(bounds.south, bounds.east);
    ctx.fillStyle = 'rgba(16, 185, 129, 0.20)';
    ctx.fillRect(tlX, tlY, brX - tlX, brY - tlY);
    ctx.strokeStyle = '#047857';
    ctx.lineWidth = 4;
    ctx.strokeRect(tlX, tlY, brX - tlX, brY - tlY);
  }

  // Marcador sutil del centroide
  const [cX, cY] = geoToXY(centerLat, centerLng);
  ctx.beginPath();
  ctx.arc(cX, cY, 7, 0, Math.PI * 2);
  ctx.fillStyle = '#047857';
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();

  // 4. Rosa de los vientos compacta
  drawCompassRose(ctx, mapX + mapW - 62, mapY + 70, 32);

  // 5. Escala gráfica integrada (esquina inferior izquierda)
  const widthM = haversineDistanceMeters(centerLat, mapBounds.west, centerLat, mapBounds.east);
  const targetScaleM = widthM * 0.2;
  const niceSteps = [50, 100, 250, 500, 1000, 2000, 5000, 10000, 25000, 50000, 100000];
  const barM = niceSteps.reduce((prev, curr) =>
    Math.abs(curr - targetScaleM) < Math.abs(prev - targetScaleM) ? curr : prev
  );
  const barPx = Math.max(96, Math.min(340, (barM / Math.max(1, widthM)) * mapW));
  const scBoxW = barPx + 42;
  const scBoxH = 66;
  const scBoxX = mapX + 20;
  const scBoxY = mapY + mapH - scBoxH - 20;

  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1.8;
  ctx.fillRect(scBoxX, scBoxY, scBoxW, scBoxH);
  ctx.strokeRect(scBoxX, scBoxY, scBoxW, scBoxH);

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(scBoxX + 20, scBoxY + 18, barPx / 2, 12);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(scBoxX + 20 + barPx / 2, scBoxY + 18, barPx / 2, 12);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.6;
  ctx.strokeRect(scBoxX + 20, scBoxY + 18, barPx, 12);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 17px ui-monospace, monospace';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillText('0', scBoxX + 20, scBoxY + 36);
  ctx.textAlign = 'right';
  ctx.fillText(
    barM >= 1000 ? `${barM / 1000} km` : `${barM} m`,
    scBoxX + 20 + barPx,
    scBoxY + 36
  );

  // 6. Leyenda compacta si hay capa temática activa (esquina inferior derecha)
  if (layerConfig && layerConfig.activeLayer !== 'none') {
    const activeDef = getTerrainLayerDefinition(layerConfig.activeLayer);
    if (activeDef) {
      const legW = 360;
      const legH = 92;
      const legX = mapX + mapW - legW - 20;
      const legY = mapY + mapH - legH - 20;

      ctx.fillStyle = 'rgba(255,255,255,0.93)';
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1.8;
      ctx.fillRect(legX, legY, legW, legH);
      ctx.strokeRect(legX, legY, legW, legH);

      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 18px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(
        `${activeDef.shortLabel}${activeDef.unit ? ` (${activeDef.unit})` : ''}`,
        legX + 14,
        legY + 12
      );

      if (layerConfig.activeLayer === 'contours') {
        ctx.fillStyle = '#475569';
        ctx.font = '15px system-ui, sans-serif';
        ctx.fillText(
          `Equidistancia: ${layerConfig.contourIntervalM} m · Maestra cada ${layerConfig.contourIntervalM * layerConfig.majorContourMultiple} m`,
          legX + 14,
          legY + 46
        );
      } else {
        const pal = TERRAIN_PALETTES[layerConfig.paletteId] ?? TERRAIN_PALETTES.imhof;
        const bx = legX + 14;
        const by = legY + 38;
        const bw = legW - 28;
        const bh = 18;
        const grad = ctx.createLinearGradient(bx, 0, bx + bw, 0);
        pal.stops.forEach((s) => grad.addColorStop(s.t, `rgb(${s.r},${s.g},${s.b})`));
        ctx.fillStyle = grad;
        ctx.fillRect(bx, by, bw, bh);
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 1;
        ctx.strokeRect(bx, by, bw, bh);

        const minV = layerConfig.domainMin ?? activeDef.defaultDomain[0];
        const maxV = layerConfig.domainMax ?? activeDef.defaultDomain[1];
        ctx.fillStyle = '#334155';
        ctx.font = 'bold 14px ui-monospace, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(`${minV}`, bx, by + 23);
        ctx.textAlign = 'right';
        ctx.fillText(`${maxV}`, bx + bw, by + 23);
      }
    }
  }

  ctx.restore();

  // Marco y cuadrícula geográfica del mapa
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 2.5;
  ctx.strokeRect(mapX, mapY, mapW, mapH);

  const gridDivs = 4;
  ctx.font = '16px ui-monospace, monospace';
  ctx.fillStyle = '#334155';
  for (let i = 1; i < gridDivs; i++) {
    const t = i / gridDivs;
    const gx = mapX + t * mapW;
    const gy = mapY + t * mapH;
    const lngVal = mapBounds.west + t * (mapBounds.east - mapBounds.west);
    const latVal = mapBounds.north - t * (mapBounds.north - mapBounds.south);

    ctx.strokeStyle = 'rgba(15, 23, 42, 0.2)';
    ctx.lineWidth = 1;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(gx, mapY);
    ctx.lineTo(gx, mapY + mapH);
    ctx.moveTo(mapX, gy);
    ctx.lineTo(mapX + mapW, gy);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`${lngVal.toFixed(3)}°`, gx, mapY - 8);
    ctx.textBaseline = 'top';
    ctx.fillText(`${lngVal.toFixed(3)}°`, gx, mapY + mapH + 10);

    ctx.save();
    ctx.translate(mapX - 12, gy);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`${latVal.toFixed(3)}°`, 0, 0);
    ctx.restore();
  }

  return {
    dataUrl: canvas.toDataURL('image/png'),
    basemapLabel: effectiveBase.label,
    layerLabel: renderedLayerLabel,
  };
}

/**
 * Exporta el reporte técnico PDF completo (2 páginas) de Análisis de Superficies,
 * integrando: mapa cartográfico de la zona delimitada, ficha técnica, tabla resumen
 * morfométrica, los 4 gráficos analíticos (histograma altitudinal, distribución de
 * pendientes, rosa de orientaciones y curva hipsométrica) y tablas detalladas.
 */
export async function exportSurfaceReportPdf(
  surface: SurfaceAnalysisResult,
  options: ExportSurfaceReportPdfOptions = {}
): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'letter' });
  const pageW = 215.9;
  const marginX = 14;
  const contentW = pageW - marginX * 2; // ~187.9 mm
  const emitDate = new Date().toLocaleDateString('es-MX', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  // Renderizar mapa de la zona delimitada y los 4 gráficos analíticos en alta resolución
  const [zoneMap, histCanvas, slopeCanvas, aspectCanvas, hypsoCanvas] = await Promise.all([
    renderSurfaceZoneMapCanvas(surface, options).catch(() => null),
    Promise.resolve(renderElevationHistogramCanvas(surface, 920, 640)),
    Promise.resolve(renderSlopeDistributionCanvas(surface, 920, 640)),
    Promise.resolve(renderAspectRoseCanvas(surface, 920, 640)),
    Promise.resolve(renderHypsometricCurveCanvas(surface, 920, 640)),
  ]);

  const demResolutionText =
    options.sourceType === 'local-geotiff' && options.localDem
      ? `${Number(options.localDem.metadata.approxResolutionMeters?.toFixed(2) ?? surface.cellSizeMeters.toFixed(1))} m (resolución nativa del MDE)`
      : '~30 m global (SRTM 1") / hasta ~10 m regional';

  const demModelSource =
    options.sourceType === 'local-geotiff' && options.localDem
      ? `${options.localDem.metadata.fileName || options.localDem.metadata.name} (${options.localDem.metadata.provider})`
      : `${surface.sourceName} (SRTM, GMTED, ETOPO1 / AWS Open Data)`;

  const bounds = options.surfaceSelection?.bounds ?? surface.rasterSnapshot?.bounds ?? null;

  // ============================================================================
  // PÁGINA 1: MAPA DE LA ZONA DELIMITADA Y RESUMEN MORFOMÉTRICO
  // ============================================================================
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageW, 25, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('Reporte Morfométrico de Análisis de Superficie', marginX, 11);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(203, 213, 225);
  doc.text(
    'Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)',
    marginX,
    18
  );
  doc.text(`Emitido: ${emitDate}`, pageW - marginX, 18, { align: 'right' });

  // Caja de metadatos de la zona delimitada
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(marginX, 28, contentW, 21, 1.5, 1.5, 'FD');

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(`Zona analizada: ${surface.geometryLabel}`, marginX + 3, 33.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  const boundsTxt = bounds
    ? `Extensión (WGS84): ${bounds.south.toFixed(4)}° a ${bounds.north.toFixed(4)}° N · ${bounds.west.toFixed(4)}° a ${bounds.east.toFixed(4)}° E`
    : `SRC: ${surface.crsLabel}`;
  doc.text(
    `Superficie geométrica: ${surface.areaKm2.toFixed(3)} km² (${surface.areaHa.toFixed(1)} ha)  |  Cobertura ráster: ${surface.rasterCoveredAreaKm2.toFixed(3)} km²  |  Datos válidos: ${surface.validDataAreaKm2.toFixed(3)} km² (${surface.validCoveragePercent.toFixed(1)}%)`,
    marginX + 3,
    39
  );
  doc.text(
    `Fuente del MDE: ${demModelSource}  |  Res. nativa: ${demResolutionText} · Efectiva: ${surface.cellSizeMeters.toFixed(1)} m`,
    marginX + 3,
    44
  );
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `${boundsTxt}  |  Ventanas 3×3 completas: ${surface.completeWindowPixels.toLocaleString('es-MX')} · Bordes parciales: ${surface.partialEdgePixels.toLocaleString('es-MX')} · NoData: ${surface.noDataPixels.toLocaleString('es-MX')}`,
    marginX + 3,
    48
  );

  // Mapa cartográfico de la zona delimitada
  let nextY = 53;
  if (zoneMap) {
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text('Mapa de ubicación cartográfica', marginX, nextY + 2);
    nextY += 5;

    const mapPdfH = 104;
    doc.addImage(zoneMap.dataUrl, 'PNG', marginX, nextY, contentW, mapPdfH);
    doc.setDrawColor(148, 163, 184);
    doc.rect(marginX, nextY, contentW, mapPdfH);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.4);
    doc.setTextColor(100, 116, 139);
    const layerNote = zoneMap.layerLabel ? ` · Capa temática: ${zoneMap.layerLabel}` : '';
    doc.text(
      `Figura 1. Delimitación cartográfica del área de estudio${layerNote}.`,
      marginX,
      nextY + mapPdfH + 4
    );
    nextY = nextY + mapPdfH + 8;
  }

  // Tabla resumen de estadísticas morfométricas
  const summaryRows: Array<[string, string, string, string, string]> = [];
  if (surface.elevationStats) {
    const e = surface.elevationStats;
    summaryRows.push([
      'Elevación (m s.n.m.)',
      e.min.toFixed(1),
      e.mean.toFixed(1),
      e.median.toFixed(1),
      `${e.max.toFixed(1)} (rango ${e.range.toFixed(0)} m · DE ±${e.stdDev.toFixed(1)})`,
    ]);
  }
  if (surface.slopeDegStats) {
    const s = surface.slopeDegStats;
    summaryRows.push([
      'Pendiente (°)',
      s.min.toFixed(1),
      `${s.mean.toFixed(1)}° (${surface.slopePctMean?.toFixed(1) ?? 'N/D'}%)`,
      s.median.toFixed(1),
      `${s.max.toFixed(1)}° (DE ±${s.stdDev.toFixed(1)}°)`,
    ]);
  }
  if (surface.triRileyStats) {
    const t = surface.triRileyStats;
    summaryRows.push([
      'Rugosidad TRI Riley (m)',
      t.min.toFixed(2),
      t.mean.toFixed(2),
      t.median.toFixed(2),
      `${t.max.toFixed(2)} (RMS media: ${surface.triRmsStats?.mean.toFixed(2) ?? 'N/D'} m)`,
    ]);
  }
  if (surface.tpiMean !== null) {
    summaryRows.push([
      `Posición TPI r=${surface.tpiRadiusCells} cel. (m)`,
      '—',
      `${surface.tpiMean >= 0 ? '+' : ''}${surface.tpiMean.toFixed(2)}`,
      '—',
      surface.tpiMean > 1
        ? 'Predominio de crestas / zonas elevadas'
        : surface.tpiMean < -1
          ? 'Predominio de valles / depresiones'
          : 'Balance relativo laderas / planicies',
    ]);
  }
  if (surface.hypsometricIntegral !== null) {
    summaryRows.push([
      'Integral Hipsométrica (HI)',
      '—',
      surface.hypsometricIntegral.toFixed(3),
      '—',
      surface.hypsometricIntegral > 0.6
        ? 'Etapa juvenil (relieve convexo)'
        : surface.hypsometricIntegral >= 0.35
          ? 'Etapa madura (equilibrio relativo)'
          : 'Etapa evolucionada (relieve cóncavo)',
    ]);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Resumen de Estadísticas Morfométricas', marginX, nextY);

  autoTable(doc, {
    startY: nextY + 2.5,
    head: [['Variable Morfométrica', 'Mínimo', 'Media', 'Mediana', 'Máximo / Interpretación']],
    body: summaryRows,
    styles: { fontSize: 8, cellPadding: 2.2 },
    headStyles: { fillColor: [15, 23, 42] },
    margin: { left: marginX, right: marginX },
  });

  // Síntesis geomorfológica breve al pie de la página 1
  const afterP1TableY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 225;
  const domSlope = surface.slopeDistribution.reduce(
    (best, cur) => (cur.percent > best.percent ? cur : best),
    surface.slopeDistribution[0] ?? { label: 'N/D', percent: 0, count: 0, from: 0, to: 0 }
  );
  const nonFlatAspects = surface.aspectDistribution.filter((a) => a.azimuthCenter !== null);
  const domAspect = nonFlatAspects.reduce(
    (best, cur) => (cur.percent > best.percent ? cur : best),
    nonFlatAspects[0] ?? { label: 'N/D', sector: 'N/D', percent: 0, count: 0, azimuthCenter: null }
  );

  if (afterP1TableY + 18 < 265) {
    doc.setFillColor(236, 253, 245);
    doc.setDrawColor(167, 243, 208);
    doc.roundedRect(marginX, afterP1TableY + 4, contentW, 14, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(6, 95, 70);
    doc.text('Síntesis geomorfológica del área delimitada:', marginX + 3, afterP1TableY + 9);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(30, 41, 59);
    doc.text(
      `Clase de pendiente predominante: ${domSlope.label} (${domSlope.percent.toFixed(1)}%)  ·  Orientación dominante: ${domAspect.label} (${domAspect.percent.toFixed(1)}%)  ·  Desnivel total: ${surface.elevationStats ? `${surface.elevationStats.range.toFixed(0)} m` : 'N/D'}.`,
      marginX + 3,
      afterP1TableY + 14.5,
      { maxWidth: contentW - 6 }
    );
  }

  // Pie de página 1
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    'Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)',
    marginX,
    272
  );
  doc.text('Página 1 de 2', pageW - marginX, 272, { align: 'right' });

  // ============================================================================
  // PÁGINA 2: GRÁFICOS ANALÍTICOS (2×2) Y TABLAS DE DISTRIBUCIÓN DETALLADAS
  // ============================================================================
  doc.addPage('letter', 'portrait');

  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageW, 17, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('Análisis Gráfico y Distribuciones Morfométricas', marginX, 10.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(203, 213, 225);
  doc.text(surface.geometryLabel, pageW - marginX, 10.5, { align: 'right' });

  // Rejilla 2×2 de gráficos en alta resolución
  const gapMm = 4;
  const chartW = (contentW - gapMm) / 2; // ~91.95 mm
  const chartH = 64; // relación 920:640 exacta
  const row1Y = 21;
  const row2Y = row1Y + chartH + gapMm;

  doc.addImage(histCanvas.toDataURL('image/png'), 'PNG', marginX, row1Y, chartW, chartH);
  doc.addImage(
    slopeCanvas.toDataURL('image/png'),
    'PNG',
    marginX + chartW + gapMm,
    row1Y,
    chartW,
    chartH
  );
  doc.addImage(aspectCanvas.toDataURL('image/png'), 'PNG', marginX, row2Y, chartW, chartH);
  doc.addImage(
    hypsoCanvas.toDataURL('image/png'),
    'PNG',
    marginX + chartW + gapMm,
    row2Y,
    chartW,
    chartH
  );

  // Tablas detalladas lado a lado debajo de las 4 gráficas
  const tablesStartY = row2Y + chartH + 7;

  autoTable(doc, {
    startY: tablesStartY,
    head: [['Clase de Pendiente', 'Píxeles', '%', 'Ha aprox.']],
    body: surface.slopeDistribution.map((s) => [
      s.label,
      s.count.toLocaleString('es-MX'),
      `${s.percent.toFixed(1)}%`,
      ((s.percent / 100) * surface.areaHa).toFixed(1),
    ]),
    styles: { fontSize: 7.5, cellPadding: 1.8 },
    headStyles: { fillColor: [5, 150, 105] },
    margin: { left: marginX, right: pageW - (marginX + chartW) },
  });
  const slopeEndY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 225;

  autoTable(doc, {
    startY: tablesStartY,
    head: [['Orientación de Ladera', 'Píxeles', '%', 'Ha aprox.']],
    body: surface.aspectDistribution.map((a) => [
      a.label,
      a.count.toLocaleString('es-MX'),
      `${a.percent.toFixed(1)}%`,
      ((a.percent / 100) * surface.areaHa).toFixed(1),
    ]),
    styles: { fontSize: 7.5, cellPadding: 1.6 },
    headStyles: { fillColor: [51, 65, 85] },
    margin: { left: marginX + chartW + gapMm, right: marginX },
  });
  const aspectEndY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 225;

  const noteY = Math.min(254, Math.max(slopeEndY, aspectEndY) + 6);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(100, 116, 139);
  doc.text(
    'Nota metodológica: Gradientes calculados mediante el operador de Horn (1981) usando distancias horizontales reales en metros (corregidas por latitud / proyección CRS), excluyendo valores NoData. Curva e Integral Hipsométrica conforme a Strahler (1952). La resolución nominal del MDE no equivale a exactitud vertical.',
    marginX,
    noteY,
    { maxWidth: contentW }
  );

  // Pie de página 2
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.text(
    'Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)',
    marginX,
    272
  );
  doc.text('Página 2 de 2', pageW - marginX, 272, { align: 'right' });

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
  doc.setFontSize(8);
  doc.setTextColor(203, 213, 225);
  doc.text('Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)', 14, 18);

  doc.addImage(chartDataUrl, 'PNG', 14, 32, 188, 83);

  autoTable(doc, {
    startY: 121,
    head: [['Tramo', 'Inicio (m)', 'Fin (m)', 'Long. Horiz. (m)', 'Long. 3D válida (m)', 'Sin datos (m)', 'ΔZ (m)', 'Pendiente']],
    body: profile.segments.map((seg) => [
      `#${seg.index}`,
      seg.fromDistanceM.toFixed(0),
      seg.toDistanceM.toFixed(0),
      seg.horizontalLengthM.toFixed(0),
      seg.surfaceLength3DM !== null ? seg.surfaceLength3DM.toFixed(0) : 'N/D',
      seg.missingElevationHorizontalM > 0.5 ? seg.missingElevationHorizontalM.toFixed(0) : '0',
      seg.deltaElevationM !== null ? `${seg.deltaElevationM >= 0 ? '+' : ''}${seg.deltaElevationM.toFixed(1)}` : 'N/D',
      seg.slopeDeg !== null
        ? `${seg.slopeDeg.toFixed(1)}° (${seg.slopePct?.toFixed(1) ?? '0'}%)`
        : 'Sin datos',
    ]),
    styles: { fontSize: 7.5, cellPadding: 2 },
    headStyles: { fillColor: [15, 23, 42] },
  });

  const endY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 220;
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Fuente: ${profile.sourceName} · CRS: ${profile.crsLabel} · Modalidad: ${profile.profileMode === 'fast' ? 'Rápido' : 'Detallado'} · Muestras: ${profile.totalSamplesCount} (${profile.validSamplesCount} válidas, ${profile.noDataSamplesCount} NoData) · Separación real: ~${profile.actualSpacingM.toFixed(1)} m · Tramos sin datos altimétricos: ${profile.missingElevationHorizontalM.toFixed(0)} m.`,
    14,
    Math.min(258, endY + 8),
    { maxWidth: 188 }
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(100, 116, 139);
  doc.text('Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)', 14, 272);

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
  /** Si es false, exporta la capa temática pura sobre lienzo limpio (sin mapa base) */
  includeBasemap?: boolean;
  /** Permite encuadrar el encuadre visible actual o la extensión completa del GeoTIFF local */
  extentMode?: 'viewport' | 'local-dem';
  /** Si es false, omite marcador puntual, polígonos de superficie y trazos de perfil */
  includeStudyOverlays?: boolean;
  /** Resolución física de impresión (300 DPI o 600 DPI reales con bloque pHYs) */
  dpi?: ExportPngDpi;
  /** Superponer capa opcional de etiquetas geográficas OpenFreeMap encima de la capa temática generada */
  showLabelsOverlay?: boolean;
  /** Configuración completa de etiquetas geográficas OpenFreeMap */
  labelsConfig?: GeographicLabelsConfig;
  /** Área de estudio (AOI) compartida activa */
  aoi?: StudyAreaAoi | null;
  aoiStyle?: AoiStyleConfig;
}

/**
 * Calcula un zoom Web Mercator entero (4..15) que encuadre una extensión geográfica
 * dentro de un lienzo de mapW × mapH píxeles con un pequeño margen cartográfico.
 */
function computeFitZoomForBounds(
  bounds: { north: number; south: number; west: number; east: number },
  mapW: number,
  mapH: number
): number {
  const usableW = mapW * 0.9;
  const usableH = mapH * 0.9;
  for (let z = 15; z >= 4; z--) {
    const nw = lngLatToTileFloat(bounds.west, Math.min(84.5, bounds.north), z);
    const se = lngLatToTileFloat(bounds.east, Math.max(-84.5, bounds.south), z);
    const spanX = Math.abs(se.tx - nw.tx) * TERRARIUM_TILE_SIZE;
    const spanY = Math.abs(se.ty - nw.ty) * TERRARIUM_TILE_SIZE;
    if (spanX <= usableW && spanY <= usableH) {
      return z;
    }
  }
  return 4;
}

/**
 * Exporta una lámina cartográfica PNG a 300 DPI (2950×2060 px, pHYs = 11,811 px/m)
 * o 600 DPI (5900×4120 px, pHYs = 23,622 px/m) integrando mapa base abierto opcional,
 * capa temática de relieve elegida, curvas de nivel, geometrías de estudio opcionales,
 * escala gráfica, rosa de los vientos, leyenda temática dinámica, fuente, resolución y CRS.
 */
export async function exportReliefMapToPng300Dpi(
  opts: ExportReliefMapPngOptions
): Promise<{ labelsWarning?: string }> {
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
    includeBasemap = true,
    extentMode = 'viewport',
    includeStudyOverlays = true,
    dpi = 300,
    showLabelsOverlay = false,
    labelsConfig,
    aoi,
    aoiStyle,
  } = opts;

  const effectiveLabelsConfig: GeographicLabelsConfig =
    labelsConfig ?? createDefaultGeographicLabelsConfig(showLabelsOverlay);

  const effectiveDpi: ExportPngDpi = dpi === 600 ? 600 : 300;
  const dpiScale = effectiveDpi / 300;

  if (layerConfig.activeLayer === 'none') {
    throw new Error('Selecciona una capa temática de relieve antes de exportar la imagen PNG.');
  }

  if (sourceType === 'local-geotiff' && !localDem) {
    throw new Error(
      'No hay un archivo GeoTIFF/COG local cargado. Importa un MDE o cambia la fuente a AWS Terrain Tiles.'
    );
  }

  const basemap = getBasemapDefinition(mapType);
  const layerDef = getTerrainLayerDefinition(layerConfig.activeLayer);

  // Dimensiones reales apropiadas para impresión 300 DPI (~25.0 × 17.4 cm -> 2950 × 2060 px)
  const sheetW = 2950;
  const sheetH = 2060;
  const headerH = 148;
  const footerH = showScaleAndMetadata ? 176 : 92;
  const padX = 118;
  const mapX = padX;
  const mapY = headerH + 62;
  const mapW = sheetW - padX * 2;
  const mapH = sheetH - mapY - footerH - 54;

  // Determinar centro y zoom según el encuadre elegido (visible o extensión completa del GeoTIFF local)
  const useLocalDemExtent =
    extentMode === 'local-dem' && sourceType === 'local-geotiff' && Boolean(localDem);

  const exportCenter: Coordinates = useLocalDemExtent && localDem
    ? {
        lat: (localDem.metadata.bounds.north + localDem.metadata.bounds.south) / 2,
        lng: (localDem.metadata.bounds.east + localDem.metadata.bounds.west) / 2,
      }
    : viewport.center;

  const zoom =
    useLocalDemExtent && localDem
      ? computeFitZoomForBounds(localDem.metadata.bounds, mapW, mapH)
      : Math.max(4, Math.min(15, Math.round(viewport.zoom) + 1));

  const demMeta =
    sourceType === 'local-geotiff' && localDem
      ? localDem.metadata
      : getAwsTerrariumMetadata(exportCenter.lat, zoom);

  // Fuente y resolución nominal del MDE (sin mostrar equivalencia en metros por píxel)
  const formatDemMeters = (val: number | null | undefined): string => {
    if (val === null || val === undefined || !Number.isFinite(val) || val <= 0) {
      return 'N/D';
    }
    const rounded = Math.round(val);
    return Math.abs(val - rounded) < 0.05
      ? `${rounded} m`
      : `${Number(val.toFixed(2))} m`;
  };

  const demModelSource =
    sourceType === 'local-geotiff' && localDem
      ? `${localDem.metadata.fileName || localDem.metadata.name} (${localDem.metadata.provider})`
      : 'AWS Terrain Tiles — SRTM, GMTED, ETOPO1 (AWS Open Data)';

  const demModelResolution =
    sourceType === 'local-geotiff' && localDem
      ? `${formatDemMeters(localDem.metadata.approxResolutionMeters)} (resolución nativa del MDE)`
      : '~30 m global (SRTM 1") / hasta ~10 m regional';

  const demModelResolutionShort =
    sourceType === 'local-geotiff' && localDem
      ? `${formatDemMeters(localDem.metadata.approxResolutionMeters)} (nativo)`
      : '~30 m global (SRTM 1")';

  const effectiveBase =
    basemap.kind === 'raster' && basemap.buildTileUrl
      ? basemap
      : getBasemapDefinition('osm');

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(sheetW * dpiScale);
  canvas.height = Math.round(sheetH * dpiScale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No se pudo inicializar el lienzo de exportación.');

  ctx.scale(dpiScale, dpiScale);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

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
  ctx.font = '23px system-ui, -apple-system, sans-serif';
  const baseLabelText = includeBasemap
    ? 'Con referencia cartográfica'
    : 'Capa temática pura (sin mapa base)';
  ctx.fillText(
    `Modelo MDE: ${demModelSource}  ·  Resolución MDE: ${demModelResolutionShort}  ·  ${baseLabelText}`,
    padX,
    112
  );

  // Proyección Web Mercator exacta del encuadre del mapa
  const centerTile = lngLatToTileFloat(exportCenter.lng, exportCenter.lat, zoom);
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

  ctx.fillStyle = includeBasemap ? '#f1f5f9' : '#ffffff';
  ctx.fillRect(mapX, mapY, mapW, mapH);

  // 1. Dibujar mapa base ráster si el usuario eligió incluir mapa base
  if (includeBasemap) {
    // A 600 DPI intentar 1 nivel de zoom extra para teselas de mapa base más nítidas sin exceder 96 teselas
    const desiredBaseZoom = Math.min(
      effectiveBase.maxNativeZoom,
      zoom + (effectiveDpi === 600 ? 1 : 0)
    );

    const buildTileGridForZoom = (z: number) => {
      const scaleFactor = Math.pow(2, z - zoom);
      const bMinPxX = minPxX * scaleFactor;
      const bMaxPxX = maxPxX * scaleFactor;
      const bMinPxY = minPxY * scaleFactor;
      const bMaxPxY = maxPxY * scaleFactor;
      const tX0 = Math.floor(bMinPxX / TERRARIUM_TILE_SIZE);
      const tX1 = Math.floor(bMaxPxX / TERRARIUM_TILE_SIZE);
      const tY0 = Math.floor(bMinPxY / TERRARIUM_TILE_SIZE);
      const tY1 = Math.floor(bMaxPxY / TERRARIUM_TILE_SIZE);
      const count = (tX1 - tX0 + 1) * (tY1 - tY0 + 1);
      return { z, scaleFactor, tX0, tX1, tY0, tY1, count };
    };

    let baseGrid = buildTileGridForZoom(desiredBaseZoom);
    if (baseGrid.count > 96 && baseGrid.z > zoom) {
      baseGrid = buildTileGridForZoom(zoom);
    }

    const baseZoom = baseGrid.z;
    const tileLogicalSize = TERRARIUM_TILE_SIZE / baseGrid.scaleFactor;

    const tileTasks: Array<{ tx: number; ty: number }> = [];
    for (let ty = baseGrid.tY0; ty <= baseGrid.tY1; ty++) {
      for (let tx = baseGrid.tX0; tx <= baseGrid.tX1; tx++) {
        tileTasks.push({ tx, ty });
      }
    }

    let loadedBaseTiles = 0;
    const nTiles = Math.pow(2, baseZoom);
    for (let i = 0; i < tileTasks.length; i += 8) {
      const batch = tileTasks.slice(i, i + 8);
      await Promise.all(
        batch.map(async ({ tx, ty }) => {
          if (ty < 0 || ty >= nTiles || !effectiveBase.buildTileUrl) return;
          const wrappedX = ((tx % nTiles) + nTiles) % nTiles;
          const img = await loadTileImg(effectiveBase.buildTileUrl(baseZoom, wrappedX, ty));
          if (img) {
            loadedBaseTiles += 1;
            const dx = mapX + tx * tileLogicalSize - minPxX;
            const dy = mapY + ty * tileLogicalSize - minPxY;
            ctx.drawImage(img, dx, dy, tileLogicalSize + 0.5, tileLogicalSize + 0.5);
          }
        })
      );
    }

    if (loadedBaseTiles === 0 && basemap.kind === 'raster') {
      throw new MapExportError(
        'El proveedor del mapa base no permitió descargar las teselas por CORS. Seleccione OSM, Topográfico o desactive el mapa base para exportar.',
        'CORS_OR_NETWORK_FAILED',
        mapType,
        ['osm', 'topo']
      );
    }

    // Capa de toponimia para mapa Híbrido (EOX overlay) si está disponible
    if (effectiveBase.buildOverlayTileUrl) {
      const overlayZoom = Math.min(baseZoom, effectiveBase.overlayMaxNativeZoom ?? baseZoom);
      if (overlayZoom === baseZoom) {
        const overlayOpacity = effectiveBase.overlayOpacity ?? 0.85;
        for (let i = 0; i < tileTasks.length; i += 8) {
          const batch = tileTasks.slice(i, i + 8);
          await Promise.all(
            batch.map(async ({ tx, ty }) => {
              if (ty < 0 || ty >= nTiles || !effectiveBase.buildOverlayTileUrl) return;
              const wrappedX = ((tx % nTiles) + nTiles) % nTiles;
              const img = await loadTileImg(
                effectiveBase.buildOverlayTileUrl(baseZoom, wrappedX, ty)
              );
              if (img) {
                const dx = mapX + tx * tileLogicalSize - minPxX;
                const dy = mapY + ty * tileLogicalSize - minPxY;
                ctx.save();
                ctx.globalAlpha = overlayOpacity;
                ctx.drawImage(img, dx, dy, tileLogicalSize + 0.5, tileLogicalSize + 0.5);
                ctx.restore();
              }
            })
          );
        }
      }
    }
  }

  // 2. Superponer capa temática de relieve renderizada con alta resolución y rigor métrico
  const effectiveThematicOpacity = includeBasemap ? layerConfig.opacity : 1;
  const thematicPixelBudget = effectiveDpi === 600 ? 2_200_000 : 900_000;

  if (layerConfig.activeLayer !== 'contours') {
    const thematic = await renderThematicOverlayCanvas(
      exportBounds,
      layerConfig,
      sourceType,
      localDem,
      thematicPixelBudget
    );
    if (!thematic) {
      throw new Error(
        'No se encontraron datos de elevación válidos en el encuadre seleccionado para generar la capa temática.'
      );
    }
    const [tlX, tlY] = geoToMapXY(thematic.bounds.north, thematic.bounds.west);
    const [brX, brY] = geoToMapXY(thematic.bounds.south, thematic.bounds.east);
    ctx.save();
    ctx.globalAlpha = effectiveThematicOpacity;
    ctx.drawImage(thematic.canvas, tlX, tlY, brX - tlX, brY - tlY);
    ctx.restore();
  }

  // 3. Curvas de nivel vectoriales (maestras, secundarias y etiquetas) si la capa elegida es curvas de nivel
  if (layerConfig.activeLayer === 'contours') {
    const contours = await extractContoursForBounds(
      exportBounds,
      layerConfig.contourIntervalM,
      layerConfig.majorContourMultiple,
      sourceType,
      localDem
    );
    if (contours.length === 0) {
      throw new Error(
        'No se encontraron curvas de nivel válidas dentro del encuadre seleccionado para la equidistancia configurada.'
      );
    }
    for (const c of contours) {
      ctx.beginPath();
      c.points.forEach(([lat, lng], idx) => {
        const [px, py] = geoToMapXY(lat, lng);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.strokeStyle = c.isMajor ? '#5c3418' : '#8b5e34';
      ctx.lineWidth = c.isMajor ? 3 : 1.5;
      ctx.globalAlpha = Math.max(0.45, effectiveThematicOpacity);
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

  // 3b. Capa vectorial transparente de etiquetas OpenFreeMap encima de la capa temática generada
  let labelsWarning: string | undefined;
  let labelsRendered = false;
  if (effectiveLabelsConfig.enabled) {
    const labelsRes = await renderOpenFreeMapLabelsCanvas({
      bounds: exportBounds,
      targetWidth: mapW,
      targetHeight: mapH,
      config: effectiveLabelsConfig,
    });
    if (labelsRes.canvas) {
      ctx.save();
      ctx.drawImage(labelsRes.canvas, mapX, mapY, mapW, mapH);
      ctx.restore();
      labelsRendered = true;
    } else if (labelsRes.warning) {
      labelsWarning = labelsRes.warning;
    }
  }

  // 4. Geometrías de estudio opcionales (polígono de superficie, trayectoria de perfil y punto seleccionado)
  if (includeStudyOverlays) {
    if (surfaceSelection) {
      const polys =
        surfaceSelection.polygons && surfaceSelection.polygons.length > 0
          ? surfaceSelection.polygons
          : surfaceSelection.rings.map((outer) => ({ outer, holes: [] }));
      for (const poly of polys) {
        ctx.beginPath();
        poly.outer.forEach(([lng, lat], idx) => {
          const [px, py] = geoToMapXY(lat, lng);
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.closePath();
        for (const hole of poly.holes) {
          hole.forEach(([lng, lat], idx) => {
            const [px, py] = geoToMapXY(lat, lng);
            if (idx === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          });
          ctx.closePath();
        }
        ctx.fillStyle = 'rgba(16, 185, 129, 0.16)';
        ctx.fill('evenodd');
        ctx.strokeStyle = '#047857';
        ctx.lineWidth = 4;
        ctx.stroke();
      }
    }

    if (aoi && aoi.polygons.length > 0) {
      drawAoiBoundaryOnCanvas(
        ctx,
        aoi,
        aoiStyle,
        (lat, lng) => {
          const [x, y] = geoToMapXY(lat, lng);
          return { x, y };
        },
        4.5
      );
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

    // Marcador de punto de análisis si cae dentro del encuadre
    const [ptX, ptY] = geoToMapXY(selectedPoint.lat, selectedPoint.lng);
    if (ptX >= mapX && ptX <= mapX + mapW && ptY >= mapY && ptY <= mapY + mapH) {
      ctx.beginPath();
      ctx.arc(ptX, ptY, 13, 0, Math.PI * 2);
      ctx.fillStyle = '#059669';
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    }
  }

  // 5. Rosa de los vientos
  if (showCompassRose) {
    drawCompassRose(ctx, mapX + mapW - 86, mapY + 96, 44);
  }

  // 6. Leyenda temática dinámica integrada dentro del mapa
  if (layerDef) {
    const isCustomIntervals =
      layerConfig.classificationMode === 'custom_intervals' &&
      layerConfig.customBreaks.length >= 2 &&
      layerConfig.activeLayer !== 'contours' &&
      layerConfig.activeLayer !== 'hillshade' &&
      layerConfig.activeLayer !== 'multidirectional_hillshade';

    const legW = 500;
    const legH = 158;
    const legX = mapX + mapW - legW - 28;
    const legY = mapY + mapH - legH - 28;

    ctx.fillStyle = 'rgba(255,255,255,0.95)';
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
      const majorStep = layerConfig.contourIntervalM * layerConfig.majorContourMultiple;
      // Muestra visual de curva maestra y secundaria
      ctx.strokeStyle = '#5c3418';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(legX + 18, legY + 66);
      ctx.lineTo(legX + 74, legY + 66);
      ctx.stroke();

      ctx.strokeStyle = '#8b5e34';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(legX + 18, legY + 96);
      ctx.lineTo(legX + 74, legY + 96);
      ctx.stroke();

      ctx.fillStyle = '#334155';
      ctx.font = '18px system-ui, sans-serif';
      ctx.fillText(`Curva maestra (cada ${majorStep} m)`, legX + 88, legY + 72);
      ctx.fillText(
        `Curva secundaria (equidistancia ${layerConfig.contourIntervalM} m)`,
        legX + 88,
        legY + 102
      );
    } else {
      const palette = TERRAIN_PALETTES[layerConfig.paletteId] ?? TERRAIN_PALETTES.imhof;
      const barX = legX + 18;
      const barY = legY + 52;
      const barW = legW - 36;
      const barH = 26;

      if (isCustomIntervals) {
        const classes = layerConfig.customBreaks.length - 1;
        const segW = barW / classes;
        for (let c = 0; c < classes; c++) {
          const t = classes === 1 ? 0.5 : c / (classes - 1);
          const stopIdx = Math.min(
            palette.stops.length - 1,
            Math.max(0, Math.round(t * (palette.stops.length - 1)))
          );
          const st = palette.stops[stopIdx];
          ctx.fillStyle = `rgb(${st.r},${st.g},${st.b})`;
          ctx.fillRect(barX + c * segW, barY, segW + 0.5, barH);
        }
      } else {
        const grad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
        palette.stops.forEach((s) => {
          grad.addColorStop(s.t, `rgb(${s.r},${s.g},${s.b})`);
        });
        ctx.fillStyle = grad;
        ctx.fillRect(barX, barY, barW, barH);
      }

      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(barX, barY, barW, barH);

      ctx.fillStyle = '#334155';
      ctx.font = 'bold 17px ui-monospace, monospace';

      if (layerConfig.activeLayer === 'aspect') {
        const labels = ['N 0°', 'E 90°', 'S 180°', 'O 270°', 'N 360°'];
        labels.forEach((lbl, idx) => {
          const x = barX + (idx / (labels.length - 1)) * barW;
          ctx.textAlign =
            idx === 0 ? 'left' : idx === labels.length - 1 ? 'right' : 'center';
          ctx.fillText(lbl, x, barY + 50);
        });
      } else if (
        layerConfig.activeLayer === 'hillshade' ||
        layerConfig.activeLayer === 'multidirectional_hillshade'
      ) {
        ctx.textAlign = 'left';
        ctx.fillText('Sombra', barX, barY + 50);
        ctx.textAlign = 'center';
        ctx.font = '15px system-ui, sans-serif';
        ctx.fillText(
          layerConfig.activeLayer === 'hillshade'
            ? `Azimut ${layerConfig.hillshadeAzimuth}° · Elev. ${layerConfig.hillshadeAltitude}°`
            : 'Iluminación 4 azimuts (225°–360°)',
          barX + barW / 2,
          barY + 50
        );
        ctx.textAlign = 'right';
        ctx.font = 'bold 17px ui-monospace, monospace';
        ctx.fillText('Iluminado', barX + barW, barY + 50);
      } else if (isCustomIntervals) {
        const breaks = layerConfig.customBreaks;
        const maxTicks = Math.min(breaks.length, 6);
        for (let i = 0; i < maxTicks; i++) {
          const bIdx = Math.round((i / (maxTicks - 1)) * (breaks.length - 1));
          const x = barX + (bIdx / (breaks.length - 1)) * barW;
          ctx.textAlign =
            i === 0 ? 'left' : i === maxTicks - 1 ? 'right' : 'center';
          ctx.fillText(`${breaks[bIdx]}`, x, barY + 50);
        }
      } else {
        const minV = layerConfig.domainMin ?? layerDef.defaultDomain[0];
        const maxV = layerConfig.domainMax ?? layerDef.defaultDomain[1];
        const midV = (minV + maxV) / 2;

        ctx.textAlign = 'left';
        ctx.fillText(`${minV}`, barX, barY + 50);
        ctx.textAlign = 'center';
        ctx.fillText(`${Number(midV.toFixed(1))}`, barX + barW / 2, barY + 50);
        ctx.textAlign = 'right';
        ctx.fillText(`${maxV}`, barX + barW, barY + 50);
      }
    }

    ctx.textAlign = 'left';
    ctx.fillStyle = '#64748b';
    ctx.font = '15px system-ui, sans-serif';
    ctx.fillText(
      `Opacidad: ${Math.round(effectiveThematicOpacity * 100)}% · Res. MDE: ${demModelResolutionShort}`,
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
      exportCenter.lat,
      exportBounds.west,
      exportCenter.lat,
      exportBounds.east
    );
    const targetScaleM = widthM * 0.18;
    const niceSteps = [50, 100, 250, 500, 1000, 2000, 5000, 10000, 25000, 50000, 100000];
    const barM = niceSteps.reduce((prev, curr) =>
      Math.abs(curr - targetScaleM) < Math.abs(prev - targetScaleM) ? curr : prev
    );
    const barPx = Math.max(120, Math.min(480, (barM / Math.max(1, widthM)) * mapW));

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
    ctx.font = '600 19px system-ui, sans-serif';
    ctx.fillStyle = '#0f172a';
    ctx.fillText(
      `Fuente del MDE: ${demModelSource}  ·  Resolución del MDE: ${demModelResolution}`,
      mapX + barPx + 42,
      footY + 24
    );
    ctx.font = '17px system-ui, sans-serif';
    ctx.fillStyle = '#64748b';
    const baseFooterPart = includeBasemap
      ? `  ·  ${effectiveBase.attributionText}`
      : '';
    const labelsFooterPart = labelsRendered
      ? `  ·  ${OPENFREEMAP_LABELS_OVERLAY.attributionText}`
      : '';
    ctx.fillText(
      `SRC: ${demMeta.crsCode} (${demMeta.crsName})${baseFooterPart}${labelsFooterPart}  ·  Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)`,
      mapX + barPx + 42,
      footY + 54
    );
  }

  // Codificar PNG e inyectar bloque pHYs real de 300 o 600 DPI (11,811 o 23,622 px/m)
  const rawBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('No fue posible codificar la imagen PNG.'));
        return;
      }
      resolve(blob);
    }, 'image/png');
  });

  const rawBytes = new Uint8Array(await rawBlob.arrayBuffer());
  const pngWithDpi = injectPngDpi(rawBytes, effectiveDpi);
  const finalBlob = new Blob([pngWithDpi], { type: 'image/png' });
  triggerBlobDownload(
    finalBlob,
    `mapa_relieve_${layerConfig.activeLayer}_${effectiveDpi}dpi_${formatDateTag()}.png`
  );
  return { labelsWarning };
}
