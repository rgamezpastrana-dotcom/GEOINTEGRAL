# Auditoría Científica y Técnica — GEOINTEGRAL (Análisis Territorial)

Este documento registra los hallazgos, correcciones algorítmicas, mejoras de trazabilidad y pruebas automatizadas de validación implementadas sobre el código fuente de **GEOINTEGRAL (Análisis Territorial)**, conservando íntegramente los tres módulos de la aplicación (`Territorial`, `Climatología` y `Relieve`), los visores 2D y 3D, todos los flujos de exportación y la compatibilidad estática con GitHub Pages sin claves API ni dependencias comerciales.

---

## 1. Módulo Climatológico

### Modificaciones implementadas
- **Denominación rigurosa**: Se sustituyó «Doble Verificación Conforme» por **«Comparación climática con estación de referencia»** en lógica, interfaz (`ClimatePanel.tsx`) y reportes PDF (`climatePdfExport.ts`, `exportReport.ts`).
- **Eliminación de puntuaciones arbitrarias**: Se eliminó `concordanceScore` y cualquier porcentaje de concordancia asignado cuando no existe una estación de referencia (`status: 'international'` / `categoricalMatch: 'no_reference_station'`).
- **Separación categórica vs. cuantitativa**:
  - `categoricalMatch`: clasifica estrictamente la relación entre grupos climáticos (`same_group`, `adjacent_group`, `different_group`, `no_reference_station`).
  - `quantitativeComparison`: reporta diferencias observables directas (`tempDiffC` en °C, `precipDiffMm` en mm, `precipDiffPct` en %, `ptDiff` y `altitudeDeltaMeters` en m).
- **Transparencia del catálogo interno de estaciones (`src/data/mexicoStations.ts`)**:
  - Cada estación incorpora `catalogOrigin: 'internal_reference_catalog'`, `documentaryReference`, `climatologicalPeriod`, `sourceUrl`, `consultedDate` y `provenanceStatus: 'unverified_internal_reference'`.
  - Se muestran avisos explícitos indicando que los registros provienen de un catálogo interno compilado y no constituyen datos certificados en vivo del SMN/CONAGUA.
- **Trazabilidad del reanálisis (`src/utils/climateAndElevation.ts`)**:
  - Se especifica explícitamente el modelo consultado en Open-Meteo (`era5_seamless`, combinando ERA5-Land ~9 km y ERA5 ~25 km).
  - Se calcula y reporta el número efectivo de años válidos por variable y por mes (`validYearsTemp`, `validYearsPrecip`, `validYearsHumidity` y rangos mínimo/máximo).
  - Las temperaturas máximas y mínimas derivadas de NASA POWER (`T2M ± T2M_RANGE / 2`) se marcan explícitamente (`tempRangeMethod: 'diurnal_range_derived'`) como estimaciones derivadas del rango diurno y no mediciones directas de termómetro de máxima/mínima.
- **Revisión de reglas de Enriqueta García (`src/utils/enriquetaGarcia.ts`)**:
  - Revisada frente a García, E. (2004), *Modificaciones al Sistema de Clasificación Climática de Köppen*, 5.ª ed., Serie Libros Núm. 6, Instituto de Geografía, UNAM:
    - Manejo consciente de hemisferio (invierno Ene–Feb–Mar en HN y Jul–Ago–Sep en HS; verano Jun–Sep en HN y Dic–Mar en HS).
    - Umbrales de aridez de Grupo B diferenciados por régimen (`w`: $r = 20(T+14)$; `x'`: $r = 20(T+7)$; `s`: $r = 20T$; `BW` si $P < r/2$; `BS0` si $P/T < 22.9$; `BS1` si $P/T \ge 22.9$).
    - Distinción rigurosa entre `A`, `A(C)` (semicálido del grupo A: $T_{\min} \ge 18^\circ\text{C}$ y $18 \le T \le 22^\circ\text{C}$), `(A)C` (semicálido del grupo C: $T > 18^\circ\text{C}$ y $T_{\min} < 18^\circ\text{C}$), `C`, `C(E)`, `ET(H)` y `EF`.

---

## 2. Módulo Topográfico y Morfometría

### Modificaciones implementadas
- **Desacoplamiento resolución de análisis vs. zoom de visualización**:
  - Se incorporó un selector explícito de resolución de análisis (`analysisZoom`: `auto`, `z11`, `z12`, `z13`, `z14`, `z15`) en `useReliefAnalysis.ts`, `terrainService.ts` y `ReliefModule.tsx`. El zoom del visor 2D/3D ya no altera los cálculos puntuales ni de superficie.
- **Diferenciación explícita de tres propiedades del MDE**:
  1. **Resolución nativa nominal** (p. ej. ~30 m en SRTM/Copernicus o píxel original del GeoTIFF).
  2. **Resolución efectiva de muestreo** (m/píxel en el nivel de análisis o tras remuestreo).
  3. **Exactitud vertical** (error altimétrico $\text{RMSE}_z$, independiente del tamaño horizontal de píxel).
- **Conservación del CRS proyectado nativo en GeoTIFFs**:
  - `geotiffLoader.ts` extrae `epsgCode` y expone `projectWgs84ToNative`. Con `preserveNativeProjectedGrid: true`, `extractRegionPadded` preserva la malla proyectada original en metros reales (`dxM`, `dyM` constantes) sin reproyectar previamente el ráster a WGS84.
- **Corrección de la exportación GeoTIFF (`terrainAnalysisCore.ts`, `terrainExports.ts`)**:
  - Anteriormente, matrices en Web Mercator (`EPSG:3857`) se etiquetaban como `EPSG:4326` sin reproyección.
  - `buildGeoTiffMetadataForSnapshot` ahora escribe las GeoKeys proyectadas reales (`GTModelTypeGeoKey: 1`, `ProjectedCSTypeGeoKey: 3857` o EPSG UTM/CCL del GeoTIFF).
  - Se añadió `reprojectWebMercatorSnapshotToWgs84`, que reproyecta y remuestrea efectivamente (bilineal con preservación estricta de NoData) a una malla uniforme `EPSG:4326` cuando el usuario solicita **GeoTIFF (WGS84)**.
- **Dos variantes de rugosidad (`TRI de Riley` vs. `Rugosidad RMS`)**:
  - $\text{TRI}_{\text{Riley}} = \sqrt{\sum_{i=1}^{8}(z_i - z_c)^2}$ (equivalente a `gdaldem TRI -alg Riley`, Riley et al., 1999).
  - $\text{RMS} = \sqrt{\frac{1}{N}\sum_{i=1}^{N}(z_i - z_c)^2}$ ($\text{TRI}_{\text{Riley}} / \sqrt{8}$ en ventana completa 3×3).
- **TPI multiescala (`computeMultiscaleTpiAt`)**:
  - Selector de radio $r \in \{1, 2, 3, 5, 10\}$ celdas (ventanas $3\times 3$ hasta $21\times 21$) disponible en capas temáticas, consultas puntuales y análisis de superficies.
- **Diferenciación de ventanas 3×3 completas vs. diferencias parciales en bordes**:
  - `compute3x3Morphometry` etiqueta cada celda con `windowCompleteness` (`complete_3x3`, `partial_edge`, `insufficient`) y `validNeighborsCount`. En análisis de superficies se contabilizan `completeWindowPixels` y `partialEdgePixels` por separado.

---

## 3. Análisis de Superficies

### Modificaciones implementadas
- **Preservación de anillos interiores (huecos) en GeoJSON y KML**:
  - `parseGeoJsonVectorText` y `parseKmlVectorText` (`terrainService.ts`) conservan todos los anillos `holes` en `PolygonWithHoles[]`.
  - Los huecos se respetan en el enmascaramiento ráster (`isPointInPolygonWithHoles`), en la visualización 2D (`LeafletMap.tsx`), en la visualización 3D (`Terrain3DMap.tsx`) y en la exportación gráfica PNG/PDF (`'evenodd'` en Canvas).
- **Cálculo de área de unión sin doble conteo (`computePolygonsUnionAreaM2`)**:
  - Se proyectan los polígonos mediante proyección equivalente autálica sobre el elipsoide WGS84 y se integra el área de la unión por barrido (*sweep-line*) en $Y$ fusionando intervalos horizontales solapados, evitando sumar dos veces regiones superpuestas y restando los huecos interiores.
- **Diferenciación de tres métricas de superficie + cobertura válida**:
  - **Superficie geométrica (unión)**: `areaKm2` / `areaHa`.
  - **Superficie con cobertura ráster**: `rasterCoveredAreaKm2` (`rasterCoveredPixels`).
  - **Superficie con datos válidos (sin NoData)**: `validDataAreaKm2` (`validPixels`).
  - **Porcentaje de cobertura válida**: `validCoveragePercent`.
- **Círculos geodésicos sobre el elipsoide WGS84**:
  - `buildCircleSelection` genera vértices mediante `destinationPointWgs84` (fórmula directa de Vincenty sobre WGS84, $a = 6\,378\,137\,\text{m}$, $f = 1/298.257223563$), eliminando la distorsión esférica/planar en latitudes medias y altas.

---

## 4. Perfiles Topográficos

### Modificaciones implementadas
- **Selector de intervalo de muestreo en metros y modalidad de análisis**:
  - Modalidades **Rápido** ($\le 250$ muestras) y **Detallado** ($\le 1200$ muestras), e intervalo configurable en metros (`Automático`, `10`, `25`, `50`, `100`, `250`, `500` m o personalizado) tanto para AWS Terrarium como para GeoTIFF local.
- **Trazabilidad real de muestreo**:
  - Se informan el número real de muestras (`totalSamplesCount`, `validSamplesCount`, `noDataSamplesCount`) y la separación real media entre muestras (`actualSpacingM`).
- **Separación estricta de distancia 3D vs. segmentos sin datos altimétricos**:
  - `total3DM` y `seg.surfaceLength3DM` acumulan únicamente los subtramos donde ambos extremos tienen cota válida.
  - Los subtramos con `NaN`/NoData se contabilizan aparte en `missingElevationHorizontalM` y `missingElevationSegmentsCount`, evitando sumar distancias horizontales planas dentro de la distancia 3D.

---

## 5. Validación Automatizada y Comparación contra QGIS / GDAL / PROJ

Se implementó la suite de pruebas **`tests/scientificValidation.test.ts`** ejecutable mediante `npm test` (`tsx --test tests/scientificValidation.test.ts`).

### Resultados verificados (`29 / 29` pruebas superadas, `0` fallos)

| Suite | Caso de prueba sintético / referencia | Referencia de comparación | Resultado |
|---|---|---|---|
| 1 | Superficie horizontal ($z = 500\,\text{m}$) | GDAL `gdaldem` / QGIS | Pendiente $0^\circ$, aspecto `null`, TRI Riley/RMS = $0$, TPI = $0$, curvaturas = $0$ |
| 2 | Planos inclinados N ($0^\circ$), S ($180^\circ$), E ($90^\circ$), O ($270^\circ$), $m = 0.5$ | Horn (1981) / GDAL `gdaldem slope/aspect/TRI` | Pendiente $= \arctan(0.5) \pm 10^{-5\circ}$, aspecto exacto $\pm 10^{-5\circ}$, $\text{TRI}_{\text{Riley}} = \sqrt{150}$, $\text{TRI}_{\text{RMS}} = \sqrt{18.75}$, razón $= \sqrt{8}$ |
| 3 | Superficie convexa y cóncava ($z = 500 \mp 0.002(x^2+y^2)$) | Zevenbergen & Thorne (1987) Ec. 16–17 | $C_{\text{gen}} = \pm 0.8$, $C_{\text{prof}} = \pm 0.4$, $C_{\text{plan}} = \mp 0.4$, identidad $C_{\text{gen}} = C_{\text{prof}} - C_{\text{plan}}$, TPI multiescala monótono |
| 4 | Depresión topográfica (dolina gaussiana) | Weiss (2001) / GDAL TPI | Pendiente $0^\circ$ en fondo, curvatura cóncava $< -0.5$, TPI negativo creciente con $r \in \{1, 3, 5\}$ |
| 5 | Ráster con NoData (3×3 parcial, 25% NoData en superficie, hueco en perfil) | Exclusión estricta de NoData | `partial_edge` sin sustitución por 0; superficie geométrica $4.0\,\text{km}^2$ vs. válida $3.0\,\text{km}^2$ ($75\%$); separación exacta de distancia 3D vs. tramos faltantes |
| 6 | Polígono con huecos (GeoJSON y KML), polígonos superpuestos y círculo WGS84 | WGS84 autálico y Vincenty directo | Huecos preservados y excluidos ($9999\,\text{m}$ trampa excluido); unión $= 1.5\times$ área individual sin doble conteo; error radial del círculo $< 0.05\,\text{m}$ en $19.4^\circ\text{N}$ y $60.2^\circ\text{N}$ |
| 7 | Transformaciones WGS84 → UTM (`toUTM`) en 10 sitios (México 11N–16N, Lima 18S, Santiago 19S, Noruega 32V, Svalbard 33X) | **PROJ (`proj4`)** | Concordancia $< 0.02\,\text{m}$ en Este y Norte contra PROJ en los 10 sitios |
| 8 | Series climatológicas (`Af`, `Aw(g)`, `A(C)`, `(A)C`, `C(w1)`, `C(E)`, `BW`, `BS0`, `BS1`, `ET(H)`, `EF`, Hemisferio Sur) y comparación con estación | García (2004, UNAM) | Clasificación consistente en los 12 perfiles; separación categórica vs. $\Delta T$, $\Delta P\,\text{mm}$, $\Delta P\,\%$; sin `concordanceScore` |
| 9 | Exportación GeoTIFF y reproyección `EPSG:3857` → `EPSG:4326` | Especificación GeoTIFF / GDAL | `ProjectedCSTypeGeoKey: 3857 / 32614` para proyectados; reproyección corrige sesgo no lineal de Mercator ($10^\circ\text{N}$–$50^\circ\text{N}$) y preserva NoData |

---

## 6. Alcance y Limitaciones No Verificables en Este Entorno

En cumplimiento del principio de transparencia científica, se declara expresamente aquello que **no puede verificarse** automáticamente en este entorno:

1. **Certificación oficial de estaciones del catálogo interno (`src/data/mexicoStations.ts`)**: Los valores de estaciones históricas embebidos en el repositorio no han sido cotejados automáticamente contra una API oficial en vivo del SMN/CONAGUA (inexistente como servicio REST público estable con CORS para GitHub Pages). Por ello, la aplicación los etiqueta explícitamente como **catálogo interno de referencia no certificado** y exige verificación documental directa para dictámenes oficiales.
2. **Disponibilidad en vivo de servicios externos (Open-Meteo, NASA POWER, AWS Terrain Tiles)**: Las pruebas automatizadas validan las ecuaciones, la lógica de agregación y los casos sintéticos sin depender de llamadas de red externas. La integridad puntual de las respuestas remotas depende de la disponibilidad de dichos servicios al momento de consulta por el usuario.
3. **Ejecución nativa de binarios QGIS/GDAL**: En este entorno de compilación JavaScript/Node.js no se encuentran instalados los binarios de escritorio de QGIS ni `gdaldem`. Las transformaciones UTM sí se contrastaron directamente en tiempo de ejecución contra la biblioteca **PROJ (`proj4`)**, mientras que pendiente (Horn, 1981), orientación, TRI de Riley (1999), TPI (Weiss, 2001), curvaturas (Zevenbergen & Thorne, 1987) y GeoKeys de GeoTIFF se validaron contra sus definiciones matemáticas exactas documentadas en GDAL/QGIS sobre superficies analíticas con solución cerrada.

---

## 7. Archivos Modificados / Creados

- **Climatología**: `src/types.ts`, `src/data/mexicoStations.ts`, `src/utils/enriquetaGarcia.ts`, `src/utils/climateAndElevation.ts`, `src/components/ClimatePanel.tsx`, `src/utils/climatePdfExport.ts`, `src/utils/exportReport.ts`.
- **Topografía, Superficies y Perfiles**: `src/types/terrain.ts`, `src/utils/terrain/terrainMath.ts`, `src/utils/terrain/terrainAnalysisCore.ts` (nuevo), `src/workers/terrainAnalysis.worker.ts`, `src/utils/terrain/terrariumTileStore.ts`, `src/utils/terrain/geotiffLoader.ts`, `src/utils/terrain/palettes.ts`, `src/utils/terrain/leafletTerrainOverlay.ts`, `src/utils/terrain/terrainService.ts`, `src/utils/terrain/terrainExports.ts`, `src/hooks/useReliefAnalysis.ts`, `src/components/LeafletMap.tsx`, `src/components/terrain/Terrain3DMap.tsx`, `src/components/modules/ReliefModule.tsx`, `src/App.tsx`.
- **Validación y Documentación**: `package.json` (`npm test`), `tests/scientificValidation.test.ts` (nuevo), `AUDITORIA_CIENTIFICA.md` (nuevo).
