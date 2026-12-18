import type { Coordinates, OpenBasemapId } from '../../types';
import type { GeoBounds } from '../../types/terrain';
import type {
  WorldClimBatchResult,
  WorldClimBioCode,
  WorldClimMapOverlayConfig,
  WorldClimPointResult,
  WorldClimRenderedLayer,
  WorldClimSessionPoint,
  WorldClimSourceMode,
  WorldClimZonalPolygon,
  WorldClimZonalStatsResult,
} from '../../types/worldclim';
import {
  WORLDCLIM_BIO_CODES,
  WORLDCLIM_OFFICIAL_URLS,
  WORLDCLIM_PRECIP_VARIABLES,
  WORLDCLIM_TEMP_VARIABLES,
  WORLDCLIM_VARIABLE_MAP,
  WORLDCLIM_VARIABLES,
  formatWorldClimValue,
} from '../../data/worldclimVariables';
import { getBasemapDefinition } from '../../config/basemaps';
import { injectPngDpi, type MapViewportSnapshot } from '../exportMapPng';
import { getFullDMS, toUTM } from '../geo';
import { encodeSingleBandGeoTiffFloat32 } from './geotiffWriter';
import {
  extractWorldClimBandGridForBounds,
  type CustomWorldClimGeoTiffSource,
} from './worldclimService';
import { isPointInMultiPolygonLngLat } from './worldclimZonal';
import { buildBatchResultCsv, type BatchCsvTargetFormat } from './worldclimBatch';
import { getWorldClimRampStops } from './worldclimPalettes';

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function slugify(text: string): string {
  return (
    text
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 42) || 'sitio'
  );
}

function escapeCsv(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

// ============================================================================
// 1. Exportación CSV de las 19 variables del punto
// ============================================================================

export function buildWorldClimPointCsv(
  result: WorldClimPointResult,
  localityName: string
): string {
  const utm = toUTM(result.coordinates.lat, result.coordinates.lng);
  const lines: string[] = [
    `# GeoATLAS - Caracterizacion bioclimatica WorldClim 2.1 (1970-2000)`,
    `# Localidad,${escapeCsv(localityName)}`,
    `# Coordenadas_WGS84,"${result.coordinates.lat.toFixed(6)}, ${result.coordinates.lng.toFixed(6)}"`,
    `# UTM,"Zona ${utm.zone}${utm.hemisphere} E=${utm.easting} N=${utm.northing}"`,
    `# Fuente,${escapeCsv(result.sourceLabel)}`,
    `# URL_Oficial,${WORLDCLIM_OFFICIAL_URLS.mexicoGeoTiff}`,
    `# CRS,${result.crs}`,
    `# Resolucion_Original,"${result.resolutionArcSec} arcsec (${result.resolutionDeg.toFixed(8)} deg, ~1 km)"`,
    `# Bloque_2x2,${result.tileId ?? 'N/A'}`,
    `# Pixel_Fila_Columna,"row=${result.pixelRow ?? 'N/A'} col=${result.pixelCol ?? 'N/A'}"`,
    `# Estado_Consulta,${result.status}`,
    `# Fecha_Consulta,${escapeCsv(result.queriedAt)}`,
    `# Nota_Metodologica,"Extraccion exacta del pixel nativo sin remuestreo ni interpolacion. Escala=1, NoData=NaN."`,
    '',
    'codigo,banda,grupo,nombre_es,nombre_en,valor,unidad,estado_dato,descripcion',
  ];

  for (const def of WORLDCLIM_VARIABLES) {
    const r = result.readings[def.code];
    lines.push(
      [
        def.code,
        def.bandNumber,
        def.group === 'temperature' ? 'Temperatura' : 'Precipitacion',
        def.nameEs,
        def.nameEn,
        r.value === null ? 'NA' : Number(r.value.toFixed(6)),
        def.unit,
        r.state,
        def.descriptionEs,
      ]
        .map(escapeCsv)
        .join(',')
    );
  }

  return lines.join('\n');
}

export function exportWorldClimPointCsv(
  result: WorldClimPointResult,
  localityName: string
): void {
  const csv = buildWorldClimPointCsv(result, localityName);
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, `GEOINTEGRAL_WorldClim21_${slugify(localityName)}.csv`);
}

// ============================================================================
// 2. Exportación GeoJSON de puntos consultados (individual o historial de sesión)
// ============================================================================

export function buildWorldClimPointsGeoJson(
  sessionPoints: WorldClimSessionPoint[],
  currentResult: WorldClimPointResult | null,
  currentLocalityName: string
): GeoJSON.FeatureCollection {
  const items: WorldClimSessionPoint[] =
    sessionPoints.length > 0
      ? sessionPoints
      : currentResult
        ? [
            {
              id: 'PT_0001',
              label: currentLocalityName || 'Punto consultado',
              coordinates: currentResult.coordinates,
              result: currentResult,
            },
          ]
        : [];

  const features: GeoJSON.Feature[] = items.map((pt) => {
    const props: Record<string, unknown> = {
      id: pt.id,
      nombre: pt.label,
      lat_wgs84: Number(pt.coordinates.lat.toFixed(6)),
      lon_wgs84: Number(pt.coordinates.lng.toFixed(6)),
      dataset: 'WorldClim 2.1 (1970-2000, 30s)',
      source_url: WORLDCLIM_OFFICIAL_URLS.mexicoGeoTiff,
      crs: pt.result.crs,
      resolution_arcsec: pt.result.resolutionArcSec,
      tile_id: pt.result.tileId,
      pixel_col: pt.result.pixelCol,
      pixel_row: pt.result.pixelRow,
      status: pt.result.status,
      queried_at: pt.result.queriedAt,
    };

    for (const code of WORLDCLIM_BIO_CODES) {
      const val = pt.result.readings[code]?.value;
      props[code] = val === null || val === undefined ? null : Number(val.toFixed(6));
    }

    return {
      type: 'Feature',
      id: pt.id,
      geometry: {
        type: 'Point',
        coordinates: [pt.coordinates.lng, pt.coordinates.lat],
      },
      properties: props,
    };
  });

  return {
    type: 'FeatureCollection',
    features,
  };
}

export function exportWorldClimPointsGeoJson(
  sessionPoints: WorldClimSessionPoint[],
  currentResult: WorldClimPointResult | null,
  currentLocalityName: string
): void {
  const fc = buildWorldClimPointsGeoJson(sessionPoints, currentResult, currentLocalityName);
  const blob = new Blob([JSON.stringify(fc, null, 2)], {
    type: 'application/geo+json;charset=utf-8;',
  });
  triggerDownload(blob, `GEOINTEGRAL_WorldClim21_Puntos_${slugify(currentLocalityName)}.geojson`);
}

// ============================================================================
// 3. Exportación CSV de Estadísticas Zonales y de Extracción Masiva
// ============================================================================

export function exportWorldClimZonalCsv(zonal: WorldClimZonalStatsResult): void {
  const lines: string[] = [
    `# GeoATLAS - Estadisticas Zonales WorldClim 2.1 (1970-2000, 30 arcsec)`,
    `# Poligono,${escapeCsv(zonal.polygon.name)}`,
    `# Origen_Poligono,${escapeCsv(zonal.polygon.sourceDetail)}`,
    `# Pixeles_Totales_Poligono,${zonal.totalPixelsInPolygon}`,
    `# Pixeles_Validos_BIO1,${zonal.validPixelsBio1}`,
    `# Cobertura_Pct,${zonal.coveragePct}`,
    `# Superficie_Valida_km2,${zonal.validAreaKm2}`,
    `# Bloques_Consultados,${escapeCsv(zonal.tileIds.join(';'))}`,
    `# Ponderacion,"Superficie esferica real por pixel (km2, integracion cos(lat) en EPSG:4326)"`,
    '',
    'codigo,nombre_es,unidad,media_ponderada,media_simple,minimo,maximo,mediana,desv_est_ponderada,desv_est_simple,pixeles_validos,pixeles_nodata,cobertura_pct',
  ];

  for (const def of WORLDCLIM_VARIABLES) {
    const s = zonal.stats[def.code];
    lines.push(
      [
        def.code,
        def.nameEs,
        def.unit,
        s.weightedMean !== null ? s.weightedMean.toFixed(4) : 'NA',
        s.unweightedMean !== null ? s.unweightedMean.toFixed(4) : 'NA',
        s.min !== null ? s.min.toFixed(4) : 'NA',
        s.max !== null ? s.max.toFixed(4) : 'NA',
        s.median !== null ? s.median.toFixed(4) : 'NA',
        s.weightedStdDev !== null ? s.weightedStdDev.toFixed(4) : 'NA',
        s.unweightedStdDev !== null ? s.unweightedStdDev.toFixed(4) : 'NA',
        s.validPixels,
        s.noDataPixels,
        s.coveragePct,
      ]
        .map(escapeCsv)
        .join(',')
    );
  }

  const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, `GEOINTEGRAL_WorldClim21_Zonal_${slugify(zonal.polygon.name)}.csv`);
}

export function exportWorldClimBatchCsv(
  batch: WorldClimBatchResult,
  targetFormat: BatchCsvTargetFormat
): void {
  const csv = buildBatchResultCsv(batch, targetFormat);
  // Sin BOM para MaxEnt / R si se elige formato SWD; UTF-8 limpio estándar
  const content = targetFormat === 'maxent_swd' ? csv : csv;
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const suffix = targetFormat === 'maxent_swd' ? 'MaxEnt_SWD' : 'QGIS_R';
  triggerDownload(
    blob,
    `GEOINTEGRAL_WorldClim21_Lote_${suffix}_${slugify(batch.fileName.replace(/\.[^.]+$/, ''))}.csv`
  );
}

export function exportWorldClimBatchGeoJson(batch: WorldClimBatchResult): void {
  const fc: GeoJSON.FeatureCollection = {
    type: 'FeatureCollection',
    features: batch.rows.map((r) => ({
      type: 'Feature',
      id: r.id,
      geometry: {
        type: 'Point',
        coordinates: [r.lng, r.lat],
      },
      properties: {
        ...r.originalAttributes,
        wc21_id: r.id,
        wc21_status: r.status,
        wc21_tile_id: r.tileId,
        wc21_pixel_col: r.pixelCol,
        wc21_pixel_row: r.pixelRow,
        ...r.values,
      },
    })),
  };
  const blob = new Blob([JSON.stringify(fc, null, 2)], {
    type: 'application/geo+json;charset=utf-8;',
  });
  triggerDownload(
    blob,
    `GEOINTEGRAL_WorldClim21_Lote_${slugify(batch.fileName.replace(/\.[^.]+$/, ''))}.geojson`
  );
}

// ============================================================================
// 4. Exportación de capa ráster individual recortada en GeoTIFF (.tif)
// ============================================================================

export async function exportWorldClimClippedGeoTiff(params: {
  code: WorldClimBioCode;
  clipBounds: GeoBounds;
  clipPolygon?: WorldClimZonalPolygon | null;
  clipLabel: string;
  sourceMode: WorldClimSourceMode;
  customSource?: CustomWorldClimGeoTiffSource | null;
}): Promise<{ width: number; height: number; validPixels: number; fileSizeBytes: number }> {
  const { code, clipBounds, clipPolygon, clipLabel, sourceMode, customSource } = params;
  const def = WORLDCLIM_VARIABLE_MAP[code];

  const grid = await extractWorldClimBandGridForBounds({
    code,
    requestBounds: clipBounds,
    sourceMode,
    customSource,
    maxStride: false, // Siempre resolución original 1:1 de 30 segundos de arco
  });

  if (!grid) {
    throw new Error(
      'El área seleccionada se encuentra fuera de la cobertura del archivo WorldClim 2.1 México.'
    );
  }

  // Si hay polígono zonal, enmascarar con NaN los píxeles cuyo centro cae fuera del polígono
  const data = new Float32Array(grid.data);
  let validPixels = 0;
  let minVal = Infinity;
  let maxVal = -Infinity;

  if (clipPolygon) {
    for (let r = 0; r < grid.height; r++) {
      const latCenter = grid.bounds.north - (r + 0.5) * grid.resolutionDeg;
      const rowOff = r * grid.width;
      for (let c = 0; c < grid.width; c++) {
        const lngCenter = grid.bounds.west + (c + 0.5) * grid.resolutionDeg;
        const idx = rowOff + c;
        if (!isPointInMultiPolygonLngLat(lngCenter, latCenter, clipPolygon.polygonsLngLat)) {
          data[idx] = NaN;
        } else {
          const v = data[idx];
          if (Number.isFinite(v)) {
            validPixels++;
            if (v < minVal) minVal = v;
            if (v > maxVal) maxVal = v;
          }
        }
      }
    }
  } else {
    validPixels = grid.validPixels;
    minVal = grid.minValue;
    maxVal = grid.maxValue;
  }

  const buffer = encodeSingleBandGeoTiffFloat32({
    width: grid.width,
    height: grid.height,
    data,
    bounds: grid.bounds,
    pixelScaleX: grid.resolutionDeg,
    pixelScaleY: grid.resolutionDeg,
    description: `${def.gdalBandName} (${def.code} - ${def.nameEs}, ${def.unit})`,
    minValue: validPixels > 0 ? minVal : undefined,
    maxValue: validPixels > 0 ? maxVal : undefined,
  });

  const blob = new Blob([buffer], { type: 'image/tiff' });
  triggerDownload(
    blob,
    `GEOINTEGRAL_WorldClim21_${def.code}_30s_${slugify(clipLabel)}.tif`
  );

  return {
    width: grid.width,
    height: grid.height,
    validPixels,
    fileSizeBytes: buffer.byteLength,
  };
}

// ============================================================================
// 5. Renderizado de Mapa Temático de Alta Resolución (PNG 300 DPI y PDF)
// ============================================================================

function lngToWorldX(lng: number, zoom: number): number {
  return ((lng + 180) / 360) * 256 * Math.pow(2, zoom);
}

function latToWorldY(lat: number, zoom: number): number {
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const sin = Math.sin((clamped * Math.PI) / 180);
  const y = 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI);
  return y * 256 * Math.pow(2, zoom);
}

function loadCorsImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), 7000);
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

function formatTileUrl(template: string, z: number, x: number, y: number): string {
  const subs = ['a', 'b', 'c'];
  const s = subs[Math.abs(x + y) % subs.length];
  return template
    .replace('{s}', s)
    .replace('{z}', String(z))
    .replace('{x}', String(x))
    .replace('{y}', String(y));
}

export interface RenderWorldClimMapParams {
  coordinates: Coordinates;
  localityName: string;
  viewport: MapViewportSnapshot;
  activeBasemap: OpenBasemapId;
  overlayConfig: WorldClimMapOverlayConfig;
  renderedLayer: WorldClimRenderedLayer | null;
  pointResult: WorldClimPointResult | null;
  zonalPolygon?: WorldClimZonalPolygon | null;
  width?: number;
  height?: number;
}

export async function renderWorldClimThematicMapCanvas(
  params: RenderWorldClimMapParams
): Promise<{ canvas: HTMLCanvasElement; dataUrl: string; basemapLabel: string }> {
  const {
    coordinates,
    localityName,
    viewport,
    activeBasemap,
    overlayConfig,
    renderedLayer,
    pointResult,
    zonalPolygon,
    width = 2400,
    height = 1520,
  } = params;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No fue posible inicializar el lienzo cartográfico.');

  const margin = { top: 112, right: 64, bottom: 138, left: 64 };
  const mapX = margin.left;
  const mapY = margin.top;
  const mapW = width - margin.left - margin.right;
  const mapH = height - margin.top - margin.bottom;

  // Fondo blanco cartográfico
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  const zoom = Math.max(4, Math.min(16, Math.round(viewport.zoom || 8)));
  const tileZoom = Math.min(16, zoom + 1);
  const centerWx = lngToWorldX(viewport.center.lng, tileZoom);
  const centerWy = latToWorldY(viewport.center.lat, tileZoom);
  const leftWx = centerWx - mapW / 2;
  const topWy = centerWy - mapH / 2;

  const project = (lng: number, lat: number): [number, number] => [
    mapX + (lngToWorldX(lng, tileZoom) - leftWx),
    mapY + (latToWorldY(lat, tileZoom) - topWy),
  ];

  // Área de recorte del mapa
  ctx.save();
  ctx.beginPath();
  ctx.rect(mapX, mapY, mapW, mapH);
  ctx.clip();
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(mapX, mapY, mapW, mapH);

  // 1. Teselas del mapa base abierto (con respaldo OSM)
  const basemapDef = getBasemapDefinition(activeBasemap);
  const tileTemplate =
    basemapDef.tileUrlTemplate && basemapDef.kind === 'raster'
      ? basemapDef.tileUrlTemplate
      : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const basemapLabel = basemapDef.kind === 'raster' ? basemapDef.label : 'OpenStreetMap';

  const minTx = Math.floor(leftWx / 256);
  const maxTx = Math.floor((leftWx + mapW) / 256);
  const minTy = Math.floor(topWy / 256);
  const maxTy = Math.floor((topWy + mapH) / 256);
  const maxTileIdx = Math.pow(2, tileZoom) - 1;

  const tilePromises: Promise<void>[] = [];
  for (let ty = minTy; ty <= maxTy; ty++) {
    if (ty < 0 || ty > maxTileIdx) continue;
    for (let tx = minTx; tx <= maxTx; tx++) {
      const wrappedTx = ((tx % (maxTileIdx + 1)) + (maxTileIdx + 1)) % (maxTileIdx + 1);
      const url =
        basemapDef.kind === 'raster' && basemapDef.buildTileUrl
          ? basemapDef.buildTileUrl(tileZoom, wrappedTx, ty)
          : formatTileUrl(tileTemplate, tileZoom, wrappedTx, ty);
      tilePromises.push(
        loadCorsImage(url).then((img) => {
          if (!img) return;
          const dx = mapX + tx * 256 - leftWx;
          const dy = mapY + ty * 256 - topWy;
          ctx.drawImage(img, dx, dy, 256, 256);
        })
      );
    }
  }
  await Promise.all(tilePromises);

  // 2. Superposición temática WorldClim 2.1 (píxeles nítidos sin suavizado)
  if (renderedLayer && overlayConfig.activeVariable !== 'none') {
    const layerImg = await loadCorsImage(renderedLayer.dataUrl);
    if (layerImg) {
      const [x0, y0] = project(renderedLayer.bounds.west, renderedLayer.bounds.north);
      const [x1, y1] = project(renderedLayer.bounds.east, renderedLayer.bounds.south);
      ctx.save();
      ctx.globalAlpha = overlayConfig.opacity;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(layerImg, x0, y0, x1 - x0, y1 - y0);
      ctx.restore();
    }
  }

  // 3. Polígono zonal si existe
  if (zonalPolygon) {
    ctx.save();
    ctx.strokeStyle = '#312e81';
    ctx.lineWidth = 4;
    ctx.setLineDash([12, 8]);
    ctx.fillStyle = 'rgba(79, 70, 229, 0.12)';
    for (const poly of zonalPolygon.polygonsLngLat) {
      ctx.beginPath();
      for (const ring of poly) {
        ring.forEach(([lng, lat], idx) => {
          const [px, py] = project(lng, lat);
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.closePath();
      }
      ctx.fill('evenodd');
      ctx.stroke();
    }
    ctx.restore();
  }

  // 4. Celda exacta del píxel consultado (30")
  if (pointResult?.pixelBounds) {
    const pb = pointResult.pixelBounds;
    const [x0, y0] = project(pb.west, pb.north);
    const [x1, y1] = project(pb.east, pb.south);
    ctx.save();
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 3;
    ctx.strokeRect(x0, y0, Math.max(4, x1 - x0), Math.max(4, y1 - y0));
    ctx.restore();
  }

  // 5. Marcador del punto de consulta
  const [mx, my] = project(coordinates.lng, coordinates.lat);
  ctx.save();
  ctx.fillStyle = '#059669';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(mx, my, 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // 6. Rosa de orientación (Norte)
  const nCx = mapX + mapW - 76;
  const nCy = mapY + 76;
  ctx.save();
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(nCx, nCy, 42, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.moveTo(nCx, nCy - 28);
  ctx.lineTo(nCx + 12, nCy + 10);
  ctx.lineTo(nCx, nCy + 2);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#0f172a';
  ctx.beginPath();
  ctx.moveTo(nCx, nCy - 28);
  ctx.lineTo(nCx - 12, nCy + 10);
  ctx.lineTo(nCx, nCy + 2);
  ctx.closePath();
  ctx.stroke();
  ctx.font = 'bold 18px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('N', nCx, nCy + 32);
  ctx.restore();

  // 7. Leyenda cromática dinámica incrustada
  if (renderedLayer && overlayConfig.activeVariable !== 'none') {
    const def = WORLDCLIM_VARIABLE_MAP[overlayConfig.activeVariable];
    const legW = 540;
    const legH = 112;
    const legX = mapX + mapW - legW - 28;
    const legY = mapY + mapH - legH - 28;

    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.94)';
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.fillRect(legX, legY, legW, legH);
    ctx.strokeRect(legX, legY, legW, legH);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 20px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`${def.code}: ${def.nameEs} (${def.unit})`, legX + 18, legY + 32);

    const barX = legX + 18;
    const barY = legY + 48;
    const barW = legW - 36;
    const barH = 22;
    const grad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
    for (const [t, r, g, b] of getWorldClimRampStops(def.rampKind)) {
      grad.addColorStop(t, `rgb(${r},${g},${b})`);
    }
    ctx.fillStyle = grad;
    ctx.fillRect(barX, barY, barW, barH);
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(barX, barY, barW, barH);

    const minV =
      overlayConfig.scaleMode === 'national' ? def.nationalMin : renderedLayer.minValue;
    const maxV =
      overlayConfig.scaleMode === 'national' ? def.nationalMax : renderedLayer.maxValue;
    const midV = (minV + maxV) / 2;

    ctx.fillStyle = '#334155';
    ctx.font = '18px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(formatWorldClimValue(def.code, minV), barX, barY + 46);
    ctx.textAlign = 'center';
    ctx.fillText(formatWorldClimValue(def.code, midV), barX + barW / 2, barY + 46);
    ctx.textAlign = 'right';
    ctx.fillText(formatWorldClimValue(def.code, maxV), barX + barW, barY + 46);
    ctx.restore();
  }

  ctx.restore(); // Fin clip mapa

  // Marco del mapa
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 3;
  ctx.strokeRect(mapX, mapY, mapW, mapH);

  // Encabezado superior
  const activeDef =
    overlayConfig.activeVariable !== 'none'
      ? WORLDCLIM_VARIABLE_MAP[overlayConfig.activeVariable]
      : null;

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 34px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(
    activeDef
      ? `WorldClim 2.1 (1970–2000) — ${activeDef.code}: ${activeDef.nameEs}`
      : `Caracterización Bioclimática WorldClim 2.1 — ${localityName}`,
    margin.left,
    56
  );

  ctx.fillStyle = '#475569';
  ctx.font = '21px sans-serif';
  const readingText =
    activeDef && pointResult?.status === 'ok'
      ? ` · Valor en punto: ${formatWorldClimValue(activeDef.code, pointResult.readings[activeDef.code].value)} ${activeDef.unit}`
      : '';
  ctx.fillText(
    `Sitio: ${localityName} (${coordinates.lat.toFixed(5)}°, ${coordinates.lng.toFixed(5)}°)${readingText}`,
    margin.left,
    92
  );

  // Pie técnico y procedencia
  const footerY = mapY + mapH + 42;
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText(
    `Fuente: WorldClim 2.1 (Fick & Hijmans, 2017) · MEX_wc2.1_30s_bio.tif · 30" (~1 km) · EPSG:4326 · ${basemapDef.attributionText}`,
    margin.left,
    footerY
  );
  ctx.fillStyle = '#475569';
  ctx.font = '18px sans-serif';
  ctx.fillText(
    `Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana) · ${new Date().toLocaleDateString('es-MX', { dateStyle: 'long' })}`,
    margin.left,
    footerY + 34
  );

  const rawDataUrl = canvas.toDataURL('image/png');
  return { canvas, dataUrl: rawDataUrl, basemapLabel };
}

export async function exportWorldClimThematicMapPng300Dpi(
  params: RenderWorldClimMapParams
): Promise<void> {
  const { canvas } = await renderWorldClimThematicMapCanvas(params);
  const rawBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Error al codificar PNG.'))), 'image/png');
  });
  const arrayBuf = await rawBlob.arrayBuffer();
  const dpiBuf = injectPngDpi(new Uint8Array(arrayBuf), 300);
  const finalBlob = new Blob([dpiBuf.buffer as ArrayBuffer], { type: 'image/png' });
  const varTag = params.overlayConfig.activeVariable === 'none' ? 'Mapa' : params.overlayConfig.activeVariable;
  triggerDownload(
    finalBlob,
    `GEOINTEGRAL_WorldClim21_${varTag}_300DPI_${slugify(params.localityName)}.png`
  );
}

export async function exportWorldClimThematicMapPdf(
  params: RenderWorldClimMapParams
): Promise<void> {
  const [{ default: jsPDF }, rendered] = await Promise.all([
    import('jspdf'),
    renderWorldClimThematicMapCanvas(params),
  ]);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const pad = 8;
  const maxW = pageW - pad * 2;
  const maxH = pageH - pad * 2;
  const aspect = rendered.canvas.width / rendered.canvas.height;
  let drawW = maxW;
  let drawH = drawW / aspect;
  if (drawH > maxH) {
    drawH = maxH;
    drawW = drawH * aspect;
  }
  const offsetX = (pageW - drawW) / 2;
  const offsetY = (pageH - drawH) / 2;
  doc.addImage(rendered.dataUrl, 'PNG', offsetX, offsetY, drawW, drawH);

  const varTag = params.overlayConfig.activeVariable === 'none' ? 'Mapa' : params.overlayConfig.activeVariable;
  doc.save(`GEOINTEGRAL_WorldClim21_${varTag}_${slugify(params.localityName)}.pdf`);
}

// ============================================================================
// 6. Exportación de Ficha Bioclimática Completa del Punto en PDF
// ============================================================================

export async function exportWorldClimPointPdf(params: {
  result: WorldClimPointResult;
  localityName: string;
  zonalResult?: WorldClimZonalStatsResult | null;
  mapParams?: RenderWorldClimMapParams | null;
}): Promise<void> {
  const { result, localityName, zonalResult, mapParams } = params;
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const dms = getFullDMS(result.coordinates.lat, result.coordinates.lng);
  const utm = toUTM(result.coordinates.lat, result.coordinates.lng);

  // Encabezado institucional
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageW, 28, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('GeoATLAS — Ficha Bioclimática WorldClim 2.1', 14, 12);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(148, 163, 184);
  doc.text(
    `Periodo climático 1970–2000 · Resolución original 30" (0.00833333°, ~1 km) · CRS ${result.crs}`,
    14,
    19
  );
  doc.text(`Generado: ${result.queriedAt}`, 14, 24);

  // Ficha de localización y metadatos de extracción
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(`Sitio analizado: ${localityName}`, 14, 36);

  autoTable(doc, {
    startY: 39,
    theme: 'grid',
    styles: { fontSize: 8, cellPadding: 2 },
    headStyles: { fillColor: [30, 41, 59] },
    body: [
      ['Coordenadas DD (WGS84)', `${result.coordinates.lat.toFixed(6)}°, ${result.coordinates.lng.toFixed(6)}°`],
      ['Coordenadas GMS', `${dms.lat} / ${dms.lng}`],
      ['Coordenadas UTM (WGS84)', `Zona ${utm.zone}${utm.hemisphere} · E ${utm.easting} m · N ${utm.northing} m`],
      ['Fuente de datos', `${result.sourceLabel}`],
      [
        'Píxel nativo muestreado',
        result.pixelCol !== null && result.pixelRow !== null
          ? `Bloque ${result.tileId ?? 'N/A'} · Col ${result.pixelCol}, Fila ${result.pixelRow} (sin interpolación)`
          : result.status,
      ],
      ['Estado de extracción', `${result.status} (${result.validBandCount}/19 variables válidas)`],
    ],
    columnStyles: {
      0: { fontStyle: 'bold', cellWidth: 52, fillColor: [248, 250, 252] },
    },
  });

  const afterMetaY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 82;

  // Tabla 1: Temperatura (BIO1 - BIO11)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(180, 83, 9);
  doc.text('1. Variables Bioclimáticas de Temperatura (BIO1 – BIO11)', 14, afterMetaY + 7);

  autoTable(doc, {
    startY: afterMetaY + 10,
    theme: 'striped',
    styles: { fontSize: 7.8, cellPadding: 1.8 },
    headStyles: { fillColor: [180, 83, 9] },
    head: [['Código', 'Variable (Español)', 'Valor', 'Unidad', 'Estado']],
    body: WORLDCLIM_TEMP_VARIABLES.map((v) => {
      const r = result.readings[v.code];
      return [
        v.code,
        v.nameEs,
        r.value === null ? 'NoData' : formatWorldClimValue(v.code, r.value),
        v.unit,
        r.state === 'zero' ? 'Cero real (0)' : r.state === 'valid' ? 'Válido' : r.state,
      ];
    }),
    columnStyles: {
      0: { fontStyle: 'bold', cellWidth: 16 },
      2: { halign: 'right', fontStyle: 'bold', cellWidth: 22 },
      3: { cellWidth: 24 },
      4: { cellWidth: 24 },
    },
  });

  const afterTempY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 175;

  // Tabla 2: Precipitación (BIO12 - BIO19)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(3, 105, 161);
  doc.text('2. Variables Bioclimáticas de Precipitación (BIO12 – BIO19)', 14, afterTempY + 7);

  autoTable(doc, {
    startY: afterTempY + 10,
    theme: 'striped',
    styles: { fontSize: 7.8, cellPadding: 1.8 },
    headStyles: { fillColor: [3, 105, 161] },
    head: [['Código', 'Variable (Español)', 'Valor', 'Unidad', 'Estado']],
    body: WORLDCLIM_PRECIP_VARIABLES.map((v) => {
      const r = result.readings[v.code];
      return [
        v.code,
        v.nameEs,
        r.value === null ? 'NoData' : formatWorldClimValue(v.code, r.value),
        v.unit,
        r.state === 'zero' ? 'Cero real (0)' : r.state === 'valid' ? 'Válido' : r.state,
      ];
    }),
    columnStyles: {
      0: { fontStyle: 'bold', cellWidth: 16 },
      2: { halign: 'right', fontStyle: 'bold', cellWidth: 22 },
      3: { cellWidth: 24 },
      4: { cellWidth: 24 },
    },
  });

  // Página 2 opcional: Mapa temático o Estadísticas zonales + Metodología
  doc.addPage();
  let curY = 16;

  if (mapParams && mapParams.renderedLayer) {
    try {
      const rendered = await renderWorldClimThematicMapCanvas({
        ...mapParams,
        width: 1600,
        height: 1020,
      });
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(15, 23, 42);
      doc.text('Mapa de ubicación cartográfica', 14, curY);
      doc.addImage(rendered.dataUrl, 'PNG', 14, curY + 3, 182, 116);
      curY += 125;
    } catch {
      // Continuar sin mapa si falla la captura de teselas
    }
  }

  if (zonalResult && zonalResult.status === 'success') {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(67, 56, 202);
    doc.text(
      `Resumen Estadístico Zonal: ${zonalResult.polygon.name} (${zonalResult.validPixelsBio1.toLocaleString('es-MX')} px · ${zonalResult.coveragePct}% cob.)`,
      14,
      curY
    );
    autoTable(doc, {
      startY: curY + 3,
      theme: 'striped',
      styles: { fontSize: 7.2, cellPadding: 1.4 },
      headStyles: { fillColor: [67, 56, 202] },
      head: [['Código', 'Media pond.', 'Mín', 'Mediana', 'Máx', 'DE pond.', 'Unidad']],
      body: WORLDCLIM_VARIABLES.map((v) => {
        const s = zonalResult.stats[v.code];
        return [
          v.code,
          formatWorldClimValue(v.code, s.weightedMean),
          formatWorldClimValue(v.code, s.min),
          formatWorldClimValue(v.code, s.median),
          formatWorldClimValue(v.code, s.max),
          formatWorldClimValue(v.code, s.weightedStdDev),
          v.unit,
        ];
      }),
    });
    curY =
      ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? curY + 80) +
      8;
  }

  if (curY > 245) {
    doc.addPage();
    curY = 18;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Metodología, Procedencia y Referencias', 14, curY);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  const notes = [
    `Fuente oficial: ${WORLDCLIM_OFFICIAL_URLS.mexicoGeoTiff}`,
    `Referencia bibliográfica: ${WORLDCLIM_OFFICIAL_URLS.citation}`,
    'Extracción directa del píxel original en malla WGS84 (EPSG:4326) de 30 segundos de arco (0.00833333° ≈ 927 m en el ecuador), Float32 con factor de escala 1 y NoData = NaN. No se aplica remuestreo ni interpolación espacial ni estimaciones mediante modelos de inteligencia artificial.',
    'Las estadísticas zonales ponderan cada píxel por su superficie esférica real (km²) en función de su latitud (cos φ).',
  ];
  let noteY = curY + 5;
  for (const n of notes) {
    const wrapped = doc.splitTextToSize(n, pageW - 28);
    doc.text(wrapped, 14, noteY);
    noteY += wrapped.length * 4 + 2;
  }

  const pageH = doc.internal.pageSize.getHeight();
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)',
      14,
      pageH - 8
    );
    doc.text(`Página ${p} de ${totalPages}`, pageW - 14, pageH - 8, { align: 'right' });
  }

  doc.save(`GeoATLAS_Ficha_WorldClim21_${slugify(localityName)}.pdf`);
}
