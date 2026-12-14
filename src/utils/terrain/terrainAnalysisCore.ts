import type {
  GeoBounds,
  NativeGridMetadata,
  PolygonWithHoles,
  ProfileAnalysisMode,
  ProfileSamplePoint,
  ProfileSegmentSummary,
  RoughnessVariant,
  SurfaceAnalysisResult,
  SurfaceRasterExportSnapshot,
  TerrainLayerId,
  TopographicProfileResult,
  TpiWindowRadius,
} from '../../types/terrain';
import { getTerrainLayerDefinition } from './palettes';
import {
  assertPaddedRasterMatrixValid,
  TerrainDiagnosticError,
} from './terrainDiagnostics';
import {
  buildAspectRose,
  buildElevationHistogram,
  buildHypsometricCurve,
  buildSlopeDistribution,
  compute3x3Morphometry,
  computeMultiscaleTpiAt,
  computePolygonsUnionAreaM2,
  computeSummaryStats,
  extractMetricForLayer,
  haversineDistanceMeters,
  isPointInPolygons,
  lngLatToWebMercator,
  webMercatorToLngLat,
} from './terrainMath';

export interface SurfaceAnalysisCoreParams {
  paddedElevations: Float32Array;
  width: number;
  height: number;
  bounds: GeoBounds;
  nativeGrid?: NativeGridMetadata | null;
  dxPerRowM: Float32Array;
  dyPerRowM: Float32Array;
  /** Polígonos con huecos en WGS84 [lng, lat] (para área geodésica y GeoJSON) */
  wgs84Polygons: PolygonWithHoles[];
  /** Polígonos proyectados al CRS nativo de la malla (si nativeGrid es proyectado) */
  gridPolygons?: PolygonWithHoles[] | null;
  geometryLabel: string;
  sourceName: string;
  crsLabel: string;
  nativeResolutionMeters: number | null;
  verticalAccuracyNote: string;
  activeLayerForExport: TerrainLayerId;
  roughnessVariant: RoughnessVariant;
  tpiRadiusCells: TpiWindowRadius;
  onProgress?: (pct: number) => void;
}

export interface ProfileAnalysisCoreParams {
  vertices: Array<{ lat: number; lng: number }>;
  sampleCoords: Array<{ lat: number; lng: number }>;
  sampleElevations: Float32Array;
  cellSizeMeters: number;
  nativeResolutionMeters: number | null;
  requestedIntervalM: number | null;
  profileMode: ProfileAnalysisMode;
  sourceName: string;
  crsLabel: string;
}

/**
 * Núcleo puro y determinista de análisis de superficies topográficas (compartido por Web Worker y pruebas).
 * - Preserva huecos interiores y evita doble conteo en polígonos superpuestos.
 * - Opera en CRS nativo proyectado cuando `nativeGrid.isProjected` es true (UTM/CCL/Web Mercator).
 * - Diferencia superficie geométrica, superficie con cobertura ráster y superficie con datos válidos.
 * - Registra conteos de ventanas 3×3 completas vs. diferencias parciales en bordes.
 * - Calcula tanto TRI de Riley (1999) como Rugosidad RMS y TPI multiescala.
 */
export function runSurfaceAnalysisCore(params: SurfaceAnalysisCoreParams): SurfaceAnalysisResult {
  const {
    paddedElevations,
    width,
    height,
    bounds,
    nativeGrid,
    dxPerRowM,
    dyPerRowM,
    wgs84Polygons,
    gridPolygons,
    geometryLabel,
    sourceName,
    crsLabel,
    nativeResolutionMeters,
    verticalAccuracyNote,
    activeLayerForExport,
    roughnessVariant,
    tpiRadiusCells,
    onProgress,
  } = params;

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
  const ph = height + 2;
  const useProjectedGrid = Boolean(nativeGrid && nativeGrid.isProjected && gridPolygons && gridPolygons.length > 0);
  const testPolygons = useProjectedGrid ? gridPolygons! : wgs84Polygons;

  const gridMinX = useProjectedGrid ? nativeGrid!.bounds.minX : bounds.west;
  const gridMaxX = useProjectedGrid ? nativeGrid!.bounds.maxX : bounds.east;
  const gridMinY = useProjectedGrid ? nativeGrid!.bounds.minY : bounds.south;
  const gridMaxY = useProjectedGrid ? nativeGrid!.bounds.maxY : bounds.north;
  const gridSpanX = gridMaxX - gridMinX;
  const gridSpanY = gridMaxY - gridMinY;

  const elevations: number[] = [];
  const slopesDeg: number[] = [];
  const slopesPct: number[] = [];
  const trisRiley: number[] = [];
  const trisRms: number[] = [];
  const tpis: number[] = [];
  const aspects: Array<number | null> = [];

  const exportValues = new Float32Array(width * height);
  const NODATA_EXPORT = -9999;
  exportValues.fill(NODATA_EXPORT);

  let totalPixels = 0;
  let validPixels = 0;
  let noDataPixels = 0;
  let completeWindowPixels = 0;
  let partialEdgePixels = 0;
  let cellSizeAccum = 0;
  let cellSizeCount = 0;
  let rasterCoveredAreaM2 = 0;
  let validDataAreaM2 = 0;

  const progressStep = Math.max(1, Math.floor(height / 12));

  for (let y = 0; y < height; y++) {
    if (onProgress && y % progressStep === 0) {
      onProgress(Math.min(82, Math.round((y / height) * 80)));
    }

    const coordY = gridMaxY - ((y + 0.5) / height) * gridSpanY;
    const py = y + 1;
    const dxM = dxPerRowM[y];
    const dyM = dyPerRowM[y];
    const pixelAreaM2 = dxM * dyM;

    for (let x = 0; x < width; x++) {
      const coordX = gridMinX + ((x + 0.5) / width) * gridSpanX;
      if (!isPointInPolygons(coordX, coordY, testPolygons)) continue;

      totalPixels += 1;
      rasterCoveredAreaM2 += pixelAreaM2;

      const px = x + 1;
      const cIdx = py * pw + px;
      const z5 = paddedElevations[cIdx];

      if (!Number.isFinite(z5)) {
        noDataPixels += 1;
        continue;
      }

      validPixels += 1;
      validDataAreaM2 += pixelAreaM2;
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
        dyM,
        315,
        45,
        roughnessVariant
      );

      if (m) {
        if (m.windowCompleteness === 'complete_3x3') completeWindowPixels += 1;
        else partialEdgePixels += 1;

        slopesDeg.push(m.slopeDeg);
        slopesPct.push(m.slopePct);
        if (m.triRiley !== null && Number.isFinite(m.triRiley)) trisRiley.push(m.triRiley);
        if (m.triRms !== null && Number.isFinite(m.triRms)) trisRms.push(m.triRms);

        const tpiVal =
          tpiRadiusCells === 1
            ? m.tpi
            : computeMultiscaleTpiAt(paddedElevations, pw, ph, px, py, tpiRadiusCells);
        if (tpiVal !== null && Number.isFinite(tpiVal)) tpis.push(tpiVal);
        aspects.push(m.aspectDeg);

        const expVal =
          activeLayerForExport === 'none' || activeLayerForExport === 'contours'
            ? m.elevationM
            : extractMetricForLayer(m, activeLayerForExport, roughnessVariant, tpiVal);
        exportValues[y * width + x] = Number.isFinite(expVal) ? expVal : NODATA_EXPORT;
      } else {
        partialEdgePixels += 1;
        exportValues[y * width + x] =
          activeLayerForExport === 'none' ||
          activeLayerForExport === 'elevation' ||
          activeLayerForExport === 'contours'
            ? z5
            : NODATA_EXPORT;
      }
    }
  }

  onProgress?.(88);

  // Área geométrica exacta sobre el elipsoide WGS84 sin doble conteo de solapamientos y descontando huecos
  const geometricAreaM2 = computePolygonsUnionAreaM2(wgs84Polygons);
  const areaKm2 = geometricAreaM2 / 1_000_000;
  const areaHa = geometricAreaM2 / 10_000;
  const rasterCoveredAreaKm2 = rasterCoveredAreaM2 / 1_000_000;
  const validDataAreaKm2 = validDataAreaM2 / 1_000_000;
  const validCoveragePercent =
    geometricAreaM2 > 0
      ? Math.min(100, (validDataAreaM2 / geometricAreaM2) * 100)
      : totalPixels > 0
        ? (validPixels / totalPixels) * 100
        : 0;

  const cellSizeMeters = cellSizeCount > 0 ? cellSizeAccum / cellSizeCount : (dxPerRowM[0] || 30);

  const elevationStats = computeSummaryStats(elevations);
  const slopeDegStats = computeSummaryStats(slopesDeg);
  const triRileyStats = computeSummaryStats(trisRiley);
  const triRmsStats = computeSummaryStats(trisRms);
  const triStats = roughnessVariant === 'tri_rms' ? triRmsStats : triRileyStats;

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

  const holeCount = wgs84Polygons.reduce((acc, p) => acc + p.holes.length, 0);
  const layerDef = getTerrainLayerDefinition(exportLayer);
  const geoJsonFeature = {
    type: 'Feature',
    properties: {
      nombre: geometryLabel,
      superficie_geometrica_km2: Number(areaKm2.toFixed(4)),
      superficie_geometrica_ha: Number(areaHa.toFixed(2)),
      superficie_cobertura_raster_km2: Number(rasterCoveredAreaKm2.toFixed(4)),
      superficie_datos_validos_km2: Number(validDataAreaKm2.toFixed(4)),
      cobertura_valida_pct: Number(validCoveragePercent.toFixed(2)),
      poligonos: wgs84Polygons.length,
      huecos_interiores: holeCount,
      ventanas_completas_3x3: completeWindowPixels,
      ventanas_parciales_borde: partialEdgePixels,
      fuente: sourceName,
      crs: crsLabel,
      resolucion_nativa_m: nativeResolutionMeters !== null ? Number(nativeResolutionMeters.toFixed(2)) : null,
      resolucion_efectiva_m: Number(cellSizeMeters.toFixed(2)),
      variante_rugosidad: roughnessVariant,
      radio_tpi_celdas: tpiRadiusCells,
      elevacion_min_m: elevationStats ? Number(elevationStats.min.toFixed(2)) : null,
      elevacion_max_m: elevationStats ? Number(elevationStats.max.toFixed(2)) : null,
      elevacion_media_m: elevationStats ? Number(elevationStats.mean.toFixed(2)) : null,
      pendiente_media_deg: slopeDegStats ? Number(slopeDegStats.mean.toFixed(2)) : null,
      tri_riley_medio_m: triRileyStats ? Number(triRileyStats.mean.toFixed(2)) : null,
      rugosidad_rms_media_m: triRmsStats ? Number(triRmsStats.mean.toFixed(2)) : null,
      integral_hipsometrica: hypsometricIntegral !== null ? Number(hypsometricIntegral.toFixed(4)) : null,
      capa_raster_exportable: layerDef?.label ?? 'Elevación',
    },
    geometry:
      wgs84Polygons.length === 1
        ? {
            type: 'Polygon',
            coordinates: [wgs84Polygons[0].outer, ...wgs84Polygons[0].holes],
          }
        : {
            type: 'MultiPolygon',
            coordinates: wgs84Polygons.map((p) => [p.outer, ...p.holes]),
          },
  };

  const snapshotCrsCode = nativeGrid ? nativeGrid.crsCode : 'EPSG:4326';
  const snapshotIsProjected = nativeGrid ? nativeGrid.isProjected : false;
  const snapshotEpsg = nativeGrid ? nativeGrid.epsgCode : 4326;
  const snapshotProjectedBounds =
    nativeGrid && nativeGrid.isProjected ? nativeGrid.bounds : null;

  return {
    status: validPixels > 0 ? 'success' : 'error',
    progress: 100,
    geometryLabel,
    areaKm2,
    areaHa,
    rasterCoveredAreaKm2,
    validDataAreaKm2,
    validCoveragePercent,
    polygonCount: wgs84Polygons.length,
    holeCount,
    totalPixels,
    validPixels,
    noDataPixels,
    completeWindowPixels,
    partialEdgePixels,
    nativeResolutionMeters,
    cellSizeMeters,
    verticalAccuracyNote,
    sourceName,
    crsLabel,
    roughnessVariant,
    tpiRadiusCells,
    elevationStats,
    slopeDegStats,
    slopePctMean,
    triStats,
    triRileyStats,
    triRmsStats,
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
            projectedBounds: snapshotProjectedBounds,
            epsgCode: snapshotEpsg,
            isProjected: snapshotIsProjected,
            layerId: exportLayer,
            values: exportValues,
            noDataValue: NODATA_EXPORT,
            crsCode: snapshotCrsCode,
          }
        : null,
    geoJsonFeature,
    errorMessage:
      validPixels === 0
        ? 'No se encontraron píxeles de elevación válidos (todos son NoData o están fuera de la cobertura del MDE).'
        : undefined,
  };
}

/**
 * Núcleo puro y determinista de cálculo de perfiles topográficos.
 * - Diferencia estrictamente la distancia tridimensional calculada (solo en segmentos con
 *   elevación válida en ambos extremos) de los segmentos con información altimétrica faltante.
 * - Nunca suma distancia horizontal plana dentro de la distancia 3D cuando falta elevación.
 */
export function runProfileAnalysisCore(params: ProfileAnalysisCoreParams): TopographicProfileResult {
  const {
    vertices,
    sampleCoords,
    sampleElevations,
    cellSizeMeters,
    nativeResolutionMeters,
    requestedIntervalM,
    profileMode,
    sourceName,
    crsLabel,
  } = params;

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
  let validHorizontalM = 0;
  let missingElevationHorizontalM = 0;
  let missingElevationSegmentsCount = 0;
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

  // Registro por subtramo elemental para agregación exacta de segmentos sin contaminar 3D con NoData
  const stepValid3D = new Float64Array(sampleCoords.length);
  const stepMissingH = new Float64Array(sampleCoords.length);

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
        validHorizontalM += dH;
        stepValid3D[i] = d3D;
        if (dZ > 0) gainM += dZ;
        else if (dZ < 0) lossM += Math.abs(dZ);

        slopeDeg = (Math.atan(Math.abs(dZ) / dH) * 180) / Math.PI;
        slopePct = (dZ / dH) * 100;
        slopeSum += slopeDeg;
        slopeCount += 1;
        if (slopeDeg > maxSlope) maxSlope = slopeDeg;
      } else if (z !== null && prevZ !== null) {
        validHorizontalM += dH;
        stepValid3D[i] = dH;
        cum3DM += dH;
      } else {
        // Segmento con elevación faltante: NO se suma a distancia 3D calculada
        missingElevationHorizontalM += dH;
        missingElevationSegmentsCount += 1;
        stepMissingH[i] = dH;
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

  const totalSamplesCount = sampleCoords.length;
  const actualSpacingM = totalSamplesCount > 1 ? cumHorizontalM / (totalSamplesCount - 1) : 0;

  const targetSegments = Math.min(12, Math.max(1, Math.min(vertices.length - 1, samples.length - 1)));
  const stride = Math.max(
    1,
    Math.floor((samples.length - 1) / Math.max(targetSegments, Math.min(8, samples.length - 1)))
  );
  let segIdx = 0;
  for (let start = 0; start < samples.length - 1; start += stride) {
    const end = Math.min(samples.length - 1, start + stride);
    const s0 = samples[start];
    const s1 = samples[end];
    const hLen = s1.distanceHorizontalM - s0.distanceHorizontalM;
    let seg3D = 0;
    let segMissingH = 0;
    let segHasValid3D = false;
    for (let k = start + 1; k <= end; k++) {
      if (stepValid3D[k] > 0) {
        seg3D += stepValid3D[k];
        segHasValid3D = true;
      }
      segMissingH += stepMissingH[k];
    }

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
      surfaceLength3DM: segHasValid3D ? seg3D : null,
      missingElevationHorizontalM: segMissingH,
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
      modalidad: profileMode,
      muestras_totales: totalSamplesCount,
      muestras_validas: validCount,
      muestras_nodata: noDataCount,
      separacion_real_m: Number(actualSpacingM.toFixed(2)),
      intervalo_solicitado_m: requestedIntervalM,
      resolucion_nativa_m: nativeResolutionMeters !== null ? Number(nativeResolutionMeters.toFixed(2)) : null,
      resolucion_efectiva_m: Number(cellSizeMeters.toFixed(2)),
      distancia_horizontal_m: Number(cumHorizontalM.toFixed(2)),
      distancia_3d_calculada_m: Number(cum3DM.toFixed(2)),
      distancia_horizontal_valida_m: Number(validHorizontalM.toFixed(2)),
      distancia_sin_datos_altimetricos_m: Number(missingElevationHorizontalM.toFixed(2)),
      segmentos_sin_datos: missingElevationSegmentsCount,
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

  return {
    status: validCount > 0 ? 'success' : 'error',
    progress: 100,
    vertices,
    samples,
    segments,
    totalHorizontalM: cumHorizontalM,
    total3DM: cum3DM,
    validHorizontalM,
    missingElevationHorizontalM,
    missingElevationSegmentsCount,
    profileMode,
    requestedIntervalM,
    actualSpacingM,
    totalSamplesCount,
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
    nativeResolutionMeters,
    cellSizeMeters,
    sourceName,
    crsLabel,
    geoJsonFeature,
    errorMessage:
      validCount === 0
        ? 'No hay datos de elevación válidos a lo largo de la trayectoria seleccionada.'
        : undefined,
  };
}

/**
 * Reproyecta efectivamente una matriz en Web Mercator (EPSG:3857) a una malla geográfica
 * uniforme en WGS84 (EPSG:4326) mediante remuestreo bilineal estricto (respetando NoData).
 */
export function reprojectWebMercatorSnapshotToWgs84(
  snapshot: SurfaceRasterExportSnapshot
): SurfaceRasterExportSnapshot {
  if (!snapshot.isProjected || snapshot.crsCode !== 'EPSG:3857' || !snapshot.projectedBounds) {
    return snapshot;
  }

  const { width, height, values, noDataValue, projectedBounds, layerId } = snapshot;
  const [west, south] = webMercatorToLngLat(projectedBounds.minX, projectedBounds.minY);
  const [east, north] = webMercatorToLngLat(projectedBounds.maxX, projectedBounds.maxY);

  const outValues = new Float32Array(width * height);
  outValues.fill(noDataValue);

  const mercSpanX = projectedBounds.maxX - projectedBounds.minX;
  const mercSpanY = projectedBounds.maxY - projectedBounds.minY;
  const lngSpan = east - west;
  const latSpan = north - south;

  const isNoData = (v: number) => !Number.isFinite(v) || Math.abs(v - noDataValue) < 1e-3;

  for (let row = 0; row < height; row++) {
    const lat = north - ((row + 0.5) / height) * latSpan;
    for (let col = 0; col < width; col++) {
      const lng = west + ((col + 0.5) / width) * lngSpan;
      const [mx, my] = lngLatToWebMercator(lng, lat);

      const fx = ((mx - projectedBounds.minX) / mercSpanX) * width - 0.5;
      const fy = ((projectedBounds.maxY - my) / mercSpanY) * height - 0.5;

      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const tx = fx - x0;
      const ty = fy - y0;

      if (x0 >= 0 && x0 + 1 < width && y0 >= 0 && y0 + 1 < height) {
        const v00 = values[y0 * width + x0];
        const v10 = values[y0 * width + (x0 + 1)];
        const v01 = values[(y0 + 1) * width + x0];
        const v11 = values[(y0 + 1) * width + (x0 + 1)];
        if (!isNoData(v00) && !isNoData(v10) && !isNoData(v01) && !isNoData(v11)) {
          const top = v00 * (1 - tx) + v10 * tx;
          const bot = v01 * (1 - tx) + v11 * tx;
          outValues[row * width + col] = top * (1 - ty) + bot * ty;
          continue;
        }
      }

      const rx = Math.round(fx);
      const ry = Math.round(fy);
      if (rx >= 0 && rx < width && ry >= 0 && ry < height) {
        const vn = values[ry * width + rx];
        if (!isNoData(vn)) {
          outValues[row * width + col] = vn;
        }
      }
    }
  }

  return {
    width,
    height,
    bounds: { north, south, east, west },
    projectedBounds: null,
    epsgCode: 4326,
    isProjected: false,
    layerId,
    values: outValues,
    noDataValue,
    crsCode: 'EPSG:4326',
  };
}

/**
 * Construye los GeoKeys exactos compatibles con GDAL/QGIS para un snapshot ráster,
 * diferenciando CRS proyectado (EPSG:3857, UTM, CCL) de CRS geográfico (EPSG:4326).
 */
export function buildGeoTiffMetadataForSnapshot(
  snapshot: SurfaceRasterExportSnapshot
): Record<string, unknown> {
  const { width, height, bounds, projectedBounds, epsgCode, isProjected, noDataValue } = snapshot;

  if (isProjected && projectedBounds && epsgCode && epsgCode !== 4326) {
    const pixelScaleX = (projectedBounds.maxX - projectedBounds.minX) / width;
    const pixelScaleY = (projectedBounds.maxY - projectedBounds.minY) / height;
    return {
      height,
      width,
      BitsPerSample: [32],
      SampleFormat: [3], // IEEE Float32
      SamplesPerPixel: 1,
      PhotometricInterpretation: 1,
      ModelPixelScale: [pixelScaleX, pixelScaleY, 0],
      ModelTiepoint: [0, 0, 0, projectedBounds.minX, projectedBounds.maxY, 0],
      GTModelTypeGeoKey: 1, // ModelTypeProjected
      GTRasterTypeGeoKey: 1, // PixelIsArea
      ProjectedCSTypeGeoKey: epsgCode,
      ProjLinearUnitsGeoKey: 9001, // Linear_Meter
      GDAL_NODATA: String(noDataValue),
    };
  }

  const pixelScaleX = (bounds.east - bounds.west) / width;
  const pixelScaleY = (bounds.north - bounds.south) / height;
  return {
    height,
    width,
    BitsPerSample: [32],
    SampleFormat: [3], // IEEE Float32
    SamplesPerPixel: 1,
    PhotometricInterpretation: 1,
    ModelPixelScale: [pixelScaleX, pixelScaleY, 0],
    ModelTiepoint: [0, 0, 0, bounds.west, bounds.north, 0],
    GTModelTypeGeoKey: 2, // ModelTypeGeographic
    GTRasterTypeGeoKey: 1, // PixelIsArea
    GeographicTypeGeoKey: epsgCode || 4326,
    GDAL_NODATA: String(noDataValue),
  };
}
