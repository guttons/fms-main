import React from 'react';
import { VELANA_GEOFENCE } from '../services/geofenceService';

interface Props {
  staff: any[];
  selectedId?: string;
}

const W = 320;
const H = 260;
const PAD = 14;

/** Lightweight SVG map: geofence polygon + staff dots (no external map library). */
export const AirfieldMiniMap: React.FC<Props> = ({ staff, selectedId }) => {
  const lats = VELANA_GEOFENCE.map(p => p[0]);
  const lngs = VELANA_GEOFENCE.map(p => p[1]);
  const minLat = Math.min(...lats), maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
  // Keep real-world aspect ratio (1° lng is shorter than 1° lat by cos(lat))
  const kx = Math.cos((4.19 * Math.PI) / 180);
  const spanX = (maxLng - minLng) * kx;
  const spanY = maxLat - minLat;
  const scale = Math.min((W - PAD * 2) / spanX, (H - PAD * 2) / spanY);
  const offX = (W - spanX * scale) / 2;
  const offY = (H - spanY * scale) / 2;
  const project = (lat: number, lng: number): [number, number] => [
    offX + (lng - minLng) * kx * scale,
    offY + (maxLat - lat) * scale,
  ];

  const polygon = VELANA_GEOFENCE.map(([la, ln]) => project(la, ln).join(',')).join(' ');
  const located = staff.filter(s => typeof s.current_location?.lat === 'number');

  return (
    <div className="rounded-2xl border border-outline bg-surface-dim/40 p-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto">
        <polygon points={polygon} fill="rgba(16,185,129,0.08)" stroke="rgba(16,185,129,0.6)" strokeWidth="1.5" strokeDasharray="4 3" />
        {located.map(s => {
          const loc = s.current_location;
          const [x, y] = project(loc.lat, loc.lng);
          const cx = Math.max(4, Math.min(W - 4, x));
          const cy = Math.max(4, Math.min(H - 4, y));
          const outside = loc.inside_airport === false;
          const selected = s.id === selectedId;
          const color = outside ? '#f59e0b' : '#38bdf8';
          const r = Math.max(3, Math.min(30, (loc.accuracy || 5) * scale / 111000 * 1));
          return (
            <g key={s.id}>
              {selected && <circle cx={cx} cy={cy} r={Math.max(9, r)} fill={color} opacity="0.2" />}
              <circle cx={cx} cy={cy} r={selected ? 5 : 3.5} fill={color} stroke="#fff" strokeWidth={selected ? 1.5 : 0.8} />
              {selected && <text x={cx + 8} y={cy - 6} fontSize="9" fill="#fff" fontWeight="700">{s.name}</text>}
            </g>
          );
        })}
      </svg>
      <div className="flex items-center justify-between text-[8.5px] font-bold text-on-surface-dim uppercase tracking-wider px-1">
        <span>● Inside Velana</span>
        <span className="text-amber-500">● Outside (edge)</span>
        <span>{located.length} located</span>
      </div>
    </div>
  );
};
