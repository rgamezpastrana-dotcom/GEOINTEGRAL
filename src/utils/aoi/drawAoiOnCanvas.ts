import type { AoiStyleConfig, StudyAreaAoi } from '../../types/aoi';

/**
 * Dibuja el contorno y relleno semitransparente del Área de estudio (AOI) activo
 * sobre un lienzo cartográfico 2D (soportando MultiPolygons y huecos interiores mediante 'evenodd').
 */
export function drawAoiBoundaryOnCanvas(
  ctx: CanvasRenderingContext2D,
  aoi: StudyAreaAoi | null | undefined,
  aoiStyle: AoiStyleConfig | undefined,
  project: (lat: number, lng: number) => { x: number; y: number },
  lineWidthPx = 4
): void {
  if (!aoi || aoi.polygons.length === 0) return;
  if (aoiStyle && !aoiStyle.visible) return;

  const strokeColor = aoiStyle?.strokeColor || '#059669';
  const fillOpacity = Math.max(0.05, Math.min(0.65, aoiStyle?.fillOpacity ?? 0.2));

  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  for (const poly of aoi.polygons) {
    if (poly.outer.length < 3) continue;

    ctx.beginPath();
    const traceRing = (ring: Array<[number, number]>) => {
      for (let i = 0; i < ring.length; i++) {
        const pt = project(ring[i][1], ring[i][0]);
        if (i === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      }
      ctx.closePath();
    };

    traceRing(poly.outer);
    for (const hole of poly.holes) {
      if (hole.length >= 3) traceRing(hole);
    }

    // Relleno semitransparente respetando huecos interiores
    ctx.save();
    ctx.globalAlpha = fillOpacity;
    ctx.fillStyle = strokeColor;
    ctx.fill('evenodd');
    ctx.restore();

    // Halo blanco sutil para máxima legibilidad sobre satélite o relieve
    ctx.save();
    ctx.globalAlpha = 0.85;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = lineWidthPx + 2.5;
    ctx.stroke();
    ctx.restore();

    // Contorno continuo principal
    ctx.globalAlpha = 0.96;
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = lineWidthPx;
    ctx.stroke();
  }

  ctx.restore();
}
