/// <reference lib="webworker" />

import type {
  GeoBounds,
  NativeGridMetadata,
  PolygonWithHoles,
  ProfileAnalysisMode,
  RoughnessVariant,
  TerrainClassificationMode,
  TerrainLayerId,
  TerrainPaletteId,
  TpiWindowRadius,
} from '../types/terrain';
import { classifyValueToColor } from '../utils/terrain/palettes';
import { assertPaddedRasterMatrixValid } from '../utils/terrain/terrainDiagnostics';
import {
  compute3x3Morphometry,
  computeMultiscaleTpiAt,
  extractMetricForLayer,
} from '../utils/terrain/terrainMath';
import {
  runProfileAnalysisCore,
  runSurfaceAnalysisCore,
} from '../utils/terrain/terrainAnalysisCore';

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
  roughnessVariant?: RoughnessVariant;
  tpiRadiusCells?: TpiWindowRadius;
}

export interface AnalyzeSurfaceRequest {
  type: 'analyzeSurface';
  jobId: string;
  paddedElevations: Float32Array;
  width: number;
  height: number;
  bounds: GeoBounds;
  nativeGrid?: NativeGridMetadata | null;
  dxPerRowM: Float32Array;
  dyPerRowM: Float32Array;
  wgs84Polygons: PolygonWithHoles[];
  gridPolygons?: PolygonWithHoles[] | null;
  geometryLabel: string;
  sourceName: string;
  crsLabel: string;
  nativeResolutionMeters: number | null;
  verticalAccuracyNote: string;
  activeLayerForExport: TerrainLayerId;
  roughnessVariant: RoughnessVariant;
  tpiRadiusCells: TpiWindowRadius;
}

export interface ComputeProfileRequest {
  type: 'computeProfile';
  jobId: string;
  vertices: Array<{ lat: number; lng: number }>;
  sampleCoords: Array<{ lat: number; lng: number }>;
  sampleElevations: Float32Array; // NaN para NoData
  cellSizeMeters: number;
  nativeResolutionMeters: number | null;
  requestedIntervalM: number | null;
  profileMode: ProfileAnalysisMode;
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

  const roughnessVariant: RoughnessVariant = req.roughnessVariant ?? 'tri_riley';
  const tpiRadiusCells: TpiWindowRadius = req.tpiRadiusCells ?? 1;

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
  const ph = height + 2;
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

      if (layerId === 'tpi' && tpiRadiusCells > 1) {
        const tpiVal = computeMultiscaleTpiAt(paddedElevations, pw, ph, px, py, tpiRadiusCells);
        if (tpiVal === null || !Number.isFinite(tpiVal)) {
          rgba[outIdx + 3] = 0;
          continue;
        }
        const [r, g, b] = classifyValueToColor(
          tpiVal,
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
        hillshadeAltitude,
        roughnessVariant
      );

      if (!m) {
        rgba[outIdx + 3] = 0;
        continue;
      }

      const val = extractMetricForLayer(m, layerId, roughnessVariant);

      if (!Number.isFinite(val)) {
        rgba[outIdx + 3] = 0;
        continue;
      }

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
  const result = runSurfaceAnalysisCore({
    paddedElevations: req.paddedElevations,
    width: req.width,
    height: req.height,
    bounds: req.bounds,
    nativeGrid: req.nativeGrid,
    dxPerRowM: req.dxPerRowM,
    dyPerRowM: req.dyPerRowM,
    wgs84Polygons: req.wgs84Polygons,
    gridPolygons: req.gridPolygons,
    geometryLabel: req.geometryLabel,
    sourceName: req.sourceName,
    crsLabel: req.crsLabel,
    nativeResolutionMeters: req.nativeResolutionMeters,
    verticalAccuracyNote: req.verticalAccuracyNote,
    activeLayerForExport: req.activeLayerForExport,
    roughnessVariant: req.roughnessVariant,
    tpiRadiusCells: req.tpiRadiusCells,
    onProgress: (progress) => {
      ctx.postMessage({ type: 'progress', jobId: req.jobId, progress });
    },
  });

  const transfer =
    result.rasterSnapshot && result.rasterSnapshot.values.buffer.byteLength > 0
      ? [result.rasterSnapshot.values.buffer]
      : [];

  ctx.postMessage({ type: 'analyzeSurfaceResult', jobId: req.jobId, result }, transfer);
}

function handleComputeProfile(req: ComputeProfileRequest) {
  const result = runProfileAnalysisCore({
    vertices: req.vertices,
    sampleCoords: req.sampleCoords,
    sampleElevations: req.sampleElevations,
    cellSizeMeters: req.cellSizeMeters,
    nativeResolutionMeters: req.nativeResolutionMeters,
    requestedIntervalM: req.requestedIntervalM,
    profileMode: req.profileMode,
    sourceName: req.sourceName,
    crsLabel: req.crsLabel,
  });

  ctx.postMessage({ type: 'computeProfileResult', jobId: req.jobId, result });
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
