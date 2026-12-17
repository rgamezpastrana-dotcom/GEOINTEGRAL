import * as maplibregl from 'maplibre-gl';
import { getWebGLMaxTextureSize, isWebGLSupported } from '../../config/basemaps';
import { ensureMaplibreWorkerConfigured } from '../configureMaplibreWorker';
import type { GeographicLabelsConfig } from '../../types/labels';
import {
  buildGeographicLabelsStyle,
  fetchOpenFreeMapBaseStyle,
} from './openFreeMapLabelsStyle';

export interface OffscreenLabelsRenderParams {
  bounds: {
    north: number;
    south: number;
    east: number;
    west: number;
  };
  /** Ancho destino en píxeles de la región del mapa en el lienzo exportado */
  targetWidth: number;
  /** Alto destino en píxeles de la región del mapa en el lienzo exportado */
  targetHeight: number;
  config: GeographicLabelsConfig;
  /** Tiempo máximo de espera antes de continuar sin etiquetas (ms) */
  timeoutMs?: number;
}

export interface OffscreenLabelsRenderResult {
  canvas: HTMLCanvasElement | null;
  warning?: string;
}

function lngToMercX(lng: number): number {
  return (lng + 180) / 360;
}

function latToMercY(lat: number): number {
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const rad = (clamped * Math.PI) / 180;
  return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
}

function mercYToLat(y: number): number {
  const n = Math.PI * (1 - 2 * y);
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

/**
 * Renderiza la capa transparente de etiquetas vectoriales de OpenFreeMap en un mapa
 * MapLibre GL JS fuera de pantalla alineado con precisión sub-píxel a los límites Web Mercator
 * del encuadre exportado (para láminas PNG 300/600 DPI e informes PDF).
 *
 * Incluye tiempo límite acotado para evitar bloqueos: si falla o expira, devuelve `canvas: null`
 * junto con un aviso no bloqueante para exportar el mapa sin etiquetas.
 */
export async function renderOpenFreeMapLabelsCanvas(
  params: OffscreenLabelsRenderParams
): Promise<OffscreenLabelsRenderResult> {
  const { bounds, targetWidth, targetHeight, config, timeoutMs = 9000 } = params;

  if (!config.enabled) {
    return { canvas: null };
  }

  const anyCategoryActive =
    config.categories.places ||
    config.categories.roads ||
    config.categories.water ||
    config.categories.peaks;
  if (!anyCategoryActive) {
    return { canvas: null };
  }

  if (typeof document === 'undefined' || !isWebGLSupported()) {
    return {
      canvas: null,
      warning:
        'WebGL no está disponible para renderizar las etiquetas vectoriales de OpenFreeMap; el mapa se exportó sin etiquetas.',
    };
  }

  let builtStyle: ReturnType<typeof buildGeographicLabelsStyle>;
  try {
    const raw = await fetchOpenFreeMapBaseStyle();
    builtStyle = buildGeographicLabelsStyle(raw.style, config, {
      is3D: false,
      sourceStyleUrl: raw.sourceStyleUrl,
    });
  } catch (err) {
    console.warn('Error al cargar estilo de etiquetas OpenFreeMap para exportación:', err);
    return {
      canvas: null,
      warning:
        'No fue posible obtener el estilo de etiquetas de OpenFreeMap; el mapa se exportó sin etiquetas.',
    };
  }

  const aspect = targetWidth / Math.max(1, targetHeight);
  // Dimensiones CSS representativas de pantalla para mantener proporciones legibles de tipografía en 300/600 DPI
  const cssWidth = Math.round(Math.min(1280, Math.max(760, targetWidth * 0.42)));
  const cssHeight = Math.max(256, Math.round(cssWidth / Math.max(0.25, aspect)));

  const maxTex = Math.min(2560, Math.max(1024, getWebGLMaxTextureSize()));
  const desiredPixelRatio = Math.min(2.25, Math.max(1.25, targetWidth / cssWidth));
  const maxSafeRatio = Math.min(maxTex / cssWidth, maxTex / cssHeight);
  const pixelRatio = Math.max(1, Math.min(desiredPixelRatio, maxSafeRatio));

  const xWest = lngToMercX(bounds.west);
  const xEast = lngToMercX(bounds.east);
  const yNorth = latToMercY(bounds.north);
  const ySouth = latToMercY(bounds.south);

  const spanX = Math.max(1e-7, xEast - xWest);
  const centerLng = ((xWest + xEast) / 2) * 360 - 180;
  const centerLat = mercYToLat((yNorth + ySouth) / 2);

  // En MapLibre GL JS el ancho del mundo en zoom z es 512 * 2^z píxeles CSS
  const mlZoom = Math.max(0.5, Math.min(18, Math.log2(cssWidth / (512 * spanX))));

  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.left = '-10000px';
  container.style.top = '0';
  container.style.width = `${cssWidth}px`;
  container.style.height = `${cssHeight}px`;
  container.style.opacity = '0';
  container.style.pointerEvents = 'none';
  container.style.zIndex = '-1';
  document.body.appendChild(container);

  let map: maplibregl.Map | null = null;

  try {
    ensureMaplibreWorkerConfigured();

    map = new maplibregl.Map({
      container,
      style: builtStyle.style,
      center: [centerLng, centerLat],
      zoom: mlZoom,
      bearing: 0,
      pitch: 0,
      interactive: false,
      attributionControl: false,
      fadeDuration: 0,
      pixelRatio,
      canvasContextAttributes: {
        preserveDrawingBuffer: true,
        antialias: true,
        alpha: true,
      },
    });

    const loaded = await new Promise<boolean>((resolve) => {
      if (!map) {
        resolve(false);
        return;
      }

      let settled = false;
      let idleAfterLoad = false;

      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(ok);
      };

      const timer = window.setTimeout(() => {
        finish(idleAfterLoad);
      }, timeoutMs);

      map.on('idle', () => {
        idleAfterLoad = true;
        // Esperar un frame de renderizado para garantizar que el buffer WebGL esté completo
        window.requestAnimationFrame(() => finish(true));
      });

      map.on('error', (ev) => {
        const msg = ev?.error?.message || '';
        if (
          msg.includes('Failed to fetch') ||
          msg.includes('WebGL') ||
          msg.includes('403') ||
          msg.includes('404')
        ) {
          // No abortar inmediatamente ante una tesela aislada; el timeout resolverá limpio si nunca llega a idle
        }
      });
    });

    if (!loaded || !map) {
      return {
        canvas: null,
        warning:
          'Las etiquetas de OpenFreeMap tardaron demasiado en renderizarse; el mapa se exportó sin etiquetas.',
      };
    }

    const srcCanvas = map.getCanvas();
    if (!srcCanvas || srcCanvas.width === 0 || srcCanvas.height === 0) {
      return {
        canvas: null,
        warning:
          'No se pudo capturar el lienzo de etiquetas de OpenFreeMap; el mapa se exportó sin etiquetas.',
      };
    }

    const outCanvas = document.createElement('canvas');
    outCanvas.width = srcCanvas.width;
    outCanvas.height = srcCanvas.height;
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) {
      return {
        canvas: null,
        warning:
          'No se pudo crear el contexto 2D para las etiquetas; el mapa se exportó sin etiquetas.',
      };
    }

    outCtx.clearRect(0, 0, outCanvas.width, outCanvas.height);
    outCtx.drawImage(srcCanvas, 0, 0);
    return { canvas: outCanvas };
  } catch (err) {
    console.warn('Error al renderizar capa de etiquetas OpenFreeMap para exportación:', err);
    return {
      canvas: null,
      warning:
        'Ocurrió un error al renderizar las etiquetas de OpenFreeMap; el mapa se exportó sin etiquetas.',
    };
  } finally {
    try {
      map?.remove();
    } catch {
      // ignorar errores al destruir mapa fuera de pantalla
    }
    if (container.parentNode) {
      container.parentNode.removeChild(container);
    }
  }
}
