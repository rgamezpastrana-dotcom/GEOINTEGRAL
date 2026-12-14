import type {
  ConaguaHydrologicRegionInfo,
  ConaguaRhaInfo,
  HydroWmsLayerDefinition,
} from '../types/hydrology';

/**
 * Catálogo oficial de las 37 Regiones Hidrológicas (RH) de México
 * establecidas por la Comisión Nacional del Agua (CONAGUA / SINA) y
 * utilizadas en los Acuerdos de Disponibilidad publicados en el Diario Oficial de la Federación.
 */
export const CONAGUA_HYDROLOGIC_REGIONS: Record<number, ConaguaHydrologicRegionInfo> = {
  1: { id: 1, code: 'RH01', name: 'Baja California Noroeste', vertiente: 'Pacífico' },
  2: { id: 2, code: 'RH02', name: 'Baja California Centro-Oeste', vertiente: 'Pacífico' },
  3: { id: 3, code: 'RH03', name: 'Baja California Suroeste', vertiente: 'Pacífico' },
  4: { id: 4, code: 'RH04', name: 'Baja California Noreste', vertiente: 'Pacífico' },
  5: { id: 5, code: 'RH05', name: 'Baja California Centro-Este', vertiente: 'Pacífico' },
  6: { id: 6, code: 'RH06', name: 'Baja California Sureste', vertiente: 'Pacífico' },
  7: { id: 7, code: 'RH07', name: 'Río Colorado', vertiente: 'Pacífico' },
  8: { id: 8, code: 'RH08', name: 'Sonora Norte', vertiente: 'Pacífico' },
  9: { id: 9, code: 'RH09', name: 'Sonora Sur', vertiente: 'Pacífico' },
  10: { id: 10, code: 'RH10', name: 'Sinaloa', vertiente: 'Pacífico' },
  11: { id: 11, code: 'RH11', name: 'Presidio-San Pedro', vertiente: 'Pacífico' },
  12: { id: 12, code: 'RH12', name: 'Lerma-Santiago', vertiente: 'Pacífico' },
  13: { id: 13, code: 'RH13', name: 'Río Huicicila', vertiente: 'Pacífico' },
  14: { id: 14, code: 'RH14', name: 'Río Ameca', vertiente: 'Pacífico' },
  15: { id: 15, code: 'RH15', name: 'Costa de Jalisco', vertiente: 'Pacífico' },
  16: { id: 16, code: 'RH16', name: 'Armería-Coahuayana', vertiente: 'Pacífico' },
  17: { id: 17, code: 'RH17', name: 'Costa de Michoacán', vertiente: 'Pacífico' },
  18: { id: 18, code: 'RH18', name: 'Balsas', vertiente: 'Pacífico' },
  19: { id: 19, code: 'RH19', name: 'Costa Grande de Guerrero', vertiente: 'Pacífico' },
  20: { id: 20, code: 'RH20', name: 'Costa Chica-Río Verde', vertiente: 'Pacífico' },
  21: { id: 21, code: 'RH21', name: 'Costa de Oaxaca', vertiente: 'Pacífico' },
  22: { id: 22, code: 'RH22', name: 'Tehuantepec', vertiente: 'Pacífico' },
  23: { id: 23, code: 'RH23', name: 'Costa de Chiapas', vertiente: 'Pacífico' },
  24: { id: 24, code: 'RH24', name: 'Bravo-Conchos', vertiente: 'Golfo de México y Mar Caribe' },
  25: { id: 25, code: 'RH25', name: 'San Fernando-Soto la Marina', vertiente: 'Golfo de México y Mar Caribe' },
  26: { id: 26, code: 'RH26', name: 'Pánuco', vertiente: 'Golfo de México y Mar Caribe' },
  27: { id: 27, code: 'RH27', name: 'Norte de Veracruz (Tuxpan-Nautla)', vertiente: 'Golfo de México y Mar Caribe' },
  28: { id: 28, code: 'RH28', name: 'Papaloapan', vertiente: 'Golfo de México y Mar Caribe' },
  29: { id: 29, code: 'RH29', name: 'Coatzacoalcos', vertiente: 'Golfo de México y Mar Caribe' },
  30: { id: 30, code: 'RH30', name: 'Grijalva-Usumacinta', vertiente: 'Golfo de México y Mar Caribe' },
  31: { id: 31, code: 'RH31', name: 'Yucatán Oeste (Campeche)', vertiente: 'Golfo de México y Mar Caribe' },
  32: { id: 32, code: 'RH32', name: 'Yucatán Norte (Yucatán)', vertiente: 'Golfo de México y Mar Caribe' },
  33: { id: 33, code: 'RH33', name: 'Yucatán Este (Quintana Roo)', vertiente: 'Golfo de México y Mar Caribe' },
  34: { id: 34, code: 'RH34', name: 'Cuencas Cerradas del Norte (Casas Grandes)', vertiente: 'Interior (Endorreica)' },
  35: { id: 35, code: 'RH35', name: 'Mapimí', vertiente: 'Interior (Endorreica)' },
  36: { id: 36, code: 'RH36', name: 'Nazas-Aguanaval', vertiente: 'Interior (Endorreica)' },
  37: { id: 37, code: 'RH37', name: 'El Salado', vertiente: 'Interior (Endorreica)' },
};

/**
 * Catálogo oficial de las 13 Regiones Hidrológico-Administrativas (RHA) / Organismos de Cuenca de CONAGUA.
 */
export const CONAGUA_RHA_CATALOG: Record<number, ConaguaRhaInfo> = {
  1: { id: 1, roman: 'I', name: 'Península de Baja California' },
  2: { id: 2, roman: 'II', name: 'Noroeste' },
  3: { id: 3, roman: 'III', name: 'Pacífico Norte' },
  4: { id: 4, roman: 'IV', name: 'Balsas' },
  5: { id: 5, roman: 'V', name: 'Pacífico Sur' },
  6: { id: 6, roman: 'VI', name: 'Río Bravo' },
  7: { id: 7, roman: 'VII', name: 'Cuencas Centrales del Norte' },
  8: { id: 8, roman: 'VIII', name: 'Lerma-Santiago-Pacífico' },
  9: { id: 9, roman: 'IX', name: 'Golfo Norte' },
  10: { id: 10, roman: 'X', name: 'Golfo Centro' },
  11: { id: 11, roman: 'XI', name: 'Frontera Sur' },
  12: { id: 12, roman: 'XII', name: 'Península de Yucatán' },
  13: { id: 13, roman: 'XIII', name: 'Aguas del Valle de México' },
};

export function getHydrologicRegionInfo(rhId: number): ConaguaHydrologicRegionInfo {
  return (
    CONAGUA_HYDROLOGIC_REGIONS[rhId] ?? {
      id: rhId,
      code: `RH${String(rhId).padStart(2, '0')}`,
      name: `Región Hidrológica ${rhId}`,
      vertiente: 'Pacífico',
    }
  );
}

export function getConaguaRhaInfo(rhaId: number, fallbackName?: string): ConaguaRhaInfo {
  const known = CONAGUA_RHA_CATALOG[rhaId];
  if (known) return known;
  return {
    id: rhaId,
    roman: String(rhaId),
    name: fallbackName || `RHA ${rhaId}`,
  };
}

/**
 * Capas OGC WMS oficiales empíricamente verificadas con respuesta HTTP 200 (image/png)
 * compatibles con Leaflet 2D (sin claves API y sin bloqueo WAF).
 * Nota: estos servidores no envían cabecera CORS para peticiones fetch/GetFeatureInfo,
 * por lo que actúan como capas cartográficas visuales (<img>) sobre el mapa 2D.
 */
export const HYDRO_WMS_LAYERS: readonly HydroWmsLayerDefinition[] = [
  {
    id: 'conagua_cuencas_2020',
    label: 'Cuencas Hidrológicas CONAGUA 2020 (WMS)',
    shortLabel: 'Cuencas CONAGUA 2020',
    agency: 'CONAGUA / CONAFOR SNIGF (IDEFOR)',
    baseUrl: 'https://idefor.cnf.gob.mx/geoserver/ows',
    layersParam: 'geonode:cuencas_disp2020_ll',
    version: '1.1.1',
    description:
      'Delimitación oficial de las 757 cuencas hidrológicas y condición de disponibilidad superficial (DOF 21 sep 2020).',
    defaultOpacity: 0.62,
  },
  {
    id: 'inegi_red_hidro_250k',
    label: 'Red Hidrográfica Nacional 1:250,000 (WMS)',
    shortLabel: 'Red Hidrográfica 1:250k',
    agency: 'INEGI / CONAFOR SNIGF (IDEFOR)',
    baseUrl: 'https://idefor.cnf.gob.mx/geoserver/ows',
    layersParam: 'geonode:red_hidrografica_250k_ll',
    version: '1.1.1',
    description:
      'Corrientes superficiales perennes e intermitentes de la Red Hidrográfica Nacional escala 1:250,000.',
    defaultOpacity: 0.85,
  },
  {
    id: 'inegi_siatl_etiquetas',
    label: 'Etiquetas de Áreas de Captación SIATL (WMS)',
    shortLabel: 'Etiquetas Cuencas SIATL',
    agency: 'INEGI (SIATL / Antares)',
    baseUrl: 'https://antares.inegi.org.mx/geoserver/RedHidro2020_Prueba/wms',
    layersParam: 'Etiquetas_AreasCaptacion',
    version: '1.1.1',
    description:
      'Toponimia oficial de áreas de captación y cuencas hidrográficas del Simulador de Flujos de Agua de Cuencas Hidrográficas (INEGI SIATL).',
    defaultOpacity: 0.9,
  },
] as const;

export function getHydroWmsLayerById(id: string): HydroWmsLayerDefinition | undefined {
  return HYDRO_WMS_LAYERS.find((l) => l.id === id);
}
