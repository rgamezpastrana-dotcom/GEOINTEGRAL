import type { GeoBounds } from '../../types/terrain';

/**
 * Codifica una banda ráster Float32 (sin compresión, estándar TIFF 6.0 / GeoTIFF 1.1,
 * EPSG:4326 WGS84, RasterPixelIsArea, GDAL_NODATA="nan") directamente en el navegador o Node.js.
 * 100% compatible con QGIS, GDAL, R (terra/raster), ArcGIS y GeoTIFF.js.
 */
export function encodeSingleBandGeoTiffFloat32(params: {
  width: number;
  height: number;
  data: Float32Array;
  bounds: GeoBounds;
  pixelScaleX: number;
  pixelScaleY: number;
  description: string;
  minValue?: number;
  maxValue?: number;
}): ArrayBuffer {
  const {
    width,
    height,
    data,
    bounds,
    pixelScaleX,
    pixelScaleY,
    description,
    minValue,
    maxValue,
  } = params;

  if (data.length !== width * height) {
    throw new Error(
      `Dimensiones inconsistentes al exportar GeoTIFF: se esperaban ${width * height} píxeles y se recibieron ${data.length}.`
    );
  }

  const enc = new TextEncoder();
  const geoAsciiBytes = enc.encode('WGS 84|\0');
  const nodataBytes = enc.encode('nan\0');

  const metaLines = [
    `<Item name="DESCRIPTION" sample="0" role="description">${description.replace(/[<>&]/g, '')}</Item>`,
  ];
  if (minValue !== undefined && Number.isFinite(minValue)) {
    metaLines.push(`<Item name="STATISTICS_MINIMUM" sample="0">${minValue}</Item>`);
  }
  if (maxValue !== undefined && Number.isFinite(maxValue)) {
    metaLines.push(`<Item name="STATISTICS_MAXIMUM" sample="0">${maxValue}</Item>`);
  }
  const gdalMetaBytes = enc.encode(`<GDALMetadata>\n${metaLines.join('\n')}\n</GDALMetadata>\0`);

  const geoKeyDirectory = new Uint16Array([
    1, 1, 0, 5,
    1024, 0, 1, 2,      // GTModelTypeGeoKey = Geographic
    1025, 0, 1, 1,      // GTRasterTypeGeoKey = PixelIsArea
    2048, 0, 1, 4326,   // GeographicTypeGeoKey = EPSG:4326
    2049, 34737, 7, 0,  // GeogCitationGeoKey = "WGS 84"
    2054, 0, 1, 9102,   // GeogAngularUnitsGeoKey = Degree
  ]);

  const modelPixelScale = new Float64Array([Math.abs(pixelScaleX), Math.abs(pixelScaleY), 0]);
  const modelTiepoint = new Float64Array([0, 0, 0, bounds.west, bounds.north, 0]);

  const pixelByteLength = data.byteLength;

  interface TagDef {
    tag: number;
    type: number;
    count: number;
    inline?: number;
    bytes?: Uint8Array;
    isStripOffset?: boolean;
    offset?: number;
  }

  const tags: TagDef[] = [
    { tag: 256, type: 4, count: 1, inline: width },                         // ImageWidth
    { tag: 257, type: 4, count: 1, inline: height },                        // ImageLength
    { tag: 258, type: 3, count: 1, inline: 32 },                            // BitsPerSample
    { tag: 259, type: 3, count: 1, inline: 1 },                             // Compression = None
    { tag: 262, type: 3, count: 1, inline: 1 },                             // Photometric = MinIsBlack
    { tag: 273, type: 4, count: 1, isStripOffset: true },                   // StripOffsets
    { tag: 277, type: 3, count: 1, inline: 1 },                             // SamplesPerPixel
    { tag: 278, type: 4, count: 1, inline: height },                        // RowsPerStrip
    { tag: 279, type: 4, count: 1, inline: pixelByteLength },               // StripByteCounts
    { tag: 284, type: 3, count: 1, inline: 1 },                             // PlanarConfiguration
    { tag: 339, type: 3, count: 1, inline: 3 },                             // SampleFormat = IEEEFP
    { tag: 33550, type: 12, count: 3, bytes: new Uint8Array(modelPixelScale.buffer) },
    { tag: 33922, type: 12, count: 6, bytes: new Uint8Array(modelTiepoint.buffer) },
    { tag: 34735, type: 3, count: geoKeyDirectory.length, bytes: new Uint8Array(geoKeyDirectory.buffer) },
    { tag: 34737, type: 2, count: geoAsciiBytes.length, bytes: geoAsciiBytes },
    { tag: 42112, type: 2, count: gdalMetaBytes.length, bytes: gdalMetaBytes },
    { tag: 42113, type: 2, count: nodataBytes.length, bytes: nodataBytes },
  ];

  const headerSize = 8;
  const ifdSize = 2 + tags.length * 12 + 4;
  let cursor = headerSize + ifdSize;
  const align4 = (n: number) => (n + 3) & ~3;

  for (const t of tags) {
    if (t.bytes && t.bytes.length > 4) {
      cursor = align4(cursor);
      t.offset = cursor;
      cursor += t.bytes.length;
    }
  }

  cursor = align4(cursor);
  const stripOffset = cursor;
  const totalBytes = stripOffset + pixelByteLength;

  const buffer = new ArrayBuffer(totalBytes);
  const view = new DataView(buffer);
  const u8 = new Uint8Array(buffer);

  // Cabecera TIFF little-endian ("II", 42, IFD offset = 8)
  u8[0] = 0x49;
  u8[1] = 0x49;
  view.setUint16(2, 42, true);
  view.setUint32(4, headerSize, true);

  let p = headerSize;
  view.setUint16(p, tags.length, true);
  p += 2;

  for (const t of tags) {
    view.setUint16(p, t.tag, true);
    view.setUint16(p + 2, t.type, true);
    view.setUint32(p + 4, t.count, true);

    if (t.isStripOffset) {
      view.setUint32(p + 8, stripOffset, true);
    } else if (t.bytes) {
      if (t.bytes.length <= 4) {
        u8.set(t.bytes, p + 8);
      } else {
        view.setUint32(p + 8, t.offset!, true);
        u8.set(t.bytes, t.offset!);
      }
    } else if (t.type === 3) {
      view.setUint16(p + 8, t.inline ?? 0, true);
    } else {
      view.setUint32(p + 8, t.inline ?? 0, true);
    }
    p += 12;
  }
  view.setUint32(p, 0, true); // Siguiente IFD = 0

  // Copiar datos Float32 en orden little-endian
  const dstFloats = new Float32Array(buffer, stripOffset, data.length);
  dstFloats.set(data);

  return buffer;
}
