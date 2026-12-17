#!/usr/bin/env node
/**
 * Genera bloques GeoTIFF multibanda (19 bandas Float32, ~2° × 2°) de WorldClim 2.1 (30s, 1970–2000)
 * a partir del archivo oficial de México (MEX_wc2.1_30s_bio.tif), preservando:
 *  - Cuadrícula original WGS84 (EPSG:4326, PixelIsArea)
 *  - Resolución exacta 30 segundos de arco (0.008333333333333333°)
 *  - Valores Float32 originales bit a bit (sin remuestreo ni pérdida)
 *  - NoData = NaN (IEEE 754) y compresión sin pérdida DEFLATE + Predictor=3 (INTERLEAVE=BAND)
 *  - Archivo índice JSON (public/data/worldclim21/index.json)
 */
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fromFile, fromArrayBuffer } from 'geotiff';

const SOURCE_PATH = process.argv[2] || '/tmp/MEX_wc2.1_30s_bio.tif';
const OUT_DIR = path.resolve(process.cwd(), 'public/data/worldclim21');
const TILES_DIR = path.join(OUT_DIR, 'tiles');
const TILE_SIZE_PX = 240; // 240 × (1/120°) = 2.000000° exactos

const BAND_DESCRIPTIONS = Array.from({ length: 19 }, (_, i) => `wc2.1_30s_bio_${i + 1}`);

function buildGdalMetadataXml(bandCount, bandMins, bandMaxs) {
  const items = [];
  for (let b = 0; b < bandCount; b++) {
    items.push(
      `  <Item name="DESCRIPTION" sample="${b}" role="description">${BAND_DESCRIPTIONS[b] || `band_${b + 1}`}</Item>`
    );
    if (Number.isFinite(bandMins[b])) {
      items.push(`  <Item name="STATISTICS_MINIMUM" sample="${b}">${bandMins[b]}</Item>`);
    }
    if (Number.isFinite(bandMaxs[b])) {
      items.push(`  <Item name="STATISTICS_MAXIMUM" sample="${b}">${bandMaxs[b]}</Item>`);
    }
  }
  return `<GDALMetadata>\n${items.join('\n')}\n</GDALMetadata>\0`;
}

/**
 * Codifica una banda Float32 (width × height) con TIFF Technote 3 Predictor=3 (byte-plane delta)
 * y compresión DEFLATE nivel 9, compatible con GDAL, QGIS y GeoTIFF.js.
 */
function encodeFloat32BandPredictor3Deflate(floatData, width, height) {
  const bytesPerRow = width * 4;
  const rawBytes = new Uint8Array(floatData.buffer, floatData.byteOffset, floatData.byteLength);
  const predicted = Buffer.allocUnsafe(width * height * 4);
  const shuffled = new Uint8Array(bytesPerRow);

  for (let row = 0; row < height; row++) {
    const rowOff = row * bytesPerRow;
    // 1. Separar planos de bytes en orden MSB -> LSB (IEEE-754 little-endian: byte 3 es MSB)
    for (let i = 0; i < width; i++) {
      const base = rowOff + i * 4;
      shuffled[i] = rawBytes[base + 3];
      shuffled[width + i] = rawBytes[base + 2];
      shuffled[2 * width + i] = rawBytes[base + 1];
      shuffled[3 * width + i] = rawBytes[base];
    }
    // 2. Diferencia horizontal byte a byte (stride = 1 para PlanarConfiguration = 2)
    predicted[rowOff] = shuffled[0];
    for (let k = 1; k < bytesPerRow; k++) {
      predicted[rowOff + k] = (shuffled[k] - shuffled[k - 1]) & 0xff;
    }
  }

  return zlib.deflateSync(predicted, { level: 9 });
}

/**
 * Construye un archivo GeoTIFF 1.1 estándar (little-endian, PlanarConfiguration=2,
 * Compression=8 DEFLATE, Predictor=3, Float32, EPSG:4326) a partir de N bandas Float32Array.
 */
function encodeMultibandGeoTiff({
  width,
  height,
  bands,
  originX,
  originY,
  pixelScaleX,
  pixelScaleY,
  bandMins,
  bandMaxs,
}) {
  const numBands = bands.length;
  // Comprimir cada banda como un strip completo (RowsPerStrip = height, PlanarConfiguration = 2)
  const strips = bands.map((bandData) => encodeFloat32BandPredictor3Deflate(bandData, width, height));

  const gdalNodataStr = 'nan\0';
  const gdalMetadataStr = buildGdalMetadataXml(numBands, bandMins, bandMaxs);
  const geoAsciiStr = 'WGS 84|\0';

  // GeoKeyDirectoryTag (EPSG:4326, PixelIsArea)
  const geoKeyDirectory = new Uint16Array([
    1, 1, 0, 5,
    1024, 0, 1, 2,      // GTModelTypeGeoKey = ModelTypeGeographic
    1025, 0, 1, 1,      // GTRasterTypeGeoKey = RasterPixelIsArea
    2048, 0, 1, 4326,   // GeographicTypeGeoKey = GCS_WGS_84
    2049, 34737, 7, 0,  // GeogCitationGeoKey = "WGS 84"
    2054, 0, 1, 9102,   // GeogAngularUnitsGeoKey = Angular_Degree
  ]);

  const modelPixelScale = new Float64Array([pixelScaleX, pixelScaleY, 0]);
  const modelTiepoint = new Float64Array([0, 0, 0, originX, originY, 0]);
  const bitsPerSample = new Uint16Array(numBands).fill(32);
  const sampleFormat = new Uint16Array(numBands).fill(3); // IEEEFP

  // Calcular offsets de payload (después de cabecera de 8 bytes + IFD)
  // Etiquetas ordenadas estrictamente por código ascendente (requisito TIFF 6.0):
  const tags = [
    { tag: 256, type: 4, count: 1, inline: width },                          // ImageWidth
    { tag: 257, type: 4, count: 1, inline: height },                         // ImageLength
    { tag: 258, type: 3, count: numBands, data: Buffer.from(bitsPerSample.buffer) }, // BitsPerSample
    { tag: 259, type: 3, count: 1, inline: 8 },                              // Compression = ADOBE_DEFLATE
    { tag: 262, type: 3, count: 1, inline: 1 },                              // PhotometricInterpretation = MinIsBlack
    { tag: 273, type: 4, count: numBands, isStripOffsets: true },            // StripOffsets
    { tag: 277, type: 3, count: 1, inline: numBands },                       // SamplesPerPixel
    { tag: 278, type: 4, count: 1, inline: height },                         // RowsPerStrip
    { tag: 279, type: 4, count: numBands, isStripByteCounts: true },         // StripByteCounts
    { tag: 284, type: 3, count: 1, inline: 2 },                              // PlanarConfiguration = Planar (Band)
    { tag: 317, type: 3, count: 1, inline: 3 },                              // Predictor = FloatingPoint
    { tag: 339, type: 3, count: numBands, data: Buffer.from(sampleFormat.buffer) }, // SampleFormat = IEEEFP
    { tag: 33550, type: 12, count: 3, data: Buffer.from(modelPixelScale.buffer) },  // ModelPixelScaleTag
    { tag: 33922, type: 12, count: 6, data: Buffer.from(modelTiepoint.buffer) },    // ModelTiepointTag
    { tag: 34735, type: 3, count: geoKeyDirectory.length, data: Buffer.from(geoKeyDirectory.buffer) }, // GeoKeyDirectoryTag
    { tag: 34737, type: 2, count: geoAsciiStr.length, data: Buffer.from(geoAsciiStr, 'ascii') },       // GeoAsciiParamsTag
    { tag: 42112, type: 2, count: gdalMetadataStr.length, data: Buffer.from(gdalMetadataStr, 'utf8') }, // GDAL_METADATA
    { tag: 42113, type: 2, count: gdalNodataStr.length, data: Buffer.from(gdalNodataStr, 'ascii') },    // GDAL_NODATA
  ];

  // Si numBands === 1, StripOffsets/StripByteCounts/BitsPerSample/SampleFormat caben inline (<= 4 bytes)
  const headerSize = 8;
  const ifdSize = 2 + tags.length * 12 + 4;
  let cursor = headerSize + ifdSize;
  const align2 = (n) => (n % 2 === 0 ? n : n + 1);

  const stripOffsetsArr = new Uint32Array(numBands);
  const stripByteCountsArr = new Uint32Array(numBands);

  // Reservar espacio para arrays de metadatos > 4 bytes
  for (const t of tags) {
    if (t.isStripOffsets || t.isStripByteCounts) {
      if (numBands > 1) {
        cursor = align2(cursor);
        t.offset = cursor;
        cursor += numBands * 4;
      }
    } else if (t.data && t.data.length > 4) {
      cursor = align2(cursor);
      t.offset = cursor;
      cursor += t.data.length;
    }
  }

  // Reservar espacio para los strips comprimidos
  for (let b = 0; b < numBands; b++) {
    cursor = align2(cursor);
    stripOffsetsArr[b] = cursor;
    stripByteCountsArr[b] = strips[b].length;
    cursor += strips[b].length;
  }

  const out = Buffer.alloc(cursor);
  // Cabecera TIFF little-endian ("II", 42, IFD offset = 8)
  out.write('II', 0, 'ascii');
  out.writeUInt16LE(42, 2);
  out.writeUInt32LE(headerSize, 4);

  // Escribir IFD
  let p = headerSize;
  out.writeUInt16LE(tags.length, p);
  p += 2;

  for (const t of tags) {
    out.writeUInt16LE(t.tag, p);
    out.writeUInt16LE(t.type, p + 2);
    out.writeUInt32LE(t.count, p + 4);

    if (t.isStripOffsets) {
      if (numBands === 1) {
        out.writeUInt32LE(stripOffsetsArr[0], p + 8);
      } else {
        out.writeUInt32LE(t.offset, p + 8);
        Buffer.from(stripOffsetsArr.buffer).copy(out, t.offset);
      }
    } else if (t.isStripByteCounts) {
      if (numBands === 1) {
        out.writeUInt32LE(stripByteCountsArr[0], p + 8);
      } else {
        out.writeUInt32LE(t.offset, p + 8);
        Buffer.from(stripByteCountsArr.buffer).copy(out, t.offset);
      }
    } else if (t.data) {
      if (t.data.length <= 4) {
        t.data.copy(out, p + 8);
      } else {
        out.writeUInt32LE(t.offset, p + 8);
        t.data.copy(out, t.offset);
      }
    } else {
      if (t.type === 3) {
        out.writeUInt16LE(t.inline, p + 8);
      } else {
        out.writeUInt32LE(t.inline, p + 8);
      }
    }
    p += 12;
  }
  out.writeUInt32LE(0, p); // Next IFD = 0

  // Copiar strips
  for (let b = 0; b < numBands; b++) {
    strips[b].copy(out, stripOffsetsArr[b]);
  }

  return out;
}

async function main() {
  if (!fs.existsSync(SOURCE_PATH)) {
    throw new Error(`Archivo fuente no encontrado: ${SOURCE_PATH}`);
  }

  fs.mkdirSync(TILES_DIR, { recursive: true });
  // Limpiar bloques previos si existieran
  for (const f of fs.readdirSync(TILES_DIR)) {
    if (f.endsWith('.tif')) fs.unlinkSync(path.join(TILES_DIR, f));
  }

  const tStart = Date.now();
  const tiff = await fromFile(SOURCE_PATH);
  const img = await tiff.getImage(0);

  const width = img.getWidth();
  const height = img.getHeight();
  const bandCount = img.getSamplesPerPixel();
  const [originX, originY] = img.getOrigin();
  const [resX, resY] = img.getResolution(); // resY < 0
  const [westAll, southAll, eastAll, northAll] = img.getBoundingBox();

  console.log(`Fuente: ${SOURCE_PATH} (${width}x${height}, ${bandCount} bandas, bbox=[${westAll}, ${southAll}, ${eastAll}, ${northAll}])`);

  const nCols = Math.ceil(width / TILE_SIZE_PX);
  const nRows = Math.ceil(height / TILE_SIZE_PX);

  const tilesIndex = [];
  let totalBytes = 0;
  let maxTileBytes = 0;
  let skippedEmpty = 0;

  const globalMin = new Array(bandCount).fill(Infinity);
  const globalMax = new Array(bandCount).fill(-Infinity);

  // Leer fila de bloques a la vez (240 filas) para minimizar picos de memoria y lecturas repetidas
  for (let tr = 0; tr < nRows; tr++) {
    const rowStart = tr * TILE_SIZE_PX;
    const rowEnd = Math.min(height, rowStart + TILE_SIZE_PX);
    const tileH = rowEnd - rowStart;

    const stripRasters = await img.readRasters({
      window: [0, rowStart, width, rowEnd],
    });

    for (let tc = 0; tc < nCols; tc++) {
      const colStart = tc * TILE_SIZE_PX;
      const colEnd = Math.min(width, colStart + TILE_SIZE_PX);
      const tileW = colEnd - colStart;

      // Comprobar si hay al menos un píxel válido (no NaN) en BIO1
      const band0Full = stripRasters[0];
      let validPixels = 0;
      for (let r = 0; r < tileH; r++) {
        const srcRowOff = r * width + colStart;
        for (let c = 0; c < tileW; c++) {
          if (!Number.isNaN(band0Full[srcRowOff + c])) validPixels++;
        }
      }

      if (validPixels === 0) {
        skippedEmpty++;
        continue;
      }

      const tileBands = [];
      const bandMins = new Array(bandCount).fill(Infinity);
      const bandMaxs = new Array(bandCount).fill(-Infinity);

      for (let b = 0; b < bandCount; b++) {
        const srcBand = stripRasters[b];
        const dstBand = new Float32Array(tileW * tileH);
        for (let r = 0; r < tileH; r++) {
          const srcOff = r * width + colStart;
          const dstOff = r * tileW;
          for (let c = 0; c < tileW; c++) {
            const v = srcBand[srcOff + c];
            dstBand[dstOff + c] = v;
            if (!Number.isNaN(v)) {
              if (v < bandMins[b]) bandMins[b] = v;
              if (v > bandMaxs[b]) bandMaxs[b] = v;
              if (v < globalMin[b]) globalMin[b] = v;
              if (v > globalMax[b]) globalMax[b] = v;
            }
          }
        }
        tileBands.push(dstBand);
      }

      const tileWest = Number((originX + colStart * resX).toFixed(10));
      const tileEast = Number((originX + colEnd * resX).toFixed(10));
      const tileNorth = Number((originY + rowStart * resY).toFixed(10));
      const tileSouth = Number((originY + rowEnd * resY).toFixed(10));

      const tifBuffer = encodeMultibandGeoTiff({
        width: tileW,
        height: tileH,
        bands: tileBands,
        originX: tileWest,
        originY: tileNorth,
        pixelScaleX: Math.abs(resX),
        pixelScaleY: Math.abs(resY),
        bandMins,
        bandMaxs,
      });

      const id = `r${String(tr).padStart(2, '0')}_c${String(tc).padStart(2, '0')}`;
      const fileName = `wc21_mex_${id}.tif`;
      const relPath = `data/worldclim21/tiles/${fileName}`;
      fs.writeFileSync(path.join(TILES_DIR, fileName), tifBuffer);

      totalBytes += tifBuffer.length;
      if (tifBuffer.length > maxTileBytes) maxTileBytes = tifBuffer.length;

      tilesIndex.push({
        id,
        row: tr,
        col: tc,
        path: relPath,
        width: tileW,
        height: tileH,
        colOffset: colStart,
        rowOffset: rowStart,
        bounds: {
          west: tileWest,
          south: tileSouth,
          east: tileEast,
          north: tileNorth,
        },
        validPixels,
        totalPixels: tileW * tileH,
        coveragePct: Number(((validPixels / (tileW * tileH)) * 100).toFixed(2)),
        sizeBytes: tifBuffer.length,
      });
    }
  }

  const indexObj = {
    schemaVersion: '1.0.0',
    dataset: 'WorldClim 2.1 Bioclimatic Variables (30 arc-seconds)',
    period: '1970-2000',
    isoCountry: 'MEX',
    sourceUrl: 'https://geodata.ucdavis.edu/climate/worldclim/2_1/tiles/iso/MEX_wc2.1_30s_bio.tif',
    sourceDocsUrl: 'https://worldclim.org/data/worldclim21.html',
    bioclimDocsUrl: 'https://www.worldclim.org/data/bioclim.html',
    sourceLastModified: '2021-11-19T20:10:39Z',
    sourceCorsAllowed: false,
    sourceRangeSupported: true,
    generatedAt: new Date().toISOString(),
    crs: 'EPSG:4326',
    crsName: 'WGS 84',
    rasterType: 'PixelIsArea',
    resolutionArcSec: 30,
    resolutionDeg: Math.abs(resX),
    approxResolutionMetersAtEquator: 927.67,
    width,
    height,
    bandCount,
    bandOrder: BAND_DESCRIPTIONS,
    dataType: 'Float32',
    scaleFactor: 1,
    offset: 0,
    noDataValue: 'NaN',
    compression: 'DEFLATE',
    predictor: 3,
    interleave: 'BAND',
    tileSizePx: TILE_SIZE_PX,
    tileSizeDeg: Number((TILE_SIZE_PX * Math.abs(resX)).toFixed(6)),
    bounds: {
      west: westAll,
      south: southAll,
      east: eastAll,
      north: northAll,
    },
    bandStats: BAND_DESCRIPTIONS.map((name, b) => ({
      band: b + 1,
      name,
      min: Number(globalMin[b].toFixed(6)),
      max: Number(globalMax[b].toFixed(6)),
    })),
    summary: {
      totalGridCells: nCols * nRows,
      tileCount: tilesIndex.length,
      skippedOceanTiles: skippedEmpty,
      totalSizeBytes: totalBytes,
      totalSizeMB: Number((totalBytes / (1024 * 1024)).toFixed(2)),
      maxTileSizeBytes: maxTileBytes,
      maxTileSizeMB: Number((maxTileBytes / (1024 * 1024)).toFixed(2)),
      githubPagesSingleFileLimitMB: 100,
      githubPagesSiteLimitMB: 1024,
      withinGitHubPagesLimits: maxTileBytes < 100 * 1024 * 1024 && totalBytes < 900 * 1024 * 1024,
    },
    tiles: tilesIndex,
  };

  fs.writeFileSync(path.join(OUT_DIR, 'index.json'), JSON.stringify(indexObj, null, 2));

  console.log(`\n=== Generación completada en ${((Date.now() - tStart) / 1000).toFixed(1)}s ===`);
  console.log(`Bloques generados: ${tilesIndex.length} (omitidos 100% océano: ${skippedEmpty})`);
  console.log(`Tamaño total: ${(totalBytes / (1024 * 1024)).toFixed(2)} MB | Bloque máximo: ${(maxTileBytes / (1024 * 1024)).toFixed(2)} MB`);

  // Verificación bit a bit contra el archivo original en 8 puntos de México + océano
  const checkPoints = [
    { name: 'CDMX Zócalo', lat: 19.432608, lng: -99.133209 },
    { name: 'Xalapa, Ver.', lat: 19.5438, lng: -96.9102 },
    { name: 'Monterrey, N.L.', lat: 25.6866, lng: -100.3161 },
    { name: 'Mérida, Yuc.', lat: 20.9674, lng: -89.5926 },
    { name: 'Mexicali, B.C.', lat: 32.6245, lng: -115.4523 },
    { name: 'Oaxaca, Oax.', lat: 17.0732, lng: -96.7266 },
    { name: 'Tijuana, B.C.', lat: 32.5149, lng: -117.0382 },
    { name: 'Tapachula, Chis.', lat: 14.9069, lng: -92.2618 },
    { name: 'Cancún, Q. Roo', lat: 21.1619, lng: -86.8515 },
    { name: 'Golfo de México (agua)', lat: 21.0, lng: -94.0 },
  ];

  console.log('\n=== Verificación bit a bit (Bloque GeoTIFF vs MEX_wc2.1_30s_bio.tif original) ===');
  let mismatches = 0;
  for (const pt of checkPoints) {
    const col = Math.floor((pt.lng - originX) / resX);
    const row = Math.floor((pt.lat - originY) / resY);
    const origRasters = await img.readRasters({ window: [col, row, col + 1, row + 1] });
    const origVals = Array.from({ length: bandCount }, (_, b) => origRasters[b][0]);

    const tile = tilesIndex.find(
      (t) =>
        pt.lng >= t.bounds.west &&
        pt.lng < t.bounds.east &&
        pt.lat <= t.bounds.north &&
        pt.lat > t.bounds.south
    );

    if (!tile) {
      const allNaN = origVals.every((v) => Number.isNaN(v));
      console.log(`  ${pt.name}: sin bloque (océano) | original todo NaN = ${allNaN}`);
      if (!allNaN) mismatches++;
      continue;
    }

    const tileBuf = fs.readFileSync(path.join(OUT_DIR, '..', tile.path.replace(/^data\//, '')));
    const tileTiff = await fromArrayBuffer(
      tileBuf.buffer.slice(tileBuf.byteOffset, tileBuf.byteOffset + tileBuf.byteLength)
    );
    const tileImg = await tileTiff.getImage(0);
    const [tox, toy] = tileImg.getOrigin();
    const [trx, try_] = tileImg.getResolution();
    const tcol = Math.floor((pt.lng - tox) / trx);
    const trow = Math.floor((pt.lat - toy) / try_);
    const tileRasters = await tileImg.readRasters({ window: [tcol, trow, tcol + 1, trow + 1] });
    const tileVals = Array.from({ length: bandCount }, (_, b) => tileRasters[b][0]);

    let exact = true;
    for (let b = 0; b < bandCount; b++) {
      if (!Object.is(origVals[b], tileVals[b])) {
        exact = false;
        mismatches++;
        console.error(`  MISMATCH ${pt.name} BIO${b + 1}: orig=${origVals[b]} vs tile=${tileVals[b]}`);
      }
    }
    console.log(
      `  ${pt.name} -> ${tile.id} (col=${tcol}, row=${trow}) | exact=${exact} | BIO1=${tileVals[0].toFixed(3)}°C, BIO12=${tileVals[11]}mm, BIO14=${tileVals[13]}mm`
    );
  }

  if (mismatches > 0) {
    throw new Error(`Se detectaron ${mismatches} discrepancias en la verificación bit a bit.`);
  }
  console.log('VERIFICACIÓN BIT A BIT 100% EXITOSA (0 discrepancias).');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
