# Auditoría Científica y Técnica — GEOINTEGRAL (Análisis Territorial)

Este documento registra los hallazgos, correcciones algorítmicas, mejoras de trazabilidad y pruebas automatizadas de validación implementadas sobre el código fuente de **GEOINTEGRAL (Análisis Territorial)**, conservando íntegramente los cuatro módulos de la aplicación (`Territorial`, `Climatología`, `Relieve` e `Hidrología`), los visores 2D y 3D, todos los flujos de exportación y la compatibilidad estática con GitHub Pages sin claves API ni dependencias comerciales.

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

## 5. Módulo Hidrología y Cuencas (CONAGUA, OSM Overpass y GloFAS v4)

### Modificaciones implementadas
- **Actualización oficial CONAGUA (DOF 28 dic 2023 + referencia histórica DOF 21 sep 2020)**:
  - Se conservaron los 757 registros históricos de disponibilidad superficial del **Acuerdo DOF 21 de septiembre de 2020** (`availabilityByYear['2020']`) y se incorporaron íntegros los valores oficiales vigentes del **Acuerdo DOF 28 de diciembre de 2023** (`https://www.dof.gob.mx/nota_detalle.php?codigo=5712948&fecha=28/12/2023`, NOM-011-CONAGUA-2015) para las **757/757 cuencas** (`availabilityByYear['2023']`), incluyendo las 27 cuencas de la RH 24 Río Bravo publicadas en bloques colectivos bajo el Tratado Internacional de Aguas de 1944 (*Seis Tributarios* y *Medio Bravo*, marcadas con `grouped: true` y su nota DOF).
  - Se incorporó un selector interactivo de año de referencia (`DOF 2023 (Vigente)` vs. `DOF 2020 (Histórico)`) y la variación histórica `Δ 2023 vs. 2020`.
- **Corrección y validación topológica integral (`39 → 0` geometrías inválidas)**:
  - Las 39 autointersecciones detectadas en el catálogo anterior fueron eliminadas reconstruyendo las geometrías desde el WFS oficial de CONAFOR IDEFOR (`geonode:cuencas_disp2020_ll`) mediante simplificación adaptativa que preserva topología (`eps = 0.0055°`, ~610 m, 4 decimales), desenredo de autointersecciones y orientación RFC 7946.
  - Todos los registros `MultiPolygon` (762 polígonos totales en las 757 cuencas) y sus anillos se preservan íntegros y se documenta explícitamente que la capa corresponde a **cartografía generalizada de encuadre regional** y no a cartografía de detalle 1:50,000.
- **Identificación espacial explícita de cuencas (`findConaguaBasinAtPoint`)**:
  - Distingue estrictamente entre **pertenencia geométrica efectiva** (`exact_containment`, `distanceToBoundaryKm = 0`) y **asignación aproximada limítrofe/costera** (`border_proximity_approx`, únicamente cuando el punto se ubica a ≤ 2 km del contorno generalizado). Los puntos fuera de ese umbral devuelven `null` sin asignaciones silenciosas.
  - Se aclaró en UI y exportaciones que `subId`/`subNom` son atributos administrativos del catálogo DOF 2020 y **no** una delimitación independiente de subcuencas INEGI SIATL 1:50,000.
- **Recorte analítico exacto y densidad de drenaje (`clipPolylineToCircle`)**:
  - Cada corriente recuperada de OpenStreetMap Overpass se intersecta analíticamente contra el círculo de estudio en coordenadas métricas locales WGS84 (`getWgs84MetersPerDeg`), contabilizando exclusivamente `lengthInsideCircleKm` dentro del círculo y distinguiendo la **densidad de red cartografiada en OSM** de una densidad exhaustiva derivada de SIATL o de un MDE.
- **Distancias exactas punto-segmento y perímetro vs. centro**:
  - `pointToPolylineDistanceKm` calcula la distancia mínima exacta punto-segmento (`0 km` cuando una corriente atraviesa el punto de estudio, sin depender de la separación entre vértices).
  - Para cuerpos de agua se separan `distanceToPerimeterKm` (`0 km` dentro del espejo de agua fuera de islas) y `distanceToCenterKm`.
- **Reconstrucción de multipolígonos OSM, exclusión de islas y cortinas de presa lineales**:
  - `assembleWaysIntoRings` y `reconstructOsmMultipolygon` ensamblan relaciones `outer`/`inner`, restan la superficie de islas interiores (`areaHa = grossAreaHa - holesAreaHa`) y nunca cierran cortinas abiertas `waterway=dam`, manteniéndolas como `LineString` en visor, tabla y GeoJSON RFC 7946.
- **Límites Overpass, coherencia, cancelación, limitación de frecuencia y caché**:
  - Las estadísticas se calculan estrictamente sobre el conjunto canónico mostrado/exportado (`MAX_DISPLAY_WATERWAYS`, `MAX_DISPLAY_WATER_BODIES`), informando siempre `recuperados / mostrados / exportados` y el límite de consulta Overpass.
  - Se incorporó `AbortController` + guardia secuencial (`requestSeqRef`) contra condiciones de carrera, limitación de frecuencia (`1200 ms`) y caché en memoria con TTL de 5 min.
- **Caudal fluvial modelado GloFAS v4**:
  - Etiquetado explícitamente como **caudal modelado** (distinto de estaciones hidrométricas BANDAS), con representación de la **celda efectiva (~0.05° × ~0.05°)** en mapa 2D, mapa exportado y GeoJSON, distancia y rumbo desde el sitio, separación estricta entre histórico modelado (30 d) y pronóstico (7 d), banda de incertidumbre del ensamble (**P25–P75**, **Min–Max**, mediana), conteo de días válidos y advertencia expresa de que GloFAS por sí solo **no permite clasificar un sitio como zona inundable**.
- **Exportación cartográfica dedicada a 300 DPI y coherencia entre formatos**:
  - Se implementó `exportHydrologyMap.ts` (PNG real a 300 DPI con chunk `pHYs` y embebido en `exportHydrologyPdf.ts`), dibujando cuenca CONAGUA, red OSM recortada, cuerpos de agua con islas excluidas, celda GloFAS, capa GeoJSON/KML importada, grilla, norte, escala, leyenda y aviso explícito cuando capas WMS externas con restricción CORS son sustituidas por vectores locales autorizados.
- **Integración continua en GitHub Actions (`.github/workflows/deploy.yml`)**:
  - Se añadieron verificación de tipos TypeScript (`bun run lint`) y ejecución de pruebas científicas (`npm test`) antes de compilar y publicar en GitHub Pages.

---

## 5 bis. Ampliación del Módulo Climatológico a Análisis Climatológico y Bioclimático

El módulo climatológico se amplió a **«Análisis Climatológico y Bioclimático»** sin alterar los módulos de Hidrología, Geodesia ni Relieve, ni introducir claves API o servicios de pago:

- **Clasificaciones climáticas independientes**:
  - Se añadió el clasificador internacional **Köppen-Geiger (Peel et al., 2007)** (`classifyKoppenGeiger` en `src/utils/bioclimate/bioclimateAnalysis.ts`), sensible al hemisferio, mostrado de forma separada a **Köppen modificado por Enriqueta García (México)** (conservando la alerta territorial `SITIO FUERA DEL TERRITORIO DONDE EL SISTEMA ADAPTADO ES VÁLIDO`) y estrictamente separado de los índices de aridez.
- **Diagramas e indicadores ombrotérmicos**:
  - Se conservó el climograma convencional y se incorporaron los diagramas interactivos de **Bagnouls-Gaussen** ($P = 2T$) y **Walter-Lieth** (escala $P = 2T$ hasta $100\,\text{mm}$ y compresión $1:10$ por encima de $100\,\text{mm}$ con área azul oscura para precipitación abundante, rayado vertical para periodos húmedos y punteado cálido para periodos secos).
  - Por rigor metodológico, **no se representan barras de heladas** en Walter-Lieth al no disponerse de series completas de temperaturas mínimas diarias absolutas.
  - Se calculan automáticamente los 8 indicadores ombrotérmicos (meses secos/no secos, porcentaje anual, periodos secos con continuidad cíclica diciembre–enero, duración máxima consecutiva, mes de mayor déficit, déficit mensual $\max(0, 2T - P)$ y acumulado anual), documentando el tratamiento de la igualdad $P = 2T$ (seco), las temperaturas $T < 0\,^\circ\text{C}$ y aclarando que el déficit ombrotérmico **no equivale a un déficit hídrico físico del suelo**.
- **Evapotranspiración de referencia / potencial ($\text{ET}_0 / \text{ETP}$) sin sustitución silenciosa**:
  - En Open-Meteo (`era5_seamless`, 1991–2020) se recupera `et0_fao_evapotranspiration` diaria y se agrega primero como total mensual por año calendario antes de promediar los años válidos (`aggregateMonthlyEt0FromDailySeries`, mínimo 25 años válidos).
  - En NASA POWER (`MERRA-2`) la serie directa $\text{ET}_0$ FAO-56 se reporta explícitamente como `N/D` sin sustitución silenciosa.
  - Se implementan dos métodos alternativos seleccionables de forma explícita: **Thornthwaite (1948)** (con corrección fotoperiódica $K$ por latitud y ajuste de Willmott para $T \ge 26.5\,^\circ\text{C}$) y **Hargreaves-Samani (1985)** (con radiación extraterrestre $R_a$ FAO-56 y advertencia obligatoria cuando $T_{\max}/T_{\min}$ provienen de estimaciones derivadas de NASA POWER).
- **Índices de aridez climática independientes**:
  - **De Martonne**: $I_{\text{DM}} = P / (T + 10)$ ($\text{mm}/^\circ\text{C}$, válido solo para $T > -10\,^\circ\text{C}$).
  - **Lang**: $I_L = P / T$ ($\text{mm}/^\circ\text{C}$, válido solo para $T > 0\,^\circ\text{C}$).
  - **UNEP**: $\text{AI} = P / \text{ETP}$ (adimensional, válido solo para $\text{ETP} > 0$, umbrales exactos $<0.05$, $0.05\text{–}<0.20$, $0.20\text{–}<0.50$, $0.50\text{–}<0.65$, $\ge 0.65$).
  - Se incluye la advertencia conceptual obligatoria distinguiendo **aridez climática** (rasgo permanente) de **sequía meteorológica** (anomalía temporal).
- **Referencia cartográfica opcional Global AI & PET Database v3 (`1970–2000`)**:
  - Sin inventar URLs ni valores, el usuario puede consultar un archivo GeoTIFF local o una URL COG propia (`src/utils/bioclimate/globalAridityGeoTiff.ts`), muestreando el píxel exacto en el navegador con `geotiff` + `proj4`, aplicando el factor de escala oficial (`0.0001` para `AI v3`), detectando `NoData` y contrastando explícitamente el periodo cartográfico `1970–2000` frente a las normales activas `1991–2020`.
- **Balance hídrico climático mensual ($\text{BH} = P - \text{ETP}$)**:
  - Calcula déficit hídrico potencial $\max(0, \text{ETP} - P)$, excedente potencial $\max(0, P - \text{ETP})$, acumulados anuales y periodos consecutivos de déficit (incluyendo cruce diciembre–enero), con dos gráficos interactivos y advertencia explícita de que **no es un balance hídrico del suelo** (no modela capacidad de campo, escorrentía ni recarga).
- **Exportaciones de alta resolución (300 / 600 DPI)**:
  - PNG a **300 DPI** y **600 DPI** con chunk `pHYs` real para climograma, Bagnouls-Gaussen, Walter-Lieth y balance hídrico (`src/utils/bioclimate/bioclimateChartRenderer.ts`), **CSV bioclimático completo** (`src/utils/bioclimate/bioclimateExports.ts`) e **informe PDF bioclimático a 300 DPI** (`src/utils/climatePdfExport.ts`).

---

## 6. Validación Automatizada y Comparación contra QGIS / GDAL / PROJ

Se implementó y amplió la suite de pruebas **`tests/scientificValidation.test.ts`** ejecutable mediante `npm test` (`tsx --test tests/scientificValidation.test.ts`).

### Resultados verificados (`49 / 49` pruebas superadas, `0` fallos)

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
| 10 | Hidrología: 757 cuencas CONAGUA (DOF 2023/2020), topología 0/757 inválidas, identificación exacta vs. aproximada, recorte circular ($L=2\,\text{km}$, $D=2/\pi$), dist. punto-segmento $=0$, multipolígono OSM con isla, presa `LineString`, consultas sin datos y coherencia CSV/GeoJSON/GloFAS | DOF 28/12/2023, OGC Simple Features / RFC 7946 | `0/757` geometrías inválidas; `757/757` DOF 2023 y 2020; recorte exacto $2.0\,\text{km}$; isla restada ($400 - 100 = 300\,\text{ha}$); presa conservada como `LineString`; `no_data` sin ceros ficticios |
| 11 | Bioclimatología: meses secos ($P \le 2T$, $P=2T$, $T<0$), escala $P=2T$ y compresión Walter-Lieth $1:10$, cruce cíclico Dic–Ene, umbrales y dominios inválidos De Martonne / Lang / UNEP, agregación $\text{ET}_0$ FAO-56 y cero sustitución silenciosa, balance hídrico $\text{BH}=P-\text{ETP}$, muestreo GeoTIFF real Global AI v3 (`0.0001` y `NoData`), Köppen-Geiger y coherencia CSV | Bagnouls-Gaussen (1953), Walter-Lieth (1960), De Martonne (1926), Lang (1915), UNEP (1997), Allen et al. (1998), Peel et al. (2007), Zomer et al. (2022) | Verificación exacta de umbrales, dominios inválidos (`null`), cruce Dic–Ene, `NoData`, factor `0.0001` y contraste `1970–2000` vs. `1991–2020` |

---

## 7. Alcance y Limitaciones No Verificables en Este Entorno

En cumplimiento del principio de transparencia científica, se declara expresamente aquello que **no puede verificarse** automáticamente en este entorno:

1. **Certificación oficial de estaciones del catálogo interno (`src/data/mexicoStations.ts`)**: Los valores de estaciones históricas embebidos en el repositorio no han sido cotejados automáticamente contra una API oficial en vivo del SMN/CONAGUA (inexistente como servicio REST público estable con CORS para GitHub Pages). Por ello, la aplicación los etiqueta explícitamente como **catálogo interno de referencia no certificado** y exige verificación documental directa para dictámenes oficiales.
2. **Servicios CONAGUA bloqueados por WAF/CORS (`sigagis.conagua.gob.mx`, `sina.conagua.gob.mx`, `BANDAS`, `REPDA`)**: Al tratarse de una aplicación estática desplegada en GitHub Pages sin servidor proxy, no es posible consultar en vivo presas SINA, estaciones hidrométricas BANDAS ni títulos REPDA. Asimismo, las capas OGC WMS externas (CONAFOR IDEFOR / INEGI SIATL) se visualizan en 2D pero bloquean lectura de píxeles en Canvas por política CORS; las exportaciones PNG/PDF sustituyen dichas capas por los vectores locales autorizados e informan explícitamente al usuario.
3. **Cartografía generalizada de cuencas vs. detalle 1:50,000**: El archivo local `public/data/conagua_cuencas_2020.json` cuenta con topología 100% válida (`0/757` inválidas) pero está simplificado con tolerancia `~610 m` para mantener compatibilidad y rapidez en navegador estático; es apto para encuadre regional, pero para delimitación de detalle debe importarse cartografía oficial 1:50,000 (INEGI SIATL / CONAGUA) en GeoJSON o KML.
4. **Disponibilidad en vivo de servicios externos (Open-Meteo, NASA POWER, AWS Terrain Tiles, Overpass OSM)**: Las pruebas automatizadas validan las ecuaciones, la topología, el recorte analítico, la reconstrucción geométrica y los casos sintéticos sin depender de llamadas de red externas.
5. **Ejecución nativa de binarios QGIS/GDAL**: En este entorno Node.js no se encuentran instalados los binarios de escritorio de QGIS ni `gdaldem`. Las transformaciones UTM sí se contrastaron en tiempo de ejecución contra **PROJ (`proj4`)**, mientras que morfometría, GeoKeys de GeoTIFF y geometría hidrológica se validaron contra sus definiciones matemáticas exactas y validadores topológicos estrictos.

---

## 8. Archivos Modificados / Creados

- **Climatología y Bioclimatología**: `src/types.ts`, `src/types/bioclimate.ts` (nuevo), `src/config/modules.ts`, `src/data/mexicoStations.ts`, `src/utils/enriquetaGarcia.ts`, `src/utils/climateAndElevation.ts`, `src/utils/bioclimate/bioclimateAnalysis.ts` (nuevo), `src/utils/bioclimate/globalAridityGeoTiff.ts` (nuevo), `src/utils/bioclimate/bioclimateChartRenderer.ts` (nuevo), `src/utils/bioclimate/bioclimateExports.ts` (nuevo), `src/components/bioclimate/OmbrothermicDiagramsPanel.tsx` (nuevo), `src/components/bioclimate/AridityPanel.tsx` (nuevo), `src/components/bioclimate/WaterBalancePanel.tsx` (nuevo), `src/components/ClimogramChart.tsx`, `src/components/ClimatePanel.tsx`, `src/components/modules/ClimateModule.tsx`, `src/utils/climatePdfExport.ts`, `src/utils/exportReport.ts`.
- **Topografía, Superficies y Perfiles**: `src/types/terrain.ts`, `src/utils/terrain/terrainMath.ts`, `src/utils/terrain/terrainAnalysisCore.ts` (nuevo), `src/workers/terrainAnalysis.worker.ts`, `src/utils/terrain/terrariumTileStore.ts`, `src/utils/terrain/geotiffLoader.ts`, `src/utils/terrain/palettes.ts`, `src/utils/terrain/leafletTerrainOverlay.ts`, `src/utils/terrain/terrainService.ts`, `src/utils/terrain/terrainExports.ts`, `src/hooks/useReliefAnalysis.ts`, `src/components/LeafletMap.tsx`, `src/components/terrain/Terrain3DMap.tsx`, `src/components/modules/ReliefModule.tsx`, `src/App.tsx`.
- **Hidrología y Cuencas**: `public/data/conagua_cuencas_2020.json` (actualizado DOF 2023 + topología reparada), `src/types/hydrology.ts`, `src/utils/hydrology/hydrologyService.ts`, `src/utils/hydrology/exportHydrologyMap.ts` (nuevo), `src/utils/hydrology/exportHydrologyPdf.ts`, `src/hooks/useHydrologyAnalysis.ts`, `src/components/modules/HydrologyModule.tsx`, `src/components/LeafletMap.tsx`, `src/components/MapSection.tsx`, `src/App.tsx`.
- **Validación, CI y Documentación**: `package.json`, `.github/workflows/deploy.yml`, `tests/scientificValidation.test.ts`, `AUDITORIA_CIENTIFICA.md`.
