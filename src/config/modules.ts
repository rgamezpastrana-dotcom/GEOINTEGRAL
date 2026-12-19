export type AppModuleId =
  | 'aoi'
  | 'territorial'
  | 'climate'
  | 'relief'
  | 'hydrology'
  | 'worldclim';

export interface AppModuleDefinition {
  id: AppModuleId;
  label: string;
  shortLabel: string;
  description: string;
}

/**
 * Registro central de módulos temáticos de la aplicación.
 * Para incorporar módulos adicionales (p. ej. Edafología, Uso de Suelo o Riesgos),
 * basta con añadir su identificador a AppModuleId, registrarlo aquí y montar su componente en App.tsx.
 */
export const APP_MODULES: readonly AppModuleDefinition[] = [
  {
    id: 'aoi',
    label: 'Área de estudio (AOI)',
    shortLabel: 'Área de estudio',
    description:
      'Delimitación centralizada del área de estudio por sitio y buffer geodésico, dibujo en mapa, importación vectorial (GeoJSON/KML/KMZ/Shapefile) o unidades territoriales oficiales (INEGI, CONANP, CONAGUA)',
  },
  {
    id: 'territorial',
    label: 'Análisis Territorial y Geodesia',
    shortLabel: 'Territorial',
    description: 'Coordenadas DD/DMS/UTM, altitud m s.n.m., localidades cercanas y rutas terrestres',
  },
  {
    id: 'climate',
    label: 'Análisis Climatológico y Bioclimático',
    shortLabel: 'Climatología',
    description: 'Köppen-Geiger, Enriqueta García, diagramas ombrotérmicos, aridez (De Martonne, Lang, UNEP) y balance hídrico climático',
  },
  {
    id: 'relief',
    label: 'Relieve y Análisis Topográfico',
    shortLabel: 'Relieve',
    description: 'Modelos Digitales de Elevación (AWS Terrarium / GeoTIFF INEGI), 12 capas morfométricas, superficies, perfiles y 3D',
  },
  {
    id: 'hydrology',
    label: 'Hidrología y Cuencas',
    shortLabel: 'Hidrología',
    description: 'Regiones hidrológicas, cuencas y disponibilidad CONAGUA (DOF 2020), capas WMS oficiales, redes hidrográficas, cuerpos de agua y caudal GloFAS',
  },
  {
    id: 'worldclim',
    label: 'Caracterización bioclimática – WorldClim 2.1',
    shortLabel: 'WorldClim 2.1',
    description: '19 variables bioclimáticas WorldClim 2.1 (1970–2000, 30" ≈ 1 km), visualización cartográfica, estadísticas zonales, extracción masiva y exportación GeoTIFF',
  },
] as const;
