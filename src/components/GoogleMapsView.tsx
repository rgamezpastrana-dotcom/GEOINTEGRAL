import React, { useEffect, useRef } from 'react';
import {
  APIProvider,
  Map,
  Marker,
  useMap,
} from '@vis.gl/react-google-maps';
import { Coordinates, NearbyLocality, TerrestrialRoute } from '../types';
import type { MapViewportSnapshot } from '../utils/exportMapPng';

type MapType = 'roadmap' | 'satellite' | 'hybrid' | 'terrain';

interface GoogleMapsViewProps {
  apiKey: string;
  center: Coordinates;
  mapType: MapType;
  selectedLocality: NearbyLocality | null;
  terrestrialRoute?: TerrestrialRoute | null;
  onMapClick: (e: any) => void;
  onCoordinatesChange: (coords: Coordinates) => void;
  onMapLoaded?: (map: google.maps.Map) => void;
  onViewChange?: (view: MapViewportSnapshot) => void;
  onApiError: (err: unknown) => void;
}

const MapController: React.FC<{
  center: Coordinates;
  selectedLocality: NearbyLocality | null;
  terrestrialRoute?: TerrestrialRoute | null;
  mapType: MapType;
  onMapReady?: (map: google.maps.Map) => void;
  onViewChange?: (view: MapViewportSnapshot) => void;
}> = ({ center, selectedLocality, terrestrialRoute, mapType, onMapReady, onViewChange }) => {
  const map = useMap();
  const geodesicPolylineRef = useRef<google.maps.Polyline | null>(null);
  const roadPolylineRef = useRef<google.maps.Polyline | null>(null);

  useEffect(() => {
    if (!map) return;
    if (onMapReady) onMapReady(map);
    map.setMapTypeId(mapType);
  }, [map, mapType, onMapReady]);

  useEffect(() => {
    if (!map || !onViewChange) return;
    const emit = () => {
      const c = map.getCenter();
      const b = map.getBounds();
      if (!c) return;
      onViewChange({
        center: { lat: c.lat(), lng: c.lng() },
        zoom: map.getZoom() || 11,
        bounds: b
          ? {
              north: b.getNorthEast().lat(),
              east: b.getNorthEast().lng(),
              south: b.getSouthWest().lat(),
              west: b.getSouthWest().lng(),
            }
          : undefined,
      });
    };
    const listener = map.addListener('idle', emit);
    emit();
    return () => {
      if (listener && typeof listener.remove === 'function') listener.remove();
    };
  }, [map, onViewChange]);

  useEffect(() => {
    if (!map) return;
    map.panTo({ lat: center.lat, lng: center.lng });
  }, [map, center.lat, center.lng]);

  useEffect(() => {
    if (!map || typeof google === 'undefined') return;

    if (roadPolylineRef.current) {
      roadPolylineRef.current.setMap(null);
      roadPolylineRef.current = null;
    }

    if (terrestrialRoute && terrestrialRoute.status === 'success' && terrestrialRoute.path.length > 0) {
      const roadLine = new google.maps.Polyline({
        path: terrestrialRoute.path.map((p) => ({ lat: p.lat, lng: p.lng })),
        geodesic: false,
        strokeColor: '#059669',
        strokeOpacity: 0.9,
        strokeWeight: 4.5,
        zIndex: 20,
      });

      roadLine.setMap(map);
      roadPolylineRef.current = roadLine;

      const bounds = new google.maps.LatLngBounds();
      bounds.extend({ lat: center.lat, lng: center.lng });
      bounds.extend({
        lat: terrestrialRoute.destinationCoords.lat,
        lng: terrestrialRoute.destinationCoords.lng,
      });
      for (const pt of terrestrialRoute.path) {
        bounds.extend({ lat: pt.lat, lng: pt.lng });
      }
      map.fitBounds(bounds, 65);
    }

    return () => {
      if (roadPolylineRef.current) {
        roadPolylineRef.current.setMap(null);
      }
    };
  }, [map, terrestrialRoute, center.lat, center.lng]);

  useEffect(() => {
    if (!map || typeof google === 'undefined') return;

    if (geodesicPolylineRef.current) {
      geodesicPolylineRef.current.setMap(null);
      geodesicPolylineRef.current = null;
    }

    if (selectedLocality) {
      const isRouteActive =
        terrestrialRoute?.status === 'success' && terrestrialRoute?.destinationId === selectedLocality.id;

      const line = new google.maps.Polyline({
        path: [
          { lat: center.lat, lng: center.lng },
          { lat: selectedLocality.lat, lng: selectedLocality.lng },
        ],
        geodesic: true,
        strokeColor: isRouteActive ? '#6366f1' : '#4f46e5',
        strokeOpacity: isRouteActive ? 0.6 : 0.9,
        strokeWeight: isRouteActive ? 2.5 : 3.5,
        zIndex: 10,
        icons: [
          {
            icon: {
              path: google.maps.SymbolPath.FORWARD_CLOSED_ARROW,
              scale: 3,
              fillColor: '#4f46e5',
              fillOpacity: 1,
              strokeWeight: 1,
            },
            offset: '100%',
          },
        ],
      });

      line.setMap(map);
      geodesicPolylineRef.current = line;

      if (!isRouteActive) {
        const bounds = new google.maps.LatLngBounds();
        bounds.extend({ lat: center.lat, lng: center.lng });
        bounds.extend({ lat: selectedLocality.lat, lng: selectedLocality.lng });
        map.fitBounds(bounds, 70);
      }
    }

    return () => {
      if (geodesicPolylineRef.current) {
        geodesicPolylineRef.current.setMap(null);
      }
    };
  }, [map, selectedLocality, terrestrialRoute, center.lat, center.lng]);

  return null;
};

export const GoogleMapsView: React.FC<GoogleMapsViewProps> = ({
  apiKey,
  center,
  mapType,
  selectedLocality,
  terrestrialRoute,
  onMapClick,
  onCoordinatesChange,
  onMapLoaded,
  onViewChange,
  onApiError,
}) => {
  return (
    <APIProvider
      apiKey={apiKey}
      libraries={['places', 'geometry', 'elevation']}
      onError={onApiError}
    >
      <Map
        defaultCenter={{ lat: center.lat, lng: center.lng }}
        defaultZoom={11}
        gestureHandling="greedy"
        disableDefaultUI={false}
        mapTypeControl={false}
        fullscreenControl={true}
        streetViewControl={true}
        zoomControl={true}
        onClick={onMapClick}
        className="w-full h-full"
        internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
      >
        <MapController
          center={center}
          selectedLocality={selectedLocality}
          terrestrialRoute={terrestrialRoute}
          mapType={mapType}
          onMapReady={onMapLoaded}
          onViewChange={onViewChange}
        />

        <Marker
          position={{ lat: center.lat, lng: center.lng }}
          title="Punto de análisis territorial"
          draggable={true}
          onDragEnd={(e) => {
            if (e.latLng) {
              onCoordinatesChange({ lat: e.latLng.lat(), lng: e.latLng.lng() });
            }
          }}
        />

        {selectedLocality && (
          <Marker
            position={{ lat: selectedLocality.lat, lng: selectedLocality.lng }}
            title={`${selectedLocality.name} (${selectedLocality.distanceKm.toFixed(1)} km, Rumbo ${selectedLocality.bearingDeg.toFixed(1)}°)`}
          />
        )}

        {terrestrialRoute &&
          terrestrialRoute.status === 'success' &&
          (!selectedLocality || selectedLocality.id !== terrestrialRoute.destinationId) && (
            <Marker
              position={{
                lat: terrestrialRoute.destinationCoords.lat,
                lng: terrestrialRoute.destinationCoords.lng,
              }}
              title={`Destino vial: ${terrestrialRoute.destinationName}`}
            />
          )}
      </Map>
    </APIProvider>
  );
};

export default GoogleMapsView;
