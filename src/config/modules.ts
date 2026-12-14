export type AppModuleId = 'territorial' | 'climate' | 'relief' | 'hydrology';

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
    id: 'territorial',
    label: 'Análisis Territorial y Geodesia',
    shortLabel: 'Territorial',
    description: 'Coordenadas DD/DMS/UTM, altitud m s.n.m., localidades cercanas y rutas terrestres',
  },
  {
    id: 'climate',
    label: 'Módulo Climatológico',
    shortLabel: 'Climatología',
    description: 'Clasificación Köppen-Enriqueta García, comparación con estación de referencia y climograma',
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
] as const;
