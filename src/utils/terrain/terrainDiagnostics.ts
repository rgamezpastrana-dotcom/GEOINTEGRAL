/**
 * Diagnóstico estructurado y validación binaria estricta para el módulo Relieve y Análisis Topográfico.
 * Garantiza separación total entre teselas PNG Terrarium y archivos GeoTIFF/COG,
 * previene errores `RangeError: Offset is outside the bounds of the DataView` y evita
 * interpretar respuestas HTML, XML o truncadas como datos ráster.
 */

export type TerrainDataSourceLabel =
  | 'AWS Terrain Tiles (Mapzen Terrarium)'
  | 'GeoTIFF / COG Local';

export type TerrainDataFormat =
  | 'PNG Terrarium (RGB)'
  | 'GeoTIFF / COG'
  | 'Matriz Ráster Float32'
  | 'Desconocido';

export type TerrainProcessingStage =
  | 'network_fetch'
  | 'http_validation'
  | 'signature_validation'
  | 'png_decode'
  | 'geotiff_parse'
  | 'raster_read'
  | 'matrix_validation'
  | 'morphometry'
  | 'export';

const STAGE_LABELS: Record<TerrainProcessingStage, string> = {
  network_fetch: 'Descarga de red / CORS',
  http_validation: 'Validación HTTP y encabezados',
  signature_validation: 'Validación de firma binaria y formato',
  png_decode: 'Decodificación PNG Terrarium (Canvas / ImageBitmap)',
  geotiff_parse: 'Lectura de cabeceras GeoTIFF / COG (GeoTIFF.js)',
  raster_read: 'Lectura de bandas ráster GeoTIFF',
  matrix_validation: 'Validación de dimensiones y límites de memoria',
  morphometry: 'Cálculo morfométrico y derivadas topográficas',
  export: 'Exportación cartográfica / GeoTIFF',
};

export interface TerrainDiagnosticInfo {
  url: string;
  source: TerrainDataSourceLabel;
  format: TerrainDataFormat;
  stage: TerrainProcessingStage;
  stageLabel: string;
  httpStatus?: number;
  contentType?: string;
  byteLength?: number;
  reason: string;
  technicalDetail?: string;
}

export class TerrainDiagnosticError extends Error {
  public readonly diagnostic: TerrainDiagnosticInfo;

  constructor(info: Omit<TerrainDiagnosticInfo, 'stageLabel'>) {
    const stageLabel = STAGE_LABELS[info.stage];
    const parts: string[] = [
      info.reason,
      `[Fuente: ${info.source} | Formato: ${info.format} | Etapa: ${stageLabel} | Recurso: ${info.url}]`,
    ];
    if (info.httpStatus !== undefined) {
      parts.push(`HTTP ${info.httpStatus}`);
    }
    if (info.contentType) {
      parts.push(`Content-Type: ${info.contentType}`);
    }
    if (info.byteLength !== undefined) {
      parts.push(`Tamaño: ${info.byteLength} bytes`);
    }
    super(parts.join(' · '));
    this.name = 'TerrainDiagnosticError';
    this.diagnostic = { ...info, stageLabel };
  }
}

export function formatDiagnosticError(err: unknown): string {
  if (err instanceof TerrainDiagnosticError) {
    return err.message;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return 'Error desconocido durante el procesamiento del modelo digital de elevación.';
}

export function isDataViewRangeError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err instanceof RangeError ||
    /offset is outside the bounds of the dataview/i.test(err.message) ||
    /out of bounds/i.test(err.message)
  );
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

export function hasPngSignature(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PNG_SIGNATURE.length) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

/**
 * Detecta si un buffer binario contiene en realidad HTML, XML (p. ej. errores S3 `<Error>`),
 * JSON o texto plano en lugar de un ráster binario válido.
 */
export function detectMarkupOrTextPayload(
  bytes: Uint8Array
): { kind: 'html' | 'xml' | 'json' | 'text'; preview: string } | null {
  if (bytes.byteLength === 0) return null;

  // Omitir BOM UTF-8 y espacios en blanco iniciales
  let start = 0;
  if (
    bytes.byteLength >= 3 &&
    bytes[0] === 0xef &&
    bytes[1] === 0xbb &&
    bytes[2] === 0xbf
  ) {
    start = 3;
  }
  while (
    start < bytes.byteLength &&
    start < 64 &&
    (bytes[start] === 0x20 ||
      bytes[start] === 0x09 ||
      bytes[start] === 0x0a ||
      bytes[start] === 0x0d)
  ) {
    start += 1;
  }

  const sampleLen = Math.min(256, bytes.byteLength - start);
  if (sampleLen <= 0) return null;

  let ascii = '';
  let printableCount = 0;
  for (let i = 0; i < sampleLen; i++) {
    const b = bytes[start + i];
    if (b === 0) return null; // Byte nulo -> archivo binario, no texto UTF-8/ASCII
    if ((b >= 0x20 && b <= 0x7e) || b === 0x09 || b === 0x0a || b === 0x0d) {
      printableCount += 1;
      ascii += String.fromCharCode(b);
    }
  }

  const trimmedLower = ascii.trimStart().toLowerCase();
  const preview = ascii.replace(/\s+/g, ' ').trim().slice(0, 140);

  if (
    trimmedLower.startsWith('<!doctype html') ||
    trimmedLower.startsWith('<html') ||
    trimmedLower.startsWith('<head') ||
    trimmedLower.startsWith('<body') ||
    trimmedLower.includes('<title>404') ||
    trimmedLower.includes('<title>403')
  ) {
    return { kind: 'html', preview };
  }

  if (
    trimmedLower.startsWith('<?xml') ||
    trimmedLower.startsWith('<error') ||
    trimmedLower.startsWith('<serviceexception') ||
    trimmedLower.startsWith('<exceptionreport') ||
    trimmedLower.startsWith('<svg')
  ) {
    return { kind: 'xml', preview };
  }

  if (
    (trimmedLower.startsWith('{') || trimmedLower.startsWith('[')) &&
    printableCount / sampleLen > 0.9
  ) {
    return { kind: 'json', preview };
  }

  if (
    printableCount / sampleLen > 0.95 &&
    (trimmedLower.startsWith('error') ||
      trimmedLower.startsWith('access denied') ||
      trimmedLower.startsWith('not found') ||
      trimmedLower.startsWith('forbidden'))
  ) {
    return { kind: 'text', preview };
  }

  return null;
}

/**
 * Valida que los bytes pertenezcan a un PNG íntegro (firma de 8 bytes + bloque IHDR válido)
 * verificando los límites del DataView antes de leer dimensiones.
 */
export function validatePngBytes(
  bytes: Uint8Array,
  url: string,
  source: TerrainDataSourceLabel = 'AWS Terrain Tiles (Mapzen Terrarium)',
  httpStatus?: number,
  contentType?: string
): { width: number; height: number } {
  if (!bytes || bytes.buffer.byteLength === 0 || bytes.byteLength === 0) {
    throw new TerrainDiagnosticError({
      url,
      source,
      format: 'PNG Terrarium (RGB)',
      stage: 'signature_validation',
      httpStatus,
      contentType,
      byteLength: bytes?.byteLength ?? 0,
      reason: 'El archivo PNG recibido está vacío (0 bytes).',
    });
  }

  const markup = detectMarkupOrTextPayload(bytes);
  if (markup) {
    throw new TerrainDiagnosticError({
      url,
      source,
      format: 'PNG Terrarium (RGB)',
      stage: 'signature_validation',
      httpStatus,
      contentType,
      byteLength: bytes.byteLength,
      reason: `El servidor devolvió una respuesta ${markup.kind.toUpperCase()} en lugar de una tesela PNG Terrarium.`,
      technicalDetail: markup.preview,
    });
  }

  if (bytes.byteLength < 33) {
    throw new TerrainDiagnosticError({
      url,
      source,
      format: 'PNG Terrarium (RGB)',
      stage: 'signature_validation',
      httpStatus,
      contentType,
      byteLength: bytes.byteLength,
      reason: `La respuesta PNG está truncada (${bytes.byteLength} bytes; mínimo requerido: 33 bytes).`,
    });
  }

  if (!hasPngSignature(bytes)) {
    const hexHead = Array.from(bytes.subarray(0, 8))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join(' ');
    throw new TerrainDiagnosticError({
      url,
      source,
      format: 'PNG Terrarium (RGB)',
      stage: 'signature_validation',
      httpStatus,
      contentType,
      byteLength: bytes.byteLength,
      reason: `Firma binaria PNG inválida (encabezado recibido: ${hexHead}).`,
    });
  }

  // Verificar límites del DataView antes de leer el bloque IHDR (bytes 8..24)
  assertBufferBounds(bytes.buffer, bytes.byteOffset, 24, {
    url,
    source,
    format: 'PNG Terrarium (RGB)',
    stage: 'signature_validation',
  });

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ihdrLen = view.getUint32(8, false);
  const ihdrTag = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);

  if (ihdrLen !== 13 || ihdrTag !== 'IHDR' || width < 1 || height < 1 || width > 8192 || height > 8192) {
    throw new TerrainDiagnosticError({
      url,
      source,
      format: 'PNG Terrarium (RGB)',
      stage: 'signature_validation',
      httpStatus,
      contentType,
      byteLength: bytes.byteLength,
      reason: `Cabecera IHDR corrupta o dimensiones inválidas (${width}×${height}).`,
    });
  }

  return { width, height };
}

/**
 * Valida la firma binaria TIFF / BigTIFF antes de entregar cualquier archivo o URL a GeoTIFF.js.
 * Previene `RangeError: Offset is outside the bounds of the DataView` sobre buffers vacíos,
 * respuestas HTML/XML o imágenes PNG Terrarium enviadas erróneamente a GeoTIFF.js.
 */
export function validateTiffHeaderBytes(
  bytes: Uint8Array,
  url: string,
  source: TerrainDataSourceLabel = 'GeoTIFF / COG Local',
  httpStatus?: number,
  contentType?: string
): { littleEndian: boolean; isBigTiff: boolean } {
  if (!bytes || bytes.buffer.byteLength === 0 || bytes.byteLength === 0) {
    throw new TerrainDiagnosticError({
      url,
      source,
      format: 'GeoTIFF / COG',
      stage: 'signature_validation',
      httpStatus,
      contentType,
      byteLength: bytes?.byteLength ?? 0,
      reason: 'El archivo GeoTIFF/COG está vacío (0 bytes).',
    });
  }

  const markup = detectMarkupOrTextPayload(bytes);
  if (markup) {
    throw new TerrainDiagnosticError({
      url,
      source,
      format: 'GeoTIFF / COG',
      stage: 'signature_validation',
      httpStatus,
      contentType,
      byteLength: bytes.byteLength,
      reason: `El recurso recibido es ${markup.kind.toUpperCase()} y no un archivo GeoTIFF/COG binario válido.`,
      technicalDetail: markup.preview,
    });
  }

  if (hasPngSignature(bytes)) {
    throw new TerrainDiagnosticError({
      url,
      source,
      format: 'PNG Terrarium (RGB)',
      stage: 'signature_validation',
      httpStatus,
      contentType,
      byteLength: bytes.byteLength,
      reason:
        'El archivo o URL corresponde a una imagen PNG (p. ej. tesela Terrarium) y no a un GeoTIFF/COG. Utilice la fuente "AWS Terrain Tiles" para teselas PNG Terrarium.',
    });
  }

  if (bytes.byteLength < 8) {
    throw new TerrainDiagnosticError({
      url,
      source,
      format: 'GeoTIFF / COG',
      stage: 'signature_validation',
      httpStatus,
      contentType,
      byteLength: bytes.byteLength,
      reason: `Archivo GeoTIFF truncado (${bytes.byteLength} bytes; cabecera mínima requerida: 8 bytes).`,
    });
  }

  assertBufferBounds(bytes.buffer, bytes.byteOffset, 8, {
    url,
    source,
    format: 'GeoTIFF / COG',
    stage: 'signature_validation',
  });

  const b0 = bytes[0];
  const b1 = bytes[1];
  const isLittleEndian = b0 === 0x49 && b1 === 0x49; // 'II'
  const isBigEndian = b0 === 0x4d && b1 === 0x4d; // 'MM'

  if (!isLittleEndian && !isBigEndian) {
    const hexHead = Array.from(bytes.subarray(0, 8))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join(' ');
    throw new TerrainDiagnosticError({
      url,
      source,
      format: 'GeoTIFF / COG',
      stage: 'signature_validation',
      httpStatus,
      contentType,
      byteLength: bytes.byteLength,
      reason: `Orden de bytes TIFF inválido (esperado II 49 49 o MM 4D 4D; recibido: ${hexHead}).`,
    });
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint16(2, isLittleEndian);

  if (magic === 42) {
    // Classic TIFF: bytes 4..7 = primer desplazamiento IFD
    const firstIfdOffset = view.getUint32(4, isLittleEndian);
    if (firstIfdOffset < 8) {
      throw new TerrainDiagnosticError({
        url,
        source,
        format: 'GeoTIFF / COG',
        stage: 'signature_validation',
        httpStatus,
        contentType,
        byteLength: bytes.byteLength,
        reason: `Cabecera TIFF clásica corrupta (desplazamiento IFD inválido: ${firstIfdOffset}).`,
      });
    }
    return { littleEndian: isLittleEndian, isBigTiff: false };
  }

  if (magic === 43) {
    // BigTIFF requiere al menos 16 bytes de cabecera
    if (bytes.byteLength < 16) {
      throw new TerrainDiagnosticError({
        url,
        source,
        format: 'GeoTIFF / COG',
        stage: 'signature_validation',
        httpStatus,
        contentType,
        byteLength: bytes.byteLength,
        reason: `Cabecera BigTIFF truncada (${bytes.byteLength} bytes; mínimo requerido: 16 bytes).`,
      });
    }
    const offsetSize = view.getUint16(4, isLittleEndian);
    const reserved = view.getUint16(6, isLittleEndian);
    if (offsetSize !== 8 || reserved !== 0) {
      throw new TerrainDiagnosticError({
        url,
        source,
        format: 'GeoTIFF / COG',
        stage: 'signature_validation',
        httpStatus,
        contentType,
        byteLength: bytes.byteLength,
        reason: `Cabecera BigTIFF inválida (tamaño de desplazamiento=${offsetSize}, reservado=${reserved}).`,
      });
    }
    return { littleEndian: isLittleEndian, isBigTiff: true };
  }

  throw new TerrainDiagnosticError({
    url,
    source,
    format: 'GeoTIFF / COG',
    stage: 'signature_validation',
    httpStatus,
    contentType,
    byteLength: bytes.byteLength,
    reason: `Número mágico TIFF no reconocido (${magic}; esperado 42 para TIFF o 43 para BigTIFF).`,
  });
}

/**
 * Comprueba que un rango `[byteOffset, byteOffset + byteLength]` caiga estrictamente
 * dentro de un ArrayBuffer activo antes de construir vistas DataView o TypedArray.
 */
export function assertBufferBounds(
  buffer: ArrayBufferLike | null | undefined,
  byteOffset: number,
  byteLength: number,
  context: {
    url: string;
    source: TerrainDataSourceLabel;
    format: TerrainDataFormat;
    stage: TerrainProcessingStage;
  }
): void {
  if (!buffer || typeof buffer.byteLength !== 'number' || buffer.byteLength === 0) {
    throw new TerrainDiagnosticError({
      ...context,
      byteLength: 0,
      reason: 'Buffer binario vacío o desvinculado (ArrayBuffer.byteLength = 0).',
    });
  }
  if (
    !Number.isInteger(byteOffset) ||
    !Number.isInteger(byteLength) ||
    byteOffset < 0 ||
    byteLength < 0 ||
    byteOffset + byteLength > buffer.byteLength
  ) {
    throw new TerrainDiagnosticError({
      ...context,
      byteLength: buffer.byteLength,
      reason: `Acceso fuera de límites del buffer (offset=${byteOffset}, longitud=${byteLength}, tamaño real=${buffer.byteLength} bytes).`,
    });
  }
}

/**
 * Valida dimensiones e integridad de una matriz ráster de elevaciones con halo de 1 píxel
 * antes de ejecutar cualquier cálculo morfométrico (pendiente, orientación, TRI, TPI, curvatura).
 */
export function assertPaddedRasterMatrixValid(
  paddedElevations: Float32Array,
  width: number,
  height: number,
  dxPerRowM: Float32Array,
  dyPerRowM: Float32Array,
  source: TerrainDataSourceLabel = 'AWS Terrain Tiles (Mapzen Terrarium)',
  resourceLabel = 'matriz-mde'
): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new TerrainDiagnosticError({
      url: resourceLabel,
      source,
      format: 'Matriz Ráster Float32',
      stage: 'matrix_validation',
      reason: `Dimensiones de matriz ráster inválidas (${width}×${height}).`,
    });
  }

  const expectedPadded = (width + 2) * (height + 2);
  if (
    !(paddedElevations instanceof Float32Array) ||
    paddedElevations.buffer.byteLength === 0 ||
    paddedElevations.length !== expectedPadded
  ) {
    throw new TerrainDiagnosticError({
      url: resourceLabel,
      source,
      format: 'Matriz Ráster Float32',
      stage: 'matrix_validation',
      byteLength: paddedElevations?.byteLength ?? 0,
      reason: `Longitud inconsistente de la matriz con halo: recibidos ${paddedElevations?.length ?? 0} elementos, esperados ${expectedPadded} para (${width}+2)×(${height}+2).`,
    });
  }

  if (
    !(dxPerRowM instanceof Float32Array) ||
    !(dyPerRowM instanceof Float32Array) ||
    dxPerRowM.length !== height ||
    dyPerRowM.length !== height
  ) {
    throw new TerrainDiagnosticError({
      url: resourceLabel,
      source,
      format: 'Matriz Ráster Float32',
      stage: 'matrix_validation',
      reason: `Vectores de resolución espacial inconsistentes (dx=${dxPerRowM?.length ?? 0}, dy=${dyPerRowM?.length ?? 0}, filas esperadas=${height}).`,
    });
  }

  for (let y = 0; y < height; y++) {
    if (!Number.isFinite(dxPerRowM[y]) || dxPerRowM[y] <= 0 || !Number.isFinite(dyPerRowM[y]) || dyPerRowM[y] <= 0) {
      throw new TerrainDiagnosticError({
        url: resourceLabel,
        source,
        format: 'Matriz Ráster Float32',
        stage: 'matrix_validation',
        reason: `Resolución espacial inválida en fila ${y} (dx=${dxPerRowM[y]} m, dy=${dyPerRowM[y]} m).`,
      });
    }
  }
}

export interface Wgs84BoundsValidationResult {
  valid: boolean;
  bounds?: { north: number; south: number; east: number; west: number };
  center?: { lat: number; lng: number };
  error?: string;
}

/**
 * Valida que una extensión geográfica esté expresada en coordenadas geográficas WGS84 válidas:
 * - Valores numéricos finitos.
 * - Latitudes en [-90, 90] con south < north.
 * - Longitudes en [-180, 180] con west < east (conservando signo negativo en hemisferio occidental).
 * - Área geográfica no degenerada.
 */
export function validateWgs84Bounds(
  bounds: { north: number; south: number; east: number; west: number } | null | undefined
): Wgs84BoundsValidationResult {
  if (!bounds) {
    return {
      valid: false,
      error: 'El MDE no contiene límites geográficos WGS84 disponibles.',
    };
  }

  const { north, south, east, west } = bounds;
  if (
    !Number.isFinite(north) ||
    !Number.isFinite(south) ||
    !Number.isFinite(east) ||
    !Number.isFinite(west)
  ) {
    return {
      valid: false,
      error: `Límites WGS84 no finitos (S=${south}, O=${west}, N=${north}, E=${east}).`,
    };
  }

  if (south < -90 || north > 90 || west < -180 || east > 180) {
    return {
      valid: false,
      error: `Coordenadas fuera del rango geográfico WGS84 [-90..90, -180..180] (S=${south.toFixed(4)}, O=${west.toFixed(4)}, N=${north.toFixed(4)}, E=${east.toFixed(4)}). Verifique el sistema de referencia espacial del GeoTIFF.`,
    };
  }

  if (south >= north) {
    return {
      valid: false,
      error: `Extensión latitudinal invertida o nula (Sur=${south.toFixed(5)}° >= Norte=${north.toFixed(5)}°).`,
    };
  }

  if (west >= east) {
    return {
      valid: false,
      error: `Extensión longitudinal invertida o nula (Oeste=${west.toFixed(5)}° >= Este=${east.toFixed(5)}°). Verifique el signo de las longitudes occidentales.`,
    };
  }

  const latSpan = north - south;
  const lngSpan = east - west;
  if (latSpan < 1e-7 || lngSpan < 1e-7) {
    return {
      valid: false,
      error: 'La extensión geográfica del MDE es demasiado pequeña o degenerada para encuadrar el mapa.',
    };
  }

  const centerLat = (north + south) / 2;
  const centerLng = (east + west) / 2;

  return {
    valid: true,
    bounds: { north, south, east, west },
    center: { lat: centerLat, lng: centerLng },
  };
}

