import { setWorkerUrl } from 'maplibre-gl';
import maplibreWorkerAssetUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';

let configured = false;

/**
 * Configura de forma explícita la URL del Web Worker autocontenido de MapLibre GL JS v6
 * usando un recurso estático gestionado por Vite (?url).
 *
 * Esto evita errores de carga del worker tanto en el servidor de desarrollo de Vite
 * (pre-empaquetado en node_modules/.vite/deps) como en despliegues estáticos en GitHub Pages
 * bajo subrutas relativas (base: './').
 */
export function ensureMaplibreWorkerConfigured(): void {
  if (configured || typeof window === 'undefined') return;
  try {
    const resolvedUrl = new URL(maplibreWorkerAssetUrl, window.location.href).href;
    setWorkerUrl(resolvedUrl);
    configured = true;
  } catch (err) {
    console.warn('No fue posible resolver la URL del worker de MapLibre GL:', err);
  }
}
