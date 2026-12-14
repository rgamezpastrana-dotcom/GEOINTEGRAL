import type { Coordinates } from '../../types';
import type {
  AnalysisResolutionZoom,
  ContourPolyline,
  ElevationSourceType,
  GeoBounds,
  PointMorphometryResult,
  PolygonWithHoles,
  ProfileAnalysisMode,
  RoughnessVariant,
  SurfaceAnalysisResult,
  SurfaceGeometrySelection,
  TerrainLayerId,
  TerrainSourceMetadata,
  TopographicProfileResult,
  TpiWindowRadius,
} from '../../types/terrain';
import { getFullDMS, toUTM } from '../geo';
import type { LocalDemDataset } from './geotiffLoader';
import {
  aspectDegToCompass,
  classifyCurvatureText,
  classifySlopeText,
  classifyTpiText,
  classifyTriText,
  compute3x3Morphometry,
  computePolygonsUnionAreaM2,
  destinationPointWgs84,
  extractVectorContours,
  lngLatToWebMercator,
  webMercatorMetersPerPixel,
} from './terrainMath';
import {
  extractTerrariumRegionPadded,
  sampleTerrariumPoint3x3,
  sampleTerrariumProfile,
} from './terrariumTileStore';
import {
  analyzeSurfaceInWorker,
  computeProfileInWorker,
} from './terrainWorkerClient';

export const MAX_SURFACE_AREA_KM2 = 2500;
export const MAX_SURFACE_PIXELS = 320_000;

export function resolveAnalysisZoom(
  analysisZoom: AnalysisResolutionZoom,
  autoDefaultZoom = 13
): number {
  if (typeof analysisZoom === 'number' && Number.isFinite(analysisZoom)) {
    return Math.max(11, Math.min(15, Math.round(analysisZoom)));
  }
  return autoDefaultZoom;
}

/**
 * Metadatos de AWS Terrain Tiles desacoplados del zoom de visualización del mapa.
 * Diferencia explícitamente resolución nativa nominal (~30 m SRTM global),
 * resolución efectiva de muestreo (m/píxel en el nivel de análisis elegido)
 * y exactitud vertical (RMSEz).
 */
export function getAwsTerrariumMetadata(
  lat = 19.5,
  analysisZoom: AnalysisResolutionZoom | number = 'auto'
): TerrainSourceMetadata {
  const effectiveZoom =
    typeof analysisZoom === 'number'
      ? Math.min(15, Math.max(0, Math.round(analysisZoom)))
      : 13;
  const effectiveResM = webMercatorMetersPerPixel(lat, effectiveZoom);
  const nativeNominalM = 30; // SRTM 1" (~30 m nominal global en la pirámide Terrarium)

  return {
    id: 'aws-terrarium',
    name: 'AWS Terrain Tiles (Mapzen Terrarium)',
    provider: 'Registry of Open Data on AWS (SRTM, GMTED, ETOPO1, ArcticDEM, NED)',
    crsCode: 'EPSG:3857',
    crsName: 'WGS 84 / Pseudo-Mercator (distancias reales corregidas por latitud)',
    isProjected: true,
    nativeResolutionText: `Nativa nominal ~30 m (SRTM 1") · Muestreo efectivo ~${effectiveResM.toFixed(1)} m/píxel (z=${effectiveZoom})`,
    nativeResolutionMeters: nativeNominalM,
    effectiveResolutionMeters: effectiveResM,
    approxResolutionMeters: effectiveResM,
    bounds: { north: 85.05, south: -85.05, west: -180, east: 180 },
    elevationUnits: 'metros (m) — decodificación Z = R×256 + G + B/256 − 32768',
    noDataValue: null,
    verticalDatum: 'Nivel medio del mar aproximado (EGM96 / compuestos regionales)',
    attribution: 'Elevation tiles © Mapzen / Tilezen / AWS Open Data (SRTM, GMTED, ETOPO1)',
    verticalAccuracyNote:
      'La resolución nativa (~30 m SRTM 1") y la resolución efectiva de muestreo (m/píxel según nivel de análisis) no equivalen a exactitud vertical. En SRTM global el error vertical típico oscila entre ±5 m y ±16 m RMSEz según cobertura y pendiente.',
    isAvailable: true,
  };
}

function normalizeSelectionPolygons(selection: SurfaceGeometrySelection): PolygonWithHoles[] {
  if (Array.isArray(selection.polygons) && selection.polygons.length > 0) {
    return selection.polygons;
  }
  return selection.rings.map((outer) => ({ outer, holes: [] }));
}

function projectPolygonsWithMapper(
  polygons: PolygonWithHoles[],
  mapper: (lng: number, lat: number) => [number, number]
): PolygonWithHoles[] {
  return polygons.map((poly) => ({
    outer: poly.outer.map(([lng, lat]) => mapper(lng, lat)),
    holes: poly.holes.map((hole) => hole.map(([lng, lat]) => mapper(lng, lat))),
  }));
}

/**
 * Consulta puntual morfométrica completa (coordenadas, altitud, pendiente, orientación,
 * TRI Riley y RMS, TPI multiescala, curvaturas y completitud de ventana 3×3).
 * Desacoplada del zoom visual del mapa.
 */
export async function queryPointMorphometry(
  coordinates: Coordinates,
  sourceType: ElevationSourceType,
  localDem: LocalDemDataset | null,
  analysisZoom: AnalysisResolutionZoom | number = 'auto',
  signal?: AbortSignal,
  options?: {
    roughnessVariant?: RoughnessVariant;
    tpiRadiusCells?: TpiWindowRadius;
  }
): Promise<PointMorphometryResult> {
  const dms = getFullDMS(coordinates.lat, coordinates.lng);
  const utm = toUTM(coordinates.lat, coordinates.lng);
  const roughnessVariant: RoughnessVariant = options?.roughnessVariant ?? 'tri_riley';
  const tpiRadiusCells: TpiWindowRadius = options?.tpiRadiusCells ?? 1;
  const resolvedZoom =
    typeof analysisZoom === 'number'
      ? Math.max(11, Math.min(15, Math.round(analysisZoom)))
      : resolveAnalysisZoom(analysisZoom, 13);

  if (sourceType === 'local-geotiff' && !localDem) {
    return {
      status: 'nodata',
      coordinates,
      dms,
      utm,
      elevationM: null,
      slopeDeg: null,
      slopePct: null,
      slopeClass: 'Sin GeoTIFF cargado',
      aspectDeg: null,
      aspectCompass: 'Sin datos',
      tri: null,
      triRiley: null,
      triRms: null,
      roughnessVariant,
      triClass: 'Sin datos',
      tpi: null,
      tpiRadiusCells,
      tpiRadiusMeters: null,
      tpiClass: 'Sin datos',
      curvatureGeneral: null,
      curvatureProfile: null,
      curvaturePlan: null,
      curvatureClass: 'Sin datos',
      windowCompleteness: 'partial_edge',
      validNeighborsCount: 0,
      sourceName: 'GeoTIFF / COG Local (sin archivo cargado)',
      crsLabel: 'N/D',
      nativeResolutionM: null,
      spatialResolutionM: null,
      verticalAccuracyNote: 'Importe un archivo GeoTIFF/COG local o seleccione AWS Terrain Tiles.',
      errorMessage:
        'Aún no se ha cargado un archivo GeoTIFF/COG local. Importe un MDE (.tif/.tiff) o cambie la fuente a AWS Terrain Tiles (Mapzen Terrarium).',
    };
  }

  const meta =
    sourceType === 'local-geotiff' && localDem
      ? localDem.metadata
      : getAwsTerrariumMetadata(coordinates.lat, resolvedZoom);

  try {
    const sample =
      sourceType === 'local-geotiff'
        ? await localDem!.samplePoint3x3(coordinates.lat, coordinates.lng, tpiRadiusCells)
        : await sampleTerrariumPoint3x3(
            coordinates.lat,
            coordinates.lng,
            resolvedZoom,
            signal,
            tpiRadiusCells
          );

    if (!sample || !Number.isFinite(sample.z[4])) {
      return {
        status: 'nodata',
        coordinates,
        dms,
        utm,
        elevationM: null,
        slopeDeg: null,
        slopePct: null,
        slopeClass: 'Sin datos (NoData)',
        aspectDeg: null,
        aspectCompass: 'Sin datos',
        tri: null,
        triRiley: null,
        triRms: null,
        roughnessVariant,
        triClass: 'Sin datos',
        tpi: null,
        tpiRadiusCells,
        tpiRadiusMeters: null,
        tpiClass: 'Sin datos',
        curvatureGeneral: null,
        curvatureProfile: null,
        curvaturePlan: null,
        curvatureClass: 'Sin datos',
        windowCompleteness: 'partial_edge',
        validNeighborsCount: 0,
        sourceName: meta.name,
        crsLabel: `${meta.crsCode} · ${meta.crsName}`,
        nativeResolutionM: meta.nativeResolutionMeters ?? meta.approxResolutionMeters,
        spatialResolutionM: meta.effectiveResolutionMeters ?? meta.approxResolutionMeters,
        verticalAccuracyNote: meta.verticalAccuracyNote,
        errorMessage:
          sourceType === 'local-geotiff'
            ? 'El punto seleccionado cae fuera de la extensión del GeoTIFF cargado o sobre un píxel NoData.'
            : 'No se encontraron datos válidos de elevación en esta ubicación.',
      };
    }

    const [z1, z2, z3, z4, z5, z6, z7, z8, z9] = sample.z;
    const m = compute3x3Morphometry(
      z1,
      z2,
      z3,
      z4,
      z5,
      z6,
      z7,
      z8,
      z9,
      sample.dxM,
      sample.dyM,
      315,
      45,
      roughnessVariant
    );

    const activeTpi =
      tpiRadiusCells > 1 && sample.tpiMultiscale !== undefined
        ? sample.tpiMultiscale
        : m
          ? m.tpi
          : null;
    const activeTri = m ? (roughnessVariant === 'tri_rms' ? m.triRms : m.triRiley) : null;

    return {
      status: 'success',
      coordinates,
      dms,
      utm,
      elevationM: z5,
      slopeDeg: m ? m.slopeDeg : null,
      slopePct: m ? m.slopePct : null,
      slopeClass: m
        ? m.windowCompleteness === 'partial_edge'
          ? `${classifySlopeText(m.slopeDeg)} (diferencias parciales en borde)`
          : classifySlopeText(m.slopeDeg)
        : 'Vecindad 3×3 incompleta (NoData en borde)',
      aspectDeg: m ? m.aspectDeg : null,
      aspectCompass: m ? aspectDegToCompass(m.aspectDeg) : 'No determinable',
      tri: activeTri,
      triRiley: m ? m.triRiley : null,
      triRms: m ? m.triRms : null,
      roughnessVariant,
      triClass:
        activeTri !== null ? classifyTriText(activeTri, roughnessVariant) : 'No determinable',
      tpi: activeTpi,
      tpiRadiusCells,
      tpiRadiusMeters: tpiRadiusCells * sample.resolutionM,
      tpiClass: activeTpi !== null ? classifyTpiText(activeTpi) : 'No determinable',
      curvatureGeneral: m ? m.curvatureGeneral : null,
      curvatureProfile: m ? m.curvatureProfile : null,
      curvaturePlan: m ? m.curvaturePlan : null,
      curvatureClass:
        m && m.curvatureProfile !== null && m.curvaturePlan !== null
          ? classifyCurvatureText(m.curvatureProfile, m.curvaturePlan)
          : m?.windowCompleteness === 'partial_edge'
            ? 'No determinable en borde parcial (requiere ventana 3×3 completa)'
            : 'No determinable',
      windowCompleteness: m ? m.windowCompleteness : 'partial_edge',
      validNeighborsCount: m ? m.validNeighborsCount : 0,
      sourceName: meta.name,
      crsLabel: `${meta.crsCode} · ${meta.crsName}`,
      nativeResolutionM: meta.nativeResolutionMeters ?? sample.resolutionM,
      spatialResolutionM: sample.resolutionM,
      verticalAccuracyNote: meta.verticalAccuracyNote,
    };
  } catch (err) {
    return {
      status: 'error',
      coordinates,
      dms,
      utm,
      elevationM: null,
      slopeDeg: null,
      slopePct: null,
      slopeClass: 'Error de consulta',
      aspectDeg: null,
      aspectCompass: 'Error',
      tri: null,
      triRiley: null,
      triRms: null,
      roughnessVariant,
      triClass: 'Error',
      tpi: null,
      tpiRadiusCells,
      tpiRadiusMeters: null,
      tpiClass: 'Error',
      curvatureGeneral: null,
      curvatureProfile: null,
      curvaturePlan: null,
      curvatureClass: 'Error',
      windowCompleteness: 'partial_edge',
      validNeighborsCount: 0,
      sourceName: meta.name,
      crsLabel: `${meta.crsCode} · ${meta.crsName}`,
      nativeResolutionM: meta.nativeResolutionMeters ?? meta.approxResolutionMeters,
      spatialResolutionM: meta.effectiveResolutionMeters ?? meta.approxResolutionMeters,
      verticalAccuracyNote: meta.verticalAccuracyNote,
      errorMessage:
        err instanceof Error ? err.message : 'No fue posible consultar el modelo de elevación.',
    };
  }
}

/**
 * Ejecuta análisis morfométrico de superficie en Web Worker preservando:
 * - Anillos interiores (huecos) y unión exacta sin doble conteo de solapamientos.
 * - CRS proyectado nativo en GeoTIFFs proyectados (UTM/CCL) y EPSG:3857 en Terrarium.
 * - Resolución de análisis explícita desacoplada del zoom de visualización.
 */
export async function runSurfaceAnalysis(
  selection: SurfaceGeometrySelection,
  sourceType: ElevationSourceType,
  localDem: LocalDemDataset | null,
  activeLayerForExport: TerrainLayerId,
  onProgress?: (pct: number) => void,
  signal?: AbortSignal,
  options?: {
    analysisZoom?: AnalysisResolutionZoom;
    roughnessVariant?: RoughnessVariant;
    tpiRadiusCells?: TpiWindowRadius;
  }
): Promise<SurfaceAnalysisResult> {
  const polygons = normalizeSelectionPolygons(selection);
  const areaM2 = computePolygonsUnionAreaM2(polygons);
  const areaKm2 = areaM2 / 1_000_000;

  if (areaM2 < 100) {
    throw new Error('El polígono de estudio es demasiado pequeño (< 100 m²). Amplíe el área.');
  }
  if (areaKm2 > MAX_SURFACE_AREA_KM2) {
    throw new Error(
      `El área seleccionada (${areaKm2.toFixed(1)} km²) supera el límite operativo de ${MAX_SURFACE_AREA_KM2.toLocaleString('es-MX')} km² para mantener el rendimiento en navegador.`
    );
  }

  onProgress?.(5);

  if (sourceType === 'local-geotiff' && !localDem) {
    throw new Error(
      'Importe primero un archivo GeoTIFF/COG local o seleccione la fuente AWS Terrain Tiles (Mapzen Terrarium).'
    );
  }

  const roughnessVariant: RoughnessVariant = options?.roughnessVariant ?? 'tri_riley';
  const tpiRadiusCells: TpiWindowRadius = options?.tpiRadiusCells ?? 1;
  const preferredMaxZoom =
    typeof options?.analysisZoom === 'number'
      ? Math.max(11, Math.min(15, options.analysisZoom))
      : 14;

  const region =
    sourceType === 'local-geotiff'
      ? await localDem!.extractRegionPadded(selection.bounds, MAX_SURFACE_PIXELS, {
          preserveNativeProjectedGrid: true,
        })
      : await extractTerrariumRegionPadded(
          selection.bounds,
          MAX_SURFACE_PIXELS,
          preferredMaxZoom,
          (p) => onProgress?.(p),
          signal
        );

  if (!region) {
    throw new Error(
      'El polígono seleccionado no se intersecta con la cobertura del Modelo Digital de Elevación activo.'
    );
  }

  const meta =
    sourceType === 'local-geotiff' && localDem
      ? localDem.metadata
      : getAwsTerrariumMetadata(
          (selection.bounds.north + selection.bounds.south) / 2,
          region.zoomUsed
        );

  // Proyectar los polígonos al CRS nativo de la malla cuando esta es proyectada (UTM/CCL/EPSG:3857)
  let gridPolygons: PolygonWithHoles[] | null = null;
  if (region.nativeGrid?.isProjected) {
    if (sourceType === 'local-geotiff' && localDem) {
      gridPolygons = projectPolygonsWithMapper(polygons, localDem.projectWgs84ToNative);
    } else if (region.nativeGrid.crsCode === 'EPSG:3857') {
      gridPolygons = projectPolygonsWithMapper(polygons, lngLatToWebMercator);
    }
  }

  return analyzeSurfaceInWorker(
    {
      paddedElevations: region.paddedElevations,
      width: region.width,
      height: region.height,
      bounds: region.bounds,
      nativeGrid: region.nativeGrid ?? null,
      dxPerRowM: region.dxPerRowM,
      dyPerRowM: region.dyPerRowM,
      wgs84Polygons: polygons,
      gridPolygons,
      geometryLabel: selection.label,
      sourceName: meta.name,
      crsLabel: `${meta.crsCode} (${meta.crsName})`,
      nativeResolutionMeters: meta.nativeResolutionMeters ?? meta.approxResolutionMeters,
      verticalAccuracyNote: meta.verticalAccuracyNote,
      activeLayerForExport,
      roughnessVariant,
      tpiRadiusCells,
    },
    (workerPct) => onProgress?.(45 + Math.round(workerPct * 0.55)),
    signal
  );
}

/**
 * Ejecuta el cálculo de perfil topográfico a lo largo de una polilínea en Web Worker
 * con control de modalidad (rápido / detallado), intervalo de muestreo en metros y
 * resolución de análisis independiente del zoom visual.
 */
export async function runTopographicProfile(
  vertices: Coordinates[],
  sourceType: ElevationSourceType,
  localDem: LocalDemDataset | null,
  onProgress?: (pct: number) => void,
  signal?: AbortSignal,
  options?: {
    mode?: ProfileAnalysisMode;
    intervalMeters?: number | null;
    analysisZoom?: AnalysisResolutionZoom;
  }
): Promise<TopographicProfileResult> {
  if (vertices.length < 2) {
    throw new Error('Trace al menos 2 vértices sobre el mapa para generar un perfil topográfico.');
  }

  const profileMode: ProfileAnalysisMode = options?.mode ?? 'detailed';
  const requestedIntervalM =
    options?.intervalMeters && Number.isFinite(options.intervalMeters) && options.intervalMeters > 0
      ? options.intervalMeters
      : null;

  onProgress?.(10);

  let sampleCoords: Coordinates[];
  let sampleElevations: Float32Array;
  let cellSizeMeters: number;
  let zoomUsed = 13;

  if (sourceType === 'local-geotiff') {
    if (!localDem) {
      throw new Error(
        'Importe primero un archivo GeoTIFF/COG local o seleccione la fuente AWS Terrain Tiles (Mapzen Terrarium).'
      );
    }
    const res = await localDem.sampleProfile(vertices, {
      mode: profileMode,
      intervalMeters: requestedIntervalM,
    });
    sampleCoords = res.sampleCoords;
    sampleElevations = res.sampleElevations;
    cellSizeMeters = res.cellSizeMeters;
    onProgress?.(70);
  } else {
    const res = await sampleTerrariumProfile(
      vertices,
      {
        mode: profileMode,
        intervalMeters: requestedIntervalM,
        analysisZoom: options?.analysisZoom ?? 'auto',
      },
      onProgress,
      signal
    );
    sampleCoords = res.sampleCoords;
    sampleElevations = res.sampleElevations;
    cellSizeMeters = res.cellSizeMeters;
    zoomUsed = res.zoomUsed;
  }

  const meta =
    sourceType === 'local-geotiff' && localDem
      ? localDem.metadata
      : getAwsTerrariumMetadata(vertices[0].lat, zoomUsed);

  const result = await computeProfileInWorker(
    {
      vertices,
      sampleCoords,
      sampleElevations,
      cellSizeMeters,
      nativeResolutionMeters: meta.nativeResolutionMeters ?? cellSizeMeters,
      requestedIntervalM,
      profileMode,
      sourceName: meta.name,
      crsLabel: `${meta.crsCode} (${meta.crsName})`,
    },
    signal
  );

  onProgress?.(100);
  return result;
}

/**
 * Extrae curvas de nivel vectoriales georreferenciadas (con maestras/secundarias y etiquetas)
 * para el encuadre visible actual.
 */
export async function extractContoursForBounds(
  bounds: GeoBounds,
  intervalM: number,
  majorMultiple: number,
  sourceType: ElevationSourceType,
  localDem: LocalDemDataset | null,
  signal?: AbortSignal
): Promise<ContourPolyline[]> {
  if (sourceType === 'local-geotiff' && !localDem) return [];

  const region =
    sourceType === 'local-geotiff'
      ? await localDem!.extractRegionPadded(bounds, 26_000, {
          allowVisualPreviewScale: true,
          preserveNativeProjectedGrid: false,
        })
      : await extractTerrariumRegionPadded(bounds, 26_000, 13, undefined, signal);

  if (!region || signal?.aborted) return [];

  const { width, height, paddedElevations } = region;
  const pw = width + 2;
  const inner = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      inner[y * width + x] = paddedElevations[(y + 1) * pw + (x + 1)];
    }
  }

  return extractVectorContours(inner, width, height, region.bounds, intervalM, majorMultiple, 48);
}

/**
 * Construye una selección circular mediante geodesia directa de Vincenty sobre el elipsoide WGS84
 * (72 vértices equidistantes geodésicamente en azimut cada 5°).
 */
export function buildCircleSelection(
  center: Coordinates,
  radiusMeters: number
): SurfaceGeometrySelection {
  const safeRadius = Math.max(50, Math.min(28_000, radiusMeters));
  const steps = 72;

  const ring: Array<[number, number]> = [];
  let north = -90;
  let south = 90;
  let east = -180;
  let west = 180;

  for (let i = 0; i < steps; i++) {
    const azimuthDeg = (i / steps) * 360;
    const pt = destinationPointWgs84(center.lat, center.lng, azimuthDeg, safeRadius);
    ring.push([pt.lng, pt.lat]);
    if (pt.lat > north) north = pt.lat;
    if (pt.lat < south) south = pt.lat;
    if (pt.lng > east) east = pt.lng;
    if (pt.lng < west) west = pt.lng;
  }
  // Cerrar el anillo exactamente sobre el primer vértice
  if (ring.length > 0) {
    ring.push([ring[0][0], ring[0][1]]);
  }

  return {
    mode: 'circle',
    label: `Círculo geodésico WGS84 (r = ${safeRadius >= 1000 ? `${(safeRadius / 1000).toFixed(2)} km` : `${Math.round(safeRadius)} m`})`,
    rings: [ring],
    polygons: [{ outer: ring, holes: [] }],
    bounds: { north, south, east, west },
    center,
    radiusMeters: safeRadius,
    isGeodesicCircle: true,
  };
}

export function buildRectangleSelection(
  cornerA: Coordinates,
  cornerB: Coordinates
): SurfaceGeometrySelection {
  const north = Math.max(cornerA.lat, cornerB.lat);
  const south = Math.min(cornerA.lat, cornerB.lat);
  const east = Math.max(cornerA.lng, cornerB.lng);
  const west = Math.min(cornerA.lng, cornerB.lng);

  const ring: Array<[number, number]> = [
    [west, north],
    [east, north],
    [east, south],
    [west, south],
    [west, north],
  ];

  return {
    mode: 'rectangle',
    label: 'Rectángulo de análisis',
    rings: [ring],
    polygons: [{ outer: ring, holes: [] }],
    bounds: { north, south, east, west },
  };
}

export function buildPolygonSelection(
  vertices: Coordinates[],
  label = 'Polígono de estudio'
): SurfaceGeometrySelection {
  const ring: Array<[number, number]> = vertices.map((v) => [v.lng, v.lat]);
  if (ring.length >= 3) {
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      ring.push([first[0], first[1]]);
    }
  }
  let north = -90;
  let south = 90;
  let east = -180;
  let west = 180;
  for (const [lng, lat] of ring) {
    if (lat > north) north = lat;
    if (lat < south) south = lat;
    if (lng > east) east = lng;
    if (lng < west) west = lng;
  }
  return {
    mode: 'polygon',
    label,
    rings: [ring],
    polygons: [{ outer: ring, holes: [] }],
    bounds: { north, south, east, west },
  };
}

function parseKmlCoordString(raw: string): Array<[number, number]> {
  return raw
    .trim()
    .split(/\s+/)
    .map((pair) => pair.split(',').map(Number))
    .filter((arr) => arr.length >= 2 && Number.isFinite(arr[0]) && Number.isFinite(arr[1]))
    .map((arr) => [arr[0], arr[1]] as [number, number]);
}

function computeBoundsForPolygons(polygons: PolygonWithHoles[]): GeoBounds {
  let north = -90;
  let south = 90;
  let east = -180;
  let west = 180;
  for (const poly of polygons) {
    for (const [lng, lat] of poly.outer) {
      if (lat > north) north = lat;
      if (lat < south) south = lat;
      if (lng > east) east = lng;
      if (lng < west) west = lng;
    }
  }
  return { north, south, east, west };
}

/**
 * Analiza texto KML preservando anillos exteriores (`outerBoundaryIs`) e interiores (`innerBoundaryIs`).
 * Funciona tanto en navegador (DOMParser) como en entornos Node (respaldo regex estructural para pruebas).
 */
export function parseKmlVectorText(
  text: string,
  fileName: string
): {
  surface?: SurfaceGeometrySelection;
  profileVertices?: Coordinates[];
} {
  const polygons: PolygonWithHoles[] = [];
  let lineCoords: Coordinates[] | undefined;

  if (typeof DOMParser !== 'undefined') {
    const parser = new DOMParser();
    const doc = parser.parseFromString(text, 'application/xml');

    // 1. Extraer elementos <Polygon> preservando outerBoundaryIs e innerBoundaryIs
    const polyNodes = Array.from(doc.getElementsByTagName('Polygon'));
    for (const polyNode of polyNodes) {
      const outerBoundary = polyNode.getElementsByTagName('outerBoundaryIs')[0];
      if (!outerBoundary) continue;
      const outerCoordNode = outerBoundary.getElementsByTagName('coordinates')[0];
      if (!outerCoordNode) continue;
      const outer = parseKmlCoordString(outerCoordNode.textContent || '');
      if (outer.length < 3) continue;

      const holes: Array<Array<[number, number]>> = [];
      const innerBoundaries = Array.from(polyNode.getElementsByTagName('innerBoundaryIs'));
      for (const inner of innerBoundaries) {
        const innerCoordNodes = Array.from(inner.getElementsByTagName('coordinates'));
        for (const ic of innerCoordNodes) {
          const hole = parseKmlCoordString(ic.textContent || '');
          if (hole.length >= 3) holes.push(hole);
        }
      }
      polygons.push({ outer, holes });
    }

    // 2. Extraer <LineString> si no hubo polígonos
    if (polygons.length === 0) {
      const lineNodes = Array.from(doc.getElementsByTagName('LineString'));
      for (const ln of lineNodes) {
        const cNode = ln.getElementsByTagName('coordinates')[0];
        if (!cNode) continue;
        const pts = parseKmlCoordString(cNode.textContent || '');
        if (pts.length >= 2) {
          lineCoords = pts.map(([lng, lat]) => ({ lat, lng }));
          break;
        }
      }
    }
  } else {
    // Respaldo estructural para entornos Node sin DOMParser (pruebas unitarias)
    const polyRegex = /<Polygon\b[^>]*>([\s\S]*?)<\/Polygon>/gi;
    let m: RegExpExecArray | null;
    while ((m = polyRegex.exec(text)) !== null) {
      const block = m[1];
      const outerMatch = /<outerBoundaryIs\b[^>]*>[\s\S]*?<coordinates\b[^>]*>([\s\S]*?)<\/coordinates>[\s\S]*?<\/outerBoundaryIs>/i.exec(
        block
      );
      if (!outerMatch) continue;
      const outer = parseKmlCoordString(outerMatch[1]);
      if (outer.length < 3) continue;

      const holes: Array<Array<[number, number]>> = [];
      const innerRegex = /<innerBoundaryIs\b[^>]*>([\s\S]*?)<\/innerBoundaryIs>/gi;
      let im: RegExpExecArray | null;
      while ((im = innerRegex.exec(block)) !== null) {
        const cMatch = /<coordinates\b[^>]*>([\s\S]*?)<\/coordinates>/i.exec(im[1]);
        if (cMatch) {
          const hole = parseKmlCoordString(cMatch[1]);
          if (hole.length >= 3) holes.push(hole);
        }
      }
      polygons.push({ outer, holes });
    }

    if (polygons.length === 0) {
      const lineMatch = /<LineString\b[^>]*>[\s\S]*?<coordinates\b[^>]*>([\s\S]*?)<\/coordinates>[\s\S]*?<\/LineString>/i.exec(
        text
      );
      if (lineMatch) {
        const pts = parseKmlCoordString(lineMatch[1]);
        if (pts.length >= 2) {
          lineCoords = pts.map(([lng, lat]) => ({ lat, lng }));
        }
      }
    }
  }

  if (polygons.length > 0) {
    const holeCount = polygons.reduce((acc, p) => acc + p.holes.length, 0);
    return {
      surface: {
        mode: 'geojson',
        label:
          holeCount > 0
            ? `Vector KML: ${fileName} (${polygons.length} políg., ${holeCount} hueco${holeCount === 1 ? '' : 's'})`
            : `Vector KML: ${fileName}`,
        rings: polygons.map((p) => p.outer),
        polygons,
        bounds: computeBoundsForPolygons(polygons),
      },
    };
  }

  if (lineCoords && lineCoords.length >= 2) {
    return { profileVertices: lineCoords };
  }

  throw new Error('No se encontraron polígonos ni líneas válidas en el archivo KML.');
}

/**
 * Analiza texto GeoJSON preservando todos los anillos interiores (huecos) de Polygon y MultiPolygon.
 */
export function parseGeoJsonVectorText(
  text: string,
  fileName: string
): {
  surface?: SurfaceGeometrySelection;
  profileVertices?: Coordinates[];
} {
  const parsed = JSON.parse(text) as Record<string, unknown>;
  const geometries: Array<{ type: string; coordinates: unknown }> = [];

  const collect = (obj: Record<string, unknown>) => {
    if (!obj || typeof obj !== 'object') return;
    const t = obj.type;
    if (t === 'FeatureCollection' && Array.isArray(obj.features)) {
      for (const f of obj.features) collect(f as Record<string, unknown>);
    } else if (t === 'Feature' && obj.geometry && typeof obj.geometry === 'object') {
      collect(obj.geometry as Record<string, unknown>);
    } else if (t === 'GeometryCollection' && Array.isArray(obj.geometries)) {
      for (const g of obj.geometries) collect(g as Record<string, unknown>);
    } else if (typeof t === 'string' && 'coordinates' in obj) {
      geometries.push({ type: t, coordinates: obj.coordinates });
    }
  };

  collect(parsed);

  const normalizeRing = (coords: unknown): Array<[number, number]> => {
    if (!Array.isArray(coords)) return [];
    return (coords as number[][])
      .filter((c) => Array.isArray(c) && c.length >= 2 && Number.isFinite(Number(c[0])) && Number.isFinite(Number(c[1])))
      .map((c) => [Number(c[0]), Number(c[1])] as [number, number]);
  };

  const polygons: PolygonWithHoles[] = [];
  let lineCoords: Coordinates[] | undefined;

  for (const g of geometries) {
    if (g.type === 'Polygon' && Array.isArray(g.coordinates) && g.coordinates.length > 0) {
      const rings = g.coordinates as unknown[];
      const outer = normalizeRing(rings[0]);
      if (outer.length >= 3) {
        const holes = rings
          .slice(1)
          .map(normalizeRing)
          .filter((h) => h.length >= 3);
        polygons.push({ outer, holes });
      }
    } else if (g.type === 'MultiPolygon' && Array.isArray(g.coordinates)) {
      for (const poly of g.coordinates as unknown[]) {
        if (!Array.isArray(poly) || poly.length === 0) continue;
        const outer = normalizeRing(poly[0]);
        if (outer.length >= 3) {
          const holes = poly
            .slice(1)
            .map(normalizeRing)
            .filter((h) => h.length >= 3);
          polygons.push({ outer, holes });
        }
      }
    } else if (g.type === 'LineString' && Array.isArray(g.coordinates) && !lineCoords) {
      const pts = normalizeRing(g.coordinates).map(([lng, lat]) => ({ lat, lng }));
      if (pts.length >= 2) lineCoords = pts;
    }
  }

  if (polygons.length > 0) {
    const holeCount = polygons.reduce((acc, p) => acc + p.holes.length, 0);
    return {
      surface: {
        mode: 'geojson',
        label:
          holeCount > 0
            ? `Vector GeoJSON: ${fileName} (${polygons.length} políg., ${holeCount} hueco${holeCount === 1 ? '' : 's'})`
            : `Vector GeoJSON: ${fileName}`,
        rings: polygons.map((p) => p.outer),
        polygons,
        bounds: computeBoundsForPolygons(polygons),
      },
    };
  }

  if (lineCoords && lineCoords.length >= 2) {
    return { profileVertices: lineCoords };
  }

  throw new Error(
    'El archivo GeoJSON no contiene polígonos (Polygon/MultiPolygon) ni líneas (LineString) válidas en WGS84.'
  );
}

/**
 * Importa un archivo vectorial local (GeoJSON / JSON o KML) para análisis de superficies o perfiles.
 */
export async function parseImportedVectorFile(
  file: File
): Promise<{
  surface?: SurfaceGeometrySelection;
  profileVertices?: Coordinates[];
}> {
  const text = await file.text();
  const ext = file.name.toLowerCase();

  if (ext.endsWith('.kml')) {
    return parseKmlVectorText(text, file.name);
  }
  return parseGeoJsonVectorText(text, file.name);
}
