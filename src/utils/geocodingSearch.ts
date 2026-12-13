import { SearchMatchOption } from '../types';

/**
 * Busca coincidencias geográficas para un término de búsqueda utilizando
 * servicios de geocodificación abiertos (Open-Meteo y Photon / OpenStreetMap)
 * para devolver todas las opciones coincidentes y permitir elegir cuando haya múltiples.
 */
export async function searchLocations(query: string): Promise<SearchMatchOption[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const candidateMap = new Map<string, SearchMatchOption>();

  const addCandidate = (option: SearchMatchOption) => {
    const key = `${option.coordinates.lat.toFixed(3)}_${option.coordinates.lng.toFixed(3)}`;
    if (!candidateMap.has(key)) {
      candidateMap.set(key, option);
    }
  };

  // 1. Consultar Open-Meteo Geocoding y Photon (OpenStreetMap) en paralelo con timeout
  const fetchOpenMeteo = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(
        `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
          trimmed
        )}&count=10&language=es`,
        { signal: controller.signal }
      );
      clearTimeout(timer);
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.results)) {
        for (const item of data.results) {
          const parts = [item.name];
          if (item.admin2) parts.push(item.admin2);
          if (item.admin1 && item.admin1 !== item.name) parts.push(item.admin1);
          if (item.country) parts.push(item.country);

          addCandidate({
            id: `meteo-${item.id || `${item.latitude}_${item.longitude}`}`,
            name: item.name,
            formattedAddress: parts.join(', '),
            administrativeArea: item.admin1 || item.admin2 || '',
            country: item.country || '',
            coordinates: { lat: item.latitude, lng: item.longitude },
            type: item.feature_code ? 'Localidad / Población' : 'Lugar geográfico',
          });
        }
      }
    } catch (err) {
      clearTimeout(timer);
      console.warn('Error en consulta Open-Meteo Geocoding:', err);
    }
  };

  const fetchPhoton = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(
        `https://photon.komoot.io/api/?q=${encodeURIComponent(trimmed)}&limit=8`,
        { signal: controller.signal }
      );
      clearTimeout(timer);
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.features)) {
        for (const feat of data.features) {
          const props = feat?.properties;
          const coords = feat?.geometry?.coordinates;
          if (!props?.name || !Array.isArray(coords) || coords.length < 2) continue;

          const lng = Number(coords[0]);
          const lat = Number(coords[1]);
          if (isNaN(lat) || isNaN(lng)) continue;

          const parts = [props.name];
          if (props.county && props.county !== props.name) parts.push(props.county);
          if (props.state && props.state !== props.name) parts.push(props.state);
          if (props.country) parts.push(props.country);

          let typeLabel = 'Lugar geográfico';
          if (props.osm_value === 'city') typeLabel = 'Ciudad';
          else if (props.osm_value === 'town') typeLabel = 'Ciudad / Cabecera';
          else if (props.osm_value === 'village' || props.osm_value === 'hamlet') typeLabel = 'Localidad / Pueblo';
          else if (props.osm_value === 'state' || props.osm_value === 'administrative') typeLabel = 'Estado / Región';

          addCandidate({
            id: `photon-${props.osm_type || 'N'}-${props.osm_id || `${lat}_${lng}`}`,
            name: String(props.name),
            formattedAddress: parts.join(', '),
            administrativeArea: props.state || props.county || '',
            country: props.country || '',
            coordinates: { lat, lng },
            type: typeLabel,
          });
        }
      }
    } catch (err) {
      clearTimeout(timer);
      console.warn('Error en consulta Photon OSM:', err);
    }
  };

  await Promise.all([fetchOpenMeteo(), fetchPhoton()]);

  return Array.from(candidateMap.values()).slice(0, 12);
}
