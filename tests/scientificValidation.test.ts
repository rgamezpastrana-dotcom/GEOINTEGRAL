import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import proj4 from 'proj4';
import { MEXICAN_CLIMATE_STATIONS } from '../src/data/mexicoStations';
import type { ClimateSourceMetadata, MonthlyClimate, StationVerification } from '../src/types';
import type { ConaguaBasinsDataset } from '../src/types/hydrology';
import type { PolygonWithHoles, SurfaceRasterExportSnapshot } from '../src/types/terrain';
import {
  OUT_OF_MEXICO_GARCIA_NOTICE,
  buildReferenceStationComparison,
  isPointInMexicoTerritory,
} from '../src/utils/climateAndElevation';
import { classifyEnriquetaGarcia } from '../src/utils/enriquetaGarcia';
import { toUTM } from '../src/utils/geo';
import {
  MAX_MAP_DISPLAY_WATERWAYS,
  OVERPASS_CLIENT_TIMEOUT_MS,
  OVERPASS_ENDPOINTS,
  OVERPASS_SERVER_TIMEOUT_SEC,
  buildHydrologyCsvText,
  buildHydrologyGeoJson,
  buildWaterBodiesOverpassQuery,
  buildWaterwaysOverpassQuery,
  clipPolylineToCircle,
  computePolylineLengthKm,
  computeRingAreaHa,
  findConaguaBasinAtPoint,
  getWgs84MetersPerDeg,
  parseGlofasApiResponse,
  parseOverpassHydroResponse,
  pointToPolylineDistanceKm,
  validateBasinTopology,
  validateOverpassPayload,
} from '../src/utils/hydrology/hydrologyService';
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

