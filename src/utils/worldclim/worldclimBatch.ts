import type {
  WorldClimBatchInputRow,
  WorldClimBatchOutputRow,
  WorldClimBatchResult,
  WorldClimBioCode,
  WorldClimSourceMode,
} from '../../types/worldclim';
import { WORLDCLIM_BIO_CODES } from '../../data/worldclimVariables';
import {
  findTileForCoordinate,
  isCoordinateInsideBounds,
  loadWorldClimTile,
  loadWorldClimTileIndex,
  queryWorldClimPoint,
  readTileAllBands,
  type CustomWorldClimGeoTiffSource,
} from './worldclimService';

export interface ParsedCsvPreview {
  delimiter: string;
  headers: string[];
  rawRows: Record<string, string>[];
  detectedLatColumn: string | null;
  detectedLngColumn: string | null;
  detectedIdColumn: string | null;
}

function detectDelimiter(headerLine: string): string {
  const candidates = [',', ';', '\t'];
  let best = ',';
  let bestCount = -1;
  for (const sep of candidates) {
    const count = headerLine.split(sep).length - 1;
    if (count > bestCount) {
      bestCount = count;
      best = sep;
    }
  }
  return best;
}

/**
 * Parser CSV conforme RFC 4180 (soporta comillas, comas internas y saltos CRLF/LF).
 */
export function parseCsvTable(text: string): { delimiter: string; headers: string[]; rows: Record<string, string>[] } {
  const clean = text.replace(/^\uFEFF/, '').trim();
  if (!clean) {
    throw new Error('El archivo CSV está vacío.');
  }

  const firstNewline = clean.search(/\r?\n/);
  const firstLine = firstNewline === -1 ? clean : clean.slice(0, firstNewline);
  const delimiter = detectDelimiter(firstLine);

  const matrix: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) matrix.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) matrix.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  row.push(field.trim());
  if (row.some((cell) => cell !== '')) matrix.push(row);

  if (matrix.length < 2) {
    throw new Error('El CSV debe incluir una fila de encabezados y al menos una fila de coordenadas.');
  }

  const headers = matrix[0].map((h, i) => h || `col_${i + 1}`);
  const rows: Record<string, string>[] = [];
  for (let r = 1; r < matrix.length; r++) {
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = matrix[r][c] ?? '';
    }
    rows.push(obj);
  }

  return { delimiter, headers, rows };
}

export function previewBatchCsv(text: string): ParsedCsvPreview {
  const { delimiter, headers, rows } = parseCsvTable(text);
  const findCol = (patterns: RegExp[]): string | null => {
    for (const pat of patterns) {
      const found = headers.find((h) => pat.test(h.trim().toLowerCase()));
      if (found) return found;
    }
    return null;
  };

  const detectedLatColumn = findCol([
    /^lat(itud|itude)?$/,
    /^y(_wgs84|_dd)?$/,
    /^decimallatitude$/,
    /lat/,
  ]);
  const detectedLngColumn = findCol([
    /^(lon|lng|long|longitud|longitude)$/,
    /^x(_wgs84|_dd)?$/,
    /^decimallongitude$/,
    /(lon|lng)/,
  ]);
  const detectedIdColumn = findCol([
    /^(id|cve|clave|codigo|code|species|especie|localidad|locality|site|sitio|nombre|name)$/,
  ]);

  return {
    delimiter,
    headers,
    rawRows: rows,
    detectedLatColumn,
    detectedLngColumn,
    detectedIdColumn,
  };
}

export function buildBatchRowsFromCsv(params: {
  preview: ParsedCsvPreview;
  latColumn: string;
  lngColumn: string;
  idColumn?: string | null;
}): { rows: WorldClimBatchInputRow[]; originalColumns: string[] } {
  const { preview, latColumn, lngColumn, idColumn } = params;
  const rows: WorldClimBatchInputRow[] = [];

  preview.rawRows.forEach((raw, idx) => {
    const latNum = Number(String(raw[latColumn] ?? '').replace(',', '.'));
    const lngNum = Number(String(raw[lngColumn] ?? '').replace(',', '.'));
    if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) return;
    if (latNum < -90 || latNum > 90 || lngNum < -180 || lngNum > 180) return;

    const idVal =
      idColumn && raw[idColumn] && raw[idColumn].trim() !== ''
        ? raw[idColumn].trim()
        : `PT_${String(idx + 1).padStart(4, '0')}`;

    rows.push({
      rowIndex: idx + 1,
      id: idVal,
      lat: latNum,
      lng: lngNum,
      originalAttributes: { ...raw },
    });
  });

  if (rows.length === 0) {
    throw new Error(
      `No se encontraron coordenadas válidas en las columnas "${latColumn}" (latitud) y "${lngColumn}" (longitud).`
    );
  }

  return { rows, originalColumns: preview.headers };
}

export function parseBatchGeoJsonPoints(text: string): {
  rows: WorldClimBatchInputRow[];
  originalColumns: string[];
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('El archivo GeoJSON de puntos contiene errores de sintaxis.');
  }

  const obj = parsed as { type?: string; features?: GeoJSON.Feature[] };
  if (obj.type !== 'FeatureCollection' || !Array.isArray(obj.features)) {
    throw new Error('El archivo GeoJSON debe ser un FeatureCollection de geometrías Point o MultiPoint.');
  }

  const colSet = new Set<string>();
  const rows: WorldClimBatchInputRow[] = [];

  obj.features.forEach((feat, fIdx) => {
    if (!feat.geometry) return;
    const props = (feat.properties || {}) as Record<string, string | number | boolean | null>;
    for (const k of Object.keys(props)) colSet.add(k);

    const baseId =
      String(
        feat.id ??
          props.id ??
          props.ID ??
          props.nombre ??
          props.NOMBRE ??
          props.name ??
          props.species ??
          `PT_${String(fIdx + 1).padStart(4, '0')}`
      ).trim() || `PT_${String(fIdx + 1).padStart(4, '0')}`;

    const coordsList: [number, number][] = [];
    if (feat.geometry.type === 'Point') {
      coordsList.push([Number(feat.geometry.coordinates[0]), Number(feat.geometry.coordinates[1])]);
    } else if (feat.geometry.type === 'MultiPoint') {
      for (const c of feat.geometry.coordinates) {
        coordsList.push([Number(c[0]), Number(c[1])]);
      }
    }

    coordsList.forEach(([lng, lat], pIdx) => {
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return;
      rows.push({
        rowIndex: rows.length + 1,
        id: coordsList.length > 1 ? `${baseId}_${pIdx + 1}` : baseId,
        lat,
        lng,
        originalAttributes: { ...props },
      });
    });
  });

  if (rows.length === 0) {
    throw new Error('No se encontraron puntos válidos (Point/MultiPoint) en el archivo GeoJSON.');
  }

  return { rows, originalColumns: Array.from(colSet) };
}

function createEmptyBioRecord(): Record<WorldClimBioCode, number | null> {
  const out = {} as Record<WorldClimBioCode, number | null>;
  for (const code of WORLDCLIM_BIO_CODES) out[code] = null;
  return out;
}

/**
 * Extrae BIO1–BIO19 para un lote de localidades agrupando los puntos por bloque geográfico 2° × 2°
 * para minimizar descargas de red y evitar descargar el archivo nacional completo.
 */
export async function runWorldClimBatchExtraction(params: {
  fileName: string;
  format: 'csv' | 'geojson';
  inputRows: WorldClimBatchInputRow[];
  originalColumns: string[];
  sourceMode?: WorldClimSourceMode;
  customSource?: CustomWorldClimGeoTiffSource | null;
  onProgress?: (pct: number, message: string) => void;
  signal?: AbortSignal;
}): Promise<WorldClimBatchResult> {
  const {
    fileName,
    format,
    inputRows,
    originalColumns,
    sourceMode = 'tiles_static',
    customSource,
    onProgress,
    signal,
  } = params;

  const processedAt = new Date().toLocaleString('es-MX', {
    dateStyle: 'medium',
    timeStyle: 'medium',
  });

  const outputRows: WorldClimBatchOutputRow[] = new Array(inputRows.length);
  let validRows = 0;
  let noDataRows = 0;
  let outsideCoverageRows = 0;
  let errorRows = 0;
  let tilesFetched = 0;

  if (sourceMode !== 'tiles_static' && customSource) {
    for (let i = 0; i < inputRows.length; i++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const item = inputRows[i];
      if (i % 20 === 0) {
        onProgress?.(
          Math.round(((i + 1) / inputRows.length) * 100),
          `Extrayendo punto ${i + 1} de ${inputRows.length}...`
        );
      }
      const res = await queryWorldClimPoint(
        { lat: item.lat, lng: item.lng },
        { sourceMode, customSource, signal }
      );
      const values = createEmptyBioRecord();
      for (const code of WORLDCLIM_BIO_CODES) {
        values[code] = res.readings[code].value;
      }
      const st =
        res.status === 'ok'
          ? 'ok'
          : res.status === 'nodata'
            ? 'nodata'
            : res.status === 'outside_coverage'
              ? 'outside_coverage'
              : 'error';
      if (st === 'ok') validRows++;
      else if (st === 'nodata') noDataRows++;
      else if (st === 'outside_coverage') outsideCoverageRows++;
      else errorRows++;

      outputRows[i] = {
        ...item,
        status: st,
        tileId: res.tileId,
        pixelCol: res.pixelCol,
        pixelRow: res.pixelRow,
        values,
        errorMessage: res.errorMessage,
      };
    }
    tilesFetched = 1;
  } else {
    const index = await loadWorldClimTileIndex();

    // Agrupar índices de filas por bloque 2°×2°
    const byTile = new Map<string, { entry: ReturnType<typeof findTileForCoordinate>; indices: number[] }>();

    for (let i = 0; i < inputRows.length; i++) {
      const item = inputRows[i];
      const coords = { lat: item.lat, lng: item.lng };

      if (!isCoordinateInsideBounds(coords, index.bounds)) {
        outsideCoverageRows++;
        outputRows[i] = {
          ...item,
          status: 'outside_coverage',
          tileId: null,
          pixelCol: null,
          pixelRow: null,
          values: createEmptyBioRecord(),
        };
        continue;
      }

      const tileEntry = findTileForCoordinate(coords, index);
      if (!tileEntry) {
        noDataRows++;
        const globalCol = Math.min(
          index.width - 1,
          Math.max(0, Math.floor((coords.lng - index.bounds.west) / index.resolutionDeg))
        );
        const globalRow = Math.min(
          index.height - 1,
          Math.max(0, Math.floor((index.bounds.north - coords.lat) / index.resolutionDeg))
        );
        outputRows[i] = {
          ...item,
          status: 'nodata',
          tileId: null,
          pixelCol: globalCol,
          pixelRow: globalRow,
          values: createEmptyBioRecord(),
        };
        continue;
      }

      const group = byTile.get(tileEntry.id);
      if (group) {
        group.indices.push(i);
      } else {
        byTile.set(tileEntry.id, { entry: tileEntry, indices: [i] });
      }
    }

    const tileGroups = Array.from(byTile.values());
    tilesFetched = tileGroups.length;

    for (let g = 0; g < tileGroups.length; g++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const { entry, indices } = tileGroups[g];
      if (!entry) continue;

      onProgress?.(
        Math.round(((g + 1) / Math.max(1, tileGroups.length)) * 95),
        `Procesando bloque ${entry.id} (${g + 1}/${tileGroups.length}, ${indices.length} puntos)...`
      );

      try {
        const tile = await loadWorldClimTile(entry, signal);
        const bands = await readTileAllBands(tile);

        for (const rowIdx of indices) {
          const item = inputRows[rowIdx];
          const localCol = Math.min(
            tile.width - 1,
            Math.max(0, Math.floor((item.lng - tile.originX) / tile.resX))
          );
          const localRow = Math.min(
            tile.height - 1,
            Math.max(0, Math.floor((item.lat - tile.originY) / tile.resY))
          );
          const pxIdx = localRow * tile.width + localCol;
          const values = createEmptyBioRecord();
          let hasValid = false;

          for (let b = 0; b < 19; b++) {
            const raw = bands[b][pxIdx];
            if (Number.isFinite(raw)) {
              hasValid = true;
              values[WORLDCLIM_BIO_CODES[b]] = Math.abs(raw) < 1e-9 ? 0 : Number(raw.toFixed(6));
            }
          }

          if (hasValid) validRows++;
          else noDataRows++;

          outputRows[rowIdx] = {
            ...item,
            status: hasValid ? 'ok' : 'nodata',
            tileId: entry.id,
            pixelCol: entry.colOffset + localCol,
            pixelRow: entry.rowOffset + localRow,
            values,
          };
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') throw err;
        const msg = err instanceof Error ? err.message : 'Error al leer el bloque WorldClim 2.1.';
        for (const rowIdx of indices) {
          errorRows++;
          outputRows[rowIdx] = {
            ...inputRows[rowIdx],
            status: 'error',
            tileId: entry.id,
            pixelCol: null,
            pixelRow: null,
            values: createEmptyBioRecord(),
            errorMessage: msg,
          };
        }
      }
    }
  }

  onProgress?.(100, 'Extracción masiva completada.');

  return {
    status: 'success',
    fileName,
    format,
    processedAt,
    totalRows: inputRows.length,
    validRows,
    noDataRows,
    outsideCoverageRows,
    errorRows,
    tilesFetched,
    originalColumns,
    rows: outputRows,
  };
}

function escapeCsvCell(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export type BatchCsvTargetFormat = 'standard_qgis_r' | 'maxent_swd';

/**
 * Genera el contenido CSV de extracción masiva compatible con QGIS, R y MaxEnt (SWD).
 * Conserva todos los identificadores y atributos originales.
 */
export function buildBatchResultCsv(
  result: WorldClimBatchResult,
  targetFormat: BatchCsvTargetFormat = 'standard_qgis_r'
): string {
  const noDataToken = targetFormat === 'maxent_swd' ? '-9999' : 'NA';

  if (targetFormat === 'maxent_swd') {
    // Formato SWD estándar de MaxEnt: species/id, longitude, latitude, BIO1..BIO19 + atributos extra
    const extraCols = result.originalColumns.filter(
      (c) => !/^(species|id|lat|latitud|latitude|lon|lng|long|longitud|longitude|x|y)$/i.test(c)
    );
    const headers = ['species', 'longitude', 'latitude', ...WORLDCLIM_BIO_CODES, ...extraCols, 'wc21_status'];
    const lines = [headers.map(escapeCsvCell).join(',')];

    for (const r of result.rows) {
      const cells: unknown[] = [
        r.id,
        r.lng.toFixed(6),
        r.lat.toFixed(6),
        ...WORLDCLIM_BIO_CODES.map((code) =>
          r.values[code] === null ? noDataToken : r.values[code]
        ),
        ...extraCols.map((c) => r.originalAttributes[c] ?? ''),
        r.status,
      ];
      lines.push(cells.map(escapeCsvCell).join(','));
    }
    return lines.join('\n');
  }

  // Formato estándar QGIS / R: conserva TODAS las columnas originales + lat_wgs84, lon_wgs84, BIO1..BIO19 + trazabilidad
  const hasLatCol = result.originalColumns.some((c) => /^lat/i.test(c));
  const hasLonCol = result.originalColumns.some((c) => /^(lon|lng)/i.test(c));
  const headers = [
    ...result.originalColumns,
    ...(hasLatCol ? [] : ['lat_wgs84']),
    ...(hasLonCol ? [] : ['lon_wgs84']),
    ...WORLDCLIM_BIO_CODES,
    'wc21_status',
    'wc21_tile_id',
    'wc21_pixel_col',
    'wc21_pixel_row',
  ];

  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const r of result.rows) {
    const cells: unknown[] = [
      ...result.originalColumns.map((c) => r.originalAttributes[c] ?? ''),
      ...(hasLatCol ? [] : [r.lat.toFixed(6)]),
      ...(hasLonCol ? [] : [r.lng.toFixed(6)]),
      ...WORLDCLIM_BIO_CODES.map((code) =>
        r.values[code] === null ? noDataToken : r.values[code]
      ),
      r.status,
      r.tileId ?? '',
      r.pixelCol ?? '',
      r.pixelRow ?? '',
    ];
    lines.push(cells.map(escapeCsvCell).join(','));
  }

  return lines.join('\n');
}
