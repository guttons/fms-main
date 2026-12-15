import React from 'react';
import {
  VELANA_GEOFENCE,
  VELANA_RUNWAY,
  VELANA_LANDMARKS,
  isInsideVelana,
} from '../services/geofenceService';

interface Props {
  staff: any[];
  selectedId?: string;
}

const W = 380;
const H = 155;
const PAD_X = 16;
const PAD_Y = 14;
const MINI_LANDMARK_IDS = new Set(['nff', 'north_apron', 'off', 't1', 'east_apron', 'seaplane_term']);

/**
 * Lightweight horizontal SVG airfield map (-90° rotated: North on Left, South on Right,
 * West/Terminals/NFF along Bottom, East/Seaplane along Top) matching LiveStaffMap.
 */
export const AirfieldMiniMap: React.FC<Props> = ({ staff, selectedId }) => {
  const lats = VELANA_GEOFENCE.map(p => p[0]);
  const lngs = VELANA_GEOFENCE.map(p => p[1]);
  const minLat = Math.min(...lats), maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs), maxLng = Math.max(...lngs);

  const kx = Math.cos((4.19 * Math.PI) / 180);
  // Horizontal orientation (-90° CCW): X = North (left) -> South (right), Y = East (top) -> West (bottom)
  const spanX = maxLat - minLat;
  const spanY = (maxLng - minLng) * kx;
  const scale = Math.min((W - PAD_X * 2) / spanX, (H - PAD_Y * 2) / spanY);
  const offX = (W - spanX * scale) / 2;
  const offY = (H - spanY * scale) / 2;

  const project = (lat: number, lng: number): [number, number] => [
    offX + (maxLat - lat) * scale,
    offY + (maxLng - lng) * kx * scale,
  ];

  const polygon = VELANA_GEOFENCE.map(([la, ln]) => project(la, ln).join(',')).join(' ');
  const [rwy1, rwy2] = VELANA_RUNWAY.map(([la, ln]) => project(la, ln));
  const located = staff.filter(s => typeof s.current_location?.lat === 'number');

  return (
    <div className="rounded-2xl border border-outline bg-surface-dim/40 p-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto">
        {/* Velana Island Geofence */}
        <polygon
          points={polygon}
          fill="rgba(16,185,129,0.09)"
          stroke="rgba(16,185,129,0.65)"
          strokeWidth="1.4"
          strokeDasharray="4 3"
        />

        {/* Runway 18/36 centerline */}
        <line
          x1={rwy1[0]}
          y1={rwy1[1]}
          x2={rwy2[0]}
          y2={rwy2[1]}
          stroke="rgba(148,163,184,0.45)"
          strokeWidth="4"
          strokeLinecap="round"
        />
        <line
          x1={rwy1[0]}
          y1={rwy1[1]}
          x2={rwy2[0]}
          y2={rwy2[1]}
          stroke="rgba(226,232,240,0.45)"
          strokeWidth="0.8"
          strokeDasharray="4 4"
        />

        {/* Key zone labels */}
        {VELANA_LANDMARKS.filter(lm => MINI_LANDMARK_IDS.has(lm.id)).map(lm => {
          const [lx, ly] = project(lm.lat, lm.lng);
          const isEast = lm.lng > 73.5315;
          return (
            <g key={lm.id} opacity="0.65">
              <circle cx={lx} cy={ly} r="1.4" fill="#94a3b8" />
              <text
                x={lx}
                y={isEast ? ly - 5 : ly + 10}
                textAnchor="middle"
                fontSize="6.5"
                fill="#94a3b8"
                fontWeight="700"
                letterSpacing="0.3"
              >
                {lm.shortLabel}
              </text>
            </g>
          );
        })}

        {/* Compass cue */}
        <text x="10" y="14" fontSize="7.5" fill="#94a3b8" fontWeight="800" opacity="0.7">
          ← N (RWY 18)
        </text>
        <text x={W - 10} y="14" textAnchor="end" fontSize="7.5" fill="#94a3b8" fontWeight="800" opacity="0.7">
          S (RWY 36) →
        </text>

        {/* Staff markers */}
        {located.map(s => {
          const loc = s.current_location;
          const [x, y] = project(loc.lat, loc.lng);
          const cx = Math.max(6, Math.min(W - 6, x));
          const cy = Math.max(6, Math.min(H - 6, y));
          const outside = !isInsideVelana(loc.lat, loc.lng);
          const selected = s.id === selectedId;
          const color = outside ? '#f59e0b' : '#38bdf8';
          const r = Math.max(3, Math.min(24, ((loc.accuracy || 5) * scale) / 111000));
          const labelLeft = cx > W - 95;
          return (
            <g key={s.id}>
              {selected && <circle cx={cx} cy={cy} r={Math.max(9, r)} fill={color} opacity="0.22" />}
              <circle
                cx={cx}
                cy={cy}
                r={selected ? 5 : 3.5}
                fill={color}
                stroke="#fff"
                strokeWidth={selected ? 1.5 : 0.8}
              />
              {selected && (
                <text
                  x={labelLeft ? cx - 8 : cx + 8}
                  y={cy - 6}
                  textAnchor={labelLeft ? 'end' : 'start'}
                  fontSize="8.5"
                  fill="#fff"
                  fontWeight="700"
                >
                  {s.name}
                </text>
              )}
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
