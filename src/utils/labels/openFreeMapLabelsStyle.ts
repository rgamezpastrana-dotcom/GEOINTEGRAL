import type * as maplibregl from 'maplibre-gl';
import {
  OPENFREEMAP_DEFAULT_GLYPHS_URL,
  OPENFREEMAP_DEFAULT_SPRITE_URL,
  OPENFREEMAP_LABELS_FALLBACK_STYLE_URL,
  OPENFREEMAP_LABELS_PRIMARY_STYLE_URL,
} from '../../config/basemaps';
import {
  GeographicLabelsConfig,
  LABELS_THEME_PALETTES,
  LabelsCategoryKey,
  clampLabelsConfig,
} from '../../types/labels';

export type SymbolLayerClassification = LabelsCategoryKey | 'exclude';

export interface RawMapLibreStyle {
  version?: number;
  name?: string;
  sources?: Record<string, maplibregl.SourceSpecification>;
  glyphs?: string;
  sprite?: string | Array<{ id: string; url: string }>;
  layers?: Array<Record<string, unknown>>;
}

export interface LabelLayerRuntimeMeta {
  id: string;
  category: LabelsCategoryKey;
  baseTextSize: unknown;
  isShield: boolean;
}

export interface BuiltLabelsStyleResult {
  style: maplibregl.StyleSpecification;
  layerMeta: LabelLayerRuntimeMeta[];
  vectorSourceId: string | null;
  vectorSourceSpec: maplibregl.SourceSpecification | null;
  sourceStyleUrl: string;
}

interface CachedRawStyle {
  style: RawMapLibreStyle;
  sourceStyleUrl: string;
}

let cachedStylePromise: Promise<CachedRawStyle> | null = null;
let cachedRawStyle: CachedRawStyle | null = null;

const STYLE_FETCH_TIMEOUT_MS = 10000;

async function fetchJsonWithTimeout(url: string, timeoutMs: number): Promise<RawMapLibreStyle> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      mode: 'cors',
      cache: 'force-cache',
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} al solicitar el estilo OpenFreeMap (${url}).`);
    }
    const json = (await res.json()) as RawMapLibreStyle;
    if (!json || typeof json !== 'object' || !Array.isArray(json.layers) || !json.sources) {
      throw new Error(`Estructura de estilo MapLibre inválida recibida desde ${url}.`);
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Descarga y almacena en caché en memoria el JSON de estilo real de OpenFreeMap:
 * intenta primero Liberty y, si falla, recurre a Positron.
 * Nunca utiliza servicios con clave API ni CARTO.
 */
export async function fetchOpenFreeMapBaseStyle(): Promise<CachedRawStyle> {
  if (cachedRawStyle) return cachedRawStyle;
  if (cachedStylePromise) return cachedStylePromise;

  cachedStylePromise = (async () => {
    try {
      const primary = await fetchJsonWithTimeout(
        OPENFREEMAP_LABELS_PRIMARY_STYLE_URL,
        STYLE_FETCH_TIMEOUT_MS
      );
      cachedRawStyle = {
        style: primary,
        sourceStyleUrl: OPENFREEMAP_LABELS_PRIMARY_STYLE_URL,
      };
      return cachedRawStyle;
    } catch (primaryErr) {
      console.warn(
        'OpenFreeMap Liberty no disponible para etiquetas; intentando estilo alternativo Positron:',
        primaryErr
      );
      try {
        const fallback = await fetchJsonWithTimeout(
          OPENFREEMAP_LABELS_FALLBACK_STYLE_URL,
          STYLE_FETCH_TIMEOUT_MS
        );
        cachedRawStyle = {
          style: fallback,
          sourceStyleUrl: OPENFREEMAP_LABELS_FALLBACK_STYLE_URL,
        };
        return cachedRawStyle;
      } catch (fallbackErr) {
        cachedStylePromise = null;
        throw new Error(
          `No fue posible obtener los estilos vectoriales de OpenFreeMap (Liberty y Positron): ${
            fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr)
          }`
        );
      }
    }
  })();

  return cachedStylePromise;
}

/** Permite reiniciar la caché de estilos (útil en pruebas unitarias) */
export function resetOpenFreeMapLabelsStyleCache(): void {
  cachedRawStyle = null;
  cachedStylePromise = null;
}

/**
 * Clasifica una capa real de un estilo OpenFreeMap (Liberty / Positron) sin inventar identificadores.
 * Excluye fondos, rellenos, polígonos, edificios, flechas de sentido único, calles menores,
 * senderos, comercios y POI menores en escalas regionales.
 */
export function classifyOpenFreeMapSymbolLayer(
  layer: Record<string, unknown>
): SymbolLayerClassification {
  if (layer.type !== 'symbol') return 'exclude';

  const id = typeof layer.id === 'string' ? layer.id : '';
  const sourceLayer = typeof layer['source-layer'] === 'string' ? layer['source-layer'] : '';

  if (!id || !sourceLayer) return 'exclude';

  // Excluir explícitamente POI menores, comercios, aeródromos secundarios y flechas de tráfico
  if (
    sourceLayer === 'poi' ||
    sourceLayer === 'aerodrome_label' ||
    sourceLayer === 'transportation' ||
    id.startsWith('poi_') ||
    id.includes('one_way_arrow')
  ) {
    return 'exclude';
  }

  // Montañas, volcanes y accidentes geográficos
  if (sourceLayer === 'mountain_peak') {
    return 'peaks';
  }

  // Ríos, arroyos, lagos y cuerpos de agua
  if (sourceLayer === 'waterway' || sourceLayer === 'water_name') {
    return 'water';
  }

  // Carreteras principales y escudos viales (excluir calles menores, servicios y senderos)
  if (sourceLayer === 'transportation_name') {
    if (
      id === 'highway-name-path' ||
      id === 'highway-name-minor' ||
      id.includes('path') ||
      id.includes('minor')
    ) {
      return 'exclude';
    }
    return 'roads';
  }

  // Localidades y divisiones administrativas
  if (sourceLayer === 'place') {
    return 'places';
  }

  return 'exclude';
}

export function isRoadShieldLayer(layerId: string): boolean {
  return layerId.includes('shield');
}

/**
 * Expresión MapLibre que prioriza español (`name:es`) y recurre al nombre local (`name`),
 * `name:latin` o `name_en` para garantizar cobertura mundial coherente.
 */
export const SPANISH_PREFERRED_NAME_EXPRESSION = [
  'coalesce',
  ['get', 'name:es'],
  ['get', 'name'],
  ['get', 'name:latin'],
  ['get', 'name_en'],
];

/**
 * Expresión de etiqueta para montañas, cerros y volcanes:
 * muestra el nombre preferentemente en español y, cuando existe el atributo `ele`,
 * añade su elevación redondeada en metros (ej. "Pico de Orizaba\n5636 m").
 */
export const MOUNTAIN_PEAK_TEXT_FIELD_EXPRESSION = [
  'case',
  ['all', ['has', 'ele'], ['>', ['to-number', ['get', 'ele']], 0]],
  [
    'concat',
    SPANISH_PREFERRED_NAME_EXPRESSION,
    '\n',
    ['to-string', ['round', ['to-number', ['get', 'ele']]]],
    ' m',
  ],
  SPANISH_PREFERRED_NAME_EXPRESSION,
];

/**
 * Escala un valor o expresión `text-size` de MapLibre (`number`, `interpolate` o `step`)
 * multiplicando cada parada de salida por `textScale` sin romper la sintaxis de expresiones.
 */
export function scaleTextSizeExpression(baseSize: unknown, textScale: number): unknown {
  const safeScale = Math.min(1.5, Math.max(0.75, Number.isFinite(textScale) ? textScale : 1));
  const round2 = (v: number) => Math.max(6, Math.round(v * safeScale * 100) / 100);

  if (typeof baseSize === 'number' && Number.isFinite(baseSize)) {
    return round2(baseSize);
  }

  if (Array.isArray(baseSize) && baseSize.length >= 4) {
    const op = baseSize[0];
    if (op === 'interpolate') {
      // ['interpolate', interpType, inputExpr, stop1In, stop1Out, stop2In, stop2Out, ...]
      const cloned = [...baseSize];
      for (let i = 4; i < cloned.length; i += 2) {
        if (typeof cloned[i] === 'number' && Number.isFinite(cloned[i])) {
          cloned[i] = round2(cloned[i] as number);
        }
      }
      return cloned;
    }
    if (op === 'step') {
      // ['step', inputExpr, defaultOut, stop1In, stop1Out, ...]
      const cloned = [...baseSize];
      if (typeof cloned[2] === 'number' && Number.isFinite(cloned[2])) {
        cloned[2] = round2(cloned[2] as number);
      }
      for (let i = 4; i < cloned.length; i += 2) {
        if (typeof cloned[i] === 'number' && Number.isFinite(cloned[i])) {
          cloned[i] = round2(cloned[i] as number);
        }
      }
      return cloned;
    }
  }

  return round2(12);
}

function deepClone<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}

/**
 * Construye dinámicamente un estilo MapLibre independiente y completamente transparente
 * a partir del JSON real de OpenFreeMap (Liberty o Positron), conservando únicamente las
 * fuentes vectoriales, glifos/sprites y capas de tipo `symbol` seleccionadas.
 */
export function buildGeographicLabelsStyle(
  rawStyle: RawMapLibreStyle,
  rawConfig: GeographicLabelsConfig,
  options?: {
    is3D?: boolean;
    layerIdPrefix?: string;
    sourceIdOverride?: string;
    sourceStyleUrl?: string;
  }
): BuiltLabelsStyleResult {
  const config = clampLabelsConfig(rawConfig);
  const palette = LABELS_THEME_PALETTES[config.theme];
  const is3D = Boolean(options?.is3D);
  const prefix = options?.layerIdPrefix ?? '';
  const sourceOverride = options?.sourceIdOverride;

  const rawLayers = Array.isArray(rawStyle.layers) ? rawStyle.layers : [];
  const rawSources = rawStyle.sources ?? {};

  const keptSources: Record<string, maplibregl.SourceSpecification> = {};
  const symbolLayers: maplibregl.SymbolLayerSpecification[] = [];
  const layerMeta: LabelLayerRuntimeMeta[] = [];

  let detectedVectorSourceId: string | null = null;
  let hasMountainPeakLayer = false;

  for (const rawLayer of rawLayers) {
    const category = classifyOpenFreeMapSymbolLayer(rawLayer);
    if (category === 'exclude') continue;

    const originalId = String(rawLayer.id);
    const originalSource = typeof rawLayer.source === 'string' ? rawLayer.source : '';
    const sourceSpec = originalSource ? rawSources[originalSource] : undefined;
    if (!originalSource || !sourceSpec || sourceSpec.type !== 'vector') continue;

    if (!detectedVectorSourceId) {
      detectedVectorSourceId = originalSource;
    }
    const targetSourceId = sourceOverride || originalSource;
    if (!keptSources[targetSourceId]) {
      keptSources[targetSourceId] = deepClone(sourceSpec);
    }

    if (category === 'peaks') {
      hasMountainPeakLayer = true;
    }

    const cloned = deepClone(rawLayer) as Record<string, unknown>;
    const layerId = `${prefix}${originalId}`;
    const shield = isRoadShieldLayer(originalId);
    const originalLayout = (cloned.layout as Record<string, unknown> | undefined) ?? {};
    const originalPaint = (cloned.paint as Record<string, unknown> | undefined) ?? {};

    const baseTextSize =
      originalLayout['text-size'] !== undefined ? originalLayout['text-size'] : 12;

    const nextLayout: Record<string, unknown> = {
      ...originalLayout,
      visibility: config.categories[category] ? 'visible' : 'none',
      'text-size': scaleTextSizeExpression(baseTextSize, config.textScale),
      'text-allow-overlap': false,
      'text-ignore-placement': false,
      'text-padding': shield ? 4 : 3,
      'text-optional': false,
    };

    // Priorizar español (`name:es`) y respaldo a nombre local (`name`) salvo en escudos viales (`ref`)
    if (!shield) {
      nextLayout['text-field'] =
        category === 'peaks'
          ? deepClone(MOUNTAIN_PEAK_TEXT_FIELD_EXPRESSION)
          : deepClone(SPANISH_PREFERRED_NAME_EXPRESSION);
    }

    // Evitar puntos negros de localidad que reducen el contraste sobre capas temáticas oscuras
    if (category === 'places' && 'icon-image' in nextLayout) {
      delete nextLayout['icon-image'];
      delete nextLayout['icon-size'];
      delete nextLayout['icon-padding'];
      nextLayout['text-anchor'] = 'center';
      nextLayout['text-offset'] = [0, 0];
    }

    // Orientación óptima de etiquetas en terreno 3D inclinado o rotado
    if (is3D) {
      const placement = nextLayout['symbol-placement'];
      nextLayout['text-pitch-alignment'] = 'viewport';
      if (placement !== 'line') {
        nextLayout['text-rotation-alignment'] = 'viewport';
      }
    }

    // Ajustar zooms de visibilidad para evitar saturación en escalas regionales
    let minzoom = typeof cloned.minzoom === 'number' ? cloned.minzoom : undefined;
    let maxzoom = typeof cloned.maxzoom === 'number' ? cloned.maxzoom : undefined;
    if (originalId === 'label_other') {
      // Colonias, barrios y parajes solo a partir de zoom local (z >= 12)
      minzoom = Math.max(minzoom ?? 0, 12);
    } else if (originalId === 'label_state') {
      // Mantener nombres de estados/provincias legibles hasta zoom regional z=10
      maxzoom = Math.max(maxzoom ?? 10, 10);
    }

    const nextPaint: Record<string, unknown> = {
      ...originalPaint,
      'text-color': shield ? '#1E293B' : palette.textColor,
      'text-halo-color': shield ? '#FFFFFF' : palette.haloColor,
      'text-halo-width': shield ? Math.max(1, config.haloWidth * 0.75) : config.haloWidth,
      'text-halo-blur': palette.haloBlur,
      'text-opacity': config.opacity,
    };

    if ('icon-image' in nextLayout) {
      nextPaint['icon-opacity'] = config.opacity;
    }

    const finalLayer: Record<string, unknown> = {
      id: layerId,
      type: 'symbol',
      source: targetSourceId,
      'source-layer': cloned['source-layer'],
      layout: nextLayout,
      paint: nextPaint,
    };

    if (cloned.filter !== undefined) {
      finalLayer.filter = cloned.filter;
    }
    if (minzoom !== undefined) {
      finalLayer.minzoom = minzoom;
    }
    if (maxzoom !== undefined) {
      finalLayer.maxzoom = maxzoom;
    }

    symbolLayers.push(finalLayer as unknown as maplibregl.SymbolLayerSpecification);
    layerMeta.push({
      id: layerId,
      category,
      baseTextSize,
      isShield: shield,
    });
  }

  // Si el estilo base de OpenFreeMap no incluye capa de picos/volcanes pero la fuente vectorial
  // `openmaptiles` sí contiene el source-layer verificado `mountain_peak` (z7-z14), incorporarlo.
  if (!hasMountainPeakLayer && detectedVectorSourceId) {
    const targetSourceId = sourceOverride || detectedVectorSourceId;
    const peakLayerId = `${prefix}geointegral_mountain_peak_label`;
    const peakBaseSize = ['interpolate', ['linear'], ['zoom'], 7, 10, 10, 12, 13, 14];

    const peakLayout: Record<string, unknown> = {
      visibility: config.categories.peaks ? 'visible' : 'none',
      'text-field': deepClone(MOUNTAIN_PEAK_TEXT_FIELD_EXPRESSION),
      'text-font': ['Noto Sans Bold'],
      'text-size': scaleTextSizeExpression(peakBaseSize, config.textScale),
      'text-max-width': 9,
      'text-letter-spacing': 0.02,
      'text-allow-overlap': false,
      'text-ignore-placement': false,
      'text-padding': 4,
      'symbol-sort-key': ['coalesce', ['get', 'rank'], 99],
    };

    if (is3D) {
      peakLayout['text-pitch-alignment'] = 'viewport';
      peakLayout['text-rotation-alignment'] = 'viewport';
    }

    const peakLayer: Record<string, unknown> = {
      id: peakLayerId,
      type: 'symbol',
      source: targetSourceId,
      'source-layer': 'mountain_peak',
      minzoom: 7,
      filter: [
        'all',
        ['has', 'name'],
        ['match', ['get', 'class'], ['peak', 'volcano', 'ridge', 'saddle'], true, false],
      ],
      layout: peakLayout,
      paint: {
        'text-color': palette.textColor,
        'text-halo-color': palette.haloColor,
        'text-halo-width': config.haloWidth,
        'text-halo-blur': palette.haloBlur,
        'text-opacity': config.opacity,
      },
    };

    // Insertar antes de las etiquetas de países/ciudades principales para respetar jerarquía cartográfica
    const insertIdx = symbolLayers.findIndex((l) => l.id.includes('label_village') || l.id.includes('label_town'));
    if (insertIdx >= 0) {
      symbolLayers.splice(insertIdx, 0, peakLayer as unknown as maplibregl.SymbolLayerSpecification);
      layerMeta.splice(insertIdx, 0, {
        id: peakLayerId,
        category: 'peaks',
        baseTextSize: peakBaseSize,
        isShield: false,
      });
    } else {
      symbolLayers.push(peakLayer as unknown as maplibregl.SymbolLayerSpecification);
      layerMeta.push({
        id: peakLayerId,
        category: 'peaks',
        baseTextSize: peakBaseSize,
        isShield: false,
      });
    }
  }

  const targetVectorSourceId = detectedVectorSourceId
    ? sourceOverride || detectedVectorSourceId
    : null;

  const style: maplibregl.StyleSpecification = {
    version: 8,
    name: 'GEOINTEGRAL OpenFreeMap Geographic Labels',
    sources: keptSources,
    glyphs: rawStyle.glyphs || OPENFREEMAP_DEFAULT_GLYPHS_URL,
    sprite: (rawStyle.sprite as maplibregl.SpriteSpecification | undefined) || OPENFREEMAP_DEFAULT_SPRITE_URL,
    layers: symbolLayers,
  };

  return {
    style,
    layerMeta,
    vectorSourceId: targetVectorSourceId,
    vectorSourceSpec: targetVectorSourceId ? keptSources[targetVectorSourceId] ?? null : null,
    sourceStyleUrl: options?.sourceStyleUrl ?? OPENFREEMAP_LABELS_PRIMARY_STYLE_URL,
  };
}

/**
 * Actualiza dinámicamente la visibilidad, colores, halo, opacidad y tamaño de texto
 * sobre una instancia existente de MapLibre GL JS sin destruir ni recrear el mapa.
 */
export function applyLabelsConfigToMap(
  map: maplibregl.Map,
  layerMeta: readonly LabelLayerRuntimeMeta[],
  rawConfig: GeographicLabelsConfig
): void {
  const config = clampLabelsConfig(rawConfig);
  const palette = LABELS_THEME_PALETTES[config.theme];

  for (const meta of layerMeta) {
    if (!map.getLayer(meta.id)) continue;

    const visible = config.enabled && config.categories[meta.category];
    map.setLayoutProperty(meta.id, 'visibility', visible ? 'visible' : 'none');
    map.setLayoutProperty(
      meta.id,
      'text-size',
      scaleTextSizeExpression(
        meta.baseTextSize,
        config.textScale
      ) as maplibregl.DataDrivenPropertyValueSpecification<number>
    );

    map.setPaintProperty(meta.id, 'text-color', meta.isShield ? '#1E293B' : palette.textColor);
    map.setPaintProperty(meta.id, 'text-halo-color', meta.isShield ? '#FFFFFF' : palette.haloColor);
    map.setPaintProperty(
      meta.id,
      'text-halo-width',
      meta.isShield ? Math.max(1, config.haloWidth * 0.75) : config.haloWidth
    );
    map.setPaintProperty(meta.id, 'text-halo-blur', palette.haloBlur);
    map.setPaintProperty(meta.id, 'text-opacity', config.opacity);

    if (meta.isShield) {
      try {
        map.setPaintProperty(meta.id, 'icon-opacity', config.opacity);
      } catch {
        // algunas capas sin icono no requieren icon-opacity
      }
    }
  }
}
