import type { Coordinates } from '../../types';
import type {
  ContourPolyline,
  ElevationSourceType,
  GeoBounds,
  PointMorphometryResult,
  SurfaceAnalysisResult,
  SurfaceGeometrySelection,
  TerrainLayerId,
  TerrainSourceMetadata,
  TopographicProfileResult,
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
  computeRingAreaM2,
  extractVectorContours,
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

export function getAwsTerrariumMetadata(lat = 19.5, zoom = 13): TerrainSourceMetadata {
  const resM = webMercatorMetersPerPixel(lat, Math.min(15, Math.max(0, zoom)));
  return {
    id: 'aws-terrarium',
    name: 'AWS Terrain Tiles (Mapzen Terrarium)',
    provider: 'Registry of Open Data on AWS (SRTM, GMTED, ETOPO1, ArcticDEM, NED)',
    crsCode: 'EPSG:3857',
    crsName: 'WGS 84 / Pseudo-Mercator (distancias reales corregidas por latitud)',
    isProjected: true,
    nativeResolutionText: `~${resM.toFixed(1)} m/píxel en z=${Math.min(15, Math.max(0, Math.round(zoom)))} (hasta ~30 m globales / ~10 m en zonas LiDAR)`,
    approxResolutionMeters: resM,
    bounds: { north: 85.05, south: -85.05, west: -180, east: 180 },
    elevationUnits: 'metros (m) — decodificación Z = R×256 + G + B/256 − 32768',
    noDataValue: null,
    verticalDatum: 'Nivel medio del mar aproximado (EGM96 / compuestos regionales)',
    attribution: 'Elevation tiles © Mapzen / Tilezen / AWS Open Data (SRTM, GMTED, ETOPO1)',
    verticalAccuracyNote:
      'La resolución espacial de la tesela (m/píxel) no equivale a exactitud vertical. En zonas SRTM globales el error vertical típico oscila entre ±5 m y ±16 m según cobertura vegetal y pendiente.',
    isAvailable: true,
  };
}

/**
 * Consulta puntual morfométrica completa (coordenadas, altitud, pendiente, orientación, TRI, TPI, curvaturas).
 * Nunca fabrica valores cuando el píxel o su vecindad 3×3 contienen NoData.
 */
export async function queryPointMorphometry(
  coordinates: Coordinates,
  sourceType: ElevationSourceType,
  localDem: LocalDemDataset | null,
  preferredZoom = 13,
  signal?: AbortSignal
): Promise<PointMorphometryResult> {
  const dms = getFullDMS(coordinates.lat, coordinates.lng);
  const utm = toUTM(coordinates.lat, coordinates.lng);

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
      triClass: 'Sin datos',
      tpi: null,
      tpiClass: 'Sin datos',
      curvatureGeneral: null,
      curvatureProfile: null,
      curvaturePlan: null,
      curvatureClass: 'Sin datos',
      sourceName: 'GeoTIFF / COG Local (sin archivo cargado)',
      crsLabel: 'N/D',
      spatialResolutionM: 0,
      verticalAccuracyNote: 'Importe un archivo GeoTIFF/COG local o seleccione AWS Terrain Tiles.',
      errorMessage:
        'Aún no se ha cargado un archivo GeoTIFF/COG local. Importe un MDE (.tif/.tiff) o cambie la fuente a AWS Terrain Tiles (Mapzen Terrarium).',
    };
  }

  const meta =
    sourceType === 'local-geotiff' && localDem
      ? localDem.metadata
      : getAwsTerrariumMetadata(coordinates.lat, preferredZoom);

  try {
    const sample =
      sourceType === 'local-geotiff'
        ? await localDem!.samplePoint3x3(coordinates.lat, coordinates.lng)
        : await sampleTerrariumPoint3x3(coordinates.lat, coordinates.lng, preferredZoom, signal);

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
        triClass: 'Sin datos',
        tpi: null,
        tpiClass: 'Sin datos',
        curvatureGeneral: null,
        curvatureProfile: null,
        curvaturePlan: null,
        curvatureClass: 'Sin datos',
        sourceName: meta.name,
        crsLabel: `${meta.crsCode} · ${meta.crsName}`,
        spatialResolutionM: meta.approxResolutionMeters,
        verticalAccuracyNote: meta.verticalAccuracyNote,
        errorMessage:
          sourceType === 'local-geotiff'
            ? 'El punto seleccionado cae fuera de la extensión del GeoTIFF cargado o sobre un píxel NoData.'
            : 'No se encontraron datos válidos de elevación en esta ubicación.',
      };
    }

    const [z1, z2, z3, z4, z5, z6, z7, z8, z9] = sample.z;
    const m = compute3x3Morphometry(z1, z2, z3, z4, z5, z6, z7, z8, z9, sample.dxM, sample.dyM);

    return {
      status: 'success',
      coordinates,
      dms,
      utm,
      elevationM: z5,
      slopeDeg: m ? m.slopeDeg : null,
      slopePct: m ? m.slopePct : null,
      slopeClass: m
        ? m.isPeripheral
          ? `${classifySlopeText(m.slopeDeg)} (borde periférico)`
          : classifySlopeText(m.slopeDeg)
        : 'Vecindad 3×3 incompleta (NoData en borde)',
      aspectDeg: m ? m.aspectDeg : null,
      aspectCompass: m ? aspectDegToCompass(m.aspectDeg) : 'No determinable',
      tri: m ? m.tri : null,
      triClass: m && m.tri !== null ? classifyTriText(m.tri) : 'No determinable',
      tpi: m ? m.tpi : null,
      tpiClass: m && m.tpi !== null ? classifyTpiText(m.tpi) : 'No determinable',
      curvatureGeneral: m ? m.curvatureGeneral : null,
      curvatureProfile: m ? m.curvatureProfile : null,
      curvaturePlan: m ? m.curvaturePlan : null,
      curvatureClass:
        m && m.curvatureProfile !== null && m.curvaturePlan !== null
          ? classifyCurvatureText(m.curvatureProfile, m.curvaturePlan)
          : m?.isPeripheral
            ? 'No determinable en borde periférico (requiere 2ª derivada completa)'
            : 'No determinable',
      sourceName: meta.name,
      crsLabel: `${meta.crsCode} · ${meta.crsName}`,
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
      triClass: 'Error',
      tpi: null,
      tpiClass: 'Error',
      curvatureGeneral: null,
      curvatureProfile: null,
      curvaturePlan: null,
      curvatureClass: 'Error',
      sourceName: meta.name,
      crsLabel: `${meta.crsCode} · ${meta.crsName}`,
      spatialResolutionM: meta.approxResolutionMeters,
      verticalAccuracyNote: meta.verticalAccuracyNote,
      errorMessage:
        err instanceof Error ? err.message : 'No fue posible consultar el modelo de elevación.',
    };
  }
}

/**
 * Ejecuta análisis morfométrico de superficie en Web Worker con límites de área, píxeles y cancelación.
 */
export async function runSurfaceAnalysis(
  selection: SurfaceGeometrySelection,
  sourceType: ElevationSourceType,
  localDem: LocalDemDataset | null,
  activeLayerForExport: TerrainLayerId,
  onProgress?: (pct: number) => void,
  signal?: AbortSignal
): Promise<SurfaceAnalysisResult> {
  const areaM2 = selection.rings.reduce((acc, r) => acc + computeRingAreaM2(r), 0);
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

  const region =
    sourceType === 'local-geotiff'
      ? await localDem!.extractRegionPadded(selection.bounds, MAX_SURFACE_PIXELS)
      : await extractTerrariumRegionPadded(
          selection.bounds,
          MAX_SURFACE_PIXELS,
          14,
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

  return analyzeSurfaceInWorker(
    {
      paddedElevations: region.paddedElevations,
      width: region.width,
      height: region.height,
      bounds: region.bounds,
      dxPerRowM: region.dxPerRowM,
      dyPerRowM: region.dyPerRowM,
      rings: selection.rings,
      geometryLabel: selection.label,
      sourceName: meta.name,
      crsLabel: `${meta.crsCode} (${meta.crsName})`,
      activeLayerForExport,
    },
    (workerPct) => onProgress?.(45 + Math.round(workerPct * 0.55)),
    signal
  );
}

/**
 * Ejecuta el cálculo de perfil topográfico a lo largo de una polilínea en Web Worker.
 */
export async function runTopographicProfile(
  vertices: Coordinates[],
  sourceType: ElevationSourceType,
  localDem: LocalDemDataset | null,
  onProgress?: (pct: number) => void,
  signal?: AbortSignal
): Promise<TopographicProfileResult> {
  if (vertices.length < 2) {
    throw new Error('Trace al menos 2 vértices sobre el mapa para generar un perfil topográfico.');
  }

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
    const res = await localDem.sampleProfile(vertices, 240);
    sampleCoords = res.sampleCoords;
    sampleElevations = res.sampleElevations;
    cellSizeMeters = res.cellSizeMeters;
    onProgress?.(70);
  } else {
    const res = await sampleTerrariumProfile(vertices, 240, onProgress, signal);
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

  // Malla moderada (~160×160 = 25,600 celdas) para curvas vectoriales fluidas e inmediatas
  const region =
    sourceType === 'local-geotiff'
      ? await localDem!.extractRegionPadded(bounds, 26_000, { allowVisualPreviewScale: true })
      : await extractTerrariumRegionPadded(bounds, 26_000, 13, undefined, signal);

  if (!region || signal?.aborted) return [];

  // Extraer matriz interior sin halo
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
 * Construye una selección circular aproximada por un polígono geodésico de 48 vértices.
 */
export function buildCircleSelection(
  center: Coordinates,
  radiusMeters: number
): SurfaceGeometrySelection {
  const safeRadius = Math.max(50, Math.min(28_000, radiusMeters));
  const steps = 48;
  const latDegPerM = 1 / 111320;
  const lngDegPerM = 1 / (111320 * Math.max(0.05, Math.cos((center.lat * Math.PI) / 180)));

  const ring: Array<[number, number]> = [];
  let north = -90;
  let south = 90;
  let east = -180;
  let west = 180;

  for (let i = 0; i <= steps; i++) {
    const theta = (i / steps) * 2 * Math.PI;
    const lat = center.lat + Math.sin(theta) * safeRadius * latDegPerM;
    const lng = center.lng + Math.cos(theta) * safeRadius * lngDegPerM;
    ring.push([lng, lat]);
    if (lat > north) north = lat;
    if (lat < south) south = lat;
    if (lng > east) east = lng;
    if (lng < west) west = lng;
  }

  return {
    mode: 'circle',
    label: `Círculo de radio ${safeRadius >= 1000 ? `${(safeRadius / 1000).toFixed(2)} km` : `${Math.round(safeRadius)} m`}`,
    rings: [ring],
    bounds: { north, south, east, west },
    center,
    radiusMeters: safeRadius,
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
    bounds: { north, south, east, west },
  };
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
    const parser = new DOMParser();
    const doc = parser.parseFromString(text, 'application/xml');
    const coordNodes = Array.from(doc.getElementsByTagName('coordinates'));
    const rings: Array<Array<[number, number]>> = [];
    let lineCoords: Coordinates[] | undefined;

    for (const node of coordNodes) {
      const parentTag = node.parentElement?.parentElement?.tagName?.toLowerCase() ?? '';
      const raw = (node.textContent || '').trim();
      const pts: Array<[number, number]> = raw
        .split(/\s+/)
        .map((pair) => pair.split(',').map(Number))
        .filter((arr) => arr.length >= 2 && Number.isFinite(arr[0]) && Number.isFinite(arr[1]))
        .map((arr) => [arr[0], arr[1]] as [number, number]);

      if (pts.length >= 3 && (parentTag.includes('boundary') || node.parentElement?.tagName.toLowerCase().includes('ring'))) {
        rings.push(pts);
      } else if (pts.length >= 2 && !lineCoords) {
        lineCoords = pts.map(([lng, lat]) => ({ lat, lng }));
      }
    }

    if (rings.length > 0) {
      let north = -90, south = 90, east = -180, west = 180;
      for (const r of rings) {
        for (const [lng, lat] of r) {
          if (lat > north) north = lat;
          if (lat < south) south = lat;
          if (lng > east) east = lng;
          if (lng < west) west = lng;
        }
      }
      return {
        surface: {
          mode: 'geojson',
          label: `Vector KML: ${file.name}`,
          rings,
          bounds: { north, south, east, west },
        },
      };
    }

    if (lineCoords && lineCoords.length >= 2) {
      return { profileVertices: lineCoords };
    }
    throw new Error('No se encontraron polígonos ni líneas válidas en el archivo KML.');
  }

  // GeoJSON / JSON
  const parsed = JSON.parse(text) as Record<string, unknown>;
  const geometries: Array<{ type: string; coordinates: unknown }> = [];

  const collect = (obj: Record<string, unknown>) => {
    if (!obj || typeof obj !== 'object') return;
    const t = obj.type;
    if (t === 'FeatureCollection' && Array.isArray(obj.features)) {
      for (const f of obj.features) collect(f as Record<string, unknown>);
    } else if (t === 'Feature' && obj.geometry && typeof obj.geometry === 'object') {
      collect(obj.geometry as Record<string, unknown>);
    } else if (typeof t === 'string' && 'coordinates' in obj) {
      geometries.push({ type: t, coordinates: obj.coordinates });
    }
  };

  collect(parsed);

  const rings: Array<Array<[number, number]>> = [];
  let lineCoords: Coordinates[] | undefined;

  for (const g of geometries) {
    if (g.type === 'Polygon' && Array.isArray(g.coordinates) && Array.isArray(g.coordinates[0])) {
      const outer = (g.coordinates[0] as number[][])
        .filter((c) => Array.isArray(c) && c.length >= 2)
        .map((c) => [Number(c[0]), Number(c[1])] as [number, number]);
      if (outer.length >= 3) rings.push(outer);
    } else if (g.type === 'MultiPolygon' && Array.isArray(g.coordinates)) {
      for (const poly of g.coordinates as number[][][][]) {
        if (Array.isArray(poly) && Array.isArray(poly[0])) {
          const outer = poly[0]
            .filter((c) => Array.isArray(c) && c.length >= 2)
            .map((c) => [Number(c[0]), Number(c[1])] as [number, number]);
          if (outer.length >= 3) rings.push(outer);
        }
      }
    } else if (g.type === 'LineString' && Array.isArray(g.coordinates) && !lineCoords) {
      const pts = (g.coordinates as number[][])
        .filter((c) => Array.isArray(c) && c.length >= 2)
        .map((c) => ({ lat: Number(c[1]), lng: Number(c[0]) }));
      if (pts.length >= 2) lineCoords = pts;
    }
  }

  if (rings.length > 0) {
    let north = -90, south = 90, east = -180, west = 180;
    for (const r of rings) {
      for (const [lng, lat] of r) {
        if (lat > north) north = lat;
        if (lat < south) south = lat;
        if (lng > east) east = lng;
        if (lng < west) west = lng;
      }
    }
    return {
      surface: {
        mode: 'geojson',
        label: `Vector GeoJSON: ${file.name}`,
        rings,
        bounds: { north, south, east, west },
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
