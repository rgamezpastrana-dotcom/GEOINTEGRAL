import { Coordinates, SearchMatchOption } from '../types';

/**
 * Busca coincidencias geográficas para un término de búsqueda.
 * Consulta Google Maps Geocoder y la API de Geocodificación para devolver
 * todas las opciones coincidentes y permitir al usuario elegir cuando haya múltiples.
 */
export async function searchLocations(query: string): Promise<SearchMatchOption[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const candidateMap = new Map<string, SearchMatchOption>();

  // 1. Intentar con Google Maps Geocoder si la librería está cargada
  if (typeof window !== 'undefined' && (window as any).google?.maps?.Geocoder) {
    try {
      const geocoder = new (window as any).google.maps.Geocoder();
      const googleResults: any[] = await new Promise((resolve) => {
        geocoder.geocode({ address: trimmed }, (results: any[], status: string) => {
          if (status === 'OK' && results && results.length > 0) {
            resolve(results);
          } else {
            resolve([]);
          }
        });
      });

      for (let i = 0; i < googleResults.length; i++) {
        const res = googleResults[i];
        const lat =
          typeof res.geometry.location.lat === 'function'
            ? res.geometry.location.lat()
            : res.geometry.location.lat;
        const lng =
          typeof res.geometry.location.lng === 'function'
            ? res.geometry.location.lng()
            : res.geometry.location.lng;

        let locality = '';
        let adminArea = '';
        let country = '';

        for (const comp of res.address_components || []) {
          if (
            comp.types.includes('locality') ||
            comp.types.includes('sublocality') ||
            comp.types.includes('postal_town')
          ) {
            if (!locality) locality = comp.long_name;
          } else if (comp.types.includes('administrative_area_level_1')) {
            adminArea = comp.long_name;
          } else if (comp.types.includes('country')) {
            country = comp.long_name;
          }
        }

        const name = locality || res.formatted_address.split(',')[0] || `Coincidencia ${i + 1}`;

        let typeLabel = 'Ubicación';
        if (res.types?.includes('locality')) typeLabel = 'Ciudad / Localidad';
        else if (res.types?.includes('administrative_area_level_1')) typeLabel = 'Estado / Región';
        else if (res.types?.includes('administrative_area_level_2')) typeLabel = 'Municipio / Condado';
        else if (res.types?.includes('sublocality')) typeLabel = 'Colonia / Barrio';
        else if (res.types?.includes('route')) typeLabel = 'Vía / Carretera';
        else if (res.types?.includes('natural_feature')) typeLabel = 'Rasgo Natural';
        else if (res.types?.includes('point_of_interest')) typeLabel = 'Punto de Interés';

        const key = `${lat.toFixed(4)}_${lng.toFixed(4)}`;
        candidateMap.set(key, {
          id: res.place_id || `google-${i}-${key}`,
          name,
          formattedAddress: res.formatted_address,
          administrativeArea: adminArea,
          country,
          coordinates: { lat, lng },
          type: typeLabel,
        });
      }
    } catch (err) {
      console.warn('Error en Google Geocoder:', err);
    }
  }

  // 2. Si Google devolvió solo 1 o ninguna opción, consultar Open-Meteo para descubrir si existen otras localidades homónimas
  if (candidateMap.size <= 1) {
    try {
      const res = await fetch(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
          trimmed
        )}&count=10&language=es`
      );

      if (res.ok) {
        const data = await res.json();
        if (data.results && Array.isArray(data.results)) {
          for (const item of data.results) {
            const key = `${item.latitude.toFixed(4)}_${item.longitude.toFixed(4)}`;
            if (!candidateMap.has(key)) {
              const parts = [item.name];
              if (item.admin2) parts.push(item.admin2);
              if (item.admin1 && item.admin1 !== item.name) parts.push(item.admin1);
              if (item.country) parts.push(item.country);

              candidateMap.set(key, {
                id: `meteo-${item.id || key}`,
                name: item.name,
                formattedAddress: parts.join(', '),
                administrativeArea: item.admin1 || item.admin2 || '',
                country: item.country || '',
                coordinates: { lat: item.latitude, lng: item.longitude },
                type: item.feature_code ? 'Localidad / Población' : 'Lugar geográfico',
              });
            }
          }
        }
      }
    } catch (err) {
      console.warn('Error en consulta de desambiguación geográfica:', err);
    }
  }

  return Array.from(candidateMap.values());
}
