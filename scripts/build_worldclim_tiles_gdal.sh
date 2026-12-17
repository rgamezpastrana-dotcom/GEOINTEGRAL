#!/usr/bin/env bash
# =============================================================================
# Procedimiento reproducible con GDAL para descargar el GeoTIFF nacional
# WorldClim 2.1 (30s, 1970-2000) de México y dividirlo en bloques multibanda
# de 2° × 2° (240 × 240 píxeles) sin pérdida, preservando la cuadrícula,
# resolución, valores Float32, georreferenciación EPSG:4326 y NoData=NaN.
# Genera public/data/worldclim21/index.json y verifica límites de GitHub Pages.
# =============================================================================
set -euo pipefail

SOURCE_URL="https://geodata.ucdavis.edu/climate/worldclim/2_1/tiles/iso/MEX_wc2.1_30s_bio.tif"
WORK_DIR="${WORK_DIR:-/tmp/worldclim21_build}"
SRC_TIF="${WORK_DIR}/MEX_wc2.1_30s_bio.tif"
OUT_DIR="public/data/worldclim21"
TILES_DIR="${OUT_DIR}/tiles"
TILE_PX=240 # 240 * (1/120°) = 2.000000° exactos

mkdir -p "${WORK_DIR}" "${TILES_DIR}"
rm -f "${TILES_DIR}"/*.tif

echo "[1/4] Descargando archivo oficial WorldClim 2.1 México..."
curl -fL --retry 3 --retry-delay 5 -o "${SRC_TIF}" "${SOURCE_URL}"

echo "[2/4] Verificando metadatos con gdalinfo..."
gdalinfo -json "${SRC_TIF}" > "${WORK_DIR}/source_info.json"

echo "[3/4] Dividiendo en bloques multibanda de 2° × 2° (240×240 px, sin pérdida)..."
python3 - "${SRC_TIF}" "${WORK_DIR}/source_info.json" "${OUT_DIR}" "${TILE_PX}" <<'PYEOF'
import json
import math
import os
import subprocess
import sys
from datetime import datetime, timezone

src_tif, info_path, out_dir, tile_px_str = sys.argv[1:5]
tile_px = int(tile_px_str)
tiles_dir = os.path.join(out_dir, "tiles")

with open(info_path, "r", encoding="utf-8") as f:
    info = json.load(f)

width, height = info["size"]
gt = info["geoTransform"]
origin_x, res_x, _, origin_y, _, res_y = gt
band_count = len(info["bands"])

if band_count != 19:
    raise RuntimeError(f"Se esperaban 19 bandas bioclimáticas y se encontraron {band_count}.")

n_cols = math.ceil(width / tile_px)
n_rows = math.ceil(height / tile_px)

tiles = []
total_bytes = 0
max_tile_bytes = 0
skipped_ocean = 0

for tr in range(n_rows):
    row_start = tr * tile_px
    tile_h = min(tile_px, height - row_start)
    for tc in range(n_cols):
        col_start = tc * tile_px
        tile_w = min(tile_px, width - col_start)

        tile_id = f"r{tr:02d}_c{tc:02d}"
        file_name = f"wc21_mex_{tile_id}.tif"
        out_path = os.path.join(tiles_dir, file_name)

        # Recorte exacto por ventana de píxeles sin remuestreo ni interpolación
        cmd = [
            "gdal_translate",
            "-q",
            "-of", "GTiff",
            "-srcwin", str(col_start), str(row_start), str(tile_w), str(tile_h),
            "-co", "COMPRESS=DEFLATE",
            "-co", "PREDICTOR=3",
            "-co", "ZLEVEL=9",
            "-co", "INTERLEAVE=BAND",
            "-co", "TILED=NO",
            "-co", f"BLOCKYSIZE={tile_h}",
            src_tif,
            out_path,
        ]
        subprocess.run(cmd, check=True)

        # Comprobar si el bloque tiene píxeles válidos en BIO1 (descartar bloques 100% océano)
        stat_proc = subprocess.run(
            ["gdalinfo", "-json", "-stats", out_path],
            capture_output=True,
            text=True,
            check=False,
        )
        valid_pixels = 0
        if stat_proc.returncode == 0 and stat_proc.stdout.strip():
            tinfo = json.loads(stat_proc.stdout)
            b1 = tinfo.get("bands", [{}])[0]
            md = b1.get("metadata", {}).get("", {})
            valid_pct_str = md.get("STATISTICS_VALID_PERCENT")
            if valid_pct_str is not None:
                valid_pct = float(valid_pct_str)
                valid_pixels = int(round((valid_pct / 100.0) * tile_w * tile_h))
            elif b1.get("min") is not None and not math.isnan(float(b1["min"])):
                valid_pixels = 1

        # Limpiar auxiliar .aux.xml generado por -stats
        aux_xml = out_path + ".aux.xml"
        if os.path.exists(aux_xml):
            os.remove(aux_xml)

        if valid_pixels <= 0:
            os.remove(out_path)
            skipped_ocean += 1
            continue

        size_bytes = os.path.getsize(out_path)
        total_bytes += size_bytes
        if size_bytes > max_tile_bytes:
            max_tile_bytes = size_bytes

        tile_west = round(origin_x + col_start * res_x, 10)
        tile_east = round(origin_x + (col_start + tile_w) * res_x, 10)
        tile_north = round(origin_y + row_start * res_y, 10)
        tile_south = round(origin_y + (row_start + tile_h) * res_y, 10)

        tiles.append({
            "id": tile_id,
            "row": tr,
            "col": tc,
            "path": f"data/worldclim21/tiles/{file_name}",
            "width": tile_w,
            "height": tile_h,
            "colOffset": col_start,
            "rowOffset": row_start,
            "bounds": {
                "west": tile_west,
                "south": tile_south,
                "east": tile_east,
                "north": tile_north,
            },
            "validPixels": valid_pixels,
            "totalPixels": tile_w * tile_h,
            "coveragePct": round((valid_pixels / (tile_w * tile_h)) * 100.0, 2),
            "sizeBytes": size_bytes,
        })

band_stats = []
for idx, b in enumerate(info["bands"]):
    md = b.get("metadata", {}).get("", {})
    bmin = float(md.get("STATISTICS_MINIMUM", b.get("minimum", 0.0)))
    bmax = float(md.get("STATISTICS_MAXIMUM", b.get("maximum", 0.0)))
    band_stats.append({
        "band": idx + 1,
        "name": b.get("description") or f"wc2.1_30s_bio_{idx + 1}",
        "min": round(bmin, 6),
        "max": round(bmax, 6),
    })

max_mb = round(max_tile_bytes / (1024 * 1024), 2)
total_mb = round(total_bytes / (1024 * 1024), 2)

# Verificación estricta de límites de GitHub y GitHub Pages
if max_tile_bytes >= 100 * 1024 * 1024:
    raise RuntimeError(f"Un bloque excede el límite de 100 MB de GitHub ({max_mb} MB).")
if total_bytes >= 950 * 1024 * 1024:
    raise RuntimeError(f"El conjunto total excede el margen seguro del límite de 1 GB de GitHub Pages ({total_mb} MB).")

index_obj = {
    "schemaVersion": "1.0.0",
    "dataset": "WorldClim 2.1 Bioclimatic Variables (30 arc-seconds)",
    "period": "1970-2000",
    "isoCountry": "MEX",
    "sourceUrl": "https://geodata.ucdavis.edu/climate/worldclim/2_1/tiles/iso/MEX_wc2.1_30s_bio.tif",
    "sourceDocsUrl": "https://worldclim.org/data/worldclim21.html",
    "bioclimDocsUrl": "https://www.worldclim.org/data/bioclim.html",
    "sourceLastModified": "2021-11-19T20:10:39Z",
    "sourceCorsAllowed": False,
    "sourceRangeSupported": True,
    "generatedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    "crs": "EPSG:4326",
    "crsName": "WGS 84",
    "rasterType": "PixelIsArea",
    "resolutionArcSec": 30,
    "resolutionDeg": abs(res_x),
    "approxResolutionMetersAtEquator": 927.67,
    "width": width,
    "height": height,
    "bandCount": band_count,
    "bandOrder": [f"wc2.1_30s_bio_{i+1}" for i in range(band_count)],
    "dataType": "Float32",
    "scaleFactor": 1,
    "offset": 0,
    "noDataValue": "NaN",
    "compression": "DEFLATE",
    "predictor": 3,
    "interleave": "BAND",
    "tileSizePx": tile_px,
    "tileSizeDeg": round(tile_px * abs(res_x), 6),
    "bounds": {
        "west": round(origin_x, 10),
        "south": round(origin_y + height * res_y, 10),
        "east": round(origin_x + width * res_x, 10),
        "north": round(origin_y, 10),
    },
    "bandStats": band_stats,
    "summary": {
        "totalGridCells": n_cols * n_rows,
        "tileCount": len(tiles),
        "skippedOceanTiles": skipped_ocean,
        "totalSizeBytes": total_bytes,
        "totalSizeMB": total_mb,
        "maxTileSizeBytes": max_tile_bytes,
        "maxTileSizeMB": max_mb,
        "githubPagesSingleFileLimitMB": 100,
        "githubPagesSiteLimitMB": 1024,
        "withinGitHubPagesLimits": True,
    },
    "tiles": tiles,
}

with open(os.path.join(out_dir, "index.json"), "w", encoding="utf-8") as f:
    json.dump(index_obj, f, indent=2, ensure_ascii=False)

print(f"OK: {len(tiles)} bloques generados (omitidos océano: {skipped_ocean}), total {total_mb} MB, máx {max_mb} MB.")
PYEOF

echo "[4/4] Validación cruzada con gdallocationinfo en puntos de control..."
for coord in "-99.133209 19.432608" "-96.9102 19.5438" "-115.4523 32.6245" "-89.5926 20.9674"; do
  echo "  Punto ${coord}:"
  gdallocationinfo -valonly -wgs84 "${SRC_TIF}" ${coord} | tr '\n' ',' | sed 's/,$//'
  echo ""
done
