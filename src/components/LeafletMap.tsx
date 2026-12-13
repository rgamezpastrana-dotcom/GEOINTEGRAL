import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import { Coordinates, NearbyLocality, TerrestrialRoute } from '../types';
import type { MapViewportSnapshot } from '../utils/exportMapPng';

interface LeafletMapProps {
  center: Coordinates;
  onCoordinatesChange: (coords: Coordinates) => void;
  selectedLocality: NearbyLocality | null;
  terrestrialRoute?: TerrestrialRoute | null;
  mapType: 'roadmap' | 'satellite' | 'terrain';
  onViewChange?: (view: MapViewportSnapshot) => void;
}

// Icono personalizado con HTML/SVG para evitar problemas de assets en bundlers
const createPrimaryPinIcon = () => {
  return L.divIcon({
    className: 'custom-leaflet-marker',
    html: `
      <div style="position: relative; width: 32px; height: 32px; transform: translate(-50%, -100%);">
        <svg viewBox="0 0 24 24" width="32" height="32" fill="#059669" stroke="#ffffff" stroke-width="1.5">
          <path d="M12 0C7.58 0 4 3.58 4 8c0 5.25 8 13 8 13s8-7.75 8-13c0-4.42-3.58-8-8-8zm0 11c-1.66 0-3-1.34-3-3s1.34-3 3-3 3 1.34 3 3-1.34 3-3 3z"/>
        </svg>
        <div style="position: absolute; bottom: 0; left: 50%; transform: translate(-50%, 50%); width: 8px; height: 4px; background: rgba(0,0,0,0.3); border-radius: 50%;"></div>
      </div>
    `,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
};

const createSecondaryPinIcon = (color: string) => {
  return L.divIcon({
    className: 'custom-leaflet-marker-secondary',
    html: `
      <div style="position: relative; width: 26px; height: 26px; transform: translate(-50%, -100%);">
        <svg viewBox="0 0 24 24" width="26" height="26" fill="${color}" stroke="#ffffff" stroke-width="1.5">
          <path d="M12 0C7.58 0 4 3.58 4 8c0 5.25 8 13 8 13s8-7.75 8-13c0-4.42-3.58-8-8-8zm0 11c-1.66 0-3-1.34-3-3s1.34-3 3-3 3 1.34 3 3-1.34 3-3 3z"/>
        </svg>
      </div>
    `,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
};

export const LeafletMap: React.FC<LeafletMapProps> = ({
  center,
  onCoordinatesChange,
  selectedLocality,
  terrestrialRoute,
  mapType,
  onViewChange,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const primaryMarkerRef = useRef<L.Marker | null>(null);
  const localityMarkerRef = useRef<L.Marker | null>(null);
  const routePolylineRef = useRef<L.Polyline | null>(null);
  const geodesicPolylineRef = useRef<L.Polyline | null>(null);
  const onViewChangeRef = useRef(onViewChange);
  const onCoordinatesChangeRef = useRef(onCoordinatesChange);

  useEffect(() => {
    onViewChangeRef.current = onViewChange;
  }, [onViewChange]);

  useEffect(() => {
    onCoordinatesChangeRef.current = onCoordinatesChange;
  }, [onCoordinatesChange]);

  // Inicializar mapa de Leaflet
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [center.lat, center.lng],
      zoom: 11,
      zoomControl: true,
      attributionControl: true,
    });

    const emitViewport = () => {
      if (!onViewChangeRef.current) return;
      try {
        const c = map.getCenter();
        const b = map.getBounds();
        onViewChangeRef.current({
          center: { lat: c.lat, lng: c.lng },
          zoom: map.getZoom(),
          bounds: {
            north: b.getNorth(),
            south: b.getSouth(),
            east: b.getEast(),
            west: b.getWest(),
          },
        });
      } catch {
        // Ignorar si el contenedor aún no tiene dimensiones finales
      }
    };

    map.on('click', (e: L.LeafletMouseEvent) => {
      onCoordinatesChangeRef.current({ lat: e.latlng.lat, lng: e.latlng.lng });
    });

    map.on('moveend', emitViewport);
    map.on('zoomend', emitViewport);

    mapRef.current = map;
    emitViewport();

    const rafId = requestAnimationFrame(() => {
      if (mapRef.current === map) {
        map.invalidateSize();
        emitViewport();
      }
    });

    return () => {
      cancelAnimationFrame(rafId);
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      primaryMarkerRef.current = null;
      localityMarkerRef.current = null;
      routePolylineRef.current = null;
      geodesicPolylineRef.current = null;
    };
  }, []);

  // Actualizar Capa de Teselas (Tiles) según el tipo de mapa seleccionado
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }

    let url = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
    let attribution = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> colaboradores';
    let maxZoom = 19;

    if (mapType === 'satellite') {
      url = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
      attribution = '&copy; Esri &mdash; Fuentes: Esri, Maxar, Earthstar Geographics';
      maxZoom = 19;
    } else if (mapType === 'terrain') {
      url = 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png';
      attribution = '&copy; OpenStreetMap, SRTM | &copy; OpenTopoMap';
      maxZoom = 17;
    }

    const tileLayer = L.tileLayer(url, {
      attribution,
      maxZoom,
      subdomains: ['a', 'b', 'c'],
    }).addTo(map);

    tileLayerRef.current = tileLayer;
  }, [mapType]);

  // Actualizar marcador principal y centrado
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!primaryMarkerRef.current) {
      const marker = L.marker([center.lat, center.lng], {
        icon: createPrimaryPinIcon(),
        draggable: true,
      }).addTo(map);

      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        onCoordinatesChangeRef.current({ lat: pos.lat, lng: pos.lng });
      });

      primaryMarkerRef.current = marker;
    } else {
      primaryMarkerRef.current.setLatLng([center.lat, center.lng]);
    }

    // Centrado suave
    map.panTo([center.lat, center.lng], { animate: true });
  }, [center.lat, center.lng]);

  // Manejar trazado de ruta terrestre por carretera
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (routePolylineRef.current) {
      map.removeLayer(routePolylineRef.current);
      routePolylineRef.current = null;
    }

    if (terrestrialRoute && terrestrialRoute.status === 'success' && terrestrialRoute.path.length > 0) {
      const latLngs: [number, number][] = terrestrialRoute.path.map((p) => [p.lat, p.lng]);
      const polyline = L.polyline(latLngs, {
        color: '#059669',
        weight: 5,
        opacity: 0.9,
      }).addTo(map);

      routePolylineRef.current = polyline;

      const bounds = L.latLngBounds(latLngs);
      bounds.extend([center.lat, center.lng]);
      bounds.extend([terrestrialRoute.destinationCoords.lat, terrestrialRoute.destinationCoords.lng]);
      map.fitBounds(bounds, { padding: [50, 50] });
    }
  }, [terrestrialRoute, center.lat, center.lng]);

  // Manejar trazado de vector geodésico y marcador de localidad seleccionada
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (localityMarkerRef.current) {
      map.removeLayer(localityMarkerRef.current);
      localityMarkerRef.current = null;
    }

    if (geodesicPolylineRef.current) {
      map.removeLayer(geodesicPolylineRef.current);
      geodesicPolylineRef.current = null;
    }

    if (selectedLocality) {
      const marker = L.marker([selectedLocality.lat, selectedLocality.lng], {
        icon: createSecondaryPinIcon('#4f46e5'),
      }).addTo(map);
      marker.bindPopup(`<strong>${selectedLocality.name}</strong><br/>Distancia: ${selectedLocality.distanceKm.toFixed(1)} km<br/>Rumbo: ${selectedLocality.bearingDeg.toFixed(1)}° (${selectedLocality.bearingQuadrant})`);
      localityMarkerRef.current = marker;

      // Línea geodésica directa
      const polyline = L.polyline(
        [
          [center.lat, center.lng],
          [selectedLocality.lat, selectedLocality.lng],
        ],
        {
          color: '#4f46e5',
          weight: 3,
          opacity: 0.8,
          dashArray: '6, 6',
        }
      ).addTo(map);

      geodesicPolylineRef.current = polyline;

      // Si no hay ruta vial activa, ajustar vista a ambos puntos
      if (!terrestrialRoute || terrestrialRoute.status !== 'success') {
        const bounds = L.latLngBounds([
          [center.lat, center.lng],
          [selectedLocality.lat, selectedLocality.lng],
        ]);
        map.fitBounds(bounds, { padding: [60, 60] });
      }
    }
  }, [selectedLocality, center.lat, center.lng, terrestrialRoute]);

  return <div ref={containerRef} className="w-full h-full z-0" />;
};
