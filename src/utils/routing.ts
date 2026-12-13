import { Coordinates, TerrestrialRoute } from '../types';
import { calculateDistanceKm } from './geo';

/**
 * Calcula la ruta de desplazamiento por vía terrestre entre el punto de origen y un destino.
 * Prioriza Google Maps DirectionsService si está inicializado en la ventana;
 * de lo contrario, recurre al servicio de enrutamiento vial OSRM (Open Source Routing Machine).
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

  // 1. Intentar con Google Maps DirectionsService si la API está lista
  if (typeof window !== 'undefined' && (window as any).google?.maps?.DirectionsService) {
    try {
      const directionsService = new (window as any).google.maps.DirectionsService();

      const result = await new Promise<any>((resolve, reject) => {
        directionsService.route(
          {
            origin: new (window as any).google.maps.LatLng(origin.lat, origin.lng),
            destination: new (window as any).google.maps.LatLng(destination.lat, destination.lng),
            travelMode: (window as any).google.maps.TravelMode.DRIVING,
            provideRouteAlternatives: false,
          },
          (res: any, status: string) => {
            if (status === 'OK' && res && res.routes?.length > 0) {
              resolve(res);
            } else if (status === 'ZERO_RESULTS' || status === 'NOT_FOUND') {
              resolve({ noRoute: true, status });
            } else {
              reject(new Error(`Directions status: ${status}`));
            }
          }
        );
      });

      if (result.noRoute) {
        return {
          status: 'no_route',
          destinationId,
          destinationName,
          destinationCoords: destination,
          distanceKm: 0,
          durationText: 'Sin conexión vial',
          durationMinutes: 0,
          sinuosityFactor: 1,
          summaryRoads: 'Sin vías transitables',
          path: [],
          errorMessage: 'No existe ruta de desplazamiento por vía terrestre transitable entre estos puntos (sin conexión por red de carreteras o caminos vehiculares).',
        };
      }

      const route = result.routes[0];
      const leg = route.legs[0];
      const roadDistanceKm = (leg.distance?.value || 0) / 1000;
      const durationMin = Math.round((leg.duration?.value || 0) / 60);

      // Decodificar el path de coordenadas de la ruta
      const path: Coordinates[] = (route.overview_path || []).map((latLng: any) => ({
        lat: typeof latLng.lat === 'function' ? latLng.lat() : latLng.lat,
        lng: typeof latLng.lng === 'function' ? latLng.lng() : latLng.lng,
      }));

      const sinuosity = geodesicDistanceKm > 0
        ? Math.round((roadDistanceKm / geodesicDistanceKm) * 100) / 100
        : 1;

      const steps: string[] = (leg.steps || []).map((s: any) =>
        (s.instructions || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
      ).filter(Boolean);

      return {
        status: 'success',
        destinationId,
        destinationName,
        destinationCoords: destination,
        distanceKm: Math.round(roadDistanceKm * 100) / 100,
        durationText: leg.duration?.text || `${durationMin} min`,
        durationMinutes: durationMin,
        sinuosityFactor: sinuosity,
        summaryRoads: route.summary || 'Red carretera regional',
        path: path.length > 0 ? path : [origin, destination],
        steps: steps.slice(0, 8),
      };
    } catch (err) {
      console.warn('Google DirectionsService fallback activado:', err);
    }
  }

  // 2. Respaldo directo mediante OSRM (Open Source Routing Machine)
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${origin.lng},${origin.lat};${destination.lng},${destination.lat}?overview=full&geometries=geojson&steps=true`;
    const res = await fetch(url);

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
