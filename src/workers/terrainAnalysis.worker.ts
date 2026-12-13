/// <reference lib="webworker" />

import type {
  GeoBounds,
  ProfileSamplePoint,
  ProfileSegmentSummary,
  SurfaceAnalysisResult,
  TerrainClassificationMode,
  TerrainLayerId,
  TerrainPaletteId,
  TopographicProfileResult,
} from '../types/terrain';
import { classifyValueToColor, getTerrainLayerDefinition } from '../utils/terrain/palettes';
import {
  assertPaddedRasterMatrixValid,
  TerrainDiagnosticError,
} from '../utils/terrain/terrainDiagnostics';
import {
  buildAspectRose,
  buildElevationHistogram,
  buildHypsometricCurve,
  buildSlopeDistribution,
  compute3x3Morphometry,
  computeRingAreaM2,
  computeSummaryStats,
  extractMetricForLayer,
  haversineDistanceMeters,
  isPointInRings,
} from '../utils/terrain/terrainMath';

export interface RenderGridRequest {
  type: 'renderGrid';
  jobId: string;
  /** Matriz con borde de 1 píxel por lado: dimensiones (width + 2) × (height + 2) */
  paddedElevations: Float32Array;
  width: number;
  height: number;
  /** Espaciado horizontal en metros por fila (longitud = height) o constante */
  dxPerRowM: Float32Array;
  dyPerRowM: Float32Array;
  layerId: TerrainLayerId;
  paletteId: TerrainPaletteId;
  classificationMode: TerrainClassificationMode;
  customBreaks: number[];
  domainMin: number;
  domainMax: number;
  hillshadeAzimuth: number;
  hillshadeAltitude: number;
  contourIntervalM: number;
  majorContourMultiple: number;
}

export interface AnalyzeSurfaceRequest {
  type: 'analyzeSurface';
  jobId: string;
  paddedElevations: Float32Array;
  width: number;
  height: number;
  bounds: GeoBounds;
  dxPerRowM: Float32Array;
  dyPerRowM: Float32Array;
  rings: Array<Array<[number, number]>>;
  geometryLabel: string;
  sourceName: string;
  crsLabel: string;
  activeLayerForExport: TerrainLayerId;
}

export interface ComputeProfileRequest {
  type: 'computeProfile';
  jobId: string;
  vertices: Array<{ lat: number; lng: number }>;
  sampleCoords: Array<{ lat: number; lng: number }>;
  sampleElevations: Float32Array; // NaN para NoData
  cellSizeMeters: number;
  sourceName: string;
  crsLabel: string;
}

export type TerrainWorkerRequest =
  | RenderGridRequest
  | AnalyzeSurfaceRequest
  | ComputeProfileRequest;

const ctx: DedicatedWorkerGlobalScope = self as unknown as DedicatedWorkerGlobalScope;

function handleRenderGrid(req: RenderGridRequest) {
  const {
    jobId,
    paddedElevations,
    width,
    height,
    dxPerRowM,
    dyPerRowM,
    layerId,
    paletteId,
    classificationMode,
    customBreaks,
    domainMin,
    domainMax,
    hillshadeAzimuth,
    hillshadeAltitude,
    contourIntervalM,
    majorContourMultiple,
  } = req;

  assertPaddedRasterMatrixValid(
    paddedElevations,
    width,
    height,
    dxPerRowM,
    dyPerRowM,
    'AWS Terrain Tiles (Mapzen Terrarium)',
    `renderGrid:${layerId}`
  );

  const pw = width + 2;
  const rgba = new Uint8ClampedArray(width * height * 4);
  const majorInterval = Math.max(1, contourIntervalM * Math.max(2, majorContourMultiple));

  for (let y = 0; y < height; y++) {
    const py = y + 1;
    const dxM = dxPerRowM[y];
    const dyM = dyPerRowM[y];

    for (let x = 0; x < width; x++) {
      const px = x + 1;
      const outIdx = (y * width + x) * 4;
      const cIdx = py * pw + px;
      const z5 = paddedElevations[cIdx];

      if (!Number.isFinite(z5)) {
        rgba[outIdx + 3] = 0;
        continue;
      }

      if (layerId === 'elevation') {
        const [r, g, b] = classifyValueToColor(
          z5,
          paletteId,
          domainMin,
          domainMax,
          classificationMode,
          customBreaks
        );
        rgba[outIdx] = r;
        rgba[outIdx + 1] = g;
        rgba[outIdx + 2] = b;
        rgba[outIdx + 3] = 255;
        continue;
      }

      if (layerId === 'contours') {
        const zRight = paddedElevations[cIdx + 1];
        const zDown = paddedElevations[cIdx + pw];
        if (!Number.isFinite(zRight) || !Number.isFinite(zDown)) {
          rgba[outIdx + 3] = 0;
          continue;
        }
        const majHere = Math.floor(z5 / majorInterval);
        const isMajor =
          majHere !== Math.floor(zRight / majorInterval) ||
          majHere !== Math.floor(zDown / majorInterval);
        if (isMajor) {
          rgba[outIdx] = 92;
          rgba[outIdx + 1] = 52;
          rgba[outIdx + 2] = 24;
          rgba[outIdx + 3] = 235;
        } else {
          const minHere = Math.floor(z5 / contourIntervalM);
          const isMinor =
            minHere !== Math.floor(zRight / contourIntervalM) ||
            minHere !== Math.floor(zDown / contourIntervalM);
          if (isMinor) {
            rgba[outIdx] = 132;
            rgba[outIdx + 1] = 86;
            rgba[outIdx + 2] = 50;
            rgba[outIdx + 3] = 170;
          } else {
            rgba[outIdx + 3] = 0;
          }
        }
        continue;
      }

      const m = compute3x3Morphometry(
        paddedElevations[(py - 1) * pw + (px - 1)],
        paddedElevations[(py - 1) * pw + px],
        paddedElevations[(py - 1) * pw + (px + 1)],
        paddedElevations[py * pw + (px - 1)],
        z5,
        paddedElevations[py * pw + (px + 1)],
        paddedElevations[(py + 1) * pw + (px - 1)],
        paddedElevations[(py + 1) * pw + px],
        paddedElevations[(py + 1) * pw + (px + 1)],
        dxM,
        dyM,
        hillshadeAzimuth,
        hillshadeAltitude
      );

      if (!m) {
        rgba[outIdx + 3] = 0;
        continue;
      }

      const val = extractMetricForLayer(m, layerId);

      // Si la métrica (p. ej. curvatura en borde periférico) no está definida, dejar transparente (nunca 0)
      if (!Number.isFinite(val)) {
        rgba[outIdx + 3] = 0;
        continue;
      }

      // Plano en capa de orientación: gris neutro translúcido
      if (layerId === 'aspect' && val < 0) {
        rgba[outIdx] = 186;
        rgba[outIdx + 1] = 192;
        rgba[outIdx + 2] = 200;
        rgba[outIdx + 3] = 215;
        continue;
      }

      const [r, g, b] = classifyValueToColor(
        val,
        paletteId,
        domainMin,
        domainMax,
        classificationMode,
        customBreaks
      );
      rgba[outIdx] = r;
      rgba[outIdx + 1] = g;
      rgba[outIdx + 2] = b;
      rgba[outIdx + 3] = 255;
    }
  }

  ctx.postMessage(
    { type: 'renderGridResult', jobId, width, height, rgba },
    [rgba.buffer]
  );
}

function handleAnalyzeSurface(req: AnalyzeSurfaceRequest) {
  const {
    jobId,
    paddedElevations,
    width,
    height,
    bounds,
    dxPerRowM,
    dyPerRowM,
    rings,
    geometryLabel,
    sourceName,
    crsLabel,
    activeLayerForExport,
  } = req;

  assertPaddedRasterMatrixValid(
    paddedElevations,
    width,
    height,
    dxPerRowM,
    dyPerRowM,
    sourceName.includes('GeoTIFF') ? 'GeoTIFF / COG Local' : 'AWS Terrain Tiles (Mapzen Terrarium)',
    `analyzeSurface:${geometryLabel}`
  );

  const pw = width + 2;
  const lngSpan = bounds.east - bounds.west;
  const latSpan = bounds.north - bounds.south;

  const elevations: number[] = [];
  const slopesDeg: number[] = [];
  const slopesPct: number[] = [];
  const tris: number[] = [];
  const tpis: number[] = [];
  const aspects: Array<number | null> = [];

  const exportValues = new Float32Array(width * height);
  const NODATA_EXPORT = -9999;
  exportValues.fill(NODATA_EXPORT);

  let totalPixels = 0;
  let validPixels = 0;
  let noDataPixels = 0;
  let cellSizeAccum = 0;
  let cellSizeCount = 0;

  const progressStep = Math.max(1, Math.floor(height / 12));

  for (let y = 0; y < height; y++) {
    if (y % progressStep === 0) {
      ctx.postMessage({
        type: 'progress',
        jobId,
        progress: Math.min(82, Math.round((y / height) * 80)),
      });
    }

    const lat = bounds.north - ((y + 0.5) / height) * latSpan;
    const py = y + 1;
    const dxM = dxPerRowM[y];
    const dyM = dyPerRowM[y];

    for (let x = 0; x < width; x++) {
      const lng = bounds.west + ((x + 0.5) / width) * lngSpan;
      if (!isPointInRings(lng, lat, rings)) continue;

      totalPixels += 1;
      const px = x + 1;
      const cIdx = py * pw + px;
      const z5 = paddedElevations[cIdx];

      if (!Number.isFinite(z5)) {
        noDataPixels += 1;
        continue;
      }

      validPixels += 1;
      elevations.push(z5);
      cellSizeAccum += (dxM + dyM) * 0.5;
      cellSizeCount += 1;

      const m = compute3x3Morphometry(
        paddedElevations[(py - 1) * pw + (px - 1)],
        paddedElevations[(py - 1) * pw + px],
        paddedElevations[(py - 1) * pw + (px + 1)],
        paddedElevations[py * pw + (px - 1)],
        z5,
        paddedElevations[py * pw + (px + 1)],
        paddedElevations[(py + 1) * pw + (px - 1)],
        paddedElevations[(py + 1) * pw + px],
        paddedElevations[(py + 1) * pw + (px + 1)],
        dxM,
        dyM
      );

      if (m) {
        slopesDeg.push(m.slopeDeg);
        slopesPct.push(m.slopePct);
        if (m.tri !== null && Number.isFinite(m.tri)) tris.push(m.tri);
        if (m.tpi !== null && Number.isFinite(m.tpi)) tpis.push(m.tpi);
        aspects.push(m.aspectDeg);

        const expVal =
          activeLayerForExport === 'none' || activeLayerForExport === 'contours'
            ? m.elevationM
            : extractMetricForLayer(m, activeLayerForExport);
        exportValues[y * width + x] = Number.isFinite(expVal) ? expVal : NODATA_EXPORT;
      } else {
        exportValues[y * width + x] =
          activeLayerForExport === 'none' ||
          activeLayerForExport === 'elevation' ||
          activeLayerForExport === 'contours'
            ? z5
            : NODATA_EXPORT;
      }
    }
  }

  ctx.postMessage({ type: 'progress', jobId, progress: 88 });

  let totalAreaM2 = 0;
  for (let r = 0; r < rings.length; r++) {
    totalAreaM2 += computeRingAreaM2(rings[r]);
  }
  const areaKm2 = totalAreaM2 / 1_000_000;
  const areaHa = totalAreaM2 / 10_000;
  const cellSizeMeters = cellSizeCount > 0 ? cellSizeAccum / cellSizeCount : (dxPerRowM[0] || 30);

  const elevationStats = computeSummaryStats(elevations);
  const slopeDegStats = computeSummaryStats(slopesDeg);
  const triStats = computeSummaryStats(tris);
  const slopePctMean =
    slopesPct.length > 0
      ? slopesPct.reduce((a, b) => a + b, 0) / slopesPct.length
      : null;
  const tpiMean =
    tpis.length > 0 ? tpis.reduce((a, b) => a + b, 0) / tpis.length : null;

  const elevationHistogram = buildElevationHistogram(elevations, 14);
  const slopeDistribution = buildSlopeDistribution(slopesDeg);
  const aspectDistribution = buildAspectRose(aspects);
  const { curve: hypsometricCurve, integral: hypsometricIntegral } =
    buildHypsometricCurve(elevations, 24);

  const exportLayer: TerrainLayerId =
    activeLayerForExport === 'none' || activeLayerForExport === 'contours'
      ? 'elevation'
      : activeLayerForExport;

  const layerDef = getTerrainLayerDefinition(exportLayer);
  const geoJsonFeature = {
    type: 'Feature',
    properties: {
      nombre: geometryLabel,
      area_km2: Number(areaKm2.toFixed(4)),
      area_ha: Number(areaHa.toFixed(2)),
      fuente: sourceName,
      crs: crsLabel,
      resolucion_m: Number(cellSizeMeters.toFixed(2)),
      elevacion_min_m: elevationStats ? Number(elevationStats.min.toFixed(2)) : null,
      elevacion_max_m: elevationStats ? Number(elevationStats.max.toFixed(2)) : null,
      elevacion_media_m: elevationStats ? Number(elevationStats.mean.toFixed(2)) : null,
      pendiente_media_deg: slopeDegStats ? Number(slopeDegStats.mean.toFixed(2)) : null,
      rugosidad_tri_media_m: triStats ? Number(triStats.mean.toFixed(2)) : null,
      integral_hipsometrica: hypsometricIntegral !== null ? Number(hypsometricIntegral.toFixed(4)) : null,
      capa_raster_exportable: layerDef?.label ?? 'Elevación',
    },
    geometry:
      rings.length === 1
        ? { type: 'Polygon', coordinates: [rings[0]] }
        : { type: 'MultiPolygon', coordinates: rings.map((ring) => [ring]) },
  };

  const result: SurfaceAnalysisResult = {
    status: validPixels > 0 ? 'success' : 'error',
    progress: 100,
    geometryLabel,
    areaKm2,
    areaHa,
    totalPixels,
    validPixels,
    noDataPixels,
    cellSizeMeters,
    sourceName,
    crsLabel,
    elevationStats,
    slopeDegStats,
    slopePctMean,
    triStats,
    tpiMean,
    elevationHistogram,
    slopeDistribution,
    aspectDistribution,
    hypsometricCurve,
    hypsometricIntegral,
    rasterSnapshot:
      validPixels > 0
        ? {
            width,
            height,
            bounds,
            layerId: exportLayer,
            values: exportValues,
            noDataValue: NODATA_EXPORT,
            crsCode: 'EPSG:4326',
          }
        : null,
    geoJsonFeature,
    errorMessage:
      validPixels === 0
        ? 'No se encontraron píxeles de elevación válidos (todos son NoData o están fuera de la cobertura del MDE).'
        : undefined,
  };

  ctx.postMessage(
    { type: 'analyzeSurfaceResult', jobId, result },
    validPixels > 0 ? [exportValues.buffer] : []
  );
}

function handleComputeProfile(req: ComputeProfileRequest) {
  const {
    jobId,
    vertices,
    sampleCoords,
    sampleElevations,
    cellSizeMeters,
    sourceName,
    crsLabel,
  } = req;

  if (
    !Array.isArray(sampleCoords) ||
    !(sampleElevations instanceof Float32Array) ||
    sampleCoords.length < 2 ||
    sampleElevations.length !== sampleCoords.length
  ) {
    throw new TerrainDiagnosticError({
      url: 'computeProfile',
      source: sourceName.includes('GeoTIFF')
        ? 'GeoTIFF / COG Local'
        : 'AWS Terrain Tiles (Mapzen Terrarium)',
      format: 'Matriz Ráster Float32',
      stage: 'matrix_validation',
      reason: `Muestras de perfil inconsistentes (coordenadas=${sampleCoords?.length ?? 0}, elevaciones=${sampleElevations?.length ?? 0}).`,
    });
  }

  const samples: ProfileSamplePoint[] = [];
  const segments: ProfileSegmentSummary[] = [];

  let cumHorizontalM = 0;
  let cum3DM = 0;
  let minElev = Infinity;
  let maxElev = -Infinity;
  let gainM = 0;
  let lossM = 0;
  let validCount = 0;
  let noDataCount = 0;
  let slopeSum = 0;
  let slopeCount = 0;
  let maxSlope = 0;

  let firstValidElev: number | null = null;
  let lastValidElev: number | null = null;

  for (let i = 0; i < sampleCoords.length; i++) {
    const pt = sampleCoords[i];
    const zRaw = sampleElevations[i];
    const z = Number.isFinite(zRaw) ? zRaw : null;

    if (z !== null) {
      validCount += 1;
      if (z < minElev) minElev = z;
      if (z > maxElev) maxElev = z;
      if (firstValidElev === null) firstValidElev = z;
      lastValidElev = z;
    } else {
      noDataCount += 1;
    }

    let slopeDeg: number | null = null;
    let slopePct: number | null = null;

    if (i > 0) {
      const prev = sampleCoords[i - 1];
      const prevZ = samples[i - 1].elevationM;
      const dH = haversineDistanceMeters(prev.lat, prev.lng, pt.lat, pt.lng);
      cumHorizontalM += dH;

      if (z !== null && prevZ !== null && dH > 0.01) {
        const dZ = z - prevZ;
        const d3D = Math.sqrt(dH * dH + dZ * dZ);
        cum3DM += d3D;
        if (dZ > 0) gainM += dZ;
        else if (dZ < 0) lossM += Math.abs(dZ);

        slopeDeg = (Math.atan(Math.abs(dZ) / dH) * 180) / Math.PI;
        slopePct = (dZ / dH) * 100;
        slopeSum += slopeDeg;
        slopeCount += 1;
        if (slopeDeg > maxSlope) maxSlope = slopeDeg;
      } else {
        cum3DM += dH;
      }
    }

    samples.push({
      index: i,
      lat: pt.lat,
      lng: pt.lng,
      distanceHorizontalM: cumHorizontalM,
      distance3DM: cum3DM,
      elevationM: z,
      slopeDeg,
      slopePct,
    });
  }

  // Agrupar segmentos entre vértices o en tramos uniformes (máx 12 tramos legibles)
  const targetSegments = Math.min(12, Math.max(1, Math.min(vertices.length - 1, samples.length - 1)));
  const stride = Math.max(1, Math.floor((samples.length - 1) / Math.max(targetSegments, Math.min(8, samples.length - 1))));
  let segIdx = 0;
  for (let start = 0; start < samples.length - 1; start += stride) {
    const end = Math.min(samples.length - 1, start + stride);
    const s0 = samples[start];
    const s1 = samples[end];
    const hLen = s1.distanceHorizontalM - s0.distanceHorizontalM;
    const s3Len = s1.distance3DM - s0.distance3DM;
    const dZ =
      s0.elevationM !== null && s1.elevationM !== null
        ? s1.elevationM - s0.elevationM
        : null;
    const segSlopeDeg =
      dZ !== null && hLen > 0.01 ? (Math.atan(Math.abs(dZ) / hLen) * 180) / Math.PI : null;
    const segSlopePct = dZ !== null && hLen > 0.01 ? (dZ / hLen) * 100 : null;
    const direction: ProfileSegmentSummary['direction'] =
      dZ === null
        ? 'sin_datos'
        : Math.abs(dZ) < 0.3
          ? 'llano'
          : dZ > 0
            ? 'ascenso'
            : 'descenso';

    segments.push({
      index: ++segIdx,
      fromDistanceM: s0.distanceHorizontalM,
      toDistanceM: s1.distanceHorizontalM,
      horizontalLengthM: hLen,
      surfaceLength3DM: s3Len,
      deltaElevationM: dZ,
      slopeDeg: segSlopeDeg,
      slopePct: segSlopePct,
      direction,
    });
    if (end === samples.length - 1) break;
  }

  const geoJsonFeature = {
    type: 'Feature',
    properties: {
      fuente: sourceName,
      crs: crsLabel,
      resolucion_m: Number(cellSizeMeters.toFixed(2)),
      distancia_horizontal_m: Number(cumHorizontalM.toFixed(2)),
      distancia_3d_m: Number(cum3DM.toFixed(2)),
      elevacion_min_m: Number.isFinite(minElev) ? Number(minElev.toFixed(2)) : null,
      elevacion_max_m: Number.isFinite(maxElev) ? Number(maxElev.toFixed(2)) : null,
      ascenso_acumulado_m: Number(gainM.toFixed(2)),
      descenso_acumulado_m: Number(lossM.toFixed(2)),
    },
    geometry: {
      type: 'LineString',
      coordinates: samples.map((s) =>
        s.elevationM !== null
          ? [Number(s.lng.toFixed(6)), Number(s.lat.toFixed(6)), Number(s.elevationM.toFixed(2))]
          : [Number(s.lng.toFixed(6)), Number(s.lat.toFixed(6))]
      ),
    },
  };

  const result: TopographicProfileResult = {
    status: validCount > 0 ? 'success' : 'error',
    progress: 100,
    vertices,
    samples,
    segments,
    totalHorizontalM: cumHorizontalM,
    total3DM: cum3DM,
    minElevationM: Number.isFinite(minElev) ? minElev : null,
    maxElevationM: Number.isFinite(maxElev) ? maxElev : null,
    elevationGainM: gainM,
    elevationLossM: lossM,
    netElevationChangeM:
      firstValidElev !== null && lastValidElev !== null
        ? lastValidElev - firstValidElev
        : null,
    meanSlopeDeg: slopeCount > 0 ? slopeSum / slopeCount : null,
    maxSlopeDeg: slopeCount > 0 ? maxSlope : null,
    validSamplesCount: validCount,
    noDataSamplesCount: noDataCount,
    cellSizeMeters,
    sourceName,
    crsLabel,
    geoJsonFeature,
    errorMessage:
      validCount === 0
        ? 'No hay datos de elevación válidos a lo largo de la trayectoria seleccionada.'
        : undefined,
  };

  ctx.postMessage({ type: 'computeProfileResult', jobId, result });
}

ctx.onmessage = (event: MessageEvent<TerrainWorkerRequest>) => {
  const req = event.data;
  try {
    if (req.type === 'renderGrid') {
      handleRenderGrid(req);
    } else if (req.type === 'analyzeSurface') {
      handleAnalyzeSurface(req);
    } else if (req.type === 'computeProfile') {
      handleComputeProfile(req);
    }
  } catch (err) {
    ctx.postMessage({
      type: 'error',
      jobId: req.jobId,
      message: err instanceof Error ? err.message : 'Error interno en el procesador topográfico.',
    });
  }
};
