import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { serialize as serializeFgb } from 'flatgeobuf/geojson';
import { writeArrayBuffer } from 'geotiff';
import proj4 from 'proj4';
import { MEXICAN_CLIMATE_STATIONS } from '../src/data/mexicoStations';
import type { ClimateSourceMetadata, LocationReport, MonthlyClimate, StationVerification } from '../src/types';
import type {
  ConaguaBasinsDataset,
  HydroSourcesManifest,
  UserImportedHydroLayer,
} from '../src/types/hydrology';
import type { PolygonWithHoles, SurfaceRasterExportSnapshot } from '../src/types/terrain';
import {
  OUT_OF_MEXICO_GARCIA_NOTICE,
  aggregateMonthlyEt0FromDailySeries,
  buildReferenceStationComparison,
  isPointInMexicoTerritory,
} from '../src/utils/climateAndElevation';
import {
  OPENFREEMAP_LABELS_FALLBACK_STYLE_URL,
  OPENFREEMAP_LABELS_OVERLAY,
  OPENFREEMAP_LABELS_PRIMARY_STYLE_URL,
} from '../src/config/basemaps';
import {
  DEFAULT_GEOGRAPHIC_LABELS_CONFIG,
  LABELS_THEME_PALETTES,
  createDefaultGeographicLabelsConfig,
} from '../src/types/labels';
import {
  MOUNTAIN_PEAK_TEXT_FIELD_EXPRESSION,
  SPANISH_PREFERRED_NAME_EXPRESSION,
  buildGeographicLabelsStyle,
  classifyOpenFreeMapSymbolLayer,
  scaleTextSizeExpression,
} from '../src/utils/labels/openFreeMapLabelsStyle';
import {
  bearingToCardinalEs,
  build3DExportFilename,
  format3DCameraSummary,
  normalizeBearingDegrees,
} from '../src/utils/terrain/export3DView';
import {
  classifyKoppenGeiger,
  classifyUnepAridityIndex,
  computeAllEt0Methods,
  computeAridityAnalysis,
  computeClimaticWaterBalance,
  computeDeMartonneIndex,
  computeLangIndex,
  computeOmbrothermicAnalysis,
  computeUnepAridityIndex,
  detectCyclicPeriods,
} from '../src/utils/bioclimate/bioclimateAnalysis';
import {
  bagnoulsGaussenPrecipToTempUnits,
  buildBetweenCurveSegments,
  walterLiethPrecipToTempUnits,
} from '../src/utils/bioclimate/bioclimateChartRenderer';
import { buildBioclimateCsvText } from '../src/utils/bioclimate/bioclimateExports';
import {
  GLOBAL_ARIDITY_V3_PERIOD,
  GLOBAL_ARIDITY_V3_REFERENCE_URL,
  inferGlobalAridityLayerMetadata,
  sampleGlobalAridityGeoTiff,
} from '../src/utils/bioclimate/globalAridityGeoTiff';
import { classifyEnriquetaGarcia } from '../src/utils/enriquetaGarcia';
import { toUTM } from '../src/utils/geo';
import {
  MAX_MAP_DISPLAY_WATERWAYS,
  OVERPASS_CLIENT_TIMEOUT_MS,
  OVERPASS_ENDPOINT_COOLDOWN_MS,
  OVERPASS_ENDPOINTS,
  OVERPASS_MAX_ATTEMPTS_PER_ENDPOINT,
  OVERPASS_SERVER_TIMEOUT_SEC,
  OVERPASS_TOTAL_BUDGET_MS,
  buildHydrologyCsvText,
  buildHydrologyGeoJson,
  buildWaterBodiesOverpassQuery,
  buildWaterwaysOverpassQuery,
  clearHydrologyCaches,
  clipPolylineToCircle,
  computePolylineLengthKm,
  computeRingAreaHa,
  fetchHydroNetworkBySource,
  findConaguaBasinAtPoint,
  getOverpassEndpointCooldownMs,
  getWgs84MetersPerDeg,
  parseGlofasApiResponse,
  parseOverpassHydroResponse,
  pointToPolylineDistanceKm,
  resetOverpassCooldowns,
  validateBasinTopology,
  validateOverpassPayload,
} from '../src/utils/hydrology/hydrologyService';
import {
  HYDRO_SOURCE_CATALOG,
  HYDRO_SOURCE_OPTIONS_ORDER,
  evaluateHydroSourcesAvailability,
} from '../src/utils/hydrology/hydroSourcesRegistry';
import {
  computeFeatureCollectionBounds,
  queryAlternativeHydroSource,
  readFlatGeobufFeatures,
} from '../src/utils/hydrology/hydroAlternativeSources';
import {
  buildGeoTiffMetadataForSnapshot,
  reprojectWebMercatorSnapshotToWgs84,
  runProfileAnalysisCore,
  runSurfaceAnalysisCore,
} from '../src/utils/terrain/terrainAnalysisCore';
import {
  compute3x3Morphometry,
  computeMultiscaleTpiAt,
  computePolygonWithHolesAreaM2,
  computePolygonsUnionAreaM2,
  lngLatToWebMercator,
  vincentyDistanceMeters,
  webMercatorToLngLat,
} from '../src/utils/terrain/terrainMath';
import {
  buildCircleSelection,
  parseGeoJsonVectorText,
  parseKmlVectorText,
} from '../src/utils/terrain/terrainService';

// ---------------------------------------------------------------------------
// Utilidades para generar MDE sintéticos exactos
// ---------------------------------------------------------------------------

function buildSyntheticPaddedGrid(
  width: number,
  height: number,
  dxM: number,
  dyM: number,
  fn: (xM: number, yM: number, col: number, row: number) => number
): {
  padded: Float32Array;
  dxPerRow: Float32Array;
  dyPerRow: Float32Array;
} {
  const pw = width + 2;
  const ph = height + 2;
  const padded = new Float32Array(pw * ph);
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;

  for (let py = 0; py < ph; py++) {
    const row = py - 1;
    // y crece hacia el Norte (fila 0 es el Norte, fila height-1 es el Sur)
    const yM = (cy - row) * dyM;
    for (let px = 0; px < pw; px++) {
      const col = px - 1;
      const xM = (col - cx) * dxM;
      padded[py * pw + px] = fn(xM, yM, col, row);
    }
  }

  const dxPerRow = new Float32Array(height).fill(dxM);
  const dyPerRow = new Float32Array(height).fill(dyM);
  return { padded, dxPerRow, dyPerRow };
}

function extractWindow3x3(
  padded: Float32Array,
  width: number,
  col: number,
  row: number
): [number, number, number, number, number, number, number, number, number] {
  const pw = width + 2;
  const px = col + 1;
  const py = row + 1;
  return [
    padded[(py - 1) * pw + (px - 1)],
    padded[(py - 1) * pw + px],
    padded[(py - 1) * pw + (px + 1)],
    padded[py * pw + (px - 1)],
    padded[py * pw + px],
    padded[py * pw + (px + 1)],
    padded[(py + 1) * pw + (px - 1)],
    padded[(py + 1) * pw + px],
    padded[(py + 1) * pw + (px + 1)],
  ];
}

function makeMonthlySeries(temps: number[], precips: number[]): MonthlyClimate[] {
  const names = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
  return names.map((month, i) => ({
    month,
    tempAvg: temps[i],
    tempMax: temps[i] + 5,
    tempMin: temps[i] - 5,
    precipitationMm: precips[i],
    validYearsTemp: 30,
    validYearsPrecip: 30,
  }));
}

function assertClose(actual: number | null | undefined, expected: number, tol: number, msg: string) {
  assert.ok(actual !== null && actual !== undefined && Number.isFinite(actual), `${msg}: valor no finito (${actual})`);
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${msg}: esperado ${expected} ± ${tol}, obtenido ${actual} (diff=${Math.abs(actual - expected)})`
  );
}

// ===========================================================================
// 1. MDE SINTÉTICO: SUPERFICIE HORIZONTAL
// ===========================================================================
describe('1. MDE sintético — Superficie horizontal (comparación GDAL/QGIS)', () => {
  it('calcula pendiente 0°, orientación plana (null), TRI Riley = 0, TRI RMS = 0, TPI = 0 y curvaturas = 0', () => {
    const { padded } = buildSyntheticPaddedGrid(9, 9, 10, 10, () => 500);
    const w = extractWindow3x3(padded, 9, 4, 4);
    const m = compute3x3Morphometry(...w, 10, 10, 315, 45)!;

    assert.equal(m.windowCompleteness, 'complete_3x3');
    assert.equal(m.validNeighborsCount, 8);
    assertClose(m.slopeDeg, 0, 1e-9, 'slopeDeg');
    assertClose(m.slopePct, 0, 1e-9, 'slopePct');
    assert.equal(m.aspectDeg, null, 'aspectDeg debe ser null en plano horizontal');
    assertClose(m.triRiley, 0, 1e-9, 'triRiley');
    assertClose(m.triRms, 0, 1e-9, 'triRms');
    assertClose(m.tpi, 0, 1e-9, 'tpi');
    assertClose(m.curvatureGeneral, 0, 1e-9, 'curvatureGeneral');
    assertClose(m.curvatureProfile, 0, 1e-9, 'curvatureProfile');
    assertClose(m.curvaturePlan, 0, 1e-9, 'curvaturePlan');
  });
});

// ===========================================================================
// 2. MDE SINTÉTICO: PLANOS INCLINADOS AL NORTE, SUR, ESTE Y OESTE
// ===========================================================================
describe('2. MDE sintético — Planos inclinados N, S, E, O (Horn 1981 / gdaldem)', () => {
  const grad = 0.5; // pendiente 50% = atan(0.5) = 26.565051177°
  const expectedSlopeDeg = (Math.atan(grad) * 180) / Math.PI;
  const dx = 10;
  const dy = 10;
  // Para un plano con gradiente 0.5 y paso 10 m:
  // 6 vecinos difieren en ±5 m, 2 vecinos en 0 m -> Σ(Δz²) = 6 * 25 = 150
  const expectedTriRiley = Math.sqrt(150);
  const expectedTriRms = Math.sqrt(150 / 8);

  const cases: Array<{
    name: string;
    expectedAspectDeg: number;
    fn: (xM: number, yM: number) => number;
  }> = [
    { name: 'Plano inclinado al Norte (0°)', expectedAspectDeg: 0, fn: (_x, y) => 1000 - grad * y },
    { name: 'Plano inclinado al Sur (180°)', expectedAspectDeg: 180, fn: (_x, y) => 1000 + grad * y },
    { name: 'Plano inclinado al Este (90°)', expectedAspectDeg: 90, fn: (x) => 1000 - grad * x },
    { name: 'Plano inclinado al Oeste (270°)', expectedAspectDeg: 270, fn: (x) => 1000 + grad * x },
  ];

  for (const tc of cases) {
    it(tc.name, () => {
      const { padded } = buildSyntheticPaddedGrid(9, 9, dx, dy, (x, y) => tc.fn(x, y));
      const w = extractWindow3x3(padded, 9, 4, 4);
      const m = compute3x3Morphometry(...w, dx, dy, 315, 45)!;

      assert.equal(m.windowCompleteness, 'complete_3x3');
      assertClose(m.slopeDeg, expectedSlopeDeg, 1e-5, `${tc.name} slopeDeg`);
      assertClose(m.slopePct, grad * 100, 1e-4, `${tc.name} slopePct`);
      assertClose(m.aspectDeg, tc.expectedAspectDeg, 1e-5, `${tc.name} aspectDeg`);
      assertClose(m.triRiley, expectedTriRiley, 1e-5, `${tc.name} triRiley`);
      assertClose(m.triRms, expectedTriRms, 1e-5, `${tc.name} triRms`);
      assertClose((m.triRiley ?? 0) / (m.triRms ?? 1), Math.sqrt(8), 1e-6, 'TRI_Riley / TRI_RMS = √8');
      assertClose(m.tpi, 0, 1e-5, `${tc.name} tpi`);
      assertClose(m.curvatureGeneral, 0, 1e-5, `${tc.name} curvatureGeneral`);
      assertClose(m.curvatureProfile, 0, 1e-5, `${tc.name} curvatureProfile`);
      assertClose(m.curvaturePlan, 0, 1e-5, `${tc.name} curvaturePlan`);
    });
  }
});

// ===========================================================================
// 3. MDE SINTÉTICO: SUPERFICIE CONVEXA Y CÓNCAVA (ZEVENBERGEN & THORNE 1987)
// ===========================================================================
describe('3. MDE sintético — Superficie convexa y cóncava', () => {
  const k = 0.002; // z = 500 ∓ k * (x² + y²) -> D = E = ∓k -> C_gen = -2(D+E)*100 = ±0.8

  it('superficie convexa (domo parabólico): curvatura general positiva y TPI positivo', () => {
    const { padded } = buildSyntheticPaddedGrid(15, 15, 10, 10, (x, y) => 500 - k * (x * x + y * y));
    // En el vértice (col=7, row=7 -> x=0, y=0)
    const wCenter = extractWindow3x3(padded, 15, 7, 7);
    const mCenter = compute3x3Morphometry(...wCenter, 10, 10, 315, 45)!;
    assertClose(mCenter.curvatureGeneral, 0.8, 1e-4, 'curvatura general convexa en vértice');
    assert.ok((mCenter.tpi ?? 0) > 0, 'TPI debe ser positivo en domo convexo');

    // En ladera (col=9, row=7 -> x=20, y=0), pendiente ≠ 0 -> curvaturas analíticas Zevenbergen & Thorne (1987)
    // Con D = E = -k = -0.002, F = 0, H = 0, G ≠ 0:
    //   C_general = -2(D+E)*100 = +0.8
    //   C_profile = -2D*100     = +0.4 (convexo en perfil)
    //   C_plan    = +2E*100     = -0.4 (convención Z&T 1987 Ec. 17: C_general = C_profile - C_plan)
    const wSlope = extractWindow3x3(padded, 15, 9, 7);
    const mSlope = compute3x3Morphometry(...wSlope, 10, 10, 315, 45)!;
    assertClose(mSlope.curvatureGeneral, 0.8, 1e-4, 'curvatura general convexa en ladera');
    assertClose(mSlope.curvatureProfile, 0.4, 1e-4, 'curvatura perfil convexa en ladera');
    assertClose(mSlope.curvaturePlan, -0.4, 1e-4, 'curvatura planta Z&T (1987) en ladera convexa');
    assertClose(
      (mSlope.curvatureProfile ?? 0) - (mSlope.curvaturePlan ?? 0),
      mSlope.curvatureGeneral ?? 0,
      1e-5,
      'identidad Z&T (1987): C_general = C_profile - C_plan'
    );

    // TPI multiescala crece con el radio en un domo parabólico
    const tpiR1 = computeMultiscaleTpiAt(padded, 17, 17, 8, 8, 1)!;
    const tpiR2 = computeMultiscaleTpiAt(padded, 17, 17, 8, 8, 2)!;
    const tpiR3 = computeMultiscaleTpiAt(padded, 17, 17, 8, 8, 3)!;
    assert.ok(tpiR3 > tpiR2 && tpiR2 > tpiR1 && tpiR1 > 0, 'TPI multiescala debe aumentar con r en domo');
  });

  it('superficie cóncava (cuenco parabólico): curvatura general negativa y TPI negativo', () => {
    const { padded } = buildSyntheticPaddedGrid(15, 15, 10, 10, (x, y) => 500 + k * (x * x + y * y));
    const wCenter = extractWindow3x3(padded, 15, 7, 7);
    const mCenter = compute3x3Morphometry(...wCenter, 10, 10, 315, 45)!;
    assertClose(mCenter.curvatureGeneral, -0.8, 1e-4, 'curvatura general cóncava en vértice');
    assert.ok((mCenter.tpi ?? 0) < 0, 'TPI debe ser negativo en cuenco cóncavo');

    const wSlope = extractWindow3x3(padded, 15, 9, 7);
    const mSlope = compute3x3Morphometry(...wSlope, 10, 10, 315, 45)!;
    assertClose(mSlope.curvatureGeneral, -0.8, 1e-4, 'curvatura general cóncava en ladera');
    assertClose(mSlope.curvatureProfile, -0.4, 1e-4, 'curvatura perfil cóncava en ladera');
    assertClose(mSlope.curvaturePlan, 0.4, 1e-4, 'curvatura planta Z&T (1987) en ladera cóncava');
    assertClose(
      (mSlope.curvatureProfile ?? 0) - (mSlope.curvaturePlan ?? 0),
      mSlope.curvatureGeneral ?? 0,
      1e-5,
      'identidad Z&T (1987): C_general = C_profile - C_plan'
    );
  });
});

// ===========================================================================
// 4. MDE SINTÉTICO: DEPRESIÓN TOPOGRÁFICA (DOLINA / CRÁTER)
// ===========================================================================
describe('4. MDE sintético — Depresión topográfica (dolina gaussiana)', () => {
  it('identifica TPI negativo creciente con la escala y curvatura cóncava en el fondo', () => {
    const width = 21;
    const height = 21;
    const { padded } = buildSyntheticPaddedGrid(width, height, 10, 10, (x, y) => {
      const r2 = x * x + y * y;
      return 1000 - 40 * Math.exp(-r2 / (2 * 40 * 40));
    });

    const centerCol = 10;
    const centerRow = 10;
    const w = extractWindow3x3(padded, width, centerCol, centerRow);
    const m = compute3x3Morphometry(...w, 10, 10, 315, 45)!;

    assertClose(m.slopeDeg, 0, 1e-4, 'pendiente en el fondo exacto de la depresión simétrica');
    assert.ok((m.curvatureGeneral ?? 0) < -0.5, 'curvatura general fuertemente cóncava en el fondo');
    assert.ok((m.tpi ?? 0) < 0, 'TPI 3×3 negativo en la depresión');

    const tpiR1 = computeMultiscaleTpiAt(padded, width + 2, height + 2, centerCol + 1, centerRow + 1, 1)!;
    const tpiR3 = computeMultiscaleTpiAt(padded, width + 2, height + 2, centerCol + 1, centerRow + 1, 3)!;
    const tpiR5 = computeMultiscaleTpiAt(padded, width + 2, height + 2, centerCol + 1, centerRow + 1, 5)!;
    assert.ok(tpiR5 < tpiR3 && tpiR3 < tpiR1 && tpiR1 < 0, 'TPI multiescala detecta profundidad de la depresión');
  });
});

// ===========================================================================
// 5. MDE SINTÉTICO CON VALORES NODATA (3×3, SUPERFICIE Y PERFIL)
// ===========================================================================
describe('5. Ráster con valores NoData — Ventanas parciales, áreas de superficie y brechas 3D en perfil', () => {
  it('diferencia ventana completa 3×3 de diferencias parciales en borde sin sustituir NoData por 0', () => {
    // Plano inclinado al Este (grad=0.5), con el borde oeste (z0, z3, z6) en NaN
    const partialWindow: [number, number, number, number, number, number, number, number, number] = [
      NaN, 1000, 995,
      NaN, 1000, 995,
      NaN, 1000, 995,
    ];
    const m = compute3x3Morphometry(...partialWindow, 10, 10, 315, 45)!;

    assert.equal(m.windowCompleteness, 'partial_edge');
    assert.equal(m.validNeighborsCount, 5);
    // Diferencia hacia adelante: (995 - 1000) / 10 = -0.5 -> pendiente exacta atan(0.5)
    assertClose(m.slopeDeg, (Math.atan(0.5) * 180) / Math.PI, 1e-4, 'pendiente parcial sin sesgo por NoData');
    assertClose(m.aspectDeg, 90, 1e-4, 'orientación parcial hacia Este');
    assert.equal(m.curvatureGeneral, null, 'curvatura requiere ventana 3×3 completa');
  });

  it('runSurfaceAnalysisCore separa área geométrica, cobertura ráster, datos válidos y ventanas 3×3 vs bordes', () => {
    const width = 20;
    const height = 20;
    const dx = 100;
    const dy = 100;
    const minX = 500000;
    const maxX = minX + width * dx; // 502000 (2 km)
    const minY = 2100000;
    const maxY = minY + height * dy; // 2102000 (2 km) -> 4 km² exactos

    // Cuadrante superior izquierdo (10×10 = 100 píxeles de 400 = 25%) es NaN
    const { padded, dxPerRow, dyPerRow } = buildSyntheticPaddedGrid(
      width,
      height,
      dx,
      dy,
      (_x, _y, col, row) => {
        if (col >= 0 && col < 10 && row >= 0 && row < 10) return NaN;
        return 1500 + (col >= 0 ? col * 2 : 0);
      }
    );

    // Polígono proyectado cubriendo exactamente los 2×2 km
    const projPoly: PolygonWithHoles = {
      outer: [
        [minX, minY],
        [maxX, minY],
        [maxX, maxY],
        [minX, maxY],
        [minX, minY],
      ],
      holes: [],
    };
    // Convertir los 4 vértices a WGS84 con proj4 (UTM 14N = EPSG:32614)
    const utm14 = '+proj=utm +zone=14 +datum=WGS84 +units=m +no_defs';
    const wgsOuter = projPoly.outer.map(([x, y]) => proj4(utm14, 'EPSG:4326', [x, y]) as [number, number]);
    const lons = wgsOuter.map((p) => p[0]);
    const lats = wgsOuter.map((p) => p[1]);

    const res = runSurfaceAnalysisCore({
      paddedElevations: padded,
      width,
      height,
      bounds: {
        west: Math.min(...lons),
        east: Math.max(...lons),
        south: Math.min(...lats),
        north: Math.max(...lats),
      },
      nativeGrid: {
        crsCode: 'EPSG:32614',
        epsgCode: 32614,
        isProjected: true,
        linearUnitToMeters: 1,
        bounds: { minX, minY, maxX, maxY },
      },
      dxPerRowM: dxPerRow,
      dyPerRowM: dyPerRow,
      wgs84Polygons: [{ outer: wgsOuter, holes: [] }],
      gridPolygons: [projPoly],
      geometryLabel: 'Cuadrado sintético 2x2 km con 25% NoData',
      sourceName: 'MDE Sintético UTM 14N',
      crsLabel: 'EPSG:32614',
      nativeResolutionMeters: 100,
      verticalAccuracyNote: 'Sintético exacto (0 m RMSEz)',
      activeLayerForExport: 'elevation',
      roughnessVariant: 'tri_riley',
      tpiRadiusCells: 1,
    });

    assert.equal(res.status, 'success');
    assert.equal(res.validPixels, 300, '300 de 400 píxeles válidos');
    assert.equal(res.noDataPixels, 100, '100 de 400 píxeles NoData');
    assertClose(res.areaKm2, 4.0, 0.02, 'superficie geométrica ~4.0 km²');
    assertClose(res.rasterCoveredAreaKm2, 4.0, 0.02, 'superficie con cobertura ráster = 4.0 km²');
    assertClose(res.validDataAreaKm2, 3.0, 0.02, 'superficie con datos válidos = 3.0 km²');
    assertClose(res.validCoveragePercent, 75.0, 0.5, 'cobertura válida = 75%');
    assert.ok((res.completeWindowPixels ?? 0) > 0, 'debe haber píxeles con ventana completa 3×3');
    assert.ok((res.partialEdgePixels ?? 0) > 0, 'debe detectar píxeles con diferencias parciales junto al bloque NoData');
    assert.equal(
      (res.completeWindowPixels ?? 0) + (res.partialEdgePixels ?? 0),
      res.validPixels,
      'ventanas completas + bordes parciales deben sumar los píxeles válidos con derivada'
    );
  });

  it('runProfileAnalysisCore separa distancia 3D válida de los tramos con altitud faltante (NoData)', () => {
    const vertices = [
      { lat: 19.0, lng: -99.0 },
      { lat: 19.0, lng: -98.99 },
    ];
    // 5 muestras equidistantes, con la muestra central en NaN
    const sampleCoords = [0, 0.25, 0.5, 0.75, 1].map((t) => ({
      lat: 19.0,
      lng: -99.0 + 0.01 * t,
    }));
    const sampleElevations = new Float32Array([1000, 1100, NaN, 1200, 1300]);

    const prof = runProfileAnalysisCore({
      vertices,
      sampleCoords,
      sampleElevations,
      cellSizeMeters: 30,
      nativeResolutionMeters: 30,
      requestedIntervalM: 250,
      profileMode: 'detailed',
      sourceName: 'MDE Sintético',
      crsLabel: 'EPSG:4326',
    });

    assert.equal(prof.status, 'success');
    assert.equal(prof.totalSamplesCount, 5);
    assert.equal(prof.validSamplesCount, 4);
    assert.equal(prof.noDataSamplesCount, 1);
    // Hay 4 subtramos entre 5 muestras: 2 válidos ([0->1] y [3->4]) y 2 con NoData ([1->2] y [2->3])
    assert.equal(prof.missingElevationSegmentsCount, 2);
    assertClose(
      (prof.validHorizontalM ?? 0) + (prof.missingElevationHorizontalM ?? 0),
      prof.totalHorizontalM,
      0.5,
      'validHorizontalM + missingElevationHorizontalM === totalHorizontalM'
    );
    assert.ok(
      prof.total3DM > (prof.validHorizontalM ?? 0),
      'total3DM debe superar validHorizontalM por el desnivel (+100 m en cada subtramo válido)'
    );
    assert.ok(
      prof.total3DM < prof.totalHorizontalM,
      'total3DM no debe sumar la longitud plana de los tramos faltantes'
    );
  });
});

// ===========================================================================
// 6. POLÍGONO CON HUECOS (GEOJSON/KML), UNIÓN SIN DOBLE CONTEO Y CÍRCULO WGS84
// ===========================================================================
describe('6. Análisis de superficies — Huecos GeoJSON/KML, unión sin doble conteo y círculo WGS84', () => {
  it('preserva anillos interiores al importar GeoJSON y KML', () => {
    const geojson = JSON.stringify({
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-99.2, 19.2],
            [-99.0, 19.2],
            [-99.0, 19.4],
            [-99.2, 19.4],
            [-99.2, 19.2],
          ],
          [
            [-99.15, 19.25],
            [-99.05, 19.25],
            [-99.05, 19.35],
            [-99.15, 19.35],
            [-99.15, 19.25],
          ],
        ],
      },
      properties: {},
    });

    const parsedJson = parseGeoJsonVectorText(geojson, 'con_hueco.geojson');
    assert.ok(parsedJson.surface, 'debe devolver superficie desde GeoJSON');
    assert.equal(parsedJson.surface?.polygons?.length, 1);
    assert.equal(parsedJson.surface?.polygons?.[0].holes.length, 1);

    const kml = `<?xml version="1.0" encoding="UTF-8"?>
      <kml xmlns="http://www.opengis.net/kml/2.2">
        <Document><Placemark><Polygon>
          <outerBoundaryIs><LinearRing><coordinates>
            -99.2,19.2,0 -99.0,19.2,0 -99.0,19.4,0 -99.2,19.4,0 -99.2,19.2,0
          </coordinates></LinearRing></outerBoundaryIs>
          <innerBoundaryIs><LinearRing><coordinates>
            -99.15,19.25,0 -99.05,19.25,0 -99.05,19.35,0 -99.15,19.35,0 -99.15,19.25,0
          </coordinates></LinearRing></innerBoundaryIs>
        </Polygon></Placemark></Document>
      </kml>`;

    const parsedKml = parseKmlVectorText(kml, 'con_hueco.kml');
    assert.ok(parsedKml.surface, 'debe devolver superficie desde KML');
    assert.equal(parsedKml.surface?.polygons?.length, 1);
    assert.equal(parsedKml.surface?.polygons?.[0].holes.length, 1);
  });

  it('excluye píxeles del hueco en runSurfaceAnalysisCore y resta correctamente el área del hueco', () => {
    const width = 20;
    const height = 20;
    const dx = 100;
    const dy = 100;
    const minX = 500000;
    const maxX = 502000;
    const minY = 2100000;
    const maxY = 2102000;

    // Hueco central de 10×10 píxeles (500500..501500, 2100500..2101500 -> 1 km²)
    // Ponemos una altitud trampa de 9999 m dentro del hueco para verificar exclusión estricta
    const { padded, dxPerRow, dyPerRow } = buildSyntheticPaddedGrid(
      width,
      height,
      dx,
      dy,
      (_x, _y, col, row) => {
        const insideHole = col >= 5 && col < 15 && row >= 5 && row < 15;
        return insideHole ? 9999 : 1000;
      }
    );

    const utm14 = '+proj=utm +zone=14 +datum=WGS84 +units=m +no_defs';
    const outerProj: [number, number][] = [
      [minX, minY],
      [maxX, minY],
      [maxX, maxY],
      [minX, maxY],
      [minX, minY],
    ];
    const holeProj: [number, number][] = [
      [500500, 2100500],
      [501500, 2100500],
      [501500, 2101500],
      [500500, 2101500],
      [500500, 2100500],
    ];
    const outerWgs = outerProj.map(([x, y]) => proj4(utm14, 'EPSG:4326', [x, y]) as [number, number]);
    const holeWgs = holeProj.map(([x, y]) => proj4(utm14, 'EPSG:4326', [x, y]) as [number, number]);

    const res = runSurfaceAnalysisCore({
      paddedElevations: padded,
      width,
      height,
      bounds: {
        west: Math.min(...outerWgs.map((p) => p[0])),
        east: Math.max(...outerWgs.map((p) => p[0])),
        south: Math.min(...outerWgs.map((p) => p[1])),
        north: Math.max(...outerWgs.map((p) => p[1])),
      },
      nativeGrid: {
        crsCode: 'EPSG:32614',
        epsgCode: 32614,
        isProjected: true,
        linearUnitToMeters: 1,
        bounds: { minX, minY, maxX, maxY },
      },
      dxPerRowM: dxPerRow,
      dyPerRowM: dyPerRow,
      wgs84Polygons: [{ outer: outerWgs, holes: [holeWgs] }],
      gridPolygons: [{ outer: outerProj, holes: [holeProj] }],
      geometryLabel: 'Polígono con hueco 1 km²',
      sourceName: 'MDE Sintético UTM 14N',
      crsLabel: 'EPSG:32614',
      nativeResolutionMeters: 100,
      verticalAccuracyNote: 'Sintético',
      activeLayerForExport: 'elevation',
      roughnessVariant: 'tri_riley',
      tpiRadiusCells: 1,
    });

    assert.equal(res.status, 'success');
    assert.equal(res.holeCount, 1);
    assert.equal(res.validPixels, 300, '400 totales menos 100 del hueco = 300 píxeles');
    assertClose(res.areaKm2, 3.0, 0.02, 'área neta = 4 km² - 1 km² = 3.0 km²');
    assertClose(res.elevationStats?.max, 1000, 1e-6, 'los 9999 m dentro del hueco NO deben contaminar las estadísticas');
  });

  it('evita el doble conteo de áreas en polígonos superpuestos', () => {
    // Dos rectángulos de 0.10° × 0.10° que se superponen exactamente en la mitad (0.05° × 0.10°)
    const polyA: PolygonWithHoles = {
      outer: [
        [-99.10, 19.00],
        [-99.00, 19.00],
        [-99.00, 19.10],
        [-99.10, 19.10],
        [-99.10, 19.00],
      ],
      holes: [],
    };
    const polyB: PolygonWithHoles = {
      outer: [
        [-99.05, 19.00],
        [-98.95, 19.00],
        [-98.95, 19.10],
        [-99.05, 19.10],
        [-99.05, 19.00],
      ],
      holes: [],
    };
    const areaSingle = computePolygonWithHolesAreaM2(polyA);
    const unionArea = computePolygonsUnionAreaM2([polyA, polyB]);
    // La unión exacta es 1.5 veces el área individual (y nunca 2.0)
    const ratio = unionArea / areaSingle;
    assertClose(ratio, 1.5, 0.02, 'razón unión / cuadrado simple debe ser 1.5 (sin doble conteo)');
  });

  it('genera círculos geodésicos exactos sobre el elipsoide WGS84 en bajas y altas latitudes', () => {
    for (const center of [
      { lat: 19.4326, lng: -99.1332 }, // Ciudad de México
      { lat: 60.1699, lng: 24.9384 },  // Helsinki (alta latitud)
    ]) {
      const radiusM = 5000;
      const sel = buildCircleSelection(center, radiusM);
      const ring = sel.rings[0];
      assert.equal(ring.length, 73, '72 vértices + cierre');
      for (let i = 0; i < 72; i++) {
        const [lng, lat] = ring[i];
        const dist = vincentyDistanceMeters(center.lat, center.lng, lat, lng);
        assertClose(dist, radiusM, 0.05, `distancia geodésica vértice ${i} en lat=${center.lat}`);
      }
    }
  });
});

// ===========================================================================
// 7. TRANSFORMACIONES GEOGRÁFICAS WGS84 → UTM VS PROJ (proj4)
// ===========================================================================
describe('7. Transformaciones WGS84 → UTM comparadas contra PROJ (proj4)', () => {
  const referenceSites = [
    { name: 'Tijuana (11N)', lat: 32.5149, lng: -117.0382, zone: 11, south: false },
    { name: 'Hermosillo (12N)', lat: 29.0729, lng: -110.9559, zone: 12, south: false },
    { name: 'Monterrey (14N)', lat: 25.6866, lng: -100.3161, zone: 14, south: false },
    { name: 'Ciudad de México (14N)', lat: 19.4326, lng: -99.1332, zone: 14, south: false },
    { name: 'Xalapa (14N)', lat: 19.5438, lng: -96.9102, zone: 14, south: false },
    { name: 'Cancún (16N)', lat: 21.1619, lng: -86.8515, zone: 16, south: false },
    { name: 'Lima, Perú (18S)', lat: -12.0464, lng: -77.0428, zone: 18, south: true },
    { name: 'Santiago, Chile (19S)', lat: -33.4489, lng: -70.6693, zone: 19, south: true },
    { name: 'Bergen, Noruega (excepción 32V)', lat: 60.3913, lng: 5.3221, zone: 32, south: false },
    { name: 'Svalbard (excepción 33X)', lat: 78.2232, lng: 15.6267, zone: 33, south: false },
  ];

  for (const site of referenceSites) {
    it(`${site.name}: concuerda < 0.02 m con PROJ`, () => {
      const utm = toUTM(site.lat, site.lng);
      assert.equal(utm.zone, site.zone, `zona UTM en ${site.name}`);
      assert.equal(utm.hemisphere, site.south ? 'S' : 'N', `hemisferio en ${site.name}`);

      const projStr = `+proj=utm +zone=${site.zone} ${site.south ? '+south ' : ''}+datum=WGS84 +units=m +no_defs`;
      const [projE, projN] = proj4('EPSG:4326', projStr, [site.lng, site.lat]);

      assertClose(utm.easting, projE, 0.02, `${site.name} Easting vs PROJ`);
      assertClose(utm.northing, projN, 0.02, `${site.name} Northing vs PROJ`);
    });
  }
});

// ===========================================================================
// 8. SERIES CLIMATOLÓGICAS DE REFERENCIA (GARCÍA 2004 Y ESTACIONES INTERNAS)
// ===========================================================================
describe('8. Climatología — Reglas de Enriqueta García (2004) y comparación con estación de referencia', () => {
  it('clasifica correctamente tipos de referencia: Af, Aw(g), A(C), (A)C, C(w1), C(E), BW, BS0, BS1, ET(H), EF', () => {
    // Af: cálido húmedo todo el año (T=26 °C, P=2800 mm, mes más seco 120 mm >= 60 mm)
    const af = classifyEnriquetaGarcia(
      26.0,
      2800,
      makeMonthlySeries(
        [24, 24.5, 25.5, 26.5, 27.5, 27, 26.8, 26.8, 26.5, 26, 25.5, 24.4],
        [160, 130, 120, 140, 210, 320, 300, 310, 380, 320, 230, 180]
      ),
      17.5, -92.0, 150, 'Selva Lacandona'
    );
    assert.ok(af.formula.startsWith('Af'), `Af esperado, obtenido ${af.formula}`);

    // Aw con marcha Ganges (g: mes más cálido en mayo, antes del solsticio de verano)
    const aw = classifyEnriquetaGarcia(
      26.5,
      1100,
      makeMonthlySeries(
        [24.0, 25.0, 27.0, 29.0, 30.2, 28.0, 27.0, 27.0, 26.5, 26.0, 24.5, 23.8],
        [10, 5, 5, 10, 50, 220, 210, 230, 240, 90, 20, 10]
      ),
      19.2, -96.1, 20, 'Llanura Costera'
    );
    assert.ok(aw.formula.startsWith('Aw'), `Aw esperado, obtenido ${aw.formula}`);
    assert.ok(aw.formula.includes('g'), `marcha Ganges 'g' esperada en ${aw.formula}`);

    // A(C): semicálido del grupo A (Tmin >= 18°C y 18 <= T <= 22°C)
    const acA = classifyEnriquetaGarcia(
      20.5,
      1400,
      makeMonthlySeries(
        [18.2, 18.6, 19.5, 20.8, 22.0, 22.2, 21.8, 21.8, 21.5, 20.8, 19.8, 19.0],
        [25, 20, 20, 30, 90, 260, 250, 260, 270, 120, 35, 20]
      ),
      19.0, -96.9, 950, 'Transición Cálida'
    );
    assert.ok(acA.formula.startsWith('A(C)'), `A(C) esperado, obtenido ${acA.formula}`);

    // (A)C: semicálido del grupo C (T > 18°C pero mes más frío < 18°C)
    const acC = classifyEnriquetaGarcia(
      19.2,
      1500,
      makeMonthlySeries(
        [14.5, 15.5, 17.5, 20.0, 21.8, 22.0, 21.5, 21.5, 21.0, 19.5, 17.5, 15.5],
        [40, 35, 45, 60, 120, 280, 260, 250, 260, 90, 35, 25]
      ),
      19.5, -96.9, 1380, 'Bosque Mesófilo'
    );
    assert.ok(acC.formula.startsWith('(A)C'), `(A)C esperado, obtenido ${acC.formula}`);

    // C(w1): templado subhúmedo (12 <= T <= 18°C, P/T entre 43.2 y 55.0)
    const cw1 = classifyEnriquetaGarcia(
      16.0,
      780, // P/T = 48.75 -> w1
      makeMonthlySeries(
        [12.5, 14.0, 16.5, 18.5, 19.2, 18.0, 17.0, 17.0, 16.5, 15.5, 14.0, 13.3],
        [10, 8, 12, 25, 60, 140, 170, 165, 125, 45, 12, 8]
      ),
      19.4, -99.1, 2240, 'Valle de México'
    );
    assert.ok(cw1.formula.startsWith('C(w1)'), `C(w1) esperado, obtenido ${cw1.formula}`);

    // C(E): semifrío (5 <= T < 12°C, Tmax >= 10°C)
    const ce = classifyEnriquetaGarcia(
      9.5,
      1100,
      makeMonthlySeries(
        [6.5, 7.2, 8.8, 10.5, 11.8, 11.5, 10.8, 10.7, 10.5, 9.8, 8.5, 7.2],
        [15, 12, 18, 35, 85, 200, 230, 220, 185, 65, 20, 15]
      ),
      19.2, -98.6, 3300, 'Alta Montaña'
    );
    assert.ok(ce.formula.startsWith('C(E)'), `C(E) esperado, obtenido ${ce.formula}`);

    // BW: muy árido (T=24°C, w -> r = 20*(24+14)=760, r/2=380; P=180 < 380)
    const bw = classifyEnriquetaGarcia(
      24.0,
      180,
      makeMonthlySeries(
        [15, 17, 20, 24, 28, 32, 33, 32, 30, 25, 19, 15],
        [8, 6, 4, 2, 3, 12, 48, 52, 28, 8, 4, 5]
      ),
      29.1, -110.9, 200, 'Desierto Sonorense'
    );
    assert.ok(bw.formula.startsWith('BW'), `BW esperado, obtenido ${bw.formula}`);

    // BS0 vs BS1 (T=20°C, w -> r = 20*(20+14)=680, r/2=340)
    // BS0: P=400 -> P/T = 20.0 < 22.9
    const bs0 = classifyEnriquetaGarcia(
      20.0,
      400,
      makeMonthlySeries(
        [13, 15, 18, 21, 24, 26, 26, 25, 23, 20, 16, 13],
        [12, 10, 8, 15, 30, 70, 85, 80, 55, 20, 8, 7]
      ),
      22.1, -100.9, 1850, 'Altiplano Semiárido'
    );
    assert.ok(bs0.formula.startsWith('BS0'), `BS0 esperado, obtenido ${bs0.formula}`);

    // BS1: P=520 -> P/T = 26.0 >= 22.9 (< 680)
    const bs1 = classifyEnriquetaGarcia(
      20.0,
      520,
      makeMonthlySeries(
        [13, 15, 18, 21, 24, 26, 26, 25, 23, 20, 16, 13],
        [15, 12, 10, 20, 40, 95, 110, 105, 70, 25, 10, 8]
      ),
      20.6, -100.4, 1820, 'Bajío Semiárido'
    );
    assert.ok(bs1.formula.startsWith('BS1'), `BS1 esperado, obtenido ${bs1.formula}`);

    // ET(H) y EF
    const eth = classifyEnriquetaGarcia(
      4.0,
      900,
      makeMonthlySeries(
        [1.5, 2.0, 3.2, 4.5, 5.8, 6.2, 5.8, 5.6, 5.2, 4.0, 2.5, 1.7],
        [20, 18, 22, 40, 75, 155, 175, 165, 135, 55, 22, 18]
      ),
      19.0, -97.3, 4400, 'Tundra Alpina'
    );
    assert.ok(eth.formula.startsWith('ET(H)'), `ET(H) esperado, obtenido ${eth.formula}`);

    const ef = classifyEnriquetaGarcia(
      -5.0,
      600,
      makeMonthlySeries(
        [-8, -7.5, -6, -4.5, -3, -2.5, -3, -3.2, -4, -5, -6.5, -7.8],
        [30, 25, 30, 40, 55, 85, 95, 90, 70, 40, 20, 20]
      ),
      19.03, -97.27, 5600, 'Glaciar Citlaltépetl'
    );
    assert.ok(ef.formula.startsWith('EF'), `EF esperado, obtenido ${ef.formula}`);
    // Hemisferio Sur: verano Dic–Feb–Mar, invierno Jul–Ago–Sep (inversión estacional correcta)
    const southCw = classifyEnriquetaGarcia(
      16.0,
      780,
      makeMonthlySeries(
        [19.2, 18.5, 17.5, 16.0, 14.5, 13.0, 12.5, 13.5, 15.0, 16.5, 17.8, 18.8],
        [170, 165, 125, 45, 12, 8, 10, 8, 12, 25, 60, 140]
      ),
      -16.5, -68.1, 2400, 'Andes Centrales (HS)'
    );
    assert.ok(
      southCw.formula.startsWith('C(w1)'),
      `C(w1) en Hemisferio Sur esperado (lluvias estivales Dic-Mar), obtenido ${southCw.formula}`
    );
  });

  it('separa coincidencia categórica de diferencias cuantitativas, elimina puntajes arbitrarios y documenta catálogo interno', () => {
    assert.ok(MEXICAN_CLIMATE_STATIONS.length > 0);
    for (const st of MEXICAN_CLIMATE_STATIONS) {
      assert.equal(st.catalogOrigin, 'internal_reference_catalog');
      assert.ok(st.documentaryReference.length > 10, `falta referencia documental en ${st.id}`);
      assert.ok(st.climatologicalPeriod.length > 0, `falta periodo climatológico en ${st.id}`);
      assert.ok(
        st.sourceUrl === null || st.sourceUrl.startsWith('https://'),
        `sourceUrl inválido en ${st.id}`
      );
      assert.ok(
        st.consultedDate === null || st.consultedDate.length >= 8,
        `consultedDate inválido en ${st.id}`
      );
      assert.equal(
        st.provenanceStatus,
        'unverified_internal_reference',
        'no debe presentar registros del catálogo interno como certificados sin verificación viva'
      );
    }

    const garcia = classifyEnriquetaGarcia(
      16.0,
      780,
      makeMonthlySeries(
        [12.5, 14.0, 16.5, 18.5, 19.2, 18.0, 17.0, 17.0, 16.5, 15.5, 14.0, 13.3],
        [10, 8, 12, 25, 60, 140, 170, 165, 125, 45, 12, 8]
      ),
      19.4, -99.1, 2240, 'Ciudad de México'
    );
    const meta: ClimateSourceMetadata = {
      providerName: 'Open-Meteo Historical Archive',
      modelId: 'era5_seamless',
      dataset: 'ERA5-Seamless (ERA5-Land + ERA5)',
      period: '1991–2020 (30 años)',
      yearsCount: 30,
      validYearsByVariable: {
        temperature: { min: 30, max: 30 },
        precipitation: { min: 30, max: 30 },
        humidity: { min: 30, max: 30 },
      },
      spatialResolution: '~9 km (0.1°)',
      gridElevationMeters: 2240,
      tempRangeMethod: 'direct_daily_mean',
      humidityAvailable: true,
      isFallback: false,
    };

    // Sin estación de referencia: NO debe asignar puntuaciones arbitrarias ni concordancia
    const intl = buildReferenceStationComparison(garcia, 16.0, 780, garcia.ptQuotient, meta, null, 48.8, 2.3, 50);
    assert.equal(intl.status, 'international');
    assert.equal(intl.categoricalMatch, 'no_reference_station');
    assert.equal(intl.quantitativeComparison, null);
    assert.equal('concordanceScore' in intl, false, 'no debe existir concordancia numérica arbitraria');
    assert.equal(intl.isInternalCatalog, true);
    assert.ok(intl.verdictTitle.includes('Sin estación de referencia'));

    const noStMx = buildReferenceStationComparison(garcia, 16.0, 780, garcia.ptQuotient, meta, null, 19.4, -99.1, 2240);
    assert.equal(noStMx.categoricalMatch, 'no_reference_station');
    assert.equal(noStMx.quantitativeComparison, null);
    assert.equal('concordanceScore' in noStMx, false);

    // Con estación de referencia: separa categoría vs diferencias cuantitativas
    const st: StationVerification = {
      stationId: '09029',
      stationName: 'Tacubaya (Referencia Interna)',
      state: 'Ciudad de México',
      municipality: 'Miguel Hidalgo',
      distanceKm: 5.2,
      bearingDeg: 250,
      bearingCompass: 'OSO',
      stationElevationMeters: 2308,
      altitudeDeltaMeters: -68,
      officialFormula: "C(w1)(w)(b')ig",
      officialClimateName: 'Templado subhúmedo',
      annualMeanTemp: 16.5,
      annualPrecipitation: 800,
      ptQuotient: 48.5,
      winterRainPercentage: 3.8,
      thermalOscillation: 6.2,
      sourceAgency: 'Catálogo interno de referencia (SMN)',
      notes: 'Referencia interna',
      catalogOrigin: 'internal_reference_catalog',
      documentaryReference: 'SMN Normales Climatológicas',
      climatologicalPeriod: '1981–2010',
      sourceUrl: 'https://smn.conagua.gob.mx/',
      consultedDate: '2025-01-15',
      provenanceStatus: 'unverified_internal_reference',
    };

    const withSt = buildReferenceStationComparison(garcia, 16.0, 780, garcia.ptQuotient, meta, st, 19.4, -99.1, 2240);
    assert.equal(withSt.status, 'full_concordance');
    assert.equal(withSt.categoricalMatch, 'same_group');
    assert.equal(withSt.verdictTitle.includes('Doble Verificación Conforme'), false);
    assertClose(withSt.quantitativeComparison?.tempDiffC, -0.5, 1e-6, 'ΔT en °C');
    assertClose(withSt.quantitativeComparison?.precipDiffMm, -20, 1e-6, 'ΔP en mm');
    assertClose(withSt.quantitativeComparison?.precipDiffPct, -2.5, 1e-6, 'ΔP en %');
  });

  it('detecta sitios fuera de México (incluidos países limítrofes en el mismo bbox) y emite la leyenda de invalidez territorial de Enriqueta García', () => {
    assert.equal(
      OUT_OF_MEXICO_GARCIA_NOTICE,
      'SITIO FUERA DEL TERRITORIO DONDE EL SISTEMA ADAPTADO ES VÁLIDO'
    );

    // Sitios dentro de México
    assert.equal(isPointInMexicoTerritory(19.4326, -99.1332, 'México'), true);
    assert.equal(isPointInMexicoTerritory(19.5438, -96.9102, 'Mexico'), true);
    assert.equal(isPointInMexicoTerritory(32.5149, -117.0382, 'MEX'), true);
    assert.equal(isPointInMexicoTerritory(21.1619, -86.8515, 'México'), true);
    assert.equal(isPointInMexicoTerritory(19.4326, -99.1332, 'Internacional'), true);

    // Sitios fuera del cuadro delimitador
    assert.equal(isPointInMexicoTerritory(40.4168, -3.7038, 'España'), false);
    assert.equal(isPointInMexicoTerritory(48.8566, 2.3522, 'Francia'), false);
    assert.equal(isPointInMexicoTerritory(-12.0464, -77.0428, 'Perú'), false);
    assert.equal(isPointInMexicoTerritory(40.4168, -3.7038, null), false);

    // Países limítrofes cuyas coordenadas caen dentro del rectángulo geográfico de México
    assert.equal(isPointInMexicoTerritory(14.6349, -90.5069, 'Guatemala'), false);
    assert.equal(isPointInMexicoTerritory(17.251, -88.759, 'Belice'), false);
    assert.equal(isPointInMexicoTerritory(31.7619, -106.485, 'Estados Unidos'), false);
    assert.equal(isPointInMexicoTerritory(23.1136, -82.3666, 'Cuba'), false);
  });
});

// ===========================================================================
// 9. GEOTIFF METADATA Y REPROYECCIÓN EFECTIVA EPSG:3857 → EPSG:4326
// ===========================================================================
describe('9. Exportación GeoTIFF — GeoKeys proyectados reales y reproyección efectiva EPSG:3857 → EPSG:4326', () => {
  it('emite GeoKeys de CRS proyectado real (EPSG:3857 y EPSG:32614) en lugar de etiquetarlos como EPSG:4326', () => {
    const snap3857: SurfaceRasterExportSnapshot = {
      width: 10,
      height: 10,
      bounds: { west: -100, east: -99, south: 19, north: 20 },
      projectedBounds: {
        minX: lngLatToWebMercator(-100, 19)[0],
        minY: lngLatToWebMercator(-100, 19)[1],
        maxX: lngLatToWebMercator(-99, 20)[0],
        maxY: lngLatToWebMercator(-99, 20)[1],
      },
      epsgCode: 3857,
      isProjected: true,
      layerId: 'elevation',
      values: new Float32Array(100).fill(1500),
      noDataValue: -9999,
      crsCode: 'EPSG:3857',
    };

    const meta3857 = buildGeoTiffMetadataForSnapshot(snap3857);
    assert.equal(meta3857.GTModelTypeGeoKey, 1, 'ModelTypeProjected');
    assert.equal(meta3857.ProjectedCSTypeGeoKey, 3857);
    assert.equal(meta3857.GeographicTypeGeoKey, undefined);

    const snapUtm: SurfaceRasterExportSnapshot = {
      ...snap3857,
      epsgCode: 32614,
      crsCode: 'EPSG:32614',
      projectedBounds: { minX: 500000, minY: 2100000, maxX: 501000, maxY: 2101000 },
    };
    const metaUtm = buildGeoTiffMetadataForSnapshot(snapUtm);
    assert.equal(metaUtm.GTModelTypeGeoKey, 1);
    assert.equal(metaUtm.ProjectedCSTypeGeoKey, 32614);
  });

  it('reproyecta efectivamente EPSG:3857 a malla geográfica uniforme EPSG:4326 corrigiendo distorsión en Y y respetando NoData', () => {
    // Rango latitudinal amplio (10° N a 50° N) donde Web Mercator tiene fuerte distorsión no lineal en Y
    const width = 40;
    const height = 40;
    const [minX, minY] = lngLatToWebMercator(-100, 10);
    const [maxX, maxY] = lngLatToWebMercator(-90, 50);
    const values = new Float32Array(width * height);
    const noData = -9999;

    // Función analítica dependiente de la latitud geográfica: z(lat) = 100 * lat
    for (let row = 0; row < height; row++) {
      const my = maxY - ((row + 0.5) / height) * (maxY - minY);
      const [, lat] = webMercatorToLngLat(minX, my);
      for (let col = 0; col < width; col++) {
        // Dejar esquina superior izquierda en NoData
        if (row < 3 && col < 3) {
          values[row * width + col] = noData;
        } else {
          values[row * width + col] = 100 * lat;
        }
      }
    }

    const snap3857: SurfaceRasterExportSnapshot = {
      width,
      height,
      bounds: { west: -100, east: -90, south: 10, north: 50 },
      projectedBounds: { minX, minY, maxX, maxY },
      epsgCode: 3857,
      isProjected: true,
      layerId: 'elevation',
      values,
      noDataValue: noData,
      crsCode: 'EPSG:3857',
    };

    const wgs = reprojectWebMercatorSnapshotToWgs84(snap3857);
    assert.equal(wgs.isProjected, false);
    assert.equal(wgs.epsgCode, 4326);
    assert.equal(wgs.crsCode, 'EPSG:4326');

    const metaWgs = buildGeoTiffMetadataForSnapshot(wgs);
    assert.equal(metaWgs.GTModelTypeGeoKey, 2, 'ModelTypeGeographic');
    assert.equal(metaWgs.GeographicTypeGeoKey, 4326);

    // En la fila central de la malla WGS84 uniforme, lat = 30.0° -> z debe ser ~3000 m
    // (sin reproyección habría dado la latitud media en Mercator ≈ 32.0° -> ~3200 m, ¡200 m de error!)
    const midRow = 20;
    const expectedLatMid = 50 - ((midRow + 0.5) / height) * (50 - 10); // 29.5°
    const sampleVal = wgs.values[midRow * width + 20];
    assertClose(sampleVal, 100 * expectedLatMid, 1.5, 'reproyección corrige sesgo no lineal de Web Mercator');

    // Esquina superior izquierda debe seguir siendo NoData
    assert.equal(wgs.values[0], noData, 'celda NoData preservada tras reproyección');
  });
});

// ===========================================================================
// 10. MÓDULO HIDROLÓGICO — CONAGUA (DOF 2023/2020), TOPOLOGÍA, OVERPASS Y GLOFAS
// ===========================================================================
describe('10. Hidrología — CONAGUA (DOF 2023 y 2020), topología, recorte, multipolígonos y GloFAS', () => {
  const datasetPath = path.resolve(process.cwd(), 'public/data/conagua_cuencas_2020.json');
  const dataset = JSON.parse(fs.readFileSync(datasetPath, 'utf-8')) as ConaguaBasinsDataset;

  it('el catálogo CONAGUA contiene 757 cuencas, 37 RH, 13 RHA y ediciones completas DOF 2023 y DOF 2020 con selector de año', () => {
    assert.equal(dataset.basins.length, 757, '757 cuencas oficiales CONAGUA');
    const uniqueRh = new Set(dataset.basins.map((b) => b.rh));
    const uniqueRha = new Set(dataset.basins.map((b) => b.rhaId));
    assert.equal(uniqueRh.size, 37, '37 Regiones Hidrológicas oficiales');
    assert.equal(uniqueRha.size, 13, '13 Regiones Hidrológico-Administrativas oficiales');

    // Verificar cobertura completa de ambas ediciones (2020 histórica y 2023 vigente)
    let count2020 = 0;
    let count2023 = 0;
    for (const b of dataset.basins) {
      if (b.availabilityByYear?.['2020']) count2020 += 1;
      if (b.availabilityByYear?.['2023']) count2023 += 1;
    }
    assert.equal(count2020, 757, '757/757 cuencas con referencia histórica DOF 21 sep 2020');
    assert.equal(count2023, 757, '757/757 cuencas con disponibilidad vigente DOF 28 dic 2023');

    // Verificar cambio real oficial en Tijuana (0101): +7.492 (2020) -> -3.880 (2023)
    const tj2023 = findConaguaBasinAtPoint({ lat: 32.5149, lng: -117.0382 }, dataset, 2023);
    const tj2020 = findConaguaBasinAtPoint({ lat: 32.5149, lng: -117.0382 }, dataset, 2020);
    assert.ok(tj2023 && tj2020, 'Tijuana debe identificarse en ambas ediciones');
    assert.equal(tj2023.basin.id, 101);
    assert.equal(tj2023.selectedYear, 2023);
    assert.equal(tj2020.selectedYear, 2020);
    assertClose(tj2020.activeAvailability.volDisp, 7.492, 0.002, 'Tijuana DOF 2020');
    assertClose(tj2023.activeAvailability.volDisp, -3.88, 0.002, 'Tijuana DOF 2023');
    assert.ok(
      tj2023.activeAvailability.clasif.toLowerCase().includes('sin disponibilidad'),
      'Tijuana pasó a déficit en DOF 2023'
    );
  });

  it('valida topológicamente las 757 cuencas CONAGUA con 0 geometrías inválidas y MultiPolygons preservados', () => {
    const invalidBasins: Array<{ id: number; issues: string[] }> = [];
    let multiPolygonCount = 0;
    let totalPolygons = 0;
    for (const b of dataset.basins) {
      totalPolygons += b.polys.length;
      if (b.polys.length > 1) multiPolygonCount += 1;
      const issues = validateBasinTopology(b);
      if (issues.length > 0) {
        invalidBasins.push({ id: b.id, issues });
      }
    }
    assert.equal(
      invalidBasins.length,
      0,
      `Se esperaban 0 geometrías inválidas, encontradas ${invalidBasins.length}: ${JSON.stringify(invalidBasins.slice(0, 5))}`
    );
    assert.ok(multiPolygonCount >= 1 && totalPolygons > 757, 'Deben preservarse las cuencas MultiPolygon');
    assert.ok(dataset.topologyAudit, 'Debe documentar metadatos de auditoría topológica');
    assert.equal(dataset.topologyAudit?.invalidGeometriesCount, 0);
    assert.equal(dataset.topologyAudit?.totalPolygons, totalPolygons);
  });

  it('distingue pertenencia geométrica efectiva, aproximación limítrofe (≤2 km) y puntos fuera de México (null)', () => {
    const cdmx = findConaguaBasinAtPoint({ lat: 19.4326, lng: -99.1332 }, dataset, 2023);
    assert.ok(cdmx);
    assert.equal(cdmx.region.code, 'RH26');
    assert.equal(cdmx.rha.roman, 'XIII');
    assert.equal(cdmx.basin.id, 2670);
    assert.equal(cdmx.identificationQuality, 'exact_containment');
    assert.equal(cdmx.isApproximateAssignment, false);
    assert.equal(cdmx.distanceToBoundaryKm, 0);

    // Punto sintético a ~0.5 km fuera de una cuenca pequeña sintética -> aproximación limítrofe explícita
    const syntheticDataset: ConaguaBasinsDataset = {
      ...dataset,
      basins: [
        {
          id: 9999,
          rh: 26,
          nom: 'Cuenca Prueba',
          rhaId: 13,
          rhaNom: 'Aguas del Valle de México',
          subId: 9999,
          subNom: 'Cuenca Prueba',
          clasif: 'Con disponibilidad',
          volDisp: 10,
          areaKm2: 100,
          perimKm: 40,
          fechaDof: '28/12/2023',
          ano: 2023,
          nota: '',
          bbox: [-99.1, 19.0, -99.0, 19.1],
          polys: [
            [
              [
                [-99.1, 19.0],
                [-99.0, 19.0],
                [-99.0, 19.1],
                [-99.1, 19.1],
                [-99.1, 19.0],
              ],
            ],
          ],
        },
      ],
    };

    // A ~0.55 km al este del borde -99.0 (Δlng ≈ 0.005° en lat 19.05° -> ~525 m)
    const borderNear = findConaguaBasinAtPoint({ lat: 19.05, lng: -98.995 }, syntheticDataset, 2023);
    assert.ok(borderNear, 'Punto a 0.5 km del contorno debe devolverse como aproximación limítrofe explícita');
    assert.equal(borderNear.identificationQuality, 'border_proximity_approx');
    assert.equal(borderNear.isApproximateAssignment, true);
    assert.ok(borderNear.distanceToBoundaryKm > 0.3 && borderNear.distanceToBoundaryKm < 0.8);

    // Punto a > 5 km fuera -> NUNCA asignar silenciosamente
    const farOut = findConaguaBasinAtPoint({ lat: 19.05, lng: -98.9 }, syntheticDataset, 2023);
    assert.equal(farOut, null, 'Punto a >2 km fuera de límites no debe recibir cuenca');

    // Punto fuera de México en el catálogo completo -> null
    const outside = findConaguaBasinAtPoint({ lat: 40.4168, lng: -3.7038 }, dataset, 2023);
    assert.equal(outside, null, 'Coordenada fuera de México no debe inventar cuenca CONAGUA');
  });

  it('recorta exactamente una corriente recta que cruza un círculo de 1 km de radio (L = 2 km, densidad = 2/π)', () => {
    const center = { lat: 19.5, lng: -99.0 };
    const { mPerDegLng } = getWgs84MetersPerDeg(center.lat);
    // Corriente recta horizontal de 6 km (−3 km a +3 km respecto al centro)
    const halfSpanDeg = 3000 / mPerDegLng;
    const straightLine: [number, number][] = [
      [center.lat, center.lng - halfSpanDeg],
      [center.lat, center.lng + halfSpanDeg],
    ];

    const clipped = clipPolylineToCircle(straightLine, center, 1.0);
    assert.equal(clipped.clippedSegments.length, 1);
    assertClose(clipped.clippedLengthKm, 2.0, 0.015, 'longitud recortada dentro de círculo r=1 km debe ser 2.0 km');

    const summary = parseOverpassHydroResponse(
      [
        {
          type: 'way',
          id: 5001,
          tags: { waterway: 'river', name: 'Río Recto Test' },
          geometry: straightLine.map(([lat, lon]) => ({ lat, lon })),
        },
      ],
      center,
      1.0,
      'https://overpass-api.de/api/interpreter'
    );

    assert.equal(summary.waterways.length, 1);
    assertClose(summary.waterways[0].lengthInsideCircleKm, 2.0, 0.015, 'lengthInsideCircleKm = 2.0 km');
    assertClose(summary.waterways[0].totalOsmWayLengthKm, 6.0, 0.03, 'totalOsmWayLengthKm = 6.0 km');
    assert.notEqual(summary.totalWaterwayLengthKm, null);
    assert.notEqual(summary.estimatedDrainageDensityKmPerKm2, null);
    assertClose(summary.totalWaterwayLengthKm as number, 2.0, 0.015, 'totalWaterwayLengthKm = 2.0 km');
    assertClose(
      summary.estimatedDrainageDensityKmPerKm2 as number,
      2 / Math.PI,
      0.01,
      'densidad de drenaje = 2 / π ≈ 0.637 km/km²'
    );
  });

  it('calcula distancia exacta punto-segmento = 0 cuando la corriente atraviesa el sitio (aunque los vértices estén lejos)', () => {
    const origin = { lat: 19.5, lng: -99.0 };
    const crossingLine: [number, number][] = [
      [19.45, -99.0], // ~5.5 km al Sur
      [19.55, -99.0], // ~5.5 km al Norte
    ];

    const d = pointToPolylineDistanceKm(origin, crossingLine);
    assertClose(d.distanceKm, 0, 1e-6, 'distancia punto-segmento debe ser 0 exacto');

    const summary = parseOverpassHydroResponse(
      [
        {
          type: 'way',
          id: 5002,
          tags: { waterway: 'stream', name: 'Arroyo Central' },
          geometry: crossingLine.map(([lat, lon]) => ({ lat, lon })),
        },
      ],
      origin,
      5,
      'https://overpass-api.de/api/interpreter'
    );

    assert.equal(summary.waterways[0].distanceKm, 0, 'distanceKm debe ser 0 cuando atraviesa el punto');
    assert.equal(summary.waterways[0].bearingCompass, 'Cruza sitio');
  });

  it('reconstruye multipolígonos OSM con isla interior (outer + inner), resta su área y separa distancia a perímetro vs. centro', () => {
    const center = { lat: 19.5, lng: -99.0 };
    const { mPerDegLat, mPerDegLng } = getWgs84MetersPerDeg(center.lat);
    // Lago cuadrado de 2 km × 2 km (400 ha) con isla interior de 1 km × 1 km (100 ha) -> área neta = 300 ha
    const dLatOuter = 1000 / mPerDegLat;
    const dLngOuter = 1000 / mPerDegLng;
    const dLatInner = 500 / mPerDegLat;
    const dLngInner = 500 / mPerDegLng;

    const lakeRelation = {
      type: 'relation' as const,
      id: 7001,
      tags: { type: 'multipolygon', natural: 'water', water: 'lake', name: 'Lago con Isla' },
      members: [
        {
          type: 'way' as const,
          role: 'outer',
          geometry: [
            { lat: center.lat - dLatOuter, lon: center.lng - dLngOuter },
            { lat: center.lat - dLatOuter, lon: center.lng + dLngOuter },
            { lat: center.lat + dLatOuter, lon: center.lng + dLngOuter },
            { lat: center.lat + dLatOuter, lon: center.lng - dLngOuter },
            { lat: center.lat - dLatOuter, lon: center.lng - dLngOuter },
          ],
        },
        {
          type: 'way' as const,
          role: 'inner',
          geometry: [
            { lat: center.lat - dLatInner, lon: center.lng - dLngInner },
            { lat: center.lat - dLatInner, lon: center.lng + dLngInner },
            { lat: center.lat + dLatInner, lon: center.lng + dLngInner },
            { lat: center.lat + dLatInner, lon: center.lng - dLngInner },
            { lat: center.lat - dLatInner, lon: center.lng - dLngInner },
          ],
        },
      ],
    };

    // 1. Punto a 2 km al Este del centro (1 km fuera del borde Este del lago)
    const outsideOrigin = { lat: center.lat, lng: center.lng + 2000 / mPerDegLng };
    const sumOut = parseOverpassHydroResponse(
      [lakeRelation],
      outsideOrigin,
      5,
      'https://overpass-api.de/api/interpreter'
    );
    assert.equal(sumOut.waterBodies.length, 1);
    const wbOut = sumOut.waterBodies[0];
    assert.equal(wbOut.geometryKind, 'Polygon');
    assert.equal(wbOut.islandCount, 1, 'debe registrar 1 isla/hueco');
    assertClose(wbOut.grossAreaHa, 400, 4, 'área bruta ~400 ha');
    assertClose(wbOut.holesAreaHa, 100, 2, 'área de isla ~100 ha');
    assertClose(wbOut.areaHa, 300, 4, 'área neta = 400 - 100 = 300 ha');
    assertClose(wbOut.distanceToPerimeterKm, 1.0, 0.03, 'distancia al perímetro ~1.0 km');
    assertClose(wbOut.distanceToCenterKm, 2.0, 0.04, 'distancia al centro ~2.0 km');

    // 2. Punto en el espejo de agua (750 m al Este del centro, entre la isla y el borde exterior)
    const insideWaterOrigin = { lat: center.lat, lng: center.lng + 750 / mPerDegLng };
    const sumIn = parseOverpassHydroResponse(
      [lakeRelation],
      insideWaterOrigin,
      5,
      'https://overpass-api.de/api/interpreter'
    );
    assert.equal(sumIn.waterBodies[0].distanceToPerimeterKm, 0, 'dentro del espejo de agua la distancia al perímetro es 0');
    assert.ok(sumIn.waterBodies[0].distanceToCenterKm > 0.6, 'la distancia al centro sigue siendo positiva (~0.75 km)');

    // 3. Punto parado sobre la isla interior (en el centro exacto): NO está en agua -> distancia al borde de la isla ~0.5 km
    const onIsland = parseOverpassHydroResponse(
      [lakeRelation],
      center,
      5,
      'https://overpass-api.de/api/interpreter'
    );
    assertClose(onIsland.waterBodies[0].distanceToPerimeterKm, 0.5, 0.03, 'sobre la isla interior, dist. al agua ≈ 0.5 km');
  });

  it('conserva cortinas de presa abiertas (waterway=dam) como LineString y preserva MultiPolygons en GeoJSON', () => {
    const center = { lat: 19.5, lng: -99.0 };
    const summary = parseOverpassHydroResponse(
      [
        {
          type: 'way',
          id: 8001,
          tags: { waterway: 'dam', name: 'Cortina Presa Madín' },
          geometry: [
            { lat: 19.501, lon: -99.002 },
            { lat: 19.501, lon: -98.998 },
          ],
        },
        {
          type: 'relation',
          id: 8002,
          tags: { type: 'multipolygon', natural: 'water', water: 'reservoir', name: 'Sistema Bipartito' },
          members: [
            {
              type: 'way',
              role: 'outer',
              geometry: [
                { lat: 19.49, lon: -99.01 },
                { lat: 19.49, lon: -99.005 },
                { lat: 19.495, lon: -99.005 },
                { lat: 19.495, lon: -99.01 },
                { lat: 19.49, lon: -99.01 },
              ],
            },
            {
              type: 'way',
              role: 'outer',
              geometry: [
                { lat: 19.505, lon: -99.01 },
                { lat: 19.505, lon: -99.005 },
                { lat: 19.51, lon: -99.005 },
                { lat: 19.51, lon: -99.01 },
                { lat: 19.505, lon: -99.01 },
              ],
            },
          ],
        },
      ],
      center,
      5,
      'https://overpass-api.de/api/interpreter'
    );

    const dam = summary.waterBodies.find((wb) => wb.id === 'way-8001');
    const mp = summary.waterBodies.find((wb) => wb.id === 'relation-8002');
    assert.ok(dam, 'debe incluir la cortina de presa');
    assert.equal(dam.geometryKind, 'LineString', 'cortina abierta nunca debe convertirse en Polygon');
    assert.equal(dam.polygons.length, 0);
    assert.equal(dam.areaHa, null, 'una cortina lineal no tiene área poligonal');

    assert.ok(mp, 'debe incluir el embalse MultiPolygon');
    assert.equal(mp.geometryKind, 'MultiPolygon');
    assert.equal(mp.polygons.length, 2);

    const fc = buildHydrologyGeoJson(center, null, summary, null);
    const damFeat = fc.features.find((f) => f.properties?.id === 'way-8001');
    const mpFeat = fc.features.find((f) => f.properties?.id === 'relation-8002');
    assert.equal(damFeat?.geometry.type, 'LineString', 'GeoJSON conserva cortina de presa como LineString');
    assert.equal(mpFeat?.geometry.type, 'MultiPolygon', 'GeoJSON preserva geometría MultiPolygon');
  });

  it('maneja consultas sin datos (Overpass vacío y GloFAS todo null) sin fabricar ceros ni valores ficticios', () => {
    const origin = { lat: 19.5, lng: -99.0 };
    const emptyNet = parseOverpassHydroResponse([], origin, 5, 'https://overpass-api.de/api/interpreter');
    assert.equal(emptyNet.waterways.length, 0);
    assert.equal(emptyNet.waterBodies.length, 0);
    assert.equal(emptyNet.totalWaterwayLengthKm, 0);
    assert.equal(emptyNet.estimatedDrainageDensityKmPerKm2, 0);
    assert.equal(emptyNet.nearestWaterway, null);
    assert.equal(emptyNet.nearestWaterBody, null);

    const noDataGlofas = parseGlofasApiResponse(
      {
        latitude: 19.525,
        longitude: -99.025,
        daily: {
          time: ['2026-01-01', '2026-01-02', '2026-01-03'],
          river_discharge: [null, null, null],
          river_discharge_p25: [null, null, null],
          river_discharge_p75: [null, null, null],
        },
      },
      origin
    );
    assert.equal(noDataGlofas.status, 'no_data', 'todos los días nulos deben reportar status no_data');
    assert.equal(noDataGlofas.latestDischargeM3s, null);
    assert.equal(noDataGlofas.mean30dM3s, null);
    assert.equal(noDataGlofas.validPastDays, 0);
  });

  it('garantiza coherencia de ubicación, conteos, métricas GloFAS con incertidumbre y salidas CSV/GeoJSON', () => {
    const origin = { lat: 19.5438, lng: -96.9102 };
    const basinMatch = findConaguaBasinAtPoint(origin, dataset, 2023);
    assert.ok(basinMatch);
    assert.equal(basinMatch.region.code, 'RH28');

    const network = parseOverpassHydroResponse(
      [
        {
          type: 'way',
          id: 901,
          tags: { waterway: 'river', name: 'Río Sedeño', intermittent: 'no' },
          geometry: [
            { lat: 19.54, lon: -96.92 },
            { lat: 19.55, lon: -96.92 },
          ],
        },
      ],
      origin,
      5,
      'https://overpass-api.de/api/interpreter'
    );

    const discharge = parseGlofasApiResponse(
      {
        latitude: 19.525,
        longitude: -96.925,
        daily: {
          time: ['2025-01-01', '2025-01-02', '2099-01-01'],
          river_discharge: [12.4, 15.6, 18.0],
          river_discharge_median: [12.0, 15.0, 17.5],
          river_discharge_p25: [10.0, 13.0, 14.0],
          river_discharge_p75: [14.0, 18.0, 21.0],
          river_discharge_min: [8.0, 11.0, 12.0],
          river_discharge_max: [19.0, 22.0, 26.0],
        },
      },
      origin
    );

    assert.equal(discharge.status, 'success');
    assert.deepEqual(discharge.queryCoordinates, origin);
    assert.ok(discharge.cellBounds, 'debe calcular los límites de la celda efectiva GloFAS');
    assert.equal(discharge.validPastDays, 2);
    assert.equal(discharge.validForecastDays, 1);
    assertClose(discharge.mean30dM3s, 14.0, 0.01, 'media histórica separada del pronóstico');
    assertClose(discharge.forecastMeanM3s, 18.0, 0.01, 'media de pronóstico separada del histórico');
    assertClose(discharge.latestP25M3s, 13.0, 0.01, 'P25 último día histórico');
    assertClose(discharge.latestP75M3s, 18.0, 0.01, 'P75 último día histórico');

    // Coherencia entre resumen, GeoJSON y CSV
    assert.equal(network.displayedWaterwaysCount, network.exportedWaterwaysCount);
    const fc = buildHydrologyGeoJson(origin, basinMatch, network, discharge);
    assert.ok(fc.features.some((f) => f.properties?.layer === 'cuenca_conagua'));
    assert.ok(fc.features.some((f) => f.properties?.layer === 'celda_glofas_v4'));
    assert.equal(
      fc.features.filter((f) => f.properties?.layer === 'red_hidrografica_osm_recortada').length,
      network.exportedWaterwaysCount
    );

    const csv = buildHydrologyCsvText(origin, 'Xalapa', basinMatch, network, discharge);
    assert.ok(csv.includes('DOF 28 dic 2023') || csv.includes('28/12/2023'));
    assert.ok(csv.includes('Río Sedeño'));
    assert.ok(csv.includes('13 - 18'));
    assertClose(computePolylineLengthKm([[19.54, -96.92], [19.55, -96.92]]), 1.11, 0.03, 'longitud ~1.11 km');
    assert.ok(
      computeRingAreaHa([
        [19.54, -96.91],
        [19.54, -96.90],
        [19.55, -96.90],
        [19.55, -96.91],
        [19.54, -96.91],
      ]) > 100
    );
  });

  it('construye consultas Overpass independientes con timeout 45s/60s, servidores de respaldo y out body geom qt sin límites arbitrarios', () => {
    assert.equal(OVERPASS_SERVER_TIMEOUT_SEC, 45);
    assert.equal(OVERPASS_CLIENT_TIMEOUT_MS, 60_000);
    assert.deepEqual([...OVERPASS_ENDPOINTS], [
      'https://overpass-api.de/api/interpreter',
      'https://overpass.private.coffee/api/interpreter',
    ]);

    const origin = { lat: 18.8505, lng: -97.1036 };
    const qWaterways = buildWaterwaysOverpassQuery(origin, 8);
    const qBodies = buildWaterBodiesOverpassQuery(origin, 8);

    for (const q of [qWaterways, qBodies]) {
      assert.ok(q.includes('[out:json][timeout:45];'), 'debe incluir timeout de 45s');
      assert.ok(q.includes('out body geom qt;'), 'debe usar out body geom qt;');
      assert.ok(!q.includes('out center geom'), 'no debe usar out center geom');
      assert.ok(!/out\s+body\s+geom\s+\d+/.test(q), 'no debe imponer un tope numérico en la cláusula out');
    }

    assert.ok(qWaterways.includes('river|stream|canal|drain|ditch'), 'debe consultar ríos, arroyos, canales, drenes y zanjas');
    assert.ok(qBodies.includes('water|wetland'), 'debe consultar cuerpos de agua y humedales');
    assert.ok(qBodies.includes('lake|lagoon|reservoir|pond|basin|oxbow|wetland'), 'debe incluir lagos, lagunas, presas, estanques y humedales');
    assert.ok(qBodies.includes('landuse"="reservoir"'), 'debe incluir landuse=reservoir');
    assert.ok(qBodies.includes('waterway"="dam"'), 'debe incluir waterway=dam');
  });

  it('valida estrictamente respuestas de Overpass (HTTP 429/5xx, HTML OSM3S, JSON error, elements faltante y remark) sin convertir errores en cero', () => {
    const r429 = validateOverpassPayload('Too Many Requests', 429, 'text/plain');
    assert.equal(r429.ok, false);
    if (!r429.ok) {
      assert.equal(r429.errorCategory, 'service_unavailable');
      assert.equal(r429.retryable, true);
    }

    const r502 = validateOverpassPayload('<html><title>502 Bad Gateway</title></html>', 502, 'text/html');
    assert.equal(r502.ok, false);
    if (!r502.ok) assert.equal(r502.errorCategory, 'service_unavailable');

    const rHtml200 = validateOverpassPayload(
      '<html><body><p><strong>Error</strong>: runtime error: open64: 2 No such file or directory</p></body></html>',
      200,
      'text/html'
    );
    assert.equal(rHtml200.ok, false);
    if (!rHtml200.ok) {
      assert.equal(rHtml200.errorCategory, 'service_unavailable');
      assert.ok(rHtml200.errorMessage.includes('open64'));
    }

    const rJsonError = validateOverpassPayload(
      JSON.stringify({ error: 'Rate limit exceeded' }),
      200,
      'application/json'
    );
    assert.equal(rJsonError.ok, false);
    if (!rJsonError.ok) {
      assert.equal(rJsonError.errorCategory, 'service_unavailable');
      assert.ok(rJsonError.errorMessage.includes('Rate limit exceeded'));
    }

    const rNoElements = validateOverpassPayload(JSON.stringify({ version: 0.6 }), 200, 'application/json');
    assert.equal(rNoElements.ok, false);
    if (!rNoElements.ok) assert.equal(rNoElements.errorCategory, 'invalid_json');

    const rRemark = validateOverpassPayload(
      JSON.stringify({ elements: [], remark: 'runtime error: Query timed out in "query" at line 3 after 45 seconds.' }),
      200,
      'application/json'
    );
    assert.equal(rRemark.ok, false);
    if (!rRemark.ok) {
      assert.equal(rRemark.errorCategory, 'overpass_remark');
      assert.ok(rRemark.errorMessage.includes('timed out'));
    }

    const rEmpty = validateOverpassPayload('', 200, 'application/json');
    assert.equal(rEmpty.ok, false);
    if (!rEmpty.ok) assert.equal(rEmpty.errorCategory, 'invalid_json');

    const rValid = validateOverpassPayload(JSON.stringify({ version: 0.6, elements: [] }), 200, 'application/json');
    assert.equal(rValid.ok, true);
    if (rValid.ok) assert.deepEqual(rValid.elements, []);
  });

  it('distingue segmentos cartográficos vs corrientes identificadas, clasifica zanjas y humedales, conserva 100% de estadísticas y mantiene null en consultas parciales', () => {
    const center = { lat: 18.8505, lng: -97.1036 };

    // 1. Múltiples segmentos del mismo río + zanja + humedal
    const mixed = parseOverpassHydroResponse(
      [
        {
          type: 'way',
          id: 101,
          tags: { waterway: 'river', name: 'Río Orizaba' },
          geometry: [
            { lat: 18.848, lon: -97.104 },
            { lat: 18.852, lon: -97.104 },
          ],
        },
        {
          type: 'way',
          id: 102,
          tags: { waterway: 'river', name: 'Rio Orizaba' }, // variante sin tilde -> misma corriente identificada
          geometry: [
            { lat: 18.852, lon: -97.104 },
            { lat: 18.856, lon: -97.104 },
          ],
        },
        {
          type: 'way',
          id: 103,
          tags: { waterway: 'ditch' },
          geometry: [
            { lat: 18.851, lon: -97.102 },
            { lat: 18.851, lon: -97.100 },
          ],
        },
        {
          type: 'way',
          id: 201,
          tags: { natural: 'wetland', name: 'Humedal San Cristóbal' },
          geometry: [
            { lat: 18.849, lon: -97.102 },
            { lat: 18.849, lon: -97.099 },
            { lat: 18.852, lon: -97.099 },
            { lat: 18.852, lon: -97.102 },
            { lat: 18.849, lon: -97.102 },
          ],
        },
      ],
      center,
      5,
      'https://overpass-api.de/api/interpreter'
    );

    assert.equal(mixed.queryStatus, 'success_with_results');
    assert.equal(mixed.waterwaySegmentsCount, 3, '3 segmentos cartográficos (ways)');
    assert.equal(mixed.distinctNamedStreamsCount, 1, '1 corriente con nombre normalizado (Río Orizaba)');
    assert.equal(mixed.unnamedWaterwaySegmentsCount, 1, '1 segmento sin nombre (zanja)');
    assert.equal(mixed.identifiedWaterwaysCount, 2, '2 corrientes identificadas (1 con nombre + 1 sin nombre)');
    assert.equal(mixed.ditchCount, 1);
    assert.equal(mixed.waterBodies.length, 1);
    assert.equal(mixed.waterBodies[0].kind, 'wetland');
    assert.equal(mixed.waterBodies[0].kindLabel, 'Humedal');

    // 2. Consulta exitosa sin elementos -> queryStatus = 'success_empty'
    const emptyOk = parseOverpassHydroResponse([], center, 5, 'https://overpass-api.de/api/interpreter');
    assert.equal(emptyOk.queryStatus, 'success_empty');

    // 3. Consulta parcial (cuerpos de agua falló) -> nunca convertir en 0, devolver null
    const partialNoBodies = parseOverpassHydroResponse(
      [
        {
          type: 'way',
          id: 301,
          tags: { waterway: 'stream', name: 'Arroyo Metlac' },
          geometry: [
            { lat: 18.850, lon: -97.105 },
            { lat: 18.854, lon: -97.105 },
          ],
        },
      ],
      center,
      5,
      'https://overpass-api.de/api/interpreter',
      false,
      { waterwaysAvailable: true, waterBodiesAvailable: false }
    );
    assert.equal(partialNoBodies.queryStatus, 'partial');
    assert.equal(partialNoBodies.waterwaysAvailable, true);
    assert.equal(partialNoBodies.waterBodiesAvailable, false);
    assert.equal(partialNoBodies.waterBodyCount, null, 'subconsulta fallida de cuerpos de agua debe ser null, nunca 0');
    assert.equal(partialNoBodies.damOrReservoirCount, null);
    assert.ok((partialNoBodies.totalWaterwayLengthKm ?? 0) > 0);

    // 4. Más de 500 cauces: estadísticas y exportación al 100%, solo el mapa aplica límite visual con aviso
    const manyElements = Array.from({ length: MAX_MAP_DISPLAY_WATERWAYS + 20 }, (_, i) => ({
      type: 'way' as const,
      id: 9000 + i,
      tags: { waterway: 'stream', name: `Arroyo ${i + 1}` },
      geometry: [
        { lat: center.lat - 0.002 + (i % 20) * 0.0001, lon: center.lng - 0.002 },
        { lat: center.lat - 0.002 + (i % 20) * 0.0001, lon: center.lng + 0.002 },
      ],
    }));
    const fullStats = parseOverpassHydroResponse(
      manyElements,
      center,
      5,
      'https://overpass-api.de/api/interpreter'
    );
    assert.equal(fullStats.waterwaySegmentsCount, MAX_MAP_DISPLAY_WATERWAYS + 20);
    assert.equal(fullStats.exportedWaterwaysCount, MAX_MAP_DISPLAY_WATERWAYS + 20);
    assert.equal(fullStats.displayedWaterwaysCount, MAX_MAP_DISPLAY_WATERWAYS);
    assert.equal(fullStats.truncatedWaterwaysByCap, true);
  });
});

// ===========================================================================
// 11. ANÁLISIS BIOCLIMÁTICO: OMBROTÉRMICO, ARIDEZ, ET0, BALANCE HÍDRICO Y GLOBAL AI v3
// ===========================================================================
describe('11. Análisis Bioclimático — Ombrotérmico, Aridez, ET₀, Balance Hídrico y Global AI v3', () => {
  it('identifica meses secos (P <= 2T), maneja igualdad exacta (P = 2T) y temperaturas bajo cero (T < 0)', () => {
    const monthly = makeMonthlySeries(
      [-4, -2, 10, 15, 20, 22, 20, 20, 18, 14, 5, -1],
      [2, 5, 20, 25, 30, 80, 120, 110, 60, 28, 15, 3]
    );
    const ombro = computeOmbrothermicAnalysis(monthly);
    assert.ok(ombro);

    // Meses con T < 0: Ene (-4), Feb (-2), Dic (-1) -> 3 meses con T < 0, NO secos (2T < 0 <= P)
    const subZeroCount = ombro.months.filter((m) => m.isSubZeroTemp).length;
    assert.equal(ombro.hasSubZeroMonths, true);
    assert.equal(subZeroCount, 3);
    assert.equal(ombro.months[0].isDry, false);
    assert.equal(ombro.months[1].isDry, false);
    assert.equal(ombro.months[11].isDry, false);
    assert.equal(ombro.months[0].ombrothermicDeficitMm, 0);

    // Marzo: T = 10, P = 20 -> P === 2T (igualdad exacta -> tratado como seco, déficit 0)
    // Octubre: T = 14, P = 28 -> P === 2T (igualdad exacta -> tratado como seco, déficit 0)
    assert.equal(ombro.equalityBoundaryMonths.length, 2);
    assert.equal(ombro.months[2].isEqualityBoundary, true);
    assert.equal(ombro.months[2].isDry, true);
    assert.equal(ombro.months[2].ombrothermicDeficitMm, 0);
    assert.equal(ombro.months[9].isEqualityBoundary, true);
    assert.equal(ombro.months[9].isDry, true);

    // Abril: T = 15 (2T=30), P = 25 -> déficit 5
    // Mayo: T = 20 (2T=40), P = 30 -> déficit 10 (mes pico)
    assert.equal(ombro.months[3].isDry, true);
    assertClose(ombro.months[3].ombrothermicDeficitMm, 5, 1e-6, 'déficit Abril');
    assert.equal(ombro.months[4].isDry, true);
    assertClose(ombro.months[4].ombrothermicDeficitMm, 10, 1e-6, 'déficit Mayo');

    assert.equal(ombro.dryMonthsCount, 4); // Mar, Abr, May, Oct
    assert.equal(ombro.nonDryMonthsCount, 8);
    assertClose(ombro.dryMonthsPercentage, 33.3, 0.1, '% meses secos');
    assertClose(ombro.cumulativeOmbrothermicDeficitMm, 15, 1e-6, 'déficit acumulado');
    assert.equal(ombro.peakDeficitMonth?.monthIndex, 4);
    assertClose(ombro.peakDeficitMonth?.deficitMm, 10, 1e-6, 'déficit máximo');
    assert.ok(ombro.physicalDeficitDisclaimer.toLowerCase().includes('no representa un déficit hídrico físico'));
  });

  it('verifica relación exacta P = 2T en Bagnouls-Gaussen, compresión 1:10 (>100 mm) en Walter-Lieth e intersección poligonal', () => {
    // Bagnouls-Gaussen: P = 2T en todo el rango
    assertClose(bagnoulsGaussenPrecipToTempUnits(0), 0, 1e-9, 'BG 0 mm');
    assertClose(bagnoulsGaussenPrecipToTempUnits(40), 20, 1e-9, 'BG 40 mm');
    assertClose(bagnoulsGaussenPrecipToTempUnits(200), 100, 1e-9, 'BG 200 mm');

    // Walter-Lieth: P = 2T hasta 100 mm (100 mm -> 50 °C-eq), luego 1:10 (+100 mm -> +10 °C-eq)
    assertClose(walterLiethPrecipToTempUnits(0), 0, 1e-9, 'WL 0 mm');
    assertClose(walterLiethPrecipToTempUnits(60), 30, 1e-9, 'WL 60 mm');
    assertClose(walterLiethPrecipToTempUnits(100), 50, 1e-9, 'WL 100 mm');
    assertClose(walterLiethPrecipToTempUnits(200), 60, 1e-9, 'WL 200 mm');
    assertClose(walterLiethPrecipToTempUnits(350), 75, 1e-9, 'WL 350 mm');

    // Cruce exacto entre dos meses (y crece hacia abajo): mes 0 seco (yT=20, yP=40), mes 1 húmedo (yT=40, yP=20)
    const segs = buildBetweenCurveSegments([0, 100], [20, 40], [40, 20]);
    assert.equal(segs.dryPolygons.length, 1);
    assert.equal(segs.humidPolygons.length, 1);
    assertClose(segs.dryPolygons[0][1][0], 50, 1e-9, 'X cruce exacto');
    assertClose(segs.dryPolygons[0][1][1], 30, 1e-9, 'Y cruce exacto');
  });

  it('detecta periodos secos y con déficit hídrico que cruzan diciembre–enero (continuidad cíclica)', () => {
    const names = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

    // Secos en Nov, Dic, Ene, Feb (4 meses cruzando Dic-Ene) y otro en Jul (1 mes)
    const flags = [true, true, false, false, false, false, true, false, false, false, true, true];
    const periods = detectCyclicPeriods(flags, names);
    assert.equal(periods.length, 2);

    const wrapPeriod = periods.find((p) => p.wrapsYearBoundary);
    assert.ok(wrapPeriod, 'debe detectar periodo continuo cruzando diciembre-enero');
    assert.equal(wrapPeriod?.startMonthIndex, 10); // Nov
    assert.equal(wrapPeriod?.endMonthIndex, 1); // Feb
    assert.equal(wrapPeriod?.lengthMonths, 4);
    assert.ok(wrapPeriod?.label.startsWith('Nov–Feb'));

    const midPeriod = periods.find((p) => !p.wrapsYearBoundary);
    assert.equal(midPeriod?.lengthMonths, 1);
    assert.ok(midPeriod?.label.startsWith('Jul'));

    // Casos extremos: 12/12 meses secos y 0/12 meses secos
    const allDry = detectCyclicPeriods(Array(12).fill(true), names);
    assert.equal(allDry.length, 1);
    assert.equal(allDry[0].lengthMonths, 12);

    const noneDry = detectCyclicPeriods(Array(12).fill(false), names);
    assert.equal(noneDry.length, 0);
  });

  it('valida todos los umbrales exactos y dominios inválidos de De Martonne, Lang y UNEP', () => {
    // De Martonne: IDM = P / (T + 10), dominio T > -10 °C
    assert.equal(computeDeMartonneIndex(400, -10, 'test').status, 'invalid_domain');
    assert.equal(computeDeMartonneIndex(400, -15, 'test').status, 'invalid_domain');
    assert.equal(computeDeMartonneIndex(400, -15, 'test').value, null);

    // Fronteras exactas De Martonne (<5, 5-<10, 10-<20, 20-<30, 30-<60, >=60) con T=10 -> T+10=20
    assert.equal(computeDeMartonneIndex(80, 10, 'test').category, 'Hiperárido / Desértico'); // 4.0
    assert.equal(computeDeMartonneIndex(100, 10, 'test').category, 'Árido'); // 5.0
    assert.equal(computeDeMartonneIndex(200, 10, 'test').category, 'Semiárido'); // 10.0
    assert.equal(computeDeMartonneIndex(400, 10, 'test').category, 'Subhúmedo / Mediterráneo'); // 20.0
    assert.equal(computeDeMartonneIndex(600, 10, 'test').category, 'Húmedo'); // 30.0
    assert.equal(computeDeMartonneIndex(1200, 10, 'test').category, 'Perhúmedo'); // 60.0

    // Lang: IL = P / T, dominio T > 0 °C
    assert.equal(computeLangIndex(500, 0, 'test').status, 'invalid_domain');
    assert.equal(computeLangIndex(500, -2, 'test').status, 'invalid_domain');
    assert.equal(computeLangIndex(500, -2, 'test').value, null);

    // Fronteras exactas Lang (<40, 40-<60, 60-<100, 100-<160, >=160) con T=10
    assert.equal(computeLangIndex(390, 10, 'test').category, 'Árido / Desértico'); // 39
    assert.equal(computeLangIndex(400, 10, 'test').category, 'Semiárido / Estepario'); // 40
    assert.equal(computeLangIndex(600, 10, 'test').category, 'Subhúmedo / Sabana-Bosque claro'); // 60
    assert.equal(computeLangIndex(1000, 10, 'test').category, 'Húmedo / Bosque denso'); // 100
    assert.equal(computeLangIndex(1600, 10, 'test').category, 'Perhúmedo'); // 160

    // UNEP: IA = P / ETP, fronteras exactas (<0.05, 0.05-<0.20, 0.20-<0.50, 0.50-<0.65, >=0.65)
    assert.equal(classifyUnepAridityIndex(0.049).category, 'Hiperárido');
    assert.equal(classifyUnepAridityIndex(0.05).category, 'Árido');
    assert.equal(classifyUnepAridityIndex(0.199).category, 'Árido');
    assert.equal(classifyUnepAridityIndex(0.20).category, 'Semiárido');
    assert.equal(classifyUnepAridityIndex(0.499).category, 'Semiárido');
    assert.equal(classifyUnepAridityIndex(0.50).category, 'Subhúmedo seco');
    assert.equal(classifyUnepAridityIndex(0.649).category, 'Subhúmedo seco');
    assert.equal(classifyUnepAridityIndex(0.65).category, 'Fuera de las categorías de tierras secas');

    // UNEP con ETP faltante -> missing_data (nunca inventa valor)
    const unavailEt0 = computeAllEt0Methods(
      makeMonthlySeries(Array(12).fill(20), Array(12).fill(50)),
      19.4
    ).open_meteo_fao;
    const unepUnavail = computeUnepAridityIndex(600, unavailEt0);
    assert.equal(unepUnavail.status, 'missing_data');
    assert.equal(unepUnavail.value, null);
  });

  it('agrega ET₀ diaria mensual por año antes de promediar, rechaza series incompletas y jamás sustituye silenciosamente métodos ET₀', () => {
    // 1. Serie diaria sintética completa para 30 años (1991-2020) con ET0 = 4.0 mm/día en enero (31 días = 124 mm/mes)
    const times: string[] = [];
    const et0Daily: Array<number | null> = [];
    for (let yr = 1991; yr <= 2020; yr++) {
      for (let m = 1; m <= 12; m++) {
        const days = new Date(Date.UTC(yr, m, 0)).getUTCDate();
        for (let d = 1; d <= days; d++) {
          const mm = String(m).padStart(2, '0');
          const dd = String(d).padStart(2, '0');
          times.push(`${yr}-${mm}-${dd}`);
          et0Daily.push(m === 1 ? 4.0 : 3.0);
        }
      }
    }
    const agg = aggregateMonthlyEt0FromDailySeries(times, et0Daily, 25);
    assertClose(agg.monthlyNormalsMm[0], 124.0, 0.05, 'Enero = 31 * 4.0 mm');
    assert.equal(agg.validYearsPerMonth[0], 30);
    assert.ok(agg.annualNormalMm !== null && agg.annualNormalMm > 1100);

    // 2. Serie con pocos años válidos (<25) -> rechazada con null, sin inventar valores
    const shortAgg = aggregateMonthlyEt0FromDailySeries(times.slice(0, 365 * 5), et0Daily.slice(0, 365 * 5), 25);
    assert.equal(shortAgg.annualNormalMm, null);
    assert.equal(shortAgg.monthlyNormalsMm[0], null);

    // 3. Simulación NASA POWER (sin ET0 FAO-56 y Tmax/Tmin derivados):
    // open_meteo_fao DEBE permanecer 'unavailable' (sin sustituir por Thornthwaite/Hargreaves),
    // mientras Hargreaves advierte explícitamente que Tmax/Tmin son derivados.
    const nasaMeta: ClimateSourceMetadata = {
      providerName: 'NASA POWER (MERRA-2)',
      modelId: 'MERRA-2',
      dataset: 'NASA POWER Climatology 1991–2020',
      period: '1991–2020 (30 años)',
      yearsCount: 30,
      spatialResolution: '~50 km (0.5°)',
      gridElevationMeters: null,
      tempRangeMethod: 'diurnal_range_derived',
      humidityAvailable: true,
      et0FaoAvailable: false,
      isFallback: true,
    };
    const nasaMonthly = makeMonthlySeries(
      [14, 15.5, 18, 20, 21, 19.5, 18.5, 18.5, 18, 17, 15.5, 14.2],
      [12, 10, 14, 28, 65, 140, 175, 165, 130, 48, 15, 10]
    );
    const methods = computeAllEt0Methods(nasaMonthly, 19.43, nasaMeta);
    assert.equal(methods.open_meteo_fao.status, 'unavailable');
    assert.equal(methods.open_meteo_fao.annualMm, null);
    assert.equal(methods.thornthwaite.status, 'available');
    assert.ok((methods.thornthwaite.annualMm ?? 0) > 500);
    assert.equal(methods.hargreaves_samani.status, 'available');
    assert.equal(methods.hargreaves_samani.usesEstimatedTempRange, true);
    assert.ok(methods.hargreaves_samani.limitationNote.toLowerCase().includes('derivad'));

    // Balance hídrico sobre método no disponible -> available: false, totales null (jamás 0)
    const wbUnavailable = computeClimaticWaterBalance(nasaMonthly, methods.open_meteo_fao);
    assert.equal(wbUnavailable.available, false);
    assert.equal(wbUnavailable.annualClimateBalanceMm, null);
    assert.equal(wbUnavailable.annualCumulativeDeficitMm, null);

    // Balance hídrico sobre Thornthwaite -> identidades exactas BH = P - ETP y suma de déficit/excedente
    const wbThorn = computeClimaticWaterBalance(nasaMonthly, methods.thornthwaite);
    assert.equal(wbThorn.available, true);
    assert.ok(wbThorn.soilBalanceDisclaimer.toLowerCase().includes('suelo'));
    for (const row of wbThorn.months) {
      assert.ok(row.etpMm !== null && row.balanceMm !== null);
      assertClose(row.balanceMm!, row.precipitationMm - row.etpMm!, 0.15, `BH ${row.month}`);
      assertClose(row.potentialDeficitMm!, Math.max(0, row.etpMm! - row.precipitationMm), 0.15, `Def ${row.month}`);
      assertClose(row.potentialSurplusMm!, Math.max(0, row.precipitationMm - row.etpMm!), 0.15, `Exc ${row.month}`);
    }
    assertClose(
      wbThorn.annualClimateBalanceMm!,
      wbThorn.annualPrecipMm - wbThorn.annualEtpMm!,
      0.25,
      'BH anual'
    );
  });

  it('muestrea un GeoTIFF real Global AI & PET v3 en memoria con factor 0.0001, detección NoData y contraste 1970–2000 vs 1991–2020', async () => {
    assert.equal(
      GLOBAL_ARIDITY_V3_REFERENCE_URL,
      'https://www.global-ai-pet.org/global-aridity-index-pet-database/'
    );
    assert.ok(GLOBAL_ARIDITY_V3_PERIOD.includes('1970–2000'));

    const inferredAi = inferGlobalAridityLayerMetadata('awi_pm_sr_yr_v3.tif');
    assert.equal(inferredAi.layerKind, 'ai_v3');
    assert.equal(inferredAi.defaultScaleFactor, 0.0001);

    // Crear un GeoTIFF real 4×4 en EPSG:4326 cubriendo [-100..-96, 18..22] (1°/px)
    // Fila 0 = lat [21..22], Fila 1 = lat [20..21], Fila 2 = lat [19..20], Fila 3 = lat [18..19]
    // Col 0 = lon [-100..-99], Col 1 = lon [-99..-98], Col 2 = lon [-98..-97], Col 3 = lon [-97..-96]
    // Ponemos valor bruto 4200 (AI = 0.4200 -> Semiárido) en (row 2, col 1 -> lat 19.5, lon -98.5)
    // y valor NoData (-9999) en (row 0, col 0 -> lat 21.5, lon -99.5)
    const values = new Float32Array(16).fill(7500);
    values[2 * 4 + 1] = 4200;
    values[0 * 4 + 0] = -9999;

    const ab = await writeArrayBuffer(values, {
      height: 4,
      width: 4,
      SamplesPerPixel: 1,
      BitsPerSample: [32],
      SampleFormat: [3],
      ModelPixelScale: [1, 1, 0],
      ModelTiepoint: [0, 0, 0, -100, 22, 0],
      GeographicTypeGeoKey: 4326,
      GTModelTypeGeoKey: 2,
      GTRasterTypeGeoKey: 1,
      GDAL_NODATA: '-9999',
    });

    const sampleValid = await sampleGlobalAridityGeoTiff(ab, 'global_ai_v3_test.tif', {
      coords: { lat: 19.5, lng: -98.5 },
      layerKind: 'ai_v3',
      scaleFactor: 0.0001,
      activeNormalPeriod: '1991–2020 (30 años)',
    });
    assert.equal(sampleValid.isNoData, false);
    assert.equal(sampleValid.rawValue, 4200);
    assertClose(sampleValid.scaledValue, 0.42, 1e-6, 'AI escalado 4200 * 0.0001');
    assert.equal(sampleValid.unepCategory, 'Semiárido');
    assert.ok(sampleValid.referencePeriod.includes('1970–2000'));
    assert.ok(sampleValid.comparisonNote.includes('1970–2000'));
    assert.ok(sampleValid.comparisonNote.includes('1991–2020'));

    const sampleNoData = await sampleGlobalAridityGeoTiff(ab, 'global_ai_v3_test.tif', {
      coords: { lat: 21.5, lng: -99.5 },
      layerKind: 'ai_v3',
      scaleFactor: 0.0001,
    });
    assert.equal(sampleNoData.isNoData, true);
    assert.equal(sampleNoData.scaledValue, null);
    assert.equal(sampleNoData.unepCategory, null);
  });

  it('clasifica Köppen-Geiger independientemente y mantiene coherencia completa en la exportación CSV bioclimática', () => {
    // Casos canónicos Köppen-Geiger (Peel et al., 2007)
    const kgAf = classifyKoppenGeiger(
      makeMonthlySeries(Array(12).fill(26.5), Array(12).fill(210)),
      17.5
    );
    assert.equal(kgAf?.code, 'Af');

    const kgBWh = classifyKoppenGeiger(
      makeMonthlySeries(
        [15, 17, 20, 24, 28, 32, 33, 32, 29, 25, 19, 15],
        [12, 8, 5, 2, 1, 5, 25, 30, 15, 8, 6, 10]
      ),
      29.1
    );
    assert.equal(kgBWh?.code, 'BWh');

    const kgCwb = classifyKoppenGeiger(
      makeMonthlySeries(
        [12.5, 14.0, 16.5, 18.5, 19.2, 18.0, 17.0, 17.0, 16.5, 15.5, 14.0, 13.3],
        [10, 8, 12, 25, 60, 140, 170, 165, 125, 45, 12, 8]
      ),
      19.43
    );
    assert.equal(kgCwb?.code, 'Cwb');

    const kgSouthCsa = classifyKoppenGeiger(
      makeMonthlySeries(
        [23, 22.5, 20, 16, 13, 10, 9.5, 11, 13.5, 16.5, 19.5, 22],
        [5, 6, 12, 35, 85, 120, 115, 90, 50, 25, 10, 6]
      ),
      -33.45
    );
    assert.equal(kgSouthCsa?.code, 'Csa');
    assert.equal(kgSouthCsa?.hemisphere, 'S');

    // Coherencia del CSV bioclimático y aridez
    const monthlyWithEt0: MonthlyClimate[] = makeMonthlySeries(
      [12.5, 14.0, 16.5, 18.5, 19.2, 18.0, 17.0, 17.0, 16.5, 15.5, 14.0, 13.3],
      [10, 8, 12, 25, 60, 140, 170, 165, 125, 45, 12, 8]
    ).map((m) => ({ ...m, et0FaoMm: 100, validYearsEt0: 30 }));

    const garcia = classifyEnriquetaGarcia(16.0, 780, monthlyWithEt0, 19.43, -99.13, 2240, 'CDMX');
    const meta: ClimateSourceMetadata = {
      providerName: 'Open-Meteo Historical Archive',
      modelId: 'era5_seamless',
      dataset: 'ERA5-Seamless',
      period: '1991–2020 (30 años)',
      yearsCount: 30,
      spatialResolution: '~9 km (0.1°)',
      gridElevationMeters: 2240,
      tempRangeMethod: 'direct_daily_mean',
      humidityAvailable: true,
      et0FaoAvailable: true,
      isFallback: false,
    };
    const et0Methods = computeAllEt0Methods(monthlyWithEt0, 19.43, meta);
    const aridCheck = computeAridityAnalysis(780, 16.0, et0Methods.open_meteo_fao, 'Open-Meteo');
    assertClose(aridCheck.unep.value, 0.65, 1e-6, 'AI UNEP = 780/1200');
    assert.ok(aridCheck.aridityVsDroughtNote.toLowerCase().includes('sequía'));

    const fakeReport: LocationReport = {
      coordinates: { lat: 19.43, lng: -99.13 },
      dms: {
        lat: { degrees: 19, minutes: 25, seconds: 48, direction: 'N', formatted: '19°25\'48" N' },
        lng: { degrees: 99, minutes: 7, seconds: 48, direction: 'W', formatted: '99°07\'48" W' },
        fullFormatted: '19°25\'48" N, 99°07\'48" W',
      },
      utm: {
        zone: 14,
        hemisphere: 'N',
        easting: 486350,
        northing: 2148500,
        centralMeridian: -99,
        convergenceDeg: 0,
        scaleFactor: 0.9996,
        formatted: '14N 486350 E, 2148500 N',
      },
      localityName: 'Ciudad de México',
      administrativeArea: 'CDMX',
      country: 'México',
      address: 'Ciudad de México, México',
      elevation: { elevationMeters: 2240, status: 'success', source: 'open-meteo' },
      climate: {
        climateType: garcia.climateName,
        description: garcia.detailedDescription,
        stationNote: 'Celda Open-Meteo CDMX',
        annualMeanTemp: 16.0,
        annualMaxTemp: 23.0,
        annualMinTemp: 9.0,
        annualPrecipitation: 780,
        annualEt0FaoMm: 1200,
        avgHumidity: 62,
        monthly: monthlyWithEt0,
        garcia,
        koppenGeiger: kgCwb,
        ombrothermic: computeOmbrothermicAnalysis(monthlyWithEt0),
        et0Methods,
        sourceMetadata: meta,
        isMexicoTerritory: true,
        status: 'success',
      },
      nearbyLocalities: [],
      timestamp: '2026-01-01',
    };

    const csv = buildBioclimateCsvText(fakeReport, { selectedEt0Method: 'open_meteo_fao' });
    assert.ok(csv.includes('Köppen-Geiger'));
    assert.ok(csv.includes('Cwb'));
    assert.ok(csv.includes('De Martonne'));
    assert.ok(csv.includes('Lang'));
    assert.ok(csv.includes('UNEP'));
    assert.ok(csv.includes('0.650') || csv.includes('0.65'), 'AI UNEP = 780 / 1200 = 0.65');
    assert.ok(csv.toLowerCase().includes('aridez'), 'debe incluir distinción aridez vs. sequía');
    assert.ok(csv.toLowerCase().includes('suelo'), 'debe incluir nota de balance climático no edáfico');
  });
});

// ---------------------------------------------------------------------------
// 12. HIDROLOGÍA MULTIFUENTE, OPTIMIZACIÓN OVERPASS Y FLATGEOBUF
// ---------------------------------------------------------------------------

describe('12. Hidrología multifuente, enfriamiento/caché Overpass y FlatGeobuf con índice espacial', () => {
  it('incluye las 7 fuentes oficiales, notas científicas HydroRIVERS/HydroLAKES y manifiesto estático honesto', () => {
    assert.deepEqual(HYDRO_SOURCE_OPTIONS_ORDER, [
      'auto',
      'overpass',
      'hydrorivers',
      'hydrolakes',
      'hydrobasins',
      'inegi',
      'user_vectors',
    ]);
    assert.equal(
      HYDRO_SOURCE_CATALOG.hydrorivers.officialUrl,
      'https://www.hydrosheds.org/products/hydrorivers'
    );
    assert.equal(
      HYDRO_SOURCE_CATALOG.hydrolakes.officialUrl,
      'https://www.hydrosheds.org/products/hydrolakes'
    );
    assert.equal(
      HYDRO_SOURCE_CATALOG.hydrobasins.officialUrl,
      'https://www.hydrosheds.org/products/hydrobasins'
    );
    assert.equal(HYDRO_SOURCE_CATALOG.overpass.secondaryUrl, 'https://download.geofabrik.de/');

    // Rigor científico obligatorio
    assert.ok(
      HYDRO_SOURCE_CATALOG.hydrorivers.limitations.toLowerCase().includes('arroyos') &&
        HYDRO_SOURCE_CATALOG.hydrorivers.limitations.toLowerCase().includes('zanjas'),
      'HydroRIVERS debe advertir que no representa necesariamente arroyos pequeños ni zanjas'
    );
    assert.ok(
      HYDRO_SOURCE_CATALOG.hydrolakes.limitations.includes('10 hect'),
      'HydroLAKES debe advertir umbral ≥ 10 hectáreas'
    );

    // Verificar manifiesto estático real en public/data/hydro_sources_manifest.json
    const manifestPath = path.resolve(process.cwd(), 'public/data/hydro_sources_manifest.json');
    const rawManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as HydroSourcesManifest;
    assert.ok(Array.isArray(rawManifest.sources) && rawManifest.sources.length >= 4);
    for (const entry of rawManifest.sources) {
      assert.equal(entry.configured, false, `Fuente ${entry.sourceId} sin archivos alojados no debe declararse configured=true`);
      assert.equal(entry.files.length, 0);
    }

    const avail = evaluateHydroSourcesAvailability(rawManifest.sources, {});
    const hrAvail = avail.find((a) => a.id === 'hydrorivers');
    assert.equal(hrAvail?.available, false);
    assert.equal(hrAvail?.availabilityKind, 'not_configured');
  });

  it('procesa FlatGeobuf (.fgb) binario con índice espacial en navegador para HydroRIVERS, HydroLAKES y HydroBASINS sin llamar a Overpass', async () => {
    const center = { lat: 19.52, lng: -96.92 };
    const radiusKm = 5;

    // Interceptar fetch global para probar CERO llamadas HTTP / Overpass
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls++;
      throw new Error('NO debería invocar fetch/Overpass para archivos locales');
    }) as typeof fetch;

    try {
      // 1. HydroRIVERS en FlatGeobuf real
      const hydroRiversFc: GeoJSON.FeatureCollection = {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {
              HYRIV_ID: 70451234,
              ORD_STRA: 4,
              DIS_AV_CMS: 18.4,
              NAME: 'Río Sedeño (HydroRIVERS)',
            },
            geometry: {
              type: 'LineString',
              coordinates: [
                [-96.96, 19.52],
                [-96.92, 19.52],
                [-96.88, 19.52],
              ],
            },
          },
          {
            // Cauce lejano fuera del bbox/círculo (descartado por índice espacial R-Tree)
            type: 'Feature',
            properties: { HYRIV_ID: 99999999, ORD_STRA: 2, NAME: 'Río Lejano' },
            geometry: {
              type: 'LineString',
              coordinates: [
                [-105.0, 25.0],
                [-104.9, 25.0],
              ],
            },
          },
        ],
      };

      const fgbRiversBytes = serializeFgb(hydroRiversFc);
      const indexedFeatures = await readFlatGeobufFeatures(fgbRiversBytes, {
        west: -97.0,
        south: 19.45,
        east: -96.84,
        north: 19.59,
      });
      assert.equal(indexedFeatures.length, 1, 'Índice espacial FGB debe devolver solo el cauce en el bbox');

      const hrLayer: UserImportedHydroLayer = {
        fileName: 'hydrorivers_veracruz.fgb',
        format: 'fgb',
        featureCount: hydroRiversFc.features.length,
        bounds: computeFeatureCollectionBounds(hydroRiversFc.features).bounds,
        geojson: hydroRiversFc,
        targetSource: 'hydrorivers',
        rawFgbBytes: fgbRiversBytes,
      };

      const hrRes = await queryAlternativeHydroSource('hydrorivers', center, radiusKm, {
        localDataset: hrLayer,
      });
      assert.equal(fetchCalls, 0, 'Cero llamadas a Overpass');
      assert.equal(hrRes.waterwaysStatus, 'success_with_results');
      assert.equal(hrRes.waterBodiesStatus, 'out_of_coverage');
      assert.equal(hrRes.waterways.length, 1);
      assert.equal(hrRes.waterways[0]?.strahlerOrder, 4);

      const hrSummary = await fetchHydroNetworkBySource(center, radiusKm, {
        sourceMode: 'hydrorivers',
        sourceDatasets: { hydrorivers: hrLayer },
      });
      assert.equal(fetchCalls, 0, 'fetchHydroNetworkBySource en modo hydrorivers no debe llamar a Overpass');
      assert.equal(hrSummary.waterwaysAvailable, true);
      assert.equal(hrSummary.waterBodiesAvailable, false);
      assert.equal(hrSummary.waterBodyCount, null, 'HydroRIVERS no debe reportar 0 cuerpos de agua');
      assert.ok((hrSummary.totalWaterwayLengthKm ?? 0) > 6 && (hrSummary.totalWaterwayLengthKm ?? 0) < 10);

      // 2. HydroLAKES en FlatGeobuf real con isla (anillo interior)
      const hydroLakesFc: GeoJSON.FeatureCollection = {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {
              Hylak_id: 12345,
              Lake_name: 'Laguna El Castillo',
              Lake_type: 1,
              Vol_total: 4.2,
              Depth_avg: 6.5,
            },
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [-96.93, 19.515],
                  [-96.91, 19.515],
                  [-96.91, 19.525],
                  [-96.93, 19.525],
                  [-96.93, 19.515],
                ],
                [
                  [-96.922, 19.518],
                  [-96.918, 19.518],
                  [-96.918, 19.522],
                  [-96.922, 19.522],
                  [-96.922, 19.518],
                ],
              ],
            },
          },
        ],
      };
      const fgbLakesBytes = serializeFgb(hydroLakesFc);
      const hlLayer: UserImportedHydroLayer = {
        fileName: 'hydrolakes_mx.fgb',
        format: 'fgb',
        featureCount: 1,
        bounds: computeFeatureCollectionBounds(hydroLakesFc.features).bounds,
        geojson: hydroLakesFc,
        targetSource: 'hydrolakes',
        rawFgbBytes: fgbLakesBytes,
      };
      const hlSummary = await fetchHydroNetworkBySource(center, radiusKm, {
        sourceMode: 'hydrolakes',
        sourceDatasets: { hydrolakes: hlLayer },
      });
      assert.equal(hlSummary.waterBodiesAvailable, true);
      assert.equal(hlSummary.waterwaysAvailable, false);
      assert.equal(hlSummary.totalWaterwayLengthKm, null, 'HydroLAKES no debe reportar 0 km de ríos');
      assert.equal(hlSummary.waterBodyCount, 1);
      assert.equal(hlSummary.waterBodies[0]?.islandCount, 1);
      assert.ok((hlSummary.waterBodies[0]?.holesAreaHa ?? 0) > 10);

      // 3. HydroBASINS en FlatGeobuf real
      const hydroBasinsFc: GeoJSON.FeatureCollection = {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {
              HYBAS_ID: 7080451200,
              PFAF_ID: 73251408,
              SUB_AREA: 412.6,
              UP_AREA: 1250.8,
            },
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [-97.05, 19.42],
                  [-96.80, 19.42],
                  [-96.80, 19.62],
                  [-97.05, 19.62],
                  [-97.05, 19.42],
                ],
              ],
            },
          },
        ],
      };
      const fgbBasinsBytes = serializeFgb(hydroBasinsFc);
      const hbLayer: UserImportedHydroLayer = {
        fileName: 'hydrobasins_lev08.fgb',
        format: 'fgb',
        featureCount: 1,
        bounds: computeFeatureCollectionBounds(hydroBasinsFc.features).bounds,
        geojson: hydroBasinsFc,
        targetSource: 'hydrobasins',
        rawFgbBytes: fgbBasinsBytes,
      };
      const hbSummary = await fetchHydroNetworkBySource(center, radiusKm, {
        sourceMode: 'hydrobasins',
        sourceDatasets: { hydrobasins: hbLayer },
      });
      assert.equal(hbSummary.queryStatus, 'success_with_results');
      assert.equal(hbSummary.hydroBasinsMatch?.basinId, '7080451200');
      assert.equal(hbSummary.hydroBasinsMatch?.pfafId, '73251408');
      assert.equal(hbSummary.totalWaterwayLengthKm, null);
      assert.equal(hbSummary.waterBodyCount, null);

      // 4. Punto fuera de cobertura del archivo local -> out_of_coverage (nunca 0)
      const oocSummary = await fetchHydroNetworkBySource(
        { lat: 32.5, lng: -116.5 },
        5,
        { sourceMode: 'hydrorivers', sourceDatasets: { hydrorivers: hrLayer } }
      );
      assert.equal(oocSummary.queryStatus, 'out_of_coverage');
      assert.equal(oocSummary.totalWaterwayLengthKm, null);
      assert.equal(oocSummary.waterBodyCount, null);
      assert.equal(fetchCalls, 0);

      // 5. Fuente no configurada (sin archivo local ni manifiesto) -> not_configured
      const ncSummary = await fetchHydroNetworkBySource(center, radiusKm, {
        sourceMode: 'inegi',
      });
      assert.equal(ncSummary.queryStatus, 'not_configured');
      assert.equal(ncSummary.totalWaterwayLengthKm, null);
      assert.equal(ncSummary.waterBodyCount, null);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('aplica enfriamiento inmediato en HTTP 429/5xx, caché independiente por categoría, reintento selectivo y cancelación', async () => {
    clearHydrologyCaches();
    resetOverpassCooldowns();

    assert.equal(OVERPASS_MAX_ATTEMPTS_PER_ENDPOINT, 1);
    assert.ok(OVERPASS_TOTAL_BUDGET_MS <= 60_000 && OVERPASS_TOTAL_BUDGET_MS >= 30_000);
    assert.ok(OVERPASS_ENDPOINT_COOLDOWN_MS >= 30_000);

    const coords = { lat: 19.43, lng: -99.13 };
    const radiusKm = 5;

    let waterwaysFetchCalls = 0;
    let waterBodiesFetchCalls = 0;
    let waterwaysShouldSucceed = false;

    const mockFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const bodyStr = decodeURIComponent(String(init?.body ?? ''));
      const isWaterways = bodyStr.includes('river|stream');
      if (isWaterways) {
        waterwaysFetchCalls++;
        if (!waterwaysShouldSucceed) {
          return new Response('Too Many Requests', { status: 429 });
        }
        return new Response(
          JSON.stringify({
            elements: [
              {
                type: 'way',
                id: 501,
                tags: { waterway: 'river', name: 'Río Magdalena' },
                geometry: [
                  { lat: 19.43, lon: -99.14 },
                  { lat: 19.43, lon: -99.12 },
                ],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      waterBodiesFetchCalls++;
      return new Response(
        JSON.stringify({
          elements: [
            {
              type: 'way',
              id: 801,
              tags: { natural: 'water', water: 'lake', name: 'Lago de Chapultepec' },
              geometry: [
                { lat: 19.425, lon: -99.135 },
                { lat: 19.425, lon: -99.125 },
                { lat: 19.435, lon: -99.125 },
                { lat: 19.435, lon: -99.135 },
                { lat: 19.425, lon: -99.135 },
              ],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      // Paso 1: Red falla con HTTP 429 en ambos endpoints (máx 1 intento por endpoint = 2 llamadas)
      // mientras Cuerpos de agua responde OK y queda en caché independiente.
      const res1 = await fetchHydroNetworkBySource(coords, radiusKm, {
        sourceMode: 'overpass',
        bypassCache: true,
        retryScope: 'both',
        fetchFn: mockFetch,
      });
      assert.equal(res1.queryStatus, 'partial');
      assert.equal(res1.waterwaysAvailable, false);
      assert.equal(res1.totalWaterwayLengthKm, null, 'Red fallida jamás debe reportar 0 km');
      assert.equal(res1.waterBodiesAvailable, true);
      assert.equal(res1.waterBodyCount, 1);
      assert.equal(
        waterwaysFetchCalls,
        OVERPASS_ENDPOINTS.length,
        'Debe intentar como máximo 1 vez por endpoint ante HTTP 429 sin martillar el servidor'
      );
      assert.ok(
        getOverpassEndpointCooldownMs(OVERPASS_ENDPOINTS[0]) > 0,
        'Endpoint con HTTP 429 debe quedar en enfriamiento activo'
      );

      // Paso 2: Reintento selectivo SOLO de Red Hidrográfica:
      // resetear enfriamiento para simular paso del cooldown y activar éxito en waterways;
      // Cuerpos de agua NO debe volver a consultar HTTP (se recupera de su caché independiente).
      resetOverpassCooldowns();
      waterwaysShouldSucceed = true;
      const wbCallsBefore = waterBodiesFetchCalls;

      const res2 = await fetchHydroNetworkBySource(coords, radiusKm, {
        sourceMode: 'overpass',
        bypassCache: false,
        retryScope: 'waterways',
        existingSummary: res1,
        fetchFn: mockFetch,
      });
      assert.equal(
        waterBodiesFetchCalls,
        wbCallsBefore,
        'Reintentar solo Red Hidrográfica NO debe repetir la consulta HTTP de Cuerpos de Agua'
      );
      assert.equal(res2.queryStatus, 'success_with_results');
      assert.equal(res2.waterwaysAvailable, true);
      assert.equal(res2.waterBodiesAvailable, true);
      assert.equal(res2.waterways.length, 1);
      assert.equal(res2.waterBodies.length, 1);

      // Paso 3: Cancelación explícita vía AbortController -> rechaza AbortError sin emitir ceros
      const ac = new AbortController();
      ac.abort();
      await assert.rejects(
        () =>
          fetchHydroNetworkBySource(coords, radiusKm, {
            sourceMode: 'overpass',
            bypassCache: true,
            signal: ac.signal,
            fetchFn: mockFetch,
          }),
        (err: unknown) => (err as { name?: string })?.name === 'AbortError'
      );
    } finally {
      clearHydrologyCaches();
      resetOverpassCooldowns();
    }
  });

  it('activa respaldo automático en modo Automática sin mezclar fuentes y exporta CSV/GeoJSON coherentes', async () => {
    clearHydrologyCaches();
    resetOverpassCooldowns();

    const coords = { lat: 19.52, lng: -96.92 };
    const radiusKm = 5;

    // Overpass falla en Red (503) pero tiene éxito en Cuerpos de agua
    const mockFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const bodyStr = decodeURIComponent(String(init?.body ?? ''));
      if (bodyStr.includes('river|stream')) {
        return new Response('Service Unavailable', { status: 503 });
      }
      return new Response(
        JSON.stringify({
          elements: [
            {
              type: 'way',
              id: 902,
              tags: { natural: 'water', water: 'reservoir', name: 'Presa OSM' },
              geometry: [
                { lat: 19.518, lon: -96.924 },
                { lat: 19.518, lon: -96.916 },
                { lat: 19.524, lon: -96.916 },
                { lat: 19.524, lon: -96.924 },
                { lat: 19.518, lon: -96.924 },
              ],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const hrFc: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { HYRIV_ID: 1001, ORD_STRA: 3, NAME: 'Río Respaldo HydroRIVERS' },
          geometry: {
            type: 'LineString',
            coordinates: [
              [-96.95, 19.52],
              [-96.89, 19.52],
            ],
          },
        },
      ],
    };
    const hrLayer: UserImportedHydroLayer = {
      fileName: 'hr_local.geojson',
      format: 'geojson',
      featureCount: 1,
      bounds: computeFeatureCollectionBounds(hrFc.features).bounds,
      geojson: hrFc,
      targetSource: 'hydrorivers',
    };

    try {
      const res = await fetchHydroNetworkBySource(coords, radiusKm, {
        sourceMode: 'auto',
        bypassCache: true,
        sourceDatasets: { hydrorivers: hrLayer },
        fetchFn: mockFetch,
      });

      assert.equal(res.queryStatus, 'success_with_results');
      // Red viene exclusivamente de HydroRIVERS (respaldo automático), Cuerpos exclusivamente de OSM/Overpass
      assert.equal(res.waterwaysSource?.sourceId, 'hydrorivers');
      assert.equal(res.waterwaysSource?.fallbackUsed, true);
      assert.equal(res.waterBodiesSource?.sourceId, 'overpass');
      assert.equal(res.waterBodiesSource?.fallbackUsed, false);
      // Nunca mezcla dos fuentes en la misma categoría
      assert.equal(res.waterways.length, 1);
      assert.equal(res.waterways[0].sourceId, 'hydrorivers');
      assert.equal(res.waterBodies.length, 1);
      assert.equal(res.waterBodies[0].sourceId, 'overpass');

      const emptyDischarge = {
        status: 'no_data' as const,
        sourceLabel: 'Copernicus EMS GloFAS v4',
        queryCoordinates: coords,
        gridLatitude: null,
        gridLongitude: null,
        cellBounds: null,
        distanceToGridKm: null,
        bearingToGridCompass: null,
        latestDate: null,
        latestDischargeM3s: null,
        latestMedianM3s: null,
        latestP25M3s: null,
        latestP75M3s: null,
        latestMinM3s: null,
        latestMaxM3s: null,
        mean30dM3s: null,
        max30dM3s: null,
        forecastMeanM3s: null,
        forecastMaxM3s: null,
        validPastDays: 0,
        totalPastDays: 30,
        validForecastDays: 0,
        totalForecastDays: 7,
        series: [],
        disclaimer: '',
        floodRiskDisclaimer: '',
      };

      // Exportaciones CSV y GeoJSON coherentes con trazabilidad por categoría
      const csv = buildHydrologyCsvText(coords, 'Xalapa', null, res, emptyDischarge);
      assert.ok(csv.includes('HydroRIVERS'), 'CSV debe reportar HydroRIVERS en red hidrográfica');
      assert.ok(csv.includes('OpenStreetMap / Overpass'), 'CSV debe reportar Overpass en cuerpos de agua');
      assert.ok(csv.includes('Cobertura y escala/resolucion') && csv.includes('Limitaciones metodologicas'));
      assert.ok(!csv.includes('Cobertura de estadísticas (100%)'), 'No debe incluir frase ambigua de 100%');

      const gj = buildHydrologyGeoJson(coords, null, res, emptyDischarge);
      const siteFeature = gj.features[0];
      assert.ok(
        String(siteFeature.properties?.red_hidrografica_fuente).includes('HydroRIVERS') &&
          String(siteFeature.properties?.red_hidrografica_fuente).includes('hr_local.geojson'),
        'GeoJSON debe incluir HydroRIVERS y el nombre del archivo local cargado'
      );
      assert.equal(siteFeature.properties?.cuerpos_agua_fuente, 'OpenStreetMap / Overpass');
      assert.ok(typeof siteFeature.properties?.red_hidrografica_limitaciones === 'string');
      assert.ok(typeof siteFeature.properties?.red_hidrografica_escala === 'string');
    } finally {
      clearHydrologyCaches();
      resetOverpassCooldowns();
    }
  });
});

// ===========================================================================
// 13. VISOR 3D COMPLETO — METADATOS DE DESCARGA PNG Y TELEMETRÍA DE CÁMARA
// ===========================================================================
describe('13. Visor Terreno 3D — Exportación PNG, azimut y telemetría de cámara', () => {
  it('normaliza el azimut a [-180, 180] y calcula rumbos cardinales en español', () => {
    assert.equal(normalizeBearingDegrees(0), 0);
    assert.equal(normalizeBearingDegrees(360), 0);
    assert.equal(normalizeBearingDegrees(-360), 0);
    assert.equal(normalizeBearingDegrees(225), -135);
    assert.equal(normalizeBearingDegrees(-180), 180);

    assert.equal(bearingToCardinalEs(0), 'N');
    assert.equal(bearingToCardinalEs(45), 'NE');
    assert.equal(bearingToCardinalEs(90), 'E');
    assert.equal(bearingToCardinalEs(180), 'S');
    assert.equal(bearingToCardinalEs(-90), 'O');
    assert.equal(bearingToCardinalEs(-45), 'NO');
  });

  it('genera nombres de archivo PNG limpios y telemetría 3D legible', () => {
    const fixedDate = new Date(2026, 11, 16); // 16 dic 2026
    const filename = build3DExportFilename(
      'Ciudad de México (Zócalo)',
      { lat: 19.432608, lng: -99.133209 },
      fixedDate
    );
    assert.equal(
      filename,
      'geointegral-vista-3d-ciudad-de-mexico-zocalo-19.4326_-99.1332-20261216.png'
    );

    const noLocality = build3DExportFilename(
      null,
      { lat: 19.5438, lng: -96.9102 },
      fixedDate
    );
    assert.equal(noLocality, 'geointegral-vista-3d-19.5438_-96.9102-20261216.png');

    const summary = format3DCameraSummary({
      zoom: 12.46,
      pitch: 52.4,
      bearing: -44.8,
      exaggeration: 1.5,
    });
    assert.equal(
      summary,
      'Zoom 12.5 · Inclinación 52° · Azimut -45° (NO) · Exageración 1.5×'
    );
  });

  it('configura la capa vectorial de etiquetas con OpenFreeMap sin dependencias CARTO ni claves API', () => {
    assert.equal(
      OPENFREEMAP_LABELS_PRIMARY_STYLE_URL,
      'https://tiles.openfreemap.org/styles/liberty'
    );
    assert.equal(
      OPENFREEMAP_LABELS_FALLBACK_STYLE_URL,
      'https://tiles.openfreemap.org/styles/positron'
    );
    assert.ok(!OPENFREEMAP_LABELS_OVERLAY.attributionText.toLowerCase().includes('carto'));
    assert.ok(!OPENFREEMAP_LABELS_OVERLAY.attributionHtml.toLowerCase().includes('carto'));
    assert.equal(LABELS_THEME_PALETTES['dark-on-light'].textColor, '#263238');
    assert.equal(LABELS_THEME_PALETTES['dark-on-light'].haloColor, '#FFFFFF');
    assert.equal(LABELS_THEME_PALETTES['dark-on-light'].haloBlur, 0.5);
    assert.equal(DEFAULT_GEOGRAPHIC_LABELS_CONFIG.haloWidth, 2);
    assert.equal(DEFAULT_GEOGRAPHIC_LABELS_CONFIG.opacity, 1);
  });

  it('filtra exclusivamente capas symbol reales de OpenFreeMap, excluye fondos/POI/calles menores e incorpora picos montañosos y prioridad en español', () => {
    const mockRawStyle = {
      version: 8,
      sources: {
        openmaptiles: { type: 'vector' as const, url: 'https://tiles.openfreemap.org/planet' },
        ne2_shaded: { type: 'raster' as const, tiles: ['https://tiles.openfreemap.org/natural_earth/ne2sr/{z}/{x}/{y}.png'] },
      },
      glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
      sprite: 'https://tiles.openfreemap.org/sprites/ofm_f384/ofm',
      layers: [
        { id: 'background', type: 'background', paint: { 'background-color': '#fff' } },
        { id: 'building', type: 'fill', source: 'openmaptiles', 'source-layer': 'building' },
        { id: 'poi_r1', type: 'symbol', source: 'openmaptiles', 'source-layer': 'poi', layout: { 'text-size': 11 } },
        { id: 'highway-name-minor', type: 'symbol', source: 'openmaptiles', 'source-layer': 'transportation_name', layout: { 'text-size': 12 } },
        { id: 'highway-name-path', type: 'symbol', source: 'openmaptiles', 'source-layer': 'transportation_name', layout: { 'text-size': 11 } },
        { id: 'waterway_line_label', type: 'symbol', source: 'openmaptiles', 'source-layer': 'waterway', layout: { 'text-size': 14, 'symbol-placement': 'line' } },
        { id: 'highway-name-major', type: 'symbol', source: 'openmaptiles', 'source-layer': 'transportation_name', layout: { 'text-size': ['interpolate', ['linear'], ['zoom'], 13, 12, 14, 13], 'symbol-placement': 'line' } },
        { id: 'highway-shield-non-us', type: 'symbol', source: 'openmaptiles', 'source-layer': 'transportation_name', layout: { 'text-field': ['to-string', ['get', 'ref']], 'text-size': 10, 'icon-image': ['concat', 'road_', ['get', 'ref_length']] } },
        { id: 'label_city', type: 'symbol', source: 'openmaptiles', 'source-layer': 'place', layout: { 'text-size': ['interpolate', ['exponential', 1.2], ['zoom'], 4, 11, 11, 18], 'icon-image': 'circle_11_black' } },
      ],
    };

    assert.equal(classifyOpenFreeMapSymbolLayer(mockRawStyle.layers[0]), 'exclude');
    assert.equal(classifyOpenFreeMapSymbolLayer(mockRawStyle.layers[1]), 'exclude');
    assert.equal(classifyOpenFreeMapSymbolLayer(mockRawStyle.layers[2]), 'exclude');
    assert.equal(classifyOpenFreeMapSymbolLayer(mockRawStyle.layers[3]), 'exclude');
    assert.equal(classifyOpenFreeMapSymbolLayer(mockRawStyle.layers[5]), 'water');
    assert.equal(classifyOpenFreeMapSymbolLayer(mockRawStyle.layers[6]), 'roads');
    assert.equal(classifyOpenFreeMapSymbolLayer(mockRawStyle.layers[8]), 'places');

    const cfg = createDefaultGeographicLabelsConfig(true);
    cfg.categories.roads = false;
    cfg.textScale = 1.25;
    cfg.haloWidth = 3;
    cfg.opacity = 0.85;
    cfg.theme = 'light-on-dark';

    const built = buildGeographicLabelsStyle(mockRawStyle, cfg, { is3D: true });
    assert.ok(built.style.layers.every((l) => l.type === 'symbol'));
    assert.equal(Object.keys(built.style.sources).length, 1);
    assert.ok('openmaptiles' in built.style.sources);

    const ids = built.style.layers.map((l) => l.id);
    assert.ok(!ids.includes('background'));
    assert.ok(!ids.includes('building'));
    assert.ok(!ids.includes('poi_r1'));
    assert.ok(!ids.includes('highway-name-minor'));
    assert.ok(ids.includes('geointegral_mountain_peak_label'));

    const cityLayer = built.style.layers.find((l) => l.id === 'label_city') as Record<string, unknown>;
    const cityLayout = cityLayer.layout as Record<string, unknown>;
    const cityPaint = cityLayer.paint as Record<string, unknown>;
    assert.deepEqual(cityLayout['text-field'], SPANISH_PREFERRED_NAME_EXPRESSION);
    assert.equal(cityLayout['visibility'], 'visible');
    assert.equal(cityLayout['text-pitch-alignment'], 'viewport');
    assert.equal(cityLayout['text-rotation-alignment'], 'viewport');
    assert.equal(cityPaint['text-color'], '#FFFFFF');
    assert.equal(cityPaint['text-halo-color'], '#0F172A');
    assert.equal(cityPaint['text-halo-width'], 3);
    assert.equal(cityPaint['text-halo-blur'], 0.5);
    assert.equal(cityPaint['text-opacity'], 0.85);

    const roadLayer = built.style.layers.find((l) => l.id === 'highway-name-major') as Record<string, unknown>;
    assert.equal((roadLayer.layout as Record<string, unknown>)['visibility'], 'none');

    const peakLayer = built.style.layers.find((l) => l.id === 'geointegral_mountain_peak_label') as Record<string, unknown>;
    assert.equal(peakLayer['source-layer'], 'mountain_peak');
    assert.deepEqual((peakLayer.layout as Record<string, unknown>)['text-field'], MOUNTAIN_PEAK_TEXT_FIELD_EXPRESSION);

    assert.deepEqual(
      scaleTextSizeExpression(['interpolate', ['linear'], ['zoom'], 4, 10, 12, 20], 1.25),
      ['interpolate', ['linear'], ['zoom'], 4, 12.5, 12, 25]
    );
  });
});

describe('Módulo Área de estudio (AOI) — Geodesia WGS84, exportación e integración', () => {
  it('calcula superficie (km², ha) y perímetro (km) geodésicos WGS84 exactos para un buffer circular de 10 km', async () => {
    const { buildGeodesicCircleRing, buildStudyAreaAoi } = await import('../src/utils/aoi/aoiGeodesy');
    const center = { lat: 19.5438, lng: -96.9102 }; // Xalapa, Veracruz
    const ring = buildGeodesicCircleRing(center, 10, 128);
    const aoi = buildStudyAreaAoi({
      name: 'Xalapa (buffer 10 km)',
      method: 'site_buffer',
      sourceName: 'Delimitación geodésica GeoATLAS',
      polygons: [{ outer: ring, holes: [] }],
      circleCenter: center,
      circleRadiusKm: 10,
    });

    const expectedAreaKm2 = Math.PI * 10 * 10; // ~314.159 km²
    const expectedPerimKm = 2 * Math.PI * 10; // ~62.832 km
    assertClose(aoi.areaKm2, expectedAreaKm2, 1.5, 'Área geodésica círculo r=10 km');
    assertClose(aoi.areaHa, aoi.areaKm2 * 100, 0.01, 'Conversión exacta km² -> ha');
    assertClose(aoi.perimeterKm, expectedPerimKm, 0.25, 'Perímetro Vincenty círculo r=10 km');
    assert.equal(aoi.crsCode, 'EPSG:4326');
    assert.equal(aoi.polygonCount, 1);
    assert.equal(aoi.holeCount, 0);
  });

  it('descuenta correctamente huecos interiores en el área geodésica y soporta serialización GeoJSON, KML y CSV', async () => {
    const {
      buildGeodesicCircleRing,
      buildStudyAreaAoi,
      serializeAoiToGeoJson,
      serializeAoiToKml,
      serializeAoiToCsv,
      aoiToSurfaceGeometrySelection,
      aoiToWorldClimZonalPolygon,
    } = await import('../src/utils/aoi/aoiGeodesy');

    const center = { lat: 19.0305, lng: -97.2681 }; // Pico de Orizaba
    const outer = buildGeodesicCircleRing(center, 10, 96);
    const hole = buildGeodesicCircleRing(center, 5, 96);
    const aoi = buildStudyAreaAoi({
      name: 'Anillo Pico de Orizaba',
      method: 'import_geojson',
      sourceName: 'Prueba geodésica con hueco',
      polygons: [{ outer, holes: [hole] }],
    });

    const expectedNetKm2 = Math.PI * (10 * 10 - 5 * 5); // ~235.619 km²
    assertClose(aoi.areaKm2, expectedNetKm2, 1.5, 'Área neta descontando hueco r=5 km');
    assert.equal(aoi.holeCount, 1);

    // Exportación GeoJSON, KML y CSV con créditos exactos de GeoATLAS
    const geojsonStr = serializeAoiToGeoJson(aoi);
    const parsedGeo = JSON.parse(geojsonStr);
    assert.equal(parsedGeo.type, 'FeatureCollection');
    assert.equal(parsedGeo.features[0].geometry.type, 'Polygon');
    assert.equal(parsedGeo.features[0].geometry.coordinates.length, 2);
    assert.ok(geojsonStr.includes('Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)'));

    const kmlStr = serializeAoiToKml(aoi);
    assert.ok(kmlStr.includes('<outerBoundaryIs>'));
    assert.ok(kmlStr.includes('<innerBoundaryIs>'));
    assert.ok(kmlStr.includes('Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)'));

    const csvStr = serializeAoiToCsv(aoi);
    assert.ok(csvStr.includes('Superficie (km²)'));
    assert.ok(csvStr.includes('Superficie (hectáreas)'));
    assert.ok(csvStr.includes('Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)'));

    // Adaptadores de geometría hacia Relieve y WorldClim 2.1
    const reliefSel = aoiToSurfaceGeometrySelection(aoi);
    assert.equal(reliefSel.polygons?.length, 1);
    assert.equal(reliefSel.polygons?.[0].holes.length, 1);

    const wcPoly = aoiToWorldClimZonalPolygon(aoi);
    assert.equal(wcPoly.polygonsLngLat.length, 1);
    assert.equal(wcPoly.polygonsLngLat[0].length, 2);
  });

  it('valida e importa GeoJSON multi-entidad con huecos manteniendo selección individual o múltiple', async () => {
    const { parseAoiVectorFile } = await import('../src/utils/aoi/aoiImporters');
    const sampleGeoJson = JSON.stringify({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { NOMBRE: 'Polígono Norte' },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [-97.0, 19.5],
                [-96.9, 19.5],
                [-96.9, 19.6],
                [-97.0, 19.6],
                [-97.0, 19.5],
              ],
            ],
          },
        },
        {
          type: 'Feature',
          properties: { NOMBRE: 'Polígono Sur con Hueco' },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [-97.0, 19.3],
                [-96.8, 19.3],
                [-96.8, 19.45],
                [-97.0, 19.45],
                [-97.0, 19.3],
              ],
              [
                [-96.95, 19.35],
                [-96.85, 19.35],
                [-96.85, 19.4],
                [-96.95, 19.4],
                [-96.95, 19.35],
              ],
            ],
          },
        },
      ],
    });
    const fakeFile = new File([sampleGeoJson], 'zonas_veracruz.geojson', {
      type: 'application/geo+json',
    });
    const parsed = await parseAoiVectorFile(fakeFile);
    assert.equal(parsed.format, 'geojson');
    assert.equal(parsed.features.length, 2);
    assert.equal(parsed.features[0].name, 'Polígono Norte');
    assert.equal(parsed.features[1].name, 'Polígono Sur con Hueco');
    assert.equal(parsed.features[1].holeCount, 1);
    assert.ok(parsed.features[0].areaKm2 > 100 && parsed.features[0].areaKm2 < 130);
  });
});




