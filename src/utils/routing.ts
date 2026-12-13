import { Coordinates, TerrestrialRoute } from '../types';
import { calculateDistanceKm } from './geo';

/**
 * Calcula la ruta de desplazamiento por vía terrestre entre el punto de origen y un destino
 * mediante el servicio de enrutamiento abierto OSRM (Open Source Routing Machine / OpenStreetMap).
 *
 * Si no existe conexión terrestre transitable (v. gr. cuerpos de agua, islas o terreno sin red vial),
 * retorna un estado explícito 'no_route'.
 */
export async function calculateTerrestrialRoute(
  origin: Coordinates,
  destination: Coordinates,
  destinationId: string,
  destinationName: string
): Promise<TerrestrialRoute> {
  const geodesicDistanceKm = calculateDistanceKm(
    origin.lat,
    origin.lng,
    destination.lat,
    destination.lng
  );

  // Enrutamiento vial abierto mediante OSRM (OpenStreetMap)
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${origin.lng},${origin.lat};${destination.lng},${destination.lat}?overview=full&geometries=geojson&steps=true`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);

    if (res.ok) {
      const data = await res.json();
      if (data.code === 'Ok' && data.routes && data.routes.length > 0) {
        const route = data.routes[0];
        const roadDistanceKm = (route.distance || 0) / 1000;
        const durationMin = Math.round((route.duration || 0) / 60);

        const hours = Math.floor(durationMin / 60);
        const mins = durationMin % 60;
        const durationText = hours > 0 ? `${hours} h ${mins} min` : `${mins} min`;

        const coordinates: [number, number][] = route.geometry?.coordinates || [];
        const path: Coordinates[] = coordinates.map(([lng, lat]) => ({ lat, lng }));

        const sinuosity = geodesicDistanceKm > 0
          ? Math.round((roadDistanceKm / geodesicDistanceKm) * 100) / 100
          : 1;

        // Extraer nombres de las vías principales recorridas
        const roadNames = new Set<string>();
        for (const leg of route.legs || []) {
          for (const step of leg.steps || []) {
            if (step.name && step.name.trim() !== '') {
              roadNames.add(step.name.trim());
            }
          }
        }
        const summaryRoads = Array.from(roadNames).slice(0, 3).join(' / ') || 'Vías terrestres secundarias / pavimentadas';

        return {
          status: 'success',
          destinationId,
          destinationName,
          destinationCoords: destination,
          distanceKm: Math.round(roadDistanceKm * 100) / 100,
          durationText,
          durationMinutes: durationMin,
          sinuosityFactor: sinuosity,
          summaryRoads,
          path: path.length > 0 ? path : [origin, destination],
        };
      } else if (data.code === 'NoRoute') {
        return {
          status: 'no_route',
          destinationId,
          destinationName,
          destinationCoords: destination,
          distanceKm: 0,
          durationText: 'Sin conexión vial',
          durationMinutes: 0,
          sinuosityFactor: 1,
          summaryRoads: 'Sin red vial accesible',
          path: [],
          errorMessage: 'No se identificó ruta de desplazamiento por vía terrestre transitable para vehículos entre ambos puntos (posible obstáculo orográfico, insular o ausencia de red vial comunicada).',
        };
      }
    }
  } catch (err) {
    console.error('Error al calcular ruta terrestre con OSRM:', err);
  }

  // Si falló por red o no hay respuesta
  return {
    status: 'error',
    destinationId,
    destinationName,
    destinationCoords: destination,
    distanceKm: 0,
    durationText: 'Error de cálculo',
    durationMinutes: 0,
    sinuosityFactor: 1,
    summaryRoads: 'No disponible',
    path: [],
    errorMessage: 'No fue posible conectar con los servicios de cálculo de rutas terrestres.',
  };
}
