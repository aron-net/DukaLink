import React, { useCallback, useEffect, useState } from 'react';
import {
  APIProvider,
  APILoadingStatus,
  AdvancedMarker,
  Map as GoogleMap,
  MapMouseEvent,
  Pin,
  useApiLoadingStatus,
  useMap,
} from '@vis.gl/react-google-maps';
import { Crosshair, MapPin, Navigation } from 'lucide-react';
import { DeliveryCoords, DeliveryZoneId } from '../types';
import { ZONE_DEFAULT_COORDS } from '../data/seedData';

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';

const KAMPALA_QUICK_PINS: Array<{ label: string; coords: DeliveryCoords; zoneId: DeliveryZoneId }> = [
  { label: 'CBD / Ham Grounds', coords: { lat: 0.3136, lng: 32.5811 }, zoneId: 'kampala_central' },
  { label: 'Kololo / Acacia', coords: { lat: 0.3338, lng: 32.5861 }, zoneId: 'kampala_central' },
  { label: 'Makerere Main Gate', coords: { lat: 0.3326, lng: 32.5686 }, zoneId: 'kampala_central' },
  { label: 'Ntinda / Capital', coords: { lat: 0.3547, lng: 32.6132 }, zoneId: 'ntinda_kira_najjera' },
  { label: 'Najjera / Kira', coords: { lat: 0.3822, lng: 32.6266 }, zoneId: 'ntinda_kira_najjera' },
  { label: 'Entebbe Victoria Mall', coords: { lat: 0.0512, lng: 32.4637 }, zoneId: 'entebbe_mukono' },
];

interface DeliveryPinMapProps {
  coords: DeliveryCoords;
  zoneId: DeliveryZoneId;
  onChange: (nextCoords: DeliveryCoords, suggestedLabel?: string) => void;
}

function MapCameraSync({ coords }: { coords: DeliveryCoords }) {
  const map = useMap();

  useEffect(() => {
    if (!map) return;
    map.panTo({ lat: coords.lat, lng: coords.lng });
  }, [map, coords.lat, coords.lng]);

  return null;
}

function InnerGoogleMap({
  coords,
  onChange,
  onFallback,
}: {
  coords: DeliveryCoords;
  onChange: (nextCoords: DeliveryCoords) => void;
  onFallback: () => void;
}) {
  const loadingStatus = useApiLoadingStatus();

  useEffect(() => {
    if (loadingStatus === APILoadingStatus.AUTH_FAILURE) {
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      onFallback();
    } else if (loadingStatus === APILoadingStatus.FAILED) {
      onFallback();
    }
  }, [loadingStatus, onFallback]);

  const handleMapClick = useCallback(
    (ev: MapMouseEvent) => {
      const latLng = ev.detail.latLng;
      if (latLng) {
        onChange({
          lat: Number(latLng.lat.toFixed(6)),
          lng: Number(latLng.lng.toFixed(6)),
        });
      }
    },
    [onChange]
  );

  const handleDragEnd = useCallback(
    (ev: { latLng?: { lat: () => number; lng: () => number } | null }) => {
      if (ev.latLng) {
        onChange({
          lat: Number(ev.latLng.lat().toFixed(6)),
          lng: Number(ev.latLng.lng().toFixed(6)),
        });
      }
    },
    [onChange]
  );

  return (
    <div className="relative h-56 w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
      <GoogleMap
        mapId="DEMO_MAP_ID"
        defaultCenter={coords}
        defaultZoom={14}
        gestureHandling="greedy"
        streetViewControl={false}
        mapTypeControl={false}
        fullscreenControl={false}
        onClick={handleMapClick}
        internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
        style={{ width: '100%', height: '224px' }}
      >
        <MapCameraSync coords={coords} />
        <AdvancedMarker
          position={coords}
          draggable={true}
          onDragEnd={handleDragEnd}
          title="Drag pin to your exact gate or boda stage"
        >
          <Pin background="#065f46" borderColor="#022c22" glyphColor="#ffffff" scale={1.15} />
        </AdvancedMarker>
      </GoogleMap>
    </div>
  );
}

export function DeliveryPinMap({ coords, zoneId, onChange }: DeliveryPinMapProps) {
  const [geoLoading, setGeoLoading] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [useFallbackCard, setUseFallbackCard] = useState(!MAPS_API_KEY);

  const handleLocateMe = () => {
    setGeoError(null);
    if (!navigator.geolocation) {
      setGeoError('GPS location is unavailable on this browser. Tap the map to drop your pin.');
      return;
    }
    setGeoLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeoLoading(false);
        onChange(
          {
            lat: Number(pos.coords.latitude.toFixed(6)),
            lng: Number(pos.coords.longitude.toFixed(6)),
          },
          'My GPS Delivery Pin'
        );
      },
      () => {
        setGeoLoading(false);
        setGeoError('Location permission denied. Tap anywhere on the map or pick an area pin below.');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  const zoneCenter = ZONE_DEFAULT_COORDS[zoneId] ?? ZONE_DEFAULT_COORDS.kampala_central;

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold text-slate-800">
            Pin Your Delivery Location on the Map
          </p>
          <p className="text-[11px] text-slate-500">
            Tap anywhere on the map or drag the green pin to your exact gate.
          </p>
        </div>

        <button
          type="button"
          onClick={handleLocateMe}
          disabled={geoLoading}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-emerald-700 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-900 transition-colors hover:bg-emerald-100 disabled:opacity-60 whitespace-nowrap shrink-0"
        >
          <Crosshair className="h-3.5 w-3.5" />
          <span>{geoLoading ? 'Locating...' : 'Use My GPS'}</span>
        </button>
      </div>

      {/* Quick Kampala Area Pin Shortcuts */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {KAMPALA_QUICK_PINS.map((spot) => {
          const isSelected =
            Math.abs(coords.lat - spot.coords.lat) < 0.001 &&
            Math.abs(coords.lng - spot.coords.lng) < 0.001;
          return (
            <button
              key={spot.label}
              type="button"
              onClick={() => onChange(spot.coords, spot.label)}
              className={`min-h-[36px] rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                isSelected
                  ? 'border-emerald-800 bg-emerald-800 text-white'
                  : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
              }`}
            >
              {spot.label}
            </button>
          );
        })}
      </div>

      {!useFallbackCard && MAPS_API_KEY ? (
        <APIProvider apiKey={MAPS_API_KEY} language="en" region="UG" libraries={['marker']}>
          <InnerGoogleMap
            coords={coords}
            onChange={(next) => onChange(next)}
            onFallback={() => setUseFallbackCard(true)}
          />
        </APIProvider>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-800">
                <MapPin className="h-4 w-4" />
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-900">
                  Pinned Zone Center: {zoneCenter.label}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-600">
                  Use GPS or select a nearby Kampala pin above to lock your exact boda drop-off
                  coordinates.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Pinned Coordinates Readout */}
      <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2 text-[11px]">
        <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
          <Navigation className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
          <span>Pinned Drop-off Coordinates</span>
        </span>
        <span className="font-mono font-semibold text-emerald-900 tabular-nums">
          {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}
        </span>
      </div>

      {geoError && <p className="text-[11px] text-amber-800">{geoError}</p>}
    </div>
  );
}
