import { useEffect, useRef } from 'react';
import { MapContainer, TileLayer, Marker, Popup } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { SmartDustbin } from '@/lib/supabase';
import { formatTimeAgo } from '@/lib/constants';

function getBinColor(fillPercentage: number): { hex: string; label: string } {
  if (fillPercentage >= 85) return { hex: '#dc2626', label: 'Full' };        // Red
  if (fillPercentage >= 70) return { hex: '#f97316', label: 'Almost Full' }; // Orange
  return { hex: '#16a34a', label: 'Normal' };                                // Green
}

function createDustbinMarkerIcon(fillPercentage: number, isOnline: boolean) {
  const { hex } = getBinColor(fillPercentage);
  const pulse =
    fillPercentage >= 85
      ? `<span style="position:absolute;inset:-4px;border-radius:9999px;background:${hex};opacity:0.35;animation:ping 1.5s cubic-bezier(0,0,0.2,1) infinite;"></span>`
      : '';
  const ring = isOnline ? '2px solid #ffffff' : '2px dashed #94a3b8';
  return L.divIcon({
    html: `<div style="position:relative;width:30px;height:30px;transform:translate(-50%,-50%);display:flex;align-items:center;justify-content:center;">
      ${pulse}
      <div style="position:relative;width:28px;height:28px;border-radius:9999px;background:${hex};border:${ring};box-shadow:0 3px 10px rgba(0,0,0,0.28);display:flex;align-items:center;justify-content:center;color:#fff;font-size:10px;font-weight:800;">
        ${fillPercentage}%
      </div>
    </div>`,
    className: '',
    iconSize: [30, 30],
    iconAnchor: [15, 15],
  });
}

export function DustbinMap({
  dustbins,
  height = '380px',
}: {
  dustbins: SmartDustbin[];
  height?: string;
}) {
  const mapRef = useRef<L.Map | null>(null);

  useEffect(() => {
    if (mapRef.current && dustbins.length > 0) {
      const bounds = L.latLngBounds(
        dustbins.map((d) => [d.latitude, d.longitude] as [number, number])
      );
      mapRef.current.fitBounds(bounds, { padding: [45, 45], maxZoom: 15 });
    }
  }, [dustbins]);

  const center: [number, number] = dustbins[0]
    ? [dustbins[0].latitude, dustbins[0].longitude]
    : [20.5937, 78.9629];

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 shadow-xs" style={{ height }}>
      <MapContainer
        center={center}
        zoom={13}
        style={{ height: '100%', width: '100%' }}
        ref={(m) => {
          mapRef.current = m;
        }}
      >
        <TileLayer
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          attribution="&copy; OpenStreetMap"
        />
        {dustbins.map((bin) => {
          const status = getBinColor(bin.fill_percentage);
          return (
            <Marker
              key={bin.id}
              position={[bin.latitude, bin.longitude]}
              icon={createDustbinMarkerIcon(bin.fill_percentage, bin.connection_status === 'Online')}
            >
              <Popup>
                <div style={{ minWidth: '175px', fontFamily: 'sans-serif' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                    <strong style={{ fontSize: '13px', color: '#0f172a' }}>{bin.dustbin_code}</strong>
                    <span
                      style={{
                        fontSize: '10px',
                        fontWeight: 700,
                        padding: '2px 6px',
                        borderRadius: '9999px',
                        backgroundColor: status.hex,
                        color: '#fff',
                      }}
                    >
                      {status.label} ({bin.fill_percentage}%)
                    </span>
                  </div>
                  <p style={{ fontSize: '12px', color: '#334155', margin: '0 0 4px 0' }}>
                    📍 {bin.location_name}
                  </p>
                  <p style={{ fontSize: '11px', color: '#475569', margin: '0 0 2px 0' }}>
                    Waste Type: <strong>{bin.waste_type}</strong>
                  </p>
                  <p style={{ fontSize: '11px', color: '#475569', margin: '0 0 2px 0' }}>
                    Status: <strong>{bin.connection_status}</strong>
                  </p>
                  <p style={{ fontSize: '10px', color: '#64748b', margin: 0 }}>
                    Updated {formatTimeAgo(bin.last_updated)}
                  </p>
                </div>
              </Popup>
            </Marker>
          );
        })}
      </MapContainer>
    </div>
  );
}
