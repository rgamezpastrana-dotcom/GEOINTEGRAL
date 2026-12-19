import type { Coordinates, OpenBasemapId } from '../../types';
import type {
  ConaguaBasinMatch,
  GlofasDischargeData,
  HydroOverlayConfig,
  LocalHydroNetworkSummary,
  UserHydroLayerCategory,
  UserHydroVectorLayersMap,
  UserImportedHydroLayer,
} from '../../types/hydrology';
import {
  OPENFREEMAP_LABELS_OVERLAY,
  getBasemapDefinition,
} from '../../config/basemaps';
import {
  GeographicLabelsConfig,
  createDefaultGeographicLabelsConfig,
} from '../../types/labels';
import { renderOpenFreeMapLabelsCanvas } from '../labels/renderLabelsOverlayCanvas';
import { injectPngDpi, type MapViewportSnapshot } from '../exportMapPng';
import { renderTerrariumTileToHypsometricCanvas } from '../hypsometricRenderer';
import { getWgs84MetersPerDeg } from './hydrologyService';
import type { AoiStyleConfig, StudyAreaAoi } from '../../types/aoi';
import { drawAoiBoundaryOnCanvas } from '../aoi/drawAoiOnCanvas';

export interface RenderHydrologyMapOptions {
  coordinates: Coordinates;
  localityName: string;
  viewport: MapViewportSnapshot;
  activeBasemap: OpenBasemapId;
  basinMatch: ConaguaBasinMatch | null;
  network: LocalHydroNetworkSummary | null;
  discharge: GlofasDischargeData;
  overlayConfig: HydroOverlayConfig;
  importedLayer: UserImportedHydroLayer | null;
  userVectorLayers?: UserHydroVectorLayersMap;
  userVectorLayerVisibility?: Record<UserHydroLayerCategory, boolean>;
  width?: number;
  height?: number;
  showLabelsOverlay?: boolean;
  labelsConfig?: GeographicLabelsConfig;
  aoi?: StudyAreaAoi | null;
  aoiStyle?: AoiStyleConfig;
}

export interface RenderedHydrologyMapResult {
  canvas: HTMLCanvasElement;
  dataUrl: string;
  aspectRatio: number;
  basemapLabel: string;
  attribution: string;
  wmsCorsNotice: string | null;
  labelsWarning?: string;
}

function lngToWorldX(lng: number, zoom: number): number {
  return ((lng + 180) / 360) * 256 * Math.pow(2, zoom);
}

function latToWorldY(lat: number, zoom: number): number {
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const sin = Math.sin((clamped * Math.PI) / 180);
  const y = 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI);
  return y * 256 * Math.pow(2, zoom);
}

function loadCorsImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), 7000);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });
}

function formatTileUrl(template: string, z: number, x: number, y: number): string {
  const subdomains = ['a', 'b', 'c'];
  const s = subdomains[Math.abs(x + y) % subdomains.length];
  return template
    .replace('{s}', s)
    .replace('{z}', String(z))
    .replace('{x}', String(x))
    .replace('{y}', String(y));
}

function drawCompassRose(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number) {
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, r + 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // North arrow filled
  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx + r * 0.28, cy);
  ctx.lineTo(cx, cy - r * 0.22);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#64748b';
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx - r * 0.28, cy);
  ctx.lineTo(cx, cy - r * 0.22);
  ctx.closePath();
  ctx.fill();

  // South / East / West ticks
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx, cy + r * 0.72);
  ctx.moveTo(cx - r * 0.65, cy);
  ctx.lineTo(cx + r * 0.65, cy);
  ctx.stroke();

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 20px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('N', cx, cy - r - 20);
  ctx.restore();
}

function drawScaleBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  metersPerPixel: number
) {
  const candidatesM = [100, 250, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000];
  let chosenM = 5000;
  for (const m of candidatesM) {
    const px = m / metersPerPixel;
    if (px >= 140 && px <= 340) {
      chosenM = m;
      break;
    }
  }
  const barW = Math.max(100, Math.min(360, chosenM / metersPerPixel));
  const label = chosenM >= 1000 ? `${chosenM / 1000} km` : `${chosenM} m`;

  ctx.save();
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1.5;
  ctx.fillRect(x - 12, y - 34, barW + 28, 52);
  ctx.strokeRect(x - 12, y - 34, barW + 28, 52);

  // Two-tone alternating bar
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(x, y - 6, barW / 2, 10);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x + barW / 2, y - 6, barW / 2, 10);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x, y - 6, barW, 10);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 16px monospace';
  ctx.textAlign = 'left';
  ctx.fillText('0', x, y - 14);
  ctx.textAlign = 'right';
  ctx.fillText(label, x + barW, y - 14);
  ctx.restore();
}

/**
 * Renderiza una lámina cartográfica específica para el Módulo Hidrológico a 300 DPI efectivos,
 * incorporando mapa base compatible CORS, cuenca oficial CONAGUA, red OSM recortada,
 * cuerpos de agua (con islas excluidas), celda GloFAS v4, capa importada, grilla, norte, escala y fuentes.
 */
export async function renderHydrologyMapCanvas(
  options: RenderHydrologyMapOptions
): Promise<RenderedHydrologyMapResult> {
  const {
    coordinates,
    localityName,
    viewport,
    activeBasemap,
    basinMatch,
    network,
    discharge,
    overlayConfig,
    importedLayer,
    userVectorLayers,
    userVectorLayerVisibility,
    showLabelsOverlay = false,
    aoi,
    aoiStyle,
  } = options;

  const width = options.width ?? 2400;
  const height = options.height ?? 1600;
  const marginTop = 96;
  const marginBottom = 112;
  const marginLeft = 104;
  const marginRight = 72;
  const mapX = marginLeft;
  const mapY = marginTop;
  const mapW = width - marginLeft - marginRight;
  const mapH = height - marginTop - marginBottom;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('No fue posible inicializar el lienzo cartográfico 2D.');
  }

  // Fondo blanco limpio de lámina
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Determinar mapa base CORS-compatible (si es vectorial OpenFreeMap, usar OSM ráster como respaldo directo limpio)
  const requestedDef = getBasemapDefinition(activeBasemap);
  const effectiveDef =
    requestedDef.kind === 'vector' ? getBasemapDefinition('osm') : requestedDef;

  const wmsCorsNotice =
    overlayConfig.activeWmsLayers.length > 0
      ? 'Aviso CORS: Las capas WMS externas (CONAFOR IDEFOR / INEGI SIATL) bloquean lectura de píxeles en Canvas; esta lámina integra los vectores locales (Cuenca oficial CONAGUA DOF 2020/2023, celda GloFAS y capas vectoriales del usuario).'
      : null;

  // Calcular encuadre óptimo: usar el viewport actual centrado en el punto o ajustado al radio de estudio
  const centerLat = viewport.center?.lat ?? coordinates.lat;
  const centerLng = viewport.center?.lng ?? coordinates.lng;
  const rawZoom = Number.isFinite(viewport.zoom) ? viewport.zoom : 11;
  const tileZoom = Math.max(4, Math.min(effectiveDef.maxNativeZoom || 15, Math.round(rawZoom + 1)));

  // Ajustar escala en píxeles respecto al zoom elegido
  const centerWX = lngToWorldX(centerLng, tileZoom);
  const centerWY = latToWorldY(centerLat, tileZoom);
  const worldLeft = centerWX - mapW / 2;
  const worldTop = centerWY - mapH / 2;

  const projectLatLng = (lat: number, lng: number): [number, number] => [
    mapX + (lngToWorldX(lng, tileZoom) - worldLeft),
    mapY + (latToWorldY(lat, tileZoom) - worldTop),
  ];

  // Recortar al área del mapa
  ctx.save();
  ctx.beginPath();
  ctx.rect(mapX, mapY, mapW, mapH);
  ctx.clip();

  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(mapX, mapY, mapW, mapH);

  // 1. Dibujar teselas del mapa base
  const minTX = Math.floor(worldLeft / 256);
  const maxTX = Math.floor((worldLeft + mapW) / 256);
  const minTY = Math.floor(worldTop / 256);
  const maxTY = Math.floor((worldTop + mapH) / 256);
  const maxTileIdx = Math.pow(2, tileZoom);

  const tileTasks: Array<Promise<void>> = [];
  for (let tx = minTX; tx <= maxTX; tx += 1) {
    for (let ty = minTY; ty <= maxTY; ty += 1) {
      if (ty < 0 || ty >= maxTileIdx) continue;
      const wrappedX = ((tx % maxTileIdx) + maxTileIdx) % maxTileIdx;
      const drawX = mapX + tx * 256 - worldLeft;
      const drawY = mapY + ty * 256 - worldTop;

      tileTasks.push(
        (async () => {
          if (effectiveDef.kind === 'hypsometric' && effectiveDef.tileUrlTemplate) {
            try {
              const url = formatTileUrl(effectiveDef.tileUrlTemplate, tileZoom, wrappedX, ty);
              const img = await loadCorsImage(url);
              if (img) {
                const tileCanvas = renderTerrariumTileToHypsometricCanvas(img, tileZoom, ty);
                ctx.drawImage(tileCanvas, drawX, drawY, 256, 256);
              }
            } catch {
              // Ignorar tesela individual fallida
            }
          } else if (effectiveDef.tileUrlTemplate) {
            const url = formatTileUrl(effectiveDef.tileUrlTemplate, tileZoom, wrappedX, ty);
            const img = await loadCorsImage(url);
            if (img) ctx.drawImage(img, drawX, drawY, 256, 256);
          }

          if (effectiveDef.overlayTileUrlTemplate) {
            const overlayZ = Math.min(tileZoom, effectiveDef.overlayMaxNativeZoom ?? 14);
            if (overlayZ === tileZoom) {
              const oUrl = formatTileUrl(
                effectiveDef.overlayTileUrlTemplate,
                tileZoom,
                wrappedX,
                ty
              );
              const oImg = await loadCorsImage(oUrl);
              if (oImg) {
                ctx.save();
                ctx.globalAlpha = effectiveDef.overlayOpacity ?? 0.85;
                ctx.drawImage(oImg, drawX, drawY, 256, 256);
                ctx.restore();
              }
            }
          }
        })()
      );
    }
  }
  await Promise.all(tileTasks);

  // 2. Polígono oficial de Cuenca CONAGUA (outer + holes)
  if (overlayConfig.showBasinPolygon && basinMatch) {
    const isDisp = basinMatch.activeAvailability.clasif
      .toLowerCase()
      .includes('con disponibilidad');
    ctx.save();
    ctx.fillStyle = isDisp ? 'rgba(14, 165, 233, 0.14)' : 'rgba(244, 63, 94, 0.14)';
    ctx.strokeStyle = isDisp ? '#0369a1' : '#be123c';
    ctx.lineWidth = 4;
    ctx.setLineDash([14, 8]);
    for (const poly of basinMatch.basin.polys) {
      ctx.beginPath();
      for (const ring of poly) {
        ring.forEach(([lng, lat], idx) => {
          const [px, py] = projectLatLng(lat, lng);
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.closePath();
      }
      ctx.fill('evenodd');
      ctx.stroke();
    }
    ctx.restore();
  }

  // 3. Celda efectiva GloFAS v4 (~0.05° × 0.05°)
  if (overlayConfig.showGlofasCell && discharge.cellBounds) {
    const b = discharge.cellBounds;
    const [x0, y0] = projectLatLng(b.north, b.west);
    const [x1, y1] = projectLatLng(b.south, b.east);
    ctx.save();
    ctx.fillStyle = 'rgba(245, 158, 11, 0.12)';
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 3;
    ctx.setLineDash([10, 6]);
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
    ctx.restore();
  }

  // 4. Radio de búsqueda (círculo WGS84 72 vértices)
  if (overlayConfig.showSearchRadius && network && network.radiusKm > 0) {
    const scale = getWgs84MetersPerDeg(coordinates.lat);
    const radiusM = network.radiusKm * 1000;
    ctx.save();
    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = 3;
    ctx.setLineDash([12, 10]);
    ctx.beginPath();
    for (let i = 0; i <= 72; i += 1) {
      const ang = (i / 72) * Math.PI * 2;
      const dLat = (Math.sin(ang) * radiusM) / scale.mPerDegLat;
      const dLng = (Math.cos(ang) * radiusM) / scale.mPerDegLng;
      const [px, py] = projectLatLng(coordinates.lat + dLat, coordinates.lng + dLng);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();
  }

  // 5. Red hidrográfica OSM (segmentos recortados al área de estudio en color intenso)
  if (overlayConfig.showOsmWaterways && network && network.waterwaysAvailable) {
    for (const w of network.waterways) {
      const color =
        w.kind === 'river'
          ? '#1d4ed8'
          : w.kind === 'canal' || w.kind === 'drain' || w.kind === 'ditch'
            ? '#0d9488'
            : '#2563eb';
      const lw =
        w.kind === 'river' ? 4.5 : w.kind === 'stream' ? 2.6 : w.kind === 'ditch' ? 2.2 : 3.2;

      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = lw;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (w.intermittent === 'intermittent' || w.kind === 'ditch') ctx.setLineDash([10, 8]);

      const segments = w.clippedSegments.length > 0 ? w.clippedSegments : [w.geometry];
      for (const seg of segments) {
        if (seg.length < 2) continue;
        ctx.beginPath();
        seg.forEach(([lat, lng], idx) => {
          const [px, py] = projectLatLng(lat, lng);
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  // 6. Cuerpos de agua, humedales, presas e islas excluidas (OSM)
  if (overlayConfig.showOsmWaterBodies && network && network.waterBodiesAvailable) {
    for (const wb of network.waterBodies) {
      const isDam = wb.kind === 'dam' || wb.kind === 'reservoir';
      const isWetland = wb.kind === 'wetland';
      ctx.save();
      ctx.strokeStyle = isDam ? '#b45309' : isWetland ? '#047857' : '#0e7490';
      ctx.fillStyle = isDam
        ? 'rgba(245, 158, 11, 0.42)'
        : isWetland
          ? 'rgba(16, 185, 129, 0.30)'
          : 'rgba(6, 182, 212, 0.38)';
      ctx.lineWidth = 3;

      if (wb.polygons.length > 0) {
        for (const part of wb.polygons) {
          ctx.beginPath();
          for (const ring of [part.outer, ...part.holes]) {
            ring.forEach(([lat, lng], idx) => {
              const [px, py] = projectLatLng(lat, lng);
              if (idx === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            });
            ctx.closePath();
          }
          ctx.fill('evenodd');
          ctx.stroke();
        }
      } else if (wb.geometryKind === 'LineString' && wb.lineGeometry && wb.lineGeometry.length >= 2) {
        ctx.lineWidth = 5;
        ctx.beginPath();
        wb.lineGeometry.forEach(([lat, lng], idx) => {
          const [px, py] = projectLatLng(lat, lng);
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.stroke();
      } else {
        const [px, py] = projectLatLng(wb.center.lat, wb.center.lng);
        ctx.beginPath();
        ctx.arc(px, py, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  // 7. Capas vectoriales subidas por el usuario (Cuencas, Subcuencas, Red hídrica y Cuerpos de agua)
  const drawGeoJsonGeometry = (geom: GeoJSON.Geometry | null) => {
    if (!geom) return;
    if (geom.type === 'Point') {
      const [px, py] = projectLatLng(geom.coordinates[1], geom.coordinates[0]);
      ctx.beginPath();
      ctx.arc(px, py, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (geom.type === 'LineString') {
      ctx.beginPath();
      geom.coordinates.forEach(([lng, lat], i) => {
        const [px, py] = projectLatLng(lat, lng);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
    } else if (geom.type === 'MultiLineString') {
      for (const line of geom.coordinates) {
        ctx.beginPath();
        line.forEach(([lng, lat], i) => {
          const [px, py] = projectLatLng(lat, lng);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.stroke();
      }
    } else if (geom.type === 'Polygon') {
      ctx.beginPath();
      for (const ring of geom.coordinates) {
        ring.forEach(([lng, lat], i) => {
          const [px, py] = projectLatLng(lat, lng);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.closePath();
      }
      ctx.fill('evenodd');
      ctx.stroke();
    } else if (geom.type === 'MultiPolygon') {
      for (const poly of geom.coordinates) {
        ctx.beginPath();
        for (const ring of poly) {
          ring.forEach(([lng, lat], i) => {
            const [px, py] = projectLatLng(lat, lng);
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          });
          ctx.closePath();
        }
        ctx.fill('evenodd');
        ctx.stroke();
      }
    }
  };

  const categorizedUserStyles: Array<{
    key: UserHydroLayerCategory;
    label: string;
    stroke: string;
    fill: string;
    lineWidth: number;
    dash?: number[];
    legendKind: 'box' | 'line';
  }> = [
    {
      key: 'basins',
      label: 'Cuencas (usuario)',
      stroke: '#4338ca',
      fill: 'rgba(99, 102, 241, 0.12)',
      lineWidth: 3.4,
      dash: [12, 6],
      legendKind: 'box',
    },
    {
      key: 'subbasins',
      label: 'Subcuencas (usuario)',
      stroke: '#7c3aed',
      fill: 'rgba(139, 92, 246, 0.14)',
      lineWidth: 2.8,
      dash: [8, 5],
      legendKind: 'box',
    },
    {
      key: 'waterBodies',
      label: 'Cuerpos de agua (usuario)',
      stroke: '#0e7490',
      fill: 'rgba(6, 182, 212, 0.34)',
      lineWidth: 2.8,
      legendKind: 'box',
    },
    {
      key: 'waterways',
      label: 'Red hídrica (usuario)',
      stroke: '#1d4ed8',
      fill: 'rgba(59, 130, 246, 0.2)',
      lineWidth: 3.2,
      legendKind: 'line',
    },
  ];

  const hasCategorizedUserLayers =
    userVectorLayers && Object.values(userVectorLayers).some((l) => Boolean(l));

  if (hasCategorizedUserLayers && userVectorLayers) {
    for (const styleCfg of categorizedUserStyles) {
      const layer = userVectorLayers[styleCfg.key];
      if (!layer) continue;
      if (userVectorLayerVisibility && userVectorLayerVisibility[styleCfg.key] === false) continue;

      ctx.save();
      ctx.strokeStyle = styleCfg.stroke;
      ctx.fillStyle = styleCfg.fill;
      ctx.lineWidth = styleCfg.lineWidth;
      if (styleCfg.dash) ctx.setLineDash(styleCfg.dash);
      for (const feat of layer.geojson.features) {
        drawGeoJsonGeometry(feat.geometry);
      }
      ctx.restore();
    }
  } else if (importedLayer) {
    ctx.save();
    ctx.strokeStyle = '#7c3aed';
    ctx.fillStyle = 'rgba(139, 92, 246, 0.16)';
    ctx.lineWidth = 3.2;
    for (const feat of importedLayer.geojson.features) {
      drawGeoJsonGeometry(feat.geometry);
    }
    ctx.restore();
  }

  // 7b. Cuenca alternativa (HydroBASINS / capa de cuencas procesada)
  if (network?.hydroBasinsMatch) {
    ctx.save();
    ctx.fillStyle = 'rgba(79, 70, 229, 0.12)';
    ctx.strokeStyle = '#4f46e5';
    ctx.lineWidth = 3.5;
    ctx.setLineDash([12, 6]);
    for (const poly of network.hydroBasinsMatch.polygons) {
      ctx.beginPath();
      for (const ring of poly) {
        ring.forEach(([lng, lat], idx) => {
          const [px, py] = projectLatLng(lat, lng);
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.closePath();
      }
      ctx.fill('evenodd');
      ctx.stroke();
    }
    ctx.restore();
  }

  // 9. Límites geográficos exactos del recuadro exportado
  const invWorldLng = (wx: number) => (wx / (256 * Math.pow(2, tileZoom))) * 360 - 180;
  const invWorldLat = (wy: number) => {
    const n = Math.PI - (2 * Math.PI * wy) / (256 * Math.pow(2, tileZoom));
    return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  };

  const westLng = invWorldLng(worldLeft);
  const eastLng = invWorldLng(worldLeft + mapW);
  const northLat = invWorldLat(worldTop);
  const southLat = invWorldLat(worldTop + mapH);

  // 7c. Capa vectorial transparente de etiquetas OpenFreeMap encima de las capas hidrológicas generadas
  const effectiveLabelsConfig: GeographicLabelsConfig =
    options.labelsConfig ?? createDefaultGeographicLabelsConfig(Boolean(showLabelsOverlay));
  let labelsWarning: string | undefined;
  let labelsRendered = false;
  if (effectiveLabelsConfig.enabled) {
    const labelsRes = await renderOpenFreeMapLabelsCanvas({
      bounds: {
        north: northLat,
        south: southLat,
        east: eastLng,
        west: westLng,
      },
      targetWidth: mapW,
      targetHeight: mapH,
      config: effectiveLabelsConfig,
    });
    if (labelsRes.canvas) {
      ctx.save();
      ctx.drawImage(labelsRes.canvas, mapX, mapY, mapW, mapH);
      ctx.restore();
      labelsRendered = true;
    } else if (labelsRes.warning) {
      labelsWarning = labelsRes.warning;
    }
  }

  // 7b. Contorno del Área de estudio (AOI) activo
  if (aoi && aoi.polygons.length > 0) {
    drawAoiBoundaryOnCanvas(
      ctx,
      aoi,
      aoiStyle,
      (lat, lng) => {
        const [x, y] = projectLatLng(lat, lng);
        return { x, y };
      },
      4.5
    );
  }

  // 8. Marcador del punto de análisis
  const [siteX, siteY] = projectLatLng(coordinates.lat, coordinates.lng);
  ctx.save();
  ctx.beginPath();
  ctx.arc(siteX, siteY, 13, 0, Math.PI * 2);
  ctx.fillStyle = '#059669';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.restore();

  ctx.strokeStyle = 'rgba(15, 23, 42, 0.16)';
  ctx.lineWidth = 1;
  const gridCols = 4;
  const gridRows = 4;
  for (let i = 1; i < gridCols; i += 1) {
    const gx = mapX + (mapW * i) / gridCols;
    ctx.beginPath();
    ctx.moveTo(gx, mapY);
    ctx.lineTo(gx, mapY + mapH);
    ctx.stroke();
  }
  for (let j = 1; j < gridRows; j += 1) {
    const gy = mapY + (mapH * j) / gridRows;
    ctx.beginPath();
    ctx.moveTo(mapX, gy);
    ctx.lineTo(mapX + mapW, gy);
    ctx.stroke();
  }

  // Norte y Escala dentro del mapa
  drawCompassRose(ctx, mapX + mapW - 76, mapY + 94, 34);
  const metersPerPixel =
    (156543.03392 * Math.cos((centerLat * Math.PI) / 180)) / Math.pow(2, tileZoom);
  drawScaleBar(ctx, mapX + 34, mapY + mapH - 36, metersPerPixel);

  const wwLabel = network?.waterwaysSource?.sourceLabel ?? null;
  const wbLabel = network?.waterBodiesSource?.sourceLabel ?? null;

  const legendItems: Array<{ color: string; stroke: string; kind: 'box' | 'line' | 'circle'; label: string }> = [
    { color: 'rgba(14,165,233,0.2)', stroke: '#0369a1', kind: 'box', label: 'Cuenca CONAGUA (Con disponibilidad)' },
    { color: 'rgba(244,63,94,0.2)', stroke: '#be123c', kind: 'box', label: 'Cuenca CONAGUA (Sin disponibilidad)' },
  ];

  if (network) {
    legendItems.push(
      { color: '#1d4ed8', stroke: '#1d4ed8', kind: 'line', label: `Red hidrográfica (${(wwLabel ?? 'Sin datos').slice(0, 26)})` },
      { color: 'rgba(6,182,212,0.45)', stroke: '#0e7490', kind: 'box', label: `Cuerpos de agua (${(wbLabel ?? 'Sin datos').slice(0, 26)})` }
    );
  } else if (hasCategorizedUserLayers && userVectorLayers) {
    for (const styleCfg of categorizedUserStyles) {
      const layer = userVectorLayers[styleCfg.key];
      if (!layer) continue;
      if (userVectorLayerVisibility && userVectorLayerVisibility[styleCfg.key] === false) continue;
      legendItems.push({
        color: styleCfg.fill,
        stroke: styleCfg.stroke,
        kind: styleCfg.legendKind,
        label: `${styleCfg.label}: ${layer.fileName}`.slice(0, 42),
      });
    }
  }

  if (aoi && (!aoiStyle || aoiStyle.visible)) {
    legendItems.push({
      color: 'rgba(5, 150, 105, 0.2)',
      stroke: aoiStyle?.strokeColor || '#059669',
      kind: 'box',
      label: `Área de estudio (AOI): ${aoi.name}`.slice(0, 44),
    });
  }

  legendItems.push(
    { color: 'rgba(245,158,11,0.18)', stroke: '#d97706', kind: 'box', label: 'Celda efectiva GloFAS v4 (~5 km)' },
    { color: '#059669', stroke: '#ffffff', kind: 'circle', label: 'Sitio de estudio (WGS84)' }
  );

  // Leyenda cartográfica hidrológica (altura dinámica según capas activas)
  const legW = 470;
  const legH = 52 + legendItems.length * 27;
  const legX = mapX + mapW - legW - 24;
  const legY = mapY + mapH - legH - 24;
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 2;
  ctx.fillRect(legX, legY, legW, legH);
  ctx.strokeRect(legX, legY, legW, legH);

  ctx.fillStyle = '#0c4a6e';
  ctx.font = 'bold 19px sans-serif';
  ctx.fillText('SIMBOLOGÍA HIDROLÓGICA', legX + 18, legY + 30);

  ctx.font = '15.5px sans-serif';
  legendItems.forEach((it, idx) => {
    const iy = legY + 60 + idx * 27;
    if (it.kind === 'box') {
      ctx.fillStyle = it.color;
      ctx.strokeStyle = it.stroke;
      ctx.lineWidth = 2;
      ctx.fillRect(legX + 18, iy - 12, 26, 15);
      ctx.strokeRect(legX + 18, iy - 12, 26, 15);
    } else if (it.kind === 'line') {
      ctx.strokeStyle = it.stroke;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(legX + 18, iy - 4);
      ctx.lineTo(legX + 44, iy - 4);
      ctx.stroke();
    } else {
      ctx.fillStyle = it.color;
      ctx.beginPath();
      ctx.arc(legX + 31, iy - 4, 7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#1e293b';
    ctx.fillText(it.label, legX + 56, iy);
  });
  ctx.restore();

  ctx.restore(); // fin clip del mapa

  // Marco exterior del mapa + etiquetas de coordenadas en bordes
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 3;
  ctx.strokeRect(mapX, mapY, mapW, mapH);

  ctx.fillStyle = '#334155';
  ctx.font = '15px monospace';
  ctx.textAlign = 'center';
  for (let i = 0; i <= gridCols; i += 1) {
    const gx = mapX + (mapW * i) / gridCols;
    const lngVal = westLng + ((eastLng - westLng) * i) / gridCols;
    ctx.fillText(`${lngVal.toFixed(3)}°`, gx, mapY + mapH + 22);
  }
  ctx.textAlign = 'right';
  for (let j = 0; j <= gridRows; j += 1) {
    const gy = mapY + (mapH * j) / gridRows;
    const latVal = northLat - ((northLat - southLat) * j) / gridRows;
    ctx.fillText(`${latVal.toFixed(3)}°`, mapX - 10, gy + 5);
  }

  // Encabezado cartográfico
  ctx.fillStyle = '#0c4a6e';
  ctx.font = 'bold 28px sans-serif';
  ctx.textAlign = 'left';
  const basinHeader = basinMatch
    ? `${basinMatch.region.code} ${basinMatch.region.name} — Cuenca [${basinMatch.basin.id}] ${basinMatch.basin.nom} (DOF ${basinMatch.selectedYear})`
    : localityName;
  ctx.fillText(`GeoATLAS — MAPA HIDROLÓGICO: ${basinHeader}`.slice(0, 118), mapX, 46);

  const loadedUserCount = userVectorLayers
    ? Object.values(userVectorLayers).filter(Boolean).length
    : 0;
  ctx.fillStyle = '#475569';
  ctx.font = '17px sans-serif';
  const subtitleLine = network
    ? `Sitio: ${localityName} (${coordinates.lat.toFixed(5)}°, ${coordinates.lng.toFixed(5)}° WGS84)  |  Radio: ${network.radiusKm} km  |  Estado: ${network.queryStatus}`
    : `Sitio: ${localityName} (${coordinates.lat.toFixed(5)}°, ${coordinates.lng.toFixed(5)}° WGS84)  |  Capas vectoriales del usuario: ${loadedUserCount}`;
  ctx.fillText(subtitleLine.slice(0, 145), mapX, 76);

  // Pie de fuentes y metadatos
  ctx.fillStyle = '#475569';
  ctx.font = '14.5px sans-serif';
  const labelsAttrPart = labelsRendered ? ` • ${OPENFREEMAP_LABELS_OVERLAY.attributionText}` : '';
  const footerSources = network
    ? `Fuentes: CONAGUA DOF 2020/2023 • Red: ${wwLabel ?? 'Sin datos'} • Cuerpos: ${wbLabel ?? 'Sin datos'} • Fecha: ${network.queriedAt} • GloFAS v4 • ${effectiveDef.attributionText}${labelsAttrPart}`
    : `Fuentes: CONAGUA DOF 2020/2023 • Capas vectoriales del usuario (${loadedUserCount}) • Copernicus EMS GloFAS v4 • Fecha: ${new Date().toLocaleDateString('es-MX')} • ${effectiveDef.attributionText}${labelsAttrPart}`;
  ctx.fillText(footerSources.slice(0, 175), mapX, height - 52);
  if (wmsCorsNotice) {
    ctx.fillStyle = '#b45309';
    ctx.font = '14px sans-serif';
    ctx.fillText(wmsCorsNotice.slice(0, 105), mapX, height - 24);
  }
  ctx.fillStyle = '#475569';
  ctx.font = '14px sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(
    'Generado mediante GeoATLAS (R. Gámez-Pastrana, Universidad Veracruzana)',
    mapX + mapW,
    height - 24
  );
  ctx.textAlign = 'left';

  const dataUrl = canvas.toDataURL('image/png');
  return {
    canvas,
    dataUrl,
    aspectRatio: width / height,
    basemapLabel: effectiveDef.label,
    attribution: `${effectiveDef.attributionText}${labelsAttrPart}`,
    wmsCorsNotice,
    labelsWarning,
  };
}

/**
 * Descarga el mapa cartográfico hidrológico dedicado en PNG real a 300 DPI (bloque pHYs inyectado).
 */
export async function exportHydrologyMapPng300Dpi(
  options: RenderHydrologyMapOptions
): Promise<{ wmsCorsNotice: string | null; labelsWarning?: string }> {
  const rendered = await renderHydrologyMapCanvas({
    ...options,
    width: 2400,
    height: 1600,
  });

  const rawBlob = await new Promise<Blob>((resolve, reject) => {
    rendered.canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('No fue posible codificar la imagen PNG hidrológica.'));
    }, 'image/png');
  });

  const buffer = await rawBlob.arrayBuffer();
  const dpiBytes = injectPngDpi(new Uint8Array(buffer), 300);
  const finalBlob = new Blob([dpiBytes], { type: 'image/png' });

  const safeName = (options.localityName || 'sitio').toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const url = URL.createObjectURL(finalBlob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `mapa_hidrologico_300dpi_${safeName || 'sitio'}.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);

  return { wmsCorsNotice: rendered.wmsCorsNotice, labelsWarning: rendered.labelsWarning };
}
