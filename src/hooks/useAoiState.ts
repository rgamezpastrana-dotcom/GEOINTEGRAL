import { useCallback, useState } from 'react';
import type { Coordinates } from '../types';
import type { GeoBounds, PolygonWithHoles } from '../types/terrain';
import {
  DEFAULT_AOI_STYLE,
  type AoiDelimiterTab,
  type AoiDrawDraftState,
  type AoiDrawMode,
  type AoiImportParseResult,
  type AoiMethodType,
  type AoiStyleConfig,
  type AoiTerritorialSearchItem,
  type StudyAreaAoi,
} from '../types/aoi';
import {
  buildGeodesicCircleRing,
  buildRectangleRing,
  buildStudyAreaAoi,
  serializeAoiToCsv,
  serializeAoiToGeoJson,
  serializeAoiToKml,
  slugifyAoiFilename,
  triggerTextDownload,
  vincentyDistanceMetersWgs84,
} from '../utils/aoi/aoiGeodesy';
import { parseAoiVectorFile } from '../utils/aoi/aoiImporters';
import { resolveTerritorialItemPolygons } from '../utils/aoi/aoiTerritorialCatalog';

export interface AoiFitBoundsRequest {
  bounds: GeoBounds;
  nonce: number;
}

const INITIAL_DRAW_DRAFT: AoiDrawDraftState = {
  mode: 'none',
  vertices: [],
  circleRadiusKm: null,
  rectangleCorner: null,
  editablePolygons: null,
};

export function useAoiState() {
  const [aoi, setAoi] = useState<StudyAreaAoi | null>(null);
  const [activeTab, setActiveTab] = useState<AoiDelimiterTab>('site');
  const [style, setStyle] = useState<AoiStyleConfig>(DEFAULT_AOI_STYLE);
  const [drawDraft, setDrawDraft] = useState<AoiDrawDraftState>(INITIAL_DRAW_DRAFT);
  const [isPickingSiteOnMap, setIsPickingSiteOnMap] = useState(false);
  const [siteDraftCenter, setSiteDraftCenter] = useState<Coordinates | null>(null);
  const [siteDraftLabel, setSiteDraftLabel] = useState<string>('');
  const [importResult, setImportResult] = useState<AoiImportParseResult | null>(null);
  const [selectedImportIds, setSelectedImportIds] = useState<string[]>([]);
  const [isWorking, setIsWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fitBoundsRequest, setFitBoundsRequest] = useState<AoiFitBoundsRequest | null>(null);

  const requestZoomToBounds = useCallback((bounds: GeoBounds) => {
    setFitBoundsRequest({ bounds, nonce: Date.now() + Math.random() });
  }, []);

  const commitAoi = useCallback(
    (nextAoi: StudyAreaAoi, autoZoom = true) => {
      setAoi(nextAoi);
      setError(null);
      setDrawDraft(INITIAL_DRAW_DRAFT);
      setIsPickingSiteOnMap(false);
      setStyle((prev) => (prev.visible ? prev : { ...prev, visible: true }));
      if (autoZoom) {
        requestZoomToBounds(nextAoi.bounds);
      }
    },
    [requestZoomToBounds]
  );

  // --------------------------------------------------------------------------
  // A. Sitio + Buffer circular geodésico
  // --------------------------------------------------------------------------
  const applySiteBuffer = useCallback(
    (center: Coordinates, radiusKm: number, siteLabel?: string) => {
      try {
        if (!Number.isFinite(center.lat) || !Number.isFinite(center.lng)) {
          throw new Error('Las coordenadas del sitio no son válidas.');
        }
        if (center.lat < -89 || center.lat > 89 || center.lng < -180 || center.lng > 180) {
          throw new Error('Las coordenadas WGS84 deben estar dentro de latitud [-89, 89] y longitud [-180, 180].');
        }
        if (!Number.isFinite(radiusKm) || radiusKm < 0.1 || radiusKm > 500) {
          throw new Error('El radio del buffer debe estar entre 0.1 km y 500 km.');
        }

        const ring = buildGeodesicCircleRing(center, radiusKm, 96);
        const cleanLabel = siteLabel?.trim();
        const name = cleanLabel
          ? `${cleanLabel} (buffer ${radiusKm} km)`
          : `Sitio ${center.lat.toFixed(4)}°, ${center.lng.toFixed(4)}° (buffer ${radiusKm} km)`;

        const nextAoi = buildStudyAreaAoi({
          name,
          method: 'site_buffer',
          sourceName: 'Delimitación geodésica generada en GeoATLAS (elipsoide WGS84)',
          sourceVersionOrDate: 'Cálculo directo de Vincenty sobre WGS84 (EPSG:4326)',
          polygons: [{ outer: ring, holes: [] }],
          circleCenter: center,
          circleRadiusKm: radiusKm,
          attributes: {
            radio_buffer_km: radiusKm,
            sitio_referencia: cleanLabel || `${center.lat.toFixed(5)}, ${center.lng.toFixed(5)}`,
          },
        });
        setSiteDraftCenter(center);
        if (cleanLabel) setSiteDraftLabel(cleanLabel);
        commitAoi(nextAoi, true);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'No se pudo generar el buffer circular.');
      }
    },
    [commitAoi]
  );

  // --------------------------------------------------------------------------
  // B. Dibujo interactivo sobre el mapa y edición de vértices
  // --------------------------------------------------------------------------
  const startDrawMode = useCallback((mode: AoiDrawMode) => {
    setError(null);
    setIsPickingSiteOnMap(false);
    if (mode === 'edit_vertices') {
      setAoi((current) => {
        if (!current) {
          setError('Primero delimite un área de estudio para poder editar sus vértices.');
          return current;
        }
        // Limitar edición interactiva a polígonos manejables en mapa
        if (current.vertexCount > 600) {
          setError(
            `El área actual tiene ${current.vertexCount.toLocaleString('es-MX')} vértices (geometría de alta resolución). La edición manual de vértices está habilitada para polígonos de hasta 600 vértices.`
          );
          return current;
        }
        const cloned: PolygonWithHoles[] = current.polygons.map((p) => ({
          outer: p.outer.map(([lng, lat]) => [lng, lat] as [number, number]),
          holes: p.holes.map((h) => h.map(([lng, lat]) => [lng, lat] as [number, number])),
        }));
        setDrawDraft({
          mode: 'edit_vertices',
          vertices: [],
          circleRadiusKm: null,
          rectangleCorner: null,
          editablePolygons: cloned,
        });
        return current;
      });
      return;
    }

    setDrawDraft({
      mode,
      vertices: [],
      circleRadiusKm: null,
      rectangleCorner: null,
      editablePolygons: null,
    });
  }, []);

  const cancelDraw = useCallback(() => {
    setDrawDraft(INITIAL_DRAW_DRAFT);
    setIsPickingSiteOnMap(false);
    setError(null);
  }, []);

  const undoDrawVertex = useCallback(() => {
    setDrawDraft((prev) => {
      if (prev.mode === 'polygon' && prev.vertices.length > 0) {
        return { ...prev, vertices: prev.vertices.slice(0, -1) };
      }
      if ((prev.mode === 'circle' || prev.mode === 'rectangle') && prev.vertices.length > 0) {
        return { ...prev, vertices: [], circleRadiusKm: null, rectangleCorner: null };
      }
      return prev;
    });
  }, []);

  const handleMapClickForAoi = useCallback(
    (coord: Coordinates): boolean => {
      if (isPickingSiteOnMap) {
        setSiteDraftCenter(coord);
        setSiteDraftLabel(`Punto (${coord.lat.toFixed(4)}°, ${coord.lng.toFixed(4)}°)`);
        setIsPickingSiteOnMap(false);
        return true;
      }

      if (drawDraft.mode === 'none' || drawDraft.mode === 'edit_vertices') {
        return false;
      }

      if (drawDraft.mode === 'circle') {
        if (drawDraft.vertices.length === 0) {
          setDrawDraft((prev) => ({ ...prev, vertices: [coord], circleRadiusKm: null }));
        } else {
          const center = drawDraft.vertices[0];
          const distKm =
            vincentyDistanceMetersWgs84(center.lat, center.lng, coord.lat, coord.lng) / 1000;
          if (distKm < 0.05) {
            setError('Seleccione un segundo punto más alejado del centro (mínimo 50 m).');
            return true;
          }
          const radiusKm = Number(distKm.toFixed(3));
          const ring = buildGeodesicCircleRing(center, radiusKm, 96);
          const nextAoi = buildStudyAreaAoi({
            name: `Círculo dibujado (${radiusKm.toFixed(2)} km)`,
            method: 'draw_circle',
            sourceName: 'Dibujo interactivo en mapa (GeoATLAS)',
            sourceVersionOrDate: 'Círculo geodésico sobre elipsoide WGS84',
            polygons: [{ outer: ring, holes: [] }],
            circleCenter: center,
            circleRadiusKm: radiusKm,
          });
          commitAoi(nextAoi, true);
        }
        return true;
      }

      if (drawDraft.mode === 'rectangle') {
        if (drawDraft.vertices.length === 0) {
          setDrawDraft((prev) => ({ ...prev, vertices: [coord], rectangleCorner: null }));
        } else {
          const cornerA = drawDraft.vertices[0];
          if (
            Math.abs(cornerA.lat - coord.lat) < 0.0002 ||
            Math.abs(cornerA.lng - coord.lng) < 0.0002
          ) {
            setError('El rectángulo debe tener una extensión mínima apreciable.');
            return true;
          }
          const ring = buildRectangleRing(cornerA, coord);
          const nextAoi = buildStudyAreaAoi({
            name: 'Rectángulo delimitado en mapa',
            method: 'draw_rectangle',
            sourceName: 'Dibujo interactivo en mapa (GeoATLAS)',
            sourceVersionOrDate: 'Coordenadas WGS84 (EPSG:4326)',
            polygons: [{ outer: ring, holes: [] }],
          });
          commitAoi(nextAoi, true);
        }
        return true;
      }

      if (drawDraft.mode === 'polygon') {
        setDrawDraft((prev) => ({
          ...prev,
          vertices: [...prev.vertices, coord],
        }));
        return true;
      }

      return false;
    },
    [commitAoi, drawDraft.mode, drawDraft.vertices, isPickingSiteOnMap]
  );

  const finishDraw = useCallback(() => {
    if (drawDraft.mode === 'polygon') {
      if (drawDraft.vertices.length < 3) {
        setError('Un polígono requiere al menos 3 vértices sobre el mapa.');
        return;
      }
      const ring: Array<[number, number]> = drawDraft.vertices.map((v) => [v.lng, v.lat]);
      ring.push([drawDraft.vertices[0].lng, drawDraft.vertices[0].lat]);
      try {
        const nextAoi = buildStudyAreaAoi({
          name: `Polígono delimitado (${drawDraft.vertices.length} vértices)`,
          method: 'draw_polygon',
          sourceName: 'Dibujo interactivo en mapa (GeoATLAS)',
          sourceVersionOrDate: 'Coordenadas WGS84 (EPSG:4326)',
          polygons: [{ outer: ring, holes: [] }],
        });
        commitAoi(nextAoi, true);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'No se pudo cerrar el polígono.');
      }
      return;
    }

    if (drawDraft.mode === 'edit_vertices' && drawDraft.editablePolygons && aoi) {
      try {
        const nextAoi = buildStudyAreaAoi({
          id: aoi.id,
          name: aoi.name,
          method: aoi.method === 'site_buffer' || aoi.method === 'draw_circle' ? 'draw_polygon' : aoi.method,
          sourceName: aoi.sourceName,
          sourceVersionOrDate: `${aoi.sourceVersionOrDate ?? 'WGS84'} · vértices editados manualmente`,
          sourceUrl: aoi.sourceUrl,
          sourceNotes: aoi.sourceNotes,
          originalCrsLabel: aoi.originalCrsLabel,
          polygons: drawDraft.editablePolygons,
          attributes: aoi.attributes,
        });
        commitAoi(nextAoi, false);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'No se pudieron guardar los vértices editados.');
      }
    }
  }, [aoi, commitAoi, drawDraft]);

  const moveEditVertex = useCallback(
    (polyIdx: number, ringIdx: number, vertexIdx: number, coord: Coordinates) => {
      setDrawDraft((prev) => {
        if (prev.mode !== 'edit_vertices' || !prev.editablePolygons) return prev;
        const nextPolys = prev.editablePolygons.map((p, pIdx) => {
          if (pIdx !== polyIdx) return p;
          const updateRing = (ring: Array<[number, number]>) => {
            const openCount =
              ring.length > 1 &&
              ring[0][0] === ring[ring.length - 1][0] &&
              ring[0][1] === ring[ring.length - 1][1]
                ? ring.length - 1
                : ring.length;
            const copy = ring.slice(0, openCount).map(([lng, lat]) => [lng, lat] as [number, number]);
            if (vertexIdx < 0 || vertexIdx >= copy.length) return ring;
            copy[vertexIdx] = [coord.lng, coord.lat];
            copy.push([copy[0][0], copy[0][1]]);
            return copy;
          };

          if (ringIdx === 0) {
            return { ...p, outer: updateRing(p.outer) };
          }
          return {
            ...p,
            holes: p.holes.map((h, hIdx) => (hIdx === ringIdx - 1 ? updateRing(h) : h)),
          };
        });
        return { ...prev, editablePolygons: nextPolys };
      });
    },
    []
  );

  const deleteEditVertex = useCallback((polyIdx: number, ringIdx: number, vertexIdx: number) => {
    setDrawDraft((prev) => {
      if (prev.mode !== 'edit_vertices' || !prev.editablePolygons) return prev;
      let rejected = false;
      const nextPolys = prev.editablePolygons.map((p, pIdx) => {
        if (pIdx !== polyIdx) return p;
        const removeFromRing = (ring: Array<[number, number]>) => {
          const openCount =
            ring.length > 1 &&
            ring[0][0] === ring[ring.length - 1][0] &&
            ring[0][1] === ring[ring.length - 1][1]
              ? ring.length - 1
              : ring.length;
          if (openCount <= 3) {
            rejected = true;
            return ring;
          }
          const copy = ring.slice(0, openCount).map(([lng, lat]) => [lng, lat] as [number, number]);
          copy.splice(vertexIdx, 1);
          copy.push([copy[0][0], copy[0][1]]);
          return copy;
        };

        if (ringIdx === 0) {
          return { ...p, outer: removeFromRing(p.outer) };
        }
        return {
          ...p,
          holes: p.holes.map((h, hIdx) => (hIdx === ringIdx - 1 ? removeFromRing(h) : h)),
        };
      });

      if (rejected) {
        setError('Un anillo poligonal debe conservar al menos 3 vértices.');
        return prev;
      }
      setError(null);
      return { ...prev, editablePolygons: nextPolys };
    });
  }, []);

  // --------------------------------------------------------------------------
  // C. Importación de archivos vectoriales (GeoJSON, KML, KMZ, Shapefile ZIP)
  // --------------------------------------------------------------------------
  const importVectorFile = useCallback(
    async (file: File) => {
      setIsWorking(true);
      setError(null);
      try {
        const parsed = await parseAoiVectorFile(file);
        setImportResult(parsed);
        const allIds = parsed.features.map((f) => f.id);
        setSelectedImportIds(allIds);

        // Si el archivo contiene una única entidad, aplicarla automáticamente como AOI
        if (parsed.features.length === 1) {
          const only = parsed.features[0];
          const methodMap: Record<AoiImportParseResult['format'], AoiMethodType> = {
            geojson: 'import_geojson',
            kml: 'import_kml',
            kmz: 'import_kmz',
            shapefile: 'import_shapefile',
          };
          const nextAoi = buildStudyAreaAoi({
            name: only.name || parsed.fileName.replace(/\.[^.]+$/, ''),
            method: methodMap[parsed.format],
            sourceName: `Archivo importado: ${parsed.fileName}`,
            sourceVersionOrDate: `${parsed.formatLabel} · ${parsed.originalCrsLabel}`,
            originalCrsLabel: parsed.originalCrsLabel,
            polygons: only.polygons,
            attributes: only.properties,
          });
          commitAoi(nextAoi, true);
        }
      } catch (err) {
        setImportResult(null);
        setSelectedImportIds([]);
        setError(err instanceof Error ? err.message : 'Error al importar el archivo geográfico.');
      } finally {
        setIsWorking(false);
      }
    },
    [commitAoi]
  );

  const applyImportedSelection = useCallback(
    (featureIds: string[]) => {
      if (!importResult) return;
      const chosen = importResult.features.filter((f) => featureIds.includes(f.id));
      if (chosen.length === 0) {
        setError('Seleccione al menos una entidad poligonal para definir el área de estudio.');
        return;
      }
      const combinedPolygons: PolygonWithHoles[] = [];
      for (const feat of chosen) {
        combinedPolygons.push(...feat.polygons);
      }

      const methodMap: Record<AoiImportParseResult['format'], AoiMethodType> = {
        geojson: 'import_geojson',
        kml: 'import_kml',
        kmz: 'import_kmz',
        shapefile: 'import_shapefile',
      };

      const name =
        chosen.length === 1
          ? chosen[0].name
          : `${importResult.fileName.replace(/\.[^.]+$/, '')} (${chosen.length} entidades)`;

      try {
        const nextAoi = buildStudyAreaAoi({
          name,
          method: methodMap[importResult.format],
          sourceName: `Archivo importado: ${importResult.fileName}`,
          sourceVersionOrDate: `${importResult.formatLabel} · ${importResult.originalCrsLabel}`,
          originalCrsLabel: importResult.originalCrsLabel,
          polygons: combinedPolygons,
          attributes:
            chosen.length === 1
              ? chosen[0].properties
              : {
                  entidades_seleccionadas: chosen.length,
                  archivo_origen: importResult.fileName,
                },
        });
        commitAoi(nextAoi, true);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'No se pudo aplicar la selección importada.');
      }
    },
    [commitAoi, importResult]
  );

  // --------------------------------------------------------------------------
  // D. Unidades territoriales oficiales (INEGI, CONANP, CONAGUA, respaldo OSM)
  // --------------------------------------------------------------------------
  const applyTerritorialItem = useCallback(
    async (item: AoiTerritorialSearchItem) => {
      setIsWorking(true);
      setError(null);
      try {
        const resolved = await resolveTerritorialItemPolygons(item);
        const methodByCategory: Record<AoiTerritorialSearchItem['category'], AoiMethodType> = {
          municipio: 'territorial_municipio',
          anp: 'territorial_anp',
          cuenca: 'territorial_cuenca',
          subcuenca: 'territorial_subcuenca',
        };

        const fullName =
          item.category === 'municipio' && item.stateName
            ? `${item.name}, ${item.stateName}`
            : item.name;

        const nextAoi = buildStudyAreaAoi({
          name: fullName,
          method: methodByCategory[item.category],
          sourceName: item.sourceName,
          sourceVersionOrDate: resolved.sourceVersionOrDate,
          sourceUrl: item.sourceUrl ?? null,
          sourceNotes: item.isOfficialSource
            ? null
            : 'Geometría obtenida de OpenStreetMap como alternativa geográfica con atribución explícita (no sustituye límites oficiales).',
          originalCrsLabel: resolved.originalCrsLabel,
          polygons: resolved.polygons,
          attributes: item.attributes,
        });
        commitAoi(nextAoi, true);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'No se pudo descargar la geometría de la unidad territorial.'
        );
      } finally {
        setIsWorking(false);
      }
    },
    [commitAoi]
  );

  // --------------------------------------------------------------------------
  // Gestión visual y exportaciones del AOI
  // --------------------------------------------------------------------------
  const updateStyle = useCallback((patch: Partial<AoiStyleConfig>) => {
    setStyle((prev) => ({ ...prev, ...patch }));
  }, []);

  const zoomToAoi = useCallback(() => {
    if (aoi) {
      requestZoomToBounds(aoi.bounds);
    }
  }, [aoi, requestZoomToBounds]);

  const clearAoi = useCallback(() => {
    setAoi(null);
    setDrawDraft(INITIAL_DRAW_DRAFT);
    setIsPickingSiteOnMap(false);
    setError(null);
  }, []);

  const downloadGeoJson = useCallback(() => {
    if (!aoi) return;
    const content = serializeAoiToGeoJson(aoi);
    triggerTextDownload(content, `geoatlas_aoi_${slugifyAoiFilename(aoi.name)}.geojson`, 'application/geo+json;charset=utf-8');
  }, [aoi]);

  const downloadKml = useCallback(() => {
    if (!aoi) return;
    const content = serializeAoiToKml(aoi);
    triggerTextDownload(content, `geoatlas_aoi_${slugifyAoiFilename(aoi.name)}.kml`, 'application/vnd.google-earth.kml+xml;charset=utf-8');
  }, [aoi]);

  const downloadCsv = useCallback(() => {
    if (!aoi) return;
    const content = serializeAoiToCsv(aoi);
    triggerTextDownload(content, `geoatlas_aoi_ficha_${slugifyAoiFilename(aoi.name)}.csv`, 'text/csv;charset=utf-8');
  }, [aoi]);

  return {
    aoi,
    activeTab,
    setActiveTab,
    style,
    updateStyle,
    drawDraft,
    isPickingSiteOnMap,
    setIsPickingSiteOnMap,
    siteDraftCenter,
    setSiteDraftCenter,
    siteDraftLabel,
    setSiteDraftLabel,
    importResult,
    selectedImportIds,
    setSelectedImportIds,
    isWorking,
    error,
    setError,
    fitBoundsRequest,
    applySiteBuffer,
    startDrawMode,
    cancelDraw,
    undoDrawVertex,
    handleMapClickForAoi,
    finishDraw,
    moveEditVertex,
    deleteEditVertex,
    importVectorFile,
    applyImportedSelection,
    applyTerritorialItem,
    zoomToAoi,
    clearAoi,
    downloadGeoJson,
    downloadKml,
    downloadCsv,
  };
}

export type UseAoiStateReturn = ReturnType<typeof useAoiState>;
