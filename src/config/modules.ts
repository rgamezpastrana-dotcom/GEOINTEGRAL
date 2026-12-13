export type AppModuleId = 'territorial' | 'climate' | 'relief';

export interface AppModuleDefinition {
  id: AppModuleId;
  label: string;
  shortLabel: string;
  description: string;
}

/**
 * Registro central de módulos temáticos de la aplicación.
 * Para incorporar módulos adicionales (p. ej. Hidrología, Edafología, Uso de Suelo o Riesgos),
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
    description: 'Clasificación Köppen-Enriqueta García, doble verificación SMN/CONABIO y climograma',
  },
  {
    id: 'relief',
    label: 'Relieve y Análisis Topográfico',
    shortLabel: 'Relieve',
    description: 'Modelos Digitales de Elevación (AWS Terrarium / GeoTIFF INEGI), 12 capas morfométricas, superficies, perfiles y 3D',
  },
] as const;
