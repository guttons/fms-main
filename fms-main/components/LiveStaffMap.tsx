import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  VELANA_GEOFENCE,
  VELANA_CENTER,
  VELANA_LANDMARKS,
  VELANA_STANDS,
  detectAirportZone,
  isInsideVelana,
} from '../services/geofenceService';

import { getEquipmentHexColor } from '../utils/equipmentColors';

declare const L: any;

// Leaflet + leaflet-rotate loaded from CDN at runtime (no npm dependency required).
let leafletPromise: Promise<{ L: any; canRotate: boolean }> | null = null;
const loadLeaflet = (): Promise<{ L: any; canRotate: boolean }> => {
  const win = window as any;
  if (win.L && win.__fmsLeafletReady) {
    return Promise.resolve({ L: win.L, canRotate: !!win.__fmsLeafletCanRotate });
  }
  if (leafletPromise) return leafletPromise;
  leafletPromise = new Promise((resolve, reject) => {
    const finish = (canRotate: boolean) => {
      win.__fmsLeafletReady = true;
      win.__fmsLeafletCanRotate = canRotate;
      resolve({ L: win.L, canRotate });
    };

    const loadRotatePlugin = () => {
      if (typeof win.L?.Map?.prototype?.setBearing === 'function') {
        finish(true);
        return;
      }
      const rot = document.createElement('script');
      rot.src = 'https://unpkg.com/leaflet-rotate@0.2.8/dist/leaflet-rotate.js';
      rot.onload = () => finish(typeof win.L?.Map?.prototype?.setBearing === 'function');
      rot.onerror = () => finish(false);
      document.head.appendChild(rot);
    };

    if (win.L) {
      loadRotatePlugin();
      return;
    }

    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
    document.head.appendChild(css);

    const s = document.createElement('script');
    s.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
    s.onload = () => loadRotatePlugin();
    s.onerror = () => {
      leafletPromise = null;
      reject(new Error('Failed to load map library'));
    };
    document.head.appendChild(s);
  });
  return leafletPromise;
};

interface Props {
  staff: any[];
  /** Equipment list + jobs enable the equipment layer (units are located through their claiming crew). */
  equipment?: any[];
  flightJobs?: any[];
  selectedId?: string;
  onSelect?: (s: any) => void;
  height?: number;
}

const STALE_MS = 3 * 60 * 1000;
type Orientation = -90 | 90 | 0;

const escapeHtml = (v: string) =>
  String(v || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const colorFor = (s: any, stale: boolean, inside: boolean): string => {
  if (stale) return '#64748b';
  if (!inside) return '#f59e0b';
  switch (s.liveStatus) {
    case 'ON_JOB': return '#3b82f6';
    case 'ON_BREAK': return '#f97316';
    case 'IDLE': case 'AVAILABLE': return '#10b981';
    default: return '#38bdf8';
  }
};

const initials = (name: string) =>
  (name || '?').split(/\s+/).map(p => p[0]).slice(0, 2).join('').toUpperCase();

const formatDesignation = (s: any): string => {
  if (s.designation && String(s.designation).trim()) return String(s.designation).trim();
  if (s.role) return String(s.role).replace(/_/g, ' ');
  return 'Staff';
};

const makeStaffIcon = (s: any, stale: boolean, inside: boolean, selected: boolean, itemKey: string) =>
  L.divIcon({
    className: 'fms-staff-pin',
    iconSize: [selected ? 38 : 30, selected ? 38 : 30],
    iconAnchor: [selected ? 19 : 15, selected ? 19 : 15],
    html: `<div data-fms-key="${escapeHtml(itemKey)}" style="width:100%;height:100%;border-radius:50%;background:${colorFor(s, stale, inside)};border:2px solid #fff;
      display:flex;align-items:center;justify-content:center;color:#fff;font:800 ${selected ? 12 : 10}px sans-serif;
      cursor:pointer;pointer-events:auto;box-shadow:0 0 0 ${selected ? 4 : 0}px rgba(255,255,255,.35),0 2px 6px rgba(0,0,0,.55)">${escapeHtml(initials(s.name))}</div>`,
  });

const makeZoneLabelIcon = (label: string, compact = false) =>
  L.divIcon({
    className: '',
    iconSize: [0, 0],
    iconAnchor: [0, 0],
    html: `<div style="position:relative;display:inline-block;width:max-content;transform:translate(-50%,-50%);
      white-space:nowrap;padding:${compact ? '1px 4px' : '2px 6px'};border-radius:4px;
      background:${compact ? 'rgba(7,13,24,0.82)' : 'rgba(7,13,24,0.78)'};
      border:1px solid ${compact ? 'rgba(56,189,248,0.45)' : 'rgba(148,163,184,0.4)'};
      color:${compact ? '#bae6fd' : '#f1f5f9'};
      font:800 ${compact ? '8.5px' : '9px'}/1.25 ui-sans-serif,system-ui,sans-serif;letter-spacing:0.05em;
      pointer-events:none;box-shadow:0 1px 4px rgba(0,0,0,0.65)">${escapeHtml(label)}</div>`,
  });

const buildTooltipHtml = (s: any, zone: string, loc: any, ageTxt: string) => {
  const desig = formatDesignation(s);
  const empId = s.employeeId ? ` · ${s.employeeId}` : '';
  return `<div style="font-family:ui-sans-serif,system-ui,sans-serif;min-width:150px;line-height:1.35">
    <div style="font-weight:900;font-size:11px;text-transform:uppercase;letter-spacing:0.03em;color:#f8fafc">${escapeHtml(s.name)}</div>
    <div style="font-weight:700;font-size:9.5px;text-transform:uppercase;letter-spacing:0.05em;color:#38bdf8;margin-top:1px">${escapeHtml(desig)}${escapeHtml(empId)}</div>
    <div style="font-size:9.5px;color:#cbd5e1;margin-top:4px;border-top:1px solid rgba(148,163,184,0.25);padding-top:3px">
      ${escapeHtml(zone)}<br/>
      <span style="color:#94a3b8">±${loc.accuracy ?? '?'} m · ${escapeHtml(ageTxt)}</span>
    </div>
    <div style="font-size:8.5px;color:#10b981;font-weight:700;text-transform:uppercase;margin-top:3px">Click to open dossier</div>
  </div>`;
};


const metersToLat = (m: number) => m / 111320;
const metersToLng = (m: number, lat: number) => m / (111320 * Math.cos((lat * Math.PI) / 180));

/** Fan out markers that sit on (almost) the same spot so staff / equipment never stack on each other. */
const declutter = <T extends { lat: number; lng: number }>(items: T[], minDistM = 9): (T & { dLat: number; dLng: number })[] => {
  const placed: { lat: number; lng: number }[] = [];
  return items.map(it => {
    let lat = it.lat, lng = it.lng, n = 0;
    const clash = () => placed.some(p => {
      const dy = (p.lat - lat) * 111320;
      const dx = (p.lng - lng) * 111320 * Math.cos((lat * Math.PI) / 180);
      return Math.hypot(dx, dy) < minDistM;
    });
    while (clash() && n < 8) {
      n++;
      const angle = (n * 137.5 * Math.PI) / 180;           // golden-angle spiral
      const r = minDistM * (0.9 + 0.5 * Math.ceil(n / 4));
      lat = it.lat + metersToLat(Math.sin(angle) * r);
      lng = it.lng + metersToLng(Math.cos(angle) * r, it.lat);
    }
    placed.push({ lat, lng });
    return { ...it, dLat: lat, dLng: lng };
  });
};

const makeEquipmentIcon = (eqId: string, color: string, stale: boolean, outside: boolean, selected: boolean, _crewCount: number, itemKey: string) => {
  const isRf = /^RF/i.test(eqId);
  return L.divIcon({
    className: 'fms-eq-pin',
    iconSize: [0, 0],
    iconAnchor: [0, 0],
    html: `<div data-fms-key="${escapeHtml(itemKey)}" style="position:relative;display:inline-flex;align-items:center;justify-content:center;transform:translate(-50%,-50%);
      white-space:nowrap;padding:3px 9px;border-radius:${isRf ? '999px' : '7px'};cursor:pointer;pointer-events:auto;
      background:${stale ? '#475569' : color};color:#fff;
      border:2px ${outside ? 'dashed #ef4444' : 'solid #fff'};
      font:900 10.5px/1.15 ui-sans-serif,system-ui,sans-serif;letter-spacing:0.06em;
      box-shadow:0 0 0 ${selected ? 4 : 0}px rgba(255,255,255,.4),0 2px 7px rgba(0,0,0,.6);
      text-shadow:0 1px 2px rgba(0,0,0,.55)">
      <span>${escapeHtml(eqId)}</span>
    </div>`,
  });
};

const buildEquipmentTooltipHtml = (unit: any, zone: string, loc: any, ageTxt: string) => {
  const eq = unit.eq;
  const isRf = /^RF/i.test(eq.id);
  const crewHtml = unit.crew.map((c: any) => `
    <div style="margin-top:2px">
      <span style="font-weight:800;color:#f8fafc;text-transform:uppercase;font-size:10.5px">${escapeHtml(c.name)}</span>
      <span style="color:#38bdf8;font-weight:700;font-size:9px;text-transform:uppercase;letter-spacing:0.04em"> · ${escapeHtml(formatDesignation(c))}</span>
    </div>`).join('');

  let fuel = '';
  if (isRf) {
    const vol = Math.max(0, Math.round(Number(eq.currentVolume || 0)));
    const cap = Math.max(0, Math.round(Number(eq.maxCapacity || 0)));
    const pct = cap > 0 ? Math.min(100, Math.round((vol / cap) * 100)) : null;
    const barColor = pct === null ? '#38bdf8' : pct <= 20 ? '#ef4444' : pct <= 45 ? '#f59e0b' : '#10b981';
    fuel = `<div style="margin-top:5px;padding:4px 6px;border-radius:6px;background:rgba(15,23,42,0.75);border:1px solid rgba(148,163,184,0.22)">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:9.5px">
        <span style="color:#94a3b8;font-weight:800;text-transform:uppercase;letter-spacing:0.05em">Balance</span>
        <span style="color:#f8fafc;font-weight:900">${vol.toLocaleString()} L${cap > 0 ? ` <span style="color:#94a3b8;font-weight:700">/ ${cap.toLocaleString()} L (${pct}%)</span>` : ''}</span>
      </div>
      ${pct !== null ? `<div style="margin-top:3px;height:4px;border-radius:999px;background:rgba(148,163,184,0.2);overflow:hidden"><div style="width:${pct}%;height:100%;background:${barColor};border-radius:999px"></div></div>` : ''}
    </div>`;
  }

  const cleanStand = unit.job?.stand && !['---', 'TBA', ''].includes(String(unit.job.stand).trim().toUpperCase())
    ? String(unit.job.stand).trim()
    : '';
  const job = unit.job
    ? `<div style="margin-top:4px;padding:3px 6px;border-radius:6px;background:rgba(59,130,246,.18);border:1px solid rgba(59,130,246,.45);font-size:9.5px;color:#bfdbfe">
         ✈ <b>${escapeHtml(unit.job.flightNumber || '')}</b>${cleanStand ? ' · Stand ' + escapeHtml(cleanStand) : ''}</div>`
    : '';
  return `<div style="font-family:ui-sans-serif,system-ui,sans-serif;min-width:195px;line-height:1.35">
    <div style="display:flex;align-items:center;gap:6px">
      <span style="font-weight:900;font-size:12px;letter-spacing:0.05em;color:${unit.color}">${escapeHtml(eq.id)}</span>
      <span style="font-size:9px;font-weight:800;text-transform:uppercase;color:#94a3b8">${escapeHtml(eq.type || '')} · ${escapeHtml(eq.status || '')}</span>
    </div>
    ${eq.name && eq.name !== eq.id ? `<div style="font-size:9.5px;color:#cbd5e1">${escapeHtml(eq.name)}</div>` : ''}
    ${fuel}
    <div style="margin-top:5px;border-top:1px solid rgba(148,163,184,0.25);padding-top:3px">
      <div style="font-size:8.5px;font-weight:800;letter-spacing:0.08em;color:#94a3b8;text-transform:uppercase">Crew (${unit.crew.length})</div>
      ${crewHtml}
    </div>
    ${job}
    <div style="font-size:9.5px;color:#cbd5e1;margin-top:4px;border-top:1px solid rgba(148,163,184,0.25);padding-top:3px">
      ${escapeHtml(zone)}${loc.inside_airport === false ? ' <b style="color:#f59e0b">⚠ outside fence</b>' : ''}<br/>
      <span style="color:#94a3b8">±${loc.accuracy ?? '?'} m · ${escapeHtml(ageTxt)}</span>
    </div>
    <div style="font-size:8.5px;color:#10b981;font-weight:700;text-transform:uppercase;margin-top:3px">Click to open crew dossier</div>
  </div>`;
};

/** Live satellite map of staff positions (Leaflet + Esri World Imagery), rotated horizontally by default. */
export const LiveStaffMap: React.FC<Props> = ({ staff, equipment = [], flightJobs = [], selectedId, onSelect, height = 380 }) => {
  const elRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);
  const staffLayerRef = useRef<any>(null);
  const overviewLabelsRef = useRef<any>(null);
  const standLabelsRef = useRef<any>(null);
  const tileRef = useRef<any>(null);
  const markerMapRef = useRef<Map<string, { marker: any; circle: any; subject: any; iconKey: string; openDossier: (ev?: any) => void }>>(new Map());
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  const [layer, setLayer] = useState<'sat' | 'street'>('sat');
  const [bearing, setBearing] = useState<Orientation>(-90);
  const [canRotate, setCanRotate] = useState(false);
  const [tick, setTick] = useState(0);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [showStaff, setShowStaff] = useState(true);
  const [showEquip, setShowEquip] = useState(true);

  useEffect(() => {
    loadLeaflet()
      .then(({ canRotate: rot }) => {
        setCanRotate(rot);
        setReady(true);
      })
      .catch(() => setLoadError(true));
  }, []);

  // Init once (horizontal -90° by default so Hulhulé stretches left-to-right)
  useEffect(() => {
    if (!ready || !elRef.current || mapRef.current) return;
    const opts: any = {
      zoomControl: true,
      attributionControl: true,
    };
    if (canRotate) {
      opts.rotate = true;
      opts.bearing = bearing;
      opts.rotateControl = false;
      opts.touchRotate = false;
      opts.shiftKeyRotate = false;
    }
    const map = L.map(elRef.current, opts).setView([VELANA_CENTER.lat, VELANA_CENTER.lng], 15);
    mapRef.current = map;
    staffLayerRef.current = L.layerGroup().addTo(map);
    overviewLabelsRef.current = L.layerGroup().addTo(map);
    standLabelsRef.current = L.layerGroup();

    // Accurate Velana International Airport geofence overlay
    L.polygon(VELANA_GEOFENCE as any, {
      color: '#10b981',
      weight: 2,
      dashArray: '6 4',
      fillColor: '#10b981',
      fillOpacity: 0.04,
      interactive: false,
    }).addTo(map);

    // Permanent & zoom-adaptive landmarks
    VELANA_LANDMARKS.forEach(lm => {
      if (lm.zoomedLabel) {
        L.marker([lm.lat, lm.lng], {
          icon: makeZoneLabelIcon(lm.label, false),
          interactive: false,
          zIndexOffset: -500,
        }).addTo(overviewLabelsRef.current);
        L.marker([lm.lat, lm.lng], {
          icon: makeZoneLabelIcon(lm.zoomedLabel, false),
          interactive: false,
          zIndexOffset: -500,
        }).addTo(standLabelsRef.current);
      } else {
        const targetLayer = lm.hideOnZoom ? overviewLabelsRef.current : map;
        L.marker([lm.lat, lm.lng], {
          icon: makeZoneLabelIcon(lm.label, false),
          interactive: false,
          zIndexOffset: -500,
        }).addTo(targetLayer);
      }
    });

    // Individual stand labels (A1–A9, ST2–ST9, A10–A12, F1–F4) shown when zoomed in (zoom >= 16)
    VELANA_STANDS.filter(st => st.showLabel).forEach(st => {
      L.marker([st.lat, st.lng], {
        icon: makeZoneLabelIcon(st.stand, true),
        interactive: false,
        zIndexOffset: -450,
      }).addTo(standLabelsRef.current);
    });

    const syncZoomLabels = () => {
      const z = map.getZoom();
      if (z >= 16) {
        if (map.hasLayer(overviewLabelsRef.current)) map.removeLayer(overviewLabelsRef.current);
        if (!map.hasLayer(standLabelsRef.current)) standLabelsRef.current.addTo(map);
      } else {
        if (!map.hasLayer(overviewLabelsRef.current)) overviewLabelsRef.current.addTo(map);
        if (map.hasLayer(standLabelsRef.current)) map.removeLayer(standLabelsRef.current);
      }
    };
    map.on('zoomend', syncZoomLabels);
    syncZoomLabels();

    setTimeout(() => map.invalidateSize(), 200);
    const t = setInterval(() => setTick(n => n + 1), 30000); // refresh stale state

    // Delegated capture-phase listener on the map container: stops pointerdown/mousedown/touchstart
    // BEFORE Leaflet's Draggable can start panning the map, and opens the dossier cleanly on click.
    const container = elRef.current;
    const onCaptureBlockDrag = (e: Event) => {
      const target = (e.target as HTMLElement | null)?.closest?.('[data-fms-key]') as HTMLElement | null;
      if (target) {
        e.stopPropagation();
        if (e.type === 'mousedown') e.preventDefault();
      }
    };
    const onCaptureClick = (e: MouseEvent) => {
      const target = (e.target as HTMLElement | null)?.closest?.('[data-fms-key]') as HTMLElement | null;
      const key = target?.getAttribute('data-fms-key');
      if (!key) return;
      const entry = markerMapRef.current.get(key);
      if (entry) {
        e.stopPropagation();
        e.preventDefault();
        entry.marker.closeTooltip?.();
        // Defer to next tick so the browser's click cycle completes cleanly before modal mounts
        setTimeout(() => entry.openDossier(), 0);
      }
    };
    container.addEventListener('pointerdown', onCaptureBlockDrag, true);
    container.addEventListener('mousedown', onCaptureBlockDrag, true);
    container.addEventListener('touchstart', onCaptureBlockDrag, true);
    container.addEventListener('click', onCaptureClick, true);

    return () => {
      clearInterval(t);
      container.removeEventListener('pointerdown', onCaptureBlockDrag, true);
      container.removeEventListener('mousedown', onCaptureBlockDrag, true);
      container.removeEventListener('touchstart', onCaptureBlockDrag, true);
      container.removeEventListener('click', onCaptureClick, true);
      markerMapRef.current.clear();
      map.remove();
      mapRef.current = null;
    };
  }, [ready, canRotate]);

  // Apply bearing changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !canRotate || typeof map.setBearing !== 'function') return;
    map.setBearing(bearing);
    setTimeout(() => map.invalidateSize(), 50);
  }, [bearing, canRotate, ready]);

  // Base tile layer
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileRef.current) map.removeLayer(tileRef.current);
    tileRef.current = layer === 'sat'
      ? L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
          { maxZoom: 19, attribution: 'Tiles &copy; Esri' })
      : L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
          { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' });
    tileRef.current.addTo(map).bringToBack();
  }, [layer, ready]);

  // Build map "items": exclusive equipment owner (newest QR scan) + optional 2nd crew ONLY from
  // an IN_PROGRESS flight job with that operator + remaining solo staff pins
  const items = useMemo(() => {
    const located = (s: any) => s?.current_location && typeof s.current_location.lat === 'number';
    const norm = (v: any) => String(v || '').trim().toUpperCase();
    const staffMatches = (s: any, ref: any) => {
      const r = norm(ref);
      if (!r || !s) return false;
      return norm(s.id) === r || (s.employeeId && norm(s.employeeId) === r) || norm(s.name) === r;
    };

    const eqById = new Map<string, any>();
    (equipment || []).forEach(e => eqById.set(norm(e.id), e));

    // Group located claim candidates by equipment ID so we can pick the ONE exclusive holder
    const candidatesByEq = new Map<string, { eq: any; candidates: any[] }>();
    if (showEquip) {
      staff.forEach(s => {
        if (!located(s) || !s.claimedVehicleId) return;
        const eq = eqById.get(norm(s.claimedVehicleId));
        if (!eq) return;
        let bucket = candidatesByEq.get(eq.id);
        if (!bucket) {
          bucket = { eq, candidates: [] };
          candidatesByEq.set(eq.id, bucket);
        }
        bucket.candidates.push(s);
      });
    }

    const activeJobs = (flightJobs || []).filter((j: any) => j.status === 'IN_PROGRESS');
    const mergedStaffIds = new Set<string>();
    const units: any[] = [];

    for (const { eq, candidates } of candidatesByEq.values()) {
      // Exclusive ownership: explicit QR scan beats job-inferred, then newest claim timestamp wins
      const sorted = [...candidates].sort((a: any, b: any) => {
        const sa = a.claimedFromScan ? 1 : 0;
        const sb = b.claimedFromScan ? 1 : 0;
        if (sa !== sb) return sb - sa;
        const ca = a.claimedVehicleAt ? new Date(a.claimedVehicleAt).getTime() : 0;
        const cb = b.claimedVehicleAt ? new Date(b.claimedVehicleAt).getTime() : 0;
        if (ca !== cb) return cb - ca;
        const ta = a.current_location?.timestamp ? new Date(a.current_location.timestamp).getTime() : 0;
        const tb = b.current_location?.timestamp ? new Date(b.current_location.timestamp).getTime() : 0;
        return tb - ta;
      });

      const primary = sorted[0];
      const crew: any[] = [primary];
      mergedStaffIds.add(primary.id);

      // Find an IN_PROGRESS flight job for this unit or scanning operator
      const job =
        activeJobs.find((j: any) =>
          (norm(j.vehicleId) === norm(eq.id) && (staffMatches(primary, j.assignedTo) || staffMatches(primary, j.assignedOfficer)))
        ) ||
        activeJobs.find((j: any) =>
          staffMatches(primary, j.assignedTo) || staffMatches(primary, j.assignedOfficer)
        ) ||
        activeJobs.find((j: any) => norm(j.vehicleId) === norm(eq.id)) ||
        null;

      // Only add a 2nd crew member if assigned alongside the primary operator on that IN_PROGRESS flight job
      if (job && (staffMatches(primary, job.assignedTo) || staffMatches(primary, job.assignedOfficer))) {
        const partnerRefs = [job.assignedTo, job.assignedOfficer].filter(Boolean);
        for (const ref of partnerRefs) {
          if (staffMatches(primary, ref)) continue;
          const partner = staff.find(s => staffMatches(s, ref));
          if (partner) {
            if (!crew.some(c => c.id === partner.id)) {
              crew.push(partner);
              mergedStaffIds.add(partner.id);
            }
          } else if (!crew.some(c => norm(c.name) === norm(ref))) {
            crew.push({ id: `job-partner-${ref}`, name: String(ref), role: 'JOB CREW' });
          }
        }
      }

      units.push({
        kind: 'unit',
        key: 'e:' + eq.id,
        eq,
        crew,
        primary,
        job,
        color: getEquipmentHexColor(eq.id),
        lat: primary.current_location.lat,
        lng: primary.current_location.lng,
      });
    }

    const solo: any[] = [];
    if (showStaff) {
      staff.forEach(s => {
        if (!located(s) || mergedStaffIds.has(s.id)) return;
        solo.push({
          kind: 'staff',
          key: 's:' + s.id,
          staff: s,
          lat: s.current_location.lat,
          lng: s.current_location.lng,
        });
      });
    }

    return declutter<any>([...units, ...solo]);
  }, [staff, equipment, flightJobs, showStaff, showEquip, tick]);

  // Update markers IN PLACE (prevents DOM teardown mid-click & preserves hover tooltips)
  useEffect(() => {
    const map = mapRef.current, group = staffLayerRef.current;
    if (!map || !group) return;

    const existing = markerMapRef.current;
    const seen = new Set<string>();

    const bindPinPointer = (item: { marker: any; openDossier: (ev?: any) => void }) => {
      const el = item.marker.getElement?.();
      if (!el || el.dataset.fmsBound === '1') return;
      el.dataset.fmsBound = '1';
      // Prevent Leaflet map drag / leaflet-rotate from swallowing clicks on the pin,
      // and open the dossier on the actual 'click' event (NOT 'pointerup', which would
      // mount the modal backdrop before the browser's 'click' fires and immediately close it!).
      L.DomEvent.disableClickPropagation(el);
      el.addEventListener('click', (e: MouseEvent) => {
        e.stopPropagation();
        item.marker.closeTooltip?.();
        item.openDossier();
      });
    };

    items.forEach((it: any) => {
      seen.add(it.key);
      const isUnit = it.kind === 'unit';
      const subject = isUnit ? it.primary : it.staff;
      const loc = subject.current_location;
      const ageMs = loc.timestamp ? Date.now() - new Date(loc.timestamp).getTime() : Infinity;
      const stale = ageMs > STALE_MS;
      const inside = isInsideVelana(loc.lat, loc.lng);
      const zone = detectAirportZone(loc.lat, loc.lng);
      const ageTxt = !isFinite(ageMs) ? 'unknown' : ageMs < 60000 ? 'just now' : `${Math.round(ageMs / 60000)} min ago`;
      const selected = isUnit ? it.crew.some((c: any) => c.id === selectedId) : it.staff.id === selectedId;
      const ll: any = [it.dLat, it.dLng];
      const trueLl: any = [loc.lat, loc.lng];

      const color = isUnit ? it.color : colorFor(subject, stale, inside);
      const tooltipHtml = isUnit
        ? buildEquipmentTooltipHtml(it, zone, loc, ageTxt)
        : buildTooltipHtml(subject, zone, loc, ageTxt);
      const iconKey = isUnit
        ? `${color}|${stale ? 1 : 0}|${inside ? 1 : 0}|${selected ? 1 : 0}|${it.crew.length}|${it.eq.id}`
        : `${color}|${selected ? 1 : 0}|${initials(subject.name)}`;
      const makeIcon = () => isUnit
        ? makeEquipmentIcon(it.eq.id, color, stale, !inside, selected, it.crew.length, it.key)
        : makeStaffIcon(subject, stale, inside, selected, it.key);

      let entry = existing.get(it.key);
      if (!entry) {
        const circle = L.circle(trueLl, {
          radius: loc.accuracy || 0,
          color,
          weight: 1,
          fillOpacity: loc.accuracy ? 0.12 : 0,
          opacity: loc.accuracy ? 0.75 : 0,
          interactive: false,
        }).addTo(group);

        const marker = L.marker(ll, {
          icon: makeIcon(),
          keyboard: false,
          zIndexOffset: isUnit ? (selected ? 1200 : 300) : (selected ? 1000 : 100),
        });
        marker.bindTooltip(tooltipHtml, {
          direction: 'top',
          offset: isUnit ? [0, -14] : [0, -16],
          opacity: 0.98,
          className: 'fms-staff-tooltip',
        });

        let lastFired = 0;
        const openDossier = (ev?: any) => {
          const now = Date.now();
          if (now - lastFired < 250) return;
          lastFired = now;
          if (ev?.originalEvent) ev.originalEvent.stopPropagation?.();
          onSelectRef.current?.(entry!.subject);
        };

        entry = { marker, circle, subject, iconKey, openDossier };
        marker.on('click', openDossier);
        marker.on('add', () => bindPinPointer(entry!));
        marker.addTo(group);
        bindPinPointer(entry);
        existing.set(it.key, entry);
      } else {
        entry.subject = subject;
        entry.marker.setLatLng(ll);
        if (entry.iconKey !== iconKey) {
          entry.iconKey = iconKey;
          entry.marker.setIcon(makeIcon());
          bindPinPointer(entry);
        }
        entry.marker.setZIndexOffset(isUnit ? (selected ? 1200 : 300) : (selected ? 1000 : 100));
        entry.marker.setTooltipContent(tooltipHtml);

        entry.circle.setLatLng(trueLl);
        entry.circle.setRadius(loc.accuracy || 0);
        entry.circle.setStyle({
          color,
          fillOpacity: loc.accuracy ? 0.12 : 0,
          opacity: loc.accuracy ? 0.75 : 0,
        });
      }
    });

    // Remove markers no longer present (staff left, unit released, layer toggled off)
    for (const [key, entry] of existing.entries()) {
      if (!seen.has(key)) {
        group.removeLayer(entry.marker);
        group.removeLayer(entry.circle);
        existing.delete(key);
      }
    }
  }, [items, selectedId, ready]);

  const showAirfield = () => {
    const map = mapRef.current;
    if (!map) return;
    map.setView([VELANA_CENTER.lat, VELANA_CENTER.lng], bearing === 0 ? 14 : 15);
  };

  const focusStaff = () => {
    const map = mapRef.current;
    if (!map) return;
    const pts = staff
      .filter(s => typeof s.current_location?.lat === 'number')
      .map(s => [s.current_location.lat, s.current_location.lng]);
    if (pts.length === 1) {
      map.setView(pts[0], 17);
    } else if (pts.length > 1) {
      map.fitBounds(L.latLngBounds(pts as any), { padding: [45, 45], maxZoom: 17 });
    } else {
      showAirfield();
    }
  };

  const cycleOrientation = () => {
    setBearing(b => (b === -90 ? 90 : b === 90 ? 0 : -90));
  };

  const orientationLabel = bearing === -90 ? '←N Horiz' : bearing === 90 ? 'N→ Flip' : '↑N Up';
  const located = staff.filter(s => typeof s.current_location?.lat === 'number').length;
  const unitCount = items.filter((i: any) => i.kind === 'unit').length;

  return (
    <div className="relative z-0 isolate rounded-2xl border border-outline overflow-hidden bg-surface-dim/40">
      {/* Dark theme styling for Leaflet hover tooltips */}
      <style>{`
        .fms-staff-tooltip.leaflet-tooltip {
          background: rgba(10, 18, 32, 0.96);
          border: 1px solid rgba(56, 189, 248, 0.45);
          border-radius: 10px;
          padding: 7px 10px;
          color: #f8fafc;
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.6);
          pointer-events: none !important;
        }
        .fms-staff-tooltip.leaflet-tooltip-top::before {
          border-top-color: rgba(10, 18, 32, 0.96);
        }
      `}</style>
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[9px] font-black uppercase tracking-wider text-on-surface-dim">
        <span>
          <span className="inline-block w-2 h-2 rounded-full bg-emerald-500 animate-pulse mr-1.5" />
          Live Airfield · {located}/{staff.length} located{showEquip ? ` · ${unitCount} unit${unitCount === 1 ? '' : 's'}` : ''}
        </span>
        <span className="flex flex-wrap gap-1.5">
          <button onClick={showAirfield} className="px-2 py-1 rounded bg-primary/10 text-primary hover:bg-primary/20 transition-colors">
            Airfield
          </button>
          <button
            onClick={() => setShowStaff(v => !v)}
            className={`px-2 py-1 rounded transition-colors ${showStaff ? 'bg-sky-500/20 text-sky-400' : 'bg-surface-dim text-on-surface-dim line-through opacity-70'}`}
            title="Show / hide staff pins"
          >
            Staff
          </button>
          <button
            onClick={() => setShowEquip(v => !v)}
            className={`px-2 py-1 rounded transition-colors ${showEquip ? 'bg-amber-500/20 text-amber-400' : 'bg-surface-dim text-on-surface-dim line-through opacity-70'}`}
            title="Show / hide equipment units (tracked through their crew)"
          >
            Equip
          </button>
          <button onClick={focusStaff} className="px-2 py-1 rounded bg-primary/10 text-primary hover:bg-primary/20 transition-colors">
            Focus staff
          </button>
          {canRotate && (
            <button onClick={cycleOrientation} className="px-2 py-1 rounded bg-primary/10 text-primary hover:bg-primary/20 transition-colors" title="Toggle map rotation">
              {orientationLabel}
            </button>
          )}
          <button onClick={() => setLayer(l => (l === 'sat' ? 'street' : 'sat'))} className="px-2 py-1 rounded bg-primary/10 text-primary hover:bg-primary/20 transition-colors">
            {layer === 'sat' ? 'Street' : 'Satellite'}
          </button>
        </span>
      </div>
      {loadError ? (
        <div style={{ height }} className="flex items-center justify-center text-[10px] font-bold text-on-surface-dim">
          Map library could not be loaded (check internet access to unpkg.com).
        </div>
      ) : (
        <div ref={elRef} className="relative z-0" style={{ height, width: '100%' }} />
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 text-[8.5px] font-bold text-on-surface-dim uppercase">
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          <span style={{ color: '#3b82f6' }}>● On job</span>
          <span style={{ color: '#10b981' }}>● Available</span>
          <span style={{ color: '#f97316' }}>● Break</span>
          <span style={{ color: '#f59e0b' }}>● Outside airport</span>
          <span style={{ color: '#e2e8f0' }}>▣ Equipment (EQ ID, crew on hover)</span>
          <span style={{ color: '#64748b' }}>● Stale (&gt;3 min)</span>
        </div>
        {canRotate && (
          <span className="opacity-70">
            {bearing === -90 ? '← N · Zoom in for stand numbers' : bearing === 90 ? 'N → · Zoom in for stand numbers' : '↑ North Up'}
          </span>
        )}
      </div>
    </div>
  );
};
