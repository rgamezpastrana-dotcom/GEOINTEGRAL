import { Coordinates, DMSCoordinate, DMSData, UTMData } from '../types';

/**
 * Convierte grados decimales a Grados, Minutos y Segundos (DMS)
 */
export function toDMS(val: number, isLat: boolean): DMSCoordinate {
  const absVal = Math.abs(val);
  const degrees = Math.floor(absVal);
  const minutesFull = (absVal - degrees) * 60;
  const minutes = Math.floor(minutesFull);
  const seconds = Math.round((minutesFull - minutes) * 60 * 100) / 100;

  let direction: 'N' | 'S' | 'E' | 'O' | 'W' = 'N';
  if (isLat) {
    direction = val >= 0 ? 'N' : 'S';
  } else {
    direction = val >= 0 ? 'E' : 'O'; // En español 'O' (Oeste)
  }

  const formatted = `${degrees}° ${minutes}' ${seconds.toFixed(2)}" ${direction}`;

  return {
    degrees,
    minutes,
    seconds,
    direction,
    formatted,
  };
}

export function getFullDMS(lat: number, lng: number): DMSData {
  const latDMS = toDMS(lat, true);
  const lngDMS = toDMS(lng, false);
  return {
    lat: latDMS,
    lng: lngDMS,
    fullFormatted: `${latDMS.formatted}, ${lngDMS.formatted}`,
  };
}

/**
 * Conversión rigurosa de Latitud/Longitud (WGS84) a Coordenadas UTM
 * Algoritmo estándar basado en la proyección Transversa de Mercator (Snyder/Karney)
 */
export function toUTM(lat: number, lng: number): UTMData {
  // Constantes del elipsoide WGS84
  const a = 6378137.0; // radio ecuatorial en metros
  const f = 1 / 298.257223563; // achatamiento
  const b = a * (1 - f); // radio polar
  const e2 = (a * a - b * b) / (a * a); // primera excentricidad al cuadrado
  const ePrime2 = (a * a - b * b) / (b * b); // segunda excentricidad al cuadrado
  const k0 = 0.9996; // factor de escala en el meridiano central

  // Normalizar longitud a [-180, 180)
  let lon = ((lng + 180) % 360 + 360) % 360 - 180;
  const phi = (lat * Math.PI) / 180; // latitud en radianes

  // Determinar la zona UTM (1 a 60)
  let zone = Math.floor((lon + 180) / 6) + 1;

  // Casos especiales (Noruega / Svalbard)
  if (lat >= 56.0 && lat < 64.0 && lon >= 3.0 && lon < 12.0) {
    zone = 32;
  }
  if (lat >= 72.0 && lat < 84.0) {
    if (lon >= 0.0 && lon < 9.0) zone = 31;
    else if (lon >= 9.0 && lon < 21.0) zone = 33;
    else if (lon >= 21.0 && lon < 33.0) zone = 35;
    else if (lon >= 33.0 && lon < 42.0) zone = 37;
  }

  // Meridiano central de la zona
  const centralMeridian = (zone - 1) * 6 - 180 + 3;
  const centralMeridianRad = (centralMeridian * Math.PI) / 180;
  const deltaLon = (lon * Math.PI) / 180 - centralMeridianRad;

  const N = a / Math.sqrt(1 - e2 * Math.sin(phi) * Math.sin(phi));
  const T = Math.tan(phi) * Math.tan(phi);
  const C = ePrime2 * Math.cos(phi) * Math.cos(phi);
  const A = Math.cos(phi) * deltaLon;

  // Arco meridiano M
  const M = a * (
    (1 - e2 / 4 - 3 * e2 * e2 / 64 - 5 * e2 * e2 * e2 / 256) * phi
    - (3 * e2 / 8 + 3 * e2 * e2 / 32 + 45 * e2 * e2 * e2 / 1024) * Math.sin(2 * phi)
    + (15 * e2 * e2 / 256 + 45 * e2 * e2 * e2 / 1024) * Math.sin(4 * phi)
    - (35 * e2 * e2 * e2 / 3072) * Math.sin(6 * phi)
  );

  // Cálculo del Este (Easting)
  let easting = k0 * N * (
    A
    + (1 - T + C) * Math.pow(A, 3) / 6
    + (5 - 18 * T + T * T + 72 * C - 58 * ePrime2) * Math.pow(A, 5) / 120
  ) + 500000.0; // Falso Este de 500,000 metros

  // Cálculo del Norte (Northing)
  let northing = k0 * (
    M + N * Math.tan(phi) * (
      A * A / 2
      + (5 - T + 9 * C + 4 * C * C) * Math.pow(A, 4) / 24
      + (61 - 58 * T + T * T + 600 * C - 330 * ePrime2) * Math.pow(A, 6) / 720
    )
  );

  const hemisphere: 'N' | 'S' = lat >= 0 ? 'N' : 'S';
  if (lat < 0) {
    northing += 10000000.0; // Falso Norte de 10,000,000 metros en el hemisferio sur
  }

  // Convergencia de cuadrícula (en grados)
  const convergenceRad = Math.atan(Math.tan(deltaLon) * Math.sin(phi));
  const convergenceDeg = (convergenceRad * 180) / Math.PI;

  // Factor de escala puntual aproximado
  const scaleFactor = k0 * (1 + (1 + ePrime2 * Math.cos(phi) * Math.cos(phi)) * Math.pow(easting - 500000, 2) / (2 * Math.pow(k0 * N, 2)));

  const formatted = `${zone}${hemisphere} E ${easting.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m | N ${northing.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m`;

  return {
    zone,
    hemisphere,
    easting: Math.round(easting * 100) / 100,
    northing: Math.round(northing * 100) / 100,
    centralMeridian,
    convergenceDeg: Math.round(convergenceDeg * 1000) / 1000,
    scaleFactor: Math.round(scaleFactor * 100000) / 100000,
    formatted,
  };
}

/**
 * Distancia geodésica entre dos puntos usando la fórmula de Haversine (en km)
 */
export function calculateDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371.0; // Radio de la Tierra en km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

/**
 * Rumbo inicial / Azimut (en grados de 0 a 360) de un punto de origen a un punto de destino
 */
export function calculateBearing(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const phi1 = (lat1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const deltaLambda = ((lon2 - lon1) * Math.PI) / 180;

  const y = Math.sin(deltaLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(deltaLambda);

  const theta = Math.atan2(y, x);
  const bearing = ((theta * 180) / Math.PI + 360) % 360;
  return Math.round(bearing * 10) / 10;
}

/**
 * Convierte el rumbo en grados a dirección de rosa de los vientos (16 vientos)
 */
export function getCompassDirection(deg: number): string {
  const directions = [
    'Norte (N)',
    'Norte-Noreste (NNE)',
    'Noreste (NE)',
    'Este-Noreste (ENE)',
    'Este (E)',
    'Este-Sureste (ESE)',
    'Sureste (SE)',
    'Sur-Sureste (SSE)',
    'Sur (S)',
    'Sur-Suroeste (SSO)',
    'Suroeste (SO)',
    'Oeste-Suroeste (OSO)',
    'Oeste (O)',
    'Oeste-Noroeste (ONO)',
    'Noroeste (NO)',
    'Norte-Noroeste (NNO)',
  ];
  const index = Math.round(deg / 22.5) % 16;
  return directions[index];
}

/**
 * Rumbo cuadrantal tradicional de topografía y navegación (ej: N 42° 15' E o S 65° 30' O)
 */
export function getQuadrantBearing(deg: number): string {
  let prefix = 'N';
  let suffix = 'E';
  let angle = deg;

  if (deg >= 0 && deg <= 90) {
    prefix = 'N';
    suffix = 'E';
    angle = deg;
  } else if (deg > 90 && deg <= 180) {
    prefix = 'S';
    suffix = 'E';
    angle = 180 - deg;
  } else if (deg > 180 && deg <= 270) {
    prefix = 'S';
    suffix = 'O';
    angle = deg - 180;
  } else {
    prefix = 'N';
    suffix = 'O';
    angle = 360 - deg;
  }

  const degPart = Math.floor(angle);
  const minPart = Math.round((angle - degPart) * 60);

  return `${prefix} ${degPart}° ${minPart.toString().padStart(2, '0')}' ${suffix}`;
}
