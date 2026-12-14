import L from 'leaflet';
import type {
  ElevationSourceType,
  GeoBounds,
  TerrainLayerConfig,
} from '../../types/terrain';
import type { LocalDemDataset } from './geotiffLoader';
import { getTerrainLayerDefinition } from './palettes';
import {
  extractTerrariumRegionPadded,
  fetchPaddedTerrariumTile,
  TERRARIUM_MAX_ZOOM,
  TERRARIUM_TILE_SIZE,
} from './terrariumTileStore';
import { renderGridInWorker } from './terrainWorkerClient';

function resolveDomain(config: TerrainLayerConfig): [number, number] {
  const def = getTerrainLayerDefinition(config.activeLayer);
  const min =
    config.domainMin !== null && Number.isFinite(config.domainMin)
      ? config.domainMin
      : def?.defaultDomain[0] ?? 0;
  const max =
    config.domainMax !== null && Number.isFinite(config.domainMax)
      ? config.domainMax
      : def?.defaultDomain[1] ?? 100;
  return max > min ? [min, max] : [min, min + 1];
}

/**
 * Capa L.GridLayer de Leaflet que renderiza en tiempo real cualquiera de las 12 capas
 * temáticas del relieve a partir de AWS Terrain Tiles con halo de 1 píxel (cero costuras)
 * y procesamiento en Web Worker.
 */
export function createLeafletThematicGridLayer(
  config: TerrainLayerConfig
): L.GridLayer {
  const [domainMin, domainMax] = resolveDomain(config);
  const controllers = new Map<string, AbortController>();

  const ThematicGridLayer = L.GridLayer.extend({
    createTile(coords: L.Coords, done: L.DoneCallback): HTMLElement {
      const tile = document.createElement('canvas');
      tile.width = TERRARIUM_TILE_SIZE;
      tile.height = TERRARIUM_TILE_SIZE;
      tile.style.imageRendering = 'auto';

      const ctx = tile.getContext('2d');
      if (!ctx || config.activeLayer === 'none') {
        done(undefined, tile);
        return tile;
      }

      const key = `${coords.z}/${coords.x}/${coords.y}`;
      const prev = controllers.get(key);
      if (prev) prev.abort();

      const ac = new AbortController();
      controllers.set(key, ac);

      (async () => {
        try {
          const paddedTile = await fetchPaddedTerrariumTile(
            coords.z,
            coords.x,
            coords.y,
            ac.signal
          );
          if (!paddedTile || ac.signal.aborted) {
            done(undefined, tile);
            return;
          }

          const rendered = await renderGridInWorker(
            {
              paddedElevations: paddedTile.padded,
              width: TERRARIUM_TILE_SIZE,
              height: TERRARIUM_TILE_SIZE,
              dxPerRowM: paddedTile.dxPerRowM,
              dyPerRowM: paddedTile.dyPerRowM,
              layerId: config.activeLayer,
              paletteId: config.paletteId,
              classificationMode: config.classificationMode,
              customBreaks: config.customBreaks,
              domainMin,
              domainMax,
              hillshadeAzimuth: config.hillshadeAzimuth,
              hillshadeAltitude: config.hillshadeAltitude,
              contourIntervalM: config.contourIntervalM,
              majorContourMultiple: config.majorContourMultiple,
              roughnessVariant: config.roughnessVariant,
              tpiRadiusCells: config.tpiRadiusCells,
            },
            ac.signal
          );

          if (!ac.signal.aborted) {
            const imgData = ctx.createImageData(rendered.width, rendered.height);
            imgData.data.set(rendered.rgba);
            ctx.putImageData(imgData, 0, 0);
          }
          done(undefined, tile);
        } catch {
          done(undefined, tile);
        } finally {
          if (controllers.get(key) === ac) {
            controllers.delete(key);
          }
        }
      })();

      return tile;
    },
  });

  const layer = new (ThematicGridLayer as unknown as new (
    opts?: L.GridLayerOptions
  ) => L.GridLayer)({
    tileSize: TERRARIUM_TILE_SIZE,
    maxZoom: 18,
    maxNativeZoom: TERRARIUM_MAX_ZOOM,
    opacity: config.opacity,
    updateWhenZooming: false,
    updateWhenIdle: true,
    keepBuffer: 1,
    zIndex: 260,
  });

  layer.on('tileunload', (ev: L.TileEvent) => {
    const c = ev.coords;
    const key = `${c.z}/${c.x}/${c.y}`;
    const ac = controllers.get(key);
    if (ac) {
      ac.abort();
      controllers.delete(key);
    }
  });

  layer.on('remove', () => {
    controllers.forEach((ac) => ac.abort());
    controllers.clear();
  });

  return layer;
}

export interface RenderedThematicCanvas {
  canvas: HTMLCanvasElement;
  dataUrl: string;
  bounds: GeoBounds;
}

/**
 * Renderiza una instantánea temática georreferenciada (Canvas + DataURL) para cualquier fuente
 * (AWS Terrarium o GeoTIFF local) y cualquier encuadre. Se usa para:
 * - Overlay de GeoTIFF local en 2D
 * - Drapeado de capas temáticas sobre el terreno 3D en MapLibre
 * - Exportación PNG a 300 DPI con rigor cartográfico
 */
export async function renderThematicOverlayCanvas(
  bounds: GeoBounds,
  config: TerrainLayerConfig,
  sourceType: ElevationSourceType,
  localDem: LocalDemDataset | null,
  maxPixels = 200_000,
  signal?: AbortSignal
): Promise<RenderedThematicCanvas | null> {
  if (config.activeLayer === 'none') return null;
  if (sourceType === 'local-geotiff' && !localDem) return null;

  const region =
    sourceType === 'local-geotiff'
      ? await localDem!.extractRegionPadded(bounds, maxPixels, {
          allowVisualPreviewScale: true,
          preserveNativeProjectedGrid: false,
        })
      : await extractTerrariumRegionPadded(bounds, maxPixels, 13, undefined, signal);

  if (!region || signal?.aborted) return null;

  const [domainMin, domainMax] = resolveDomain(config);

  const rendered = await renderGridInWorker(
    {
      paddedElevations: region.paddedElevations,
      width: region.width,
      height: region.height,
      dxPerRowM: region.dxPerRowM,
      dyPerRowM: region.dyPerRowM,
      layerId: config.activeLayer,
      paletteId: config.paletteId,
      classificationMode: config.classificationMode,
      customBreaks: config.customBreaks,
      domainMin,
      domainMax,
      hillshadeAzimuth: config.hillshadeAzimuth,
      hillshadeAltitude: config.hillshadeAltitude,
      contourIntervalM: config.contourIntervalM,
      majorContourMultiple: config.majorContourMultiple,
      roughnessVariant: config.roughnessVariant,
      tpiRadiusCells: config.tpiRadiusCells,
    },
    signal
  );

  if (signal?.aborted) return null;

  const canvas = document.createElement('canvas');
  canvas.width = rendered.width;
  canvas.height = rendered.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const imgData = ctx.createImageData(rendered.width, rendered.height);
  imgData.data.set(rendered.rgba);
  ctx.putImageData(imgData, 0, 0);

  return {
    canvas,
    dataUrl: canvas.toDataURL('image/png'),
    bounds: region.bounds,
  };
}
