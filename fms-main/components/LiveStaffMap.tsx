import React, { useEffect, useRef, useState } from 'react';
import {
  VELANA_GEOFENCE,
  VELANA_CENTER,
  VELANA_LANDMARKS,
  VELANA_STANDS,
  detectAirportZone,
  isInsideVelana,
} from '../services/geofenceService';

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

const makeStaffIcon = (s: any, stale: boolean, inside: boolean, selected: boolean) =>
  L.divIcon({
    className: 'fms-staff-pin',
    iconSize: [selected ? 38 : 30, selected ? 38 : 30],
    iconAnchor: [selected ? 19 : 15, selected ? 19 : 15],
    html: `<div style="width:100%;height:100%;border-radius:50%;background:${colorFor(s, stale, inside)};border:2px solid #fff;
      display:flex;align-items:center;justify-content:center;color:#fff;font:800 ${selected ? 12 : 10}px sans-serif;
      cursor:pointer;box-shadow:0 0 0 ${selected ? 4 : 0}px rgba(255,255,255,.35),0 2px 6px rgba(0,0,0,.55)">${escapeHtml(initials(s.name))}</div>`,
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

/** Live satellite map of staff positions (Leaflet + Esri World Imagery), rotated horizontally by default. */
export const LiveStaffMap: React.FC<Props> = ({ staff, selectedId, onSelect, height = 380 }) => {
  const elRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);
  const staffLayerRef = useRef<any>(null);
  const overviewLabelsRef = useRef<any>(null);
  const standLabelsRef = useRef<any>(null);
  const tileRef = useRef<any>(null);
  const markerMapRef = useRef<Map<string, { marker: any; circle: any; staff: any; iconKey: string; openDossier: (ev?: any) => void }>>(new Map());
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  const [layer, setLayer] = useState<'sat' | 'street'>('sat');
  const [bearing, setBearing] = useState<Orientation>(-90);
  const [canRotate, setCanRotate] = useState(false);
  const [tick, setTick] = useState(0);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState(false);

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

    // Permanent landmarks (NFF, North Apron, OFF, DOM, T1, East Apron, Seaplane Fuel Farm, Seaplane Terminal)
    VELANA_LANDMARKS.forEach(lm => {
      const targetLayer = lm.hideOnZoom ? overviewLabelsRef.current : map;
      L.marker([lm.lat, lm.lng], {
        icon: makeZoneLabelIcon(lm.label, false),
        interactive: false,
        zIndexOffset: -500,
      }).addTo(targetLayer);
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
    return () => {
      clearInterval(t);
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

  // Update staff markers IN PLACE (prevents DOM teardown mid-click & preserves hover tooltips)
  useEffect(() => {
    const map = mapRef.current, group = staffLayerRef.current;
    if (!map || !group) return;

    const existing = markerMapRef.current;
    const seen = new Set<string>();

    staff.forEach(s => {
      const loc = s.current_location;
      if (!loc || typeof loc.lat !== 'number') return;
      seen.add(s.id);

      const ageMs = loc.timestamp ? Date.now() - new Date(loc.timestamp).getTime() : Infinity;
      const stale = ageMs > STALE_MS;
      const selected = s.id === selectedId;
      const inside = isInsideVelana(loc.lat, loc.lng);
      const zone = detectAirportZone(loc.lat, loc.lng);
      const ll: any = [loc.lat, loc.lng];
      const ageTxt = !isFinite(ageMs) ? 'unknown' : ageMs < 60000 ? 'just now' : `${Math.round(ageMs / 60000)} min ago`;
      const tooltipHtml = buildTooltipHtml(s, zone, loc, ageTxt);
      const color = colorFor(s, stale, inside);
      const iconKey = `${color}|${selected ? 1 : 0}|${initials(s.name)}`;

      const bindPinPointer = (item: { marker: any; openDossier: (ev?: any) => void }) => {
        const el = item.marker.getElement?.();
        if (!el || el.dataset.fmsBound === '1') return;
        el.dataset.fmsBound = '1';
        let downX = 0, downY = 0;
        el.addEventListener('pointerdown', (e: PointerEvent) => {
          downX = e.clientX;
          downY = e.clientY;
          e.stopPropagation();
        });
        el.addEventListener('pointerup', (e: PointerEvent) => {
          if (Math.hypot(e.clientX - downX, e.clientY - downY) <= 10) {
            e.stopPropagation();
            item.openDossier();
          }
        });
      };

      let entry = existing.get(s.id);
      if (!entry) {
        const icon = makeStaffIcon(s, stale, inside, selected);
        const circle = L.circle(ll, {
          radius: loc.accuracy || 0,
          color,
          weight: 1,
          fillOpacity: loc.accuracy ? 0.14 : 0,
          opacity: loc.accuracy ? 0.8 : 0,
          interactive: false,
        }).addTo(group);

        const marker = L.marker(ll, { icon, zIndexOffset: selected ? 1000 : 100 });
        marker.bindTooltip(tooltipHtml, {
          direction: 'top',
          offset: [0, -16],
          opacity: 0.98,
          className: 'fms-staff-tooltip',
        });

        // Trigger dossier open reliably on both Leaflet click and direct pointer tap
        // (avoids leaflet-rotate micro-drag swallowing clicks)
        let lastFired = 0;
        const openDossier = (ev?: any) => {
          const now = Date.now();
          if (now - lastFired < 250) return;
          lastFired = now;
          if (ev?.originalEvent) ev.originalEvent.stopPropagation?.();
          onSelectRef.current?.(entry!.staff);
        };

        entry = { marker, circle, staff: s, iconKey, openDossier };
        marker.on('click', openDossier);
        marker.on('add', () => bindPinPointer(entry!));
        marker.addTo(group);
        bindPinPointer(entry);
        existing.set(s.id, entry);
      } else {
        entry.staff = s;
        entry.marker.setLatLng(ll);
        if (entry.iconKey !== iconKey) {
          entry.iconKey = iconKey;
          entry.marker.setIcon(makeStaffIcon(s, stale, inside, selected));
          bindPinPointer(entry);
        }
        entry.marker.setZIndexOffset(selected ? 1000 : 100);
        entry.marker.setTooltipContent(tooltipHtml);

        entry.circle.setLatLng(ll);
        entry.circle.setRadius(loc.accuracy || 0);
        entry.circle.setStyle({
          color,
          fillOpacity: loc.accuracy ? 0.14 : 0,
          opacity: loc.accuracy ? 0.8 : 0,
        });
      }
    });

    // Remove markers for staff no longer in filtered list
    for (const [id, entry] of existing.entries()) {
      if (!seen.has(id)) {
        group.removeLayer(entry.marker);
        group.removeLayer(entry.circle);
        existing.delete(id);
      }
    }
  }, [staff, selectedId, ready, tick]);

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

  return (
    <div className="rounded-2xl border border-outline overflow-hidden bg-surface-dim/40">
      {/* Dark theme styling for Leaflet hover tooltips */}
      <style>{`
        .fms-staff-tooltip.leaflet-tooltip {
          background: rgba(10, 18, 32, 0.96);
          border: 1px solid rgba(56, 189, 248, 0.45);
          border-radius: 10px;
          padding: 7px 10px;
          color: #f8fafc;
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.6);
        }
        .fms-staff-tooltip.leaflet-tooltip-top::before {
          border-top-color: rgba(10, 18, 32, 0.96);
        }
      `}</style>
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[9px] font-black uppercase tracking-wider text-on-surface-dim">
        <span>
          <span className="inline-block w-2 h-2 rounded-full bg-emerald-500 animate-pulse mr-1.5" />
          Live Airfield · {located}/{staff.length} located
        </span>
        <span className="flex flex-wrap gap-1.5">
          <button onClick={showAirfield} className="px-2 py-1 rounded bg-primary/10 text-primary hover:bg-primary/20 transition-colors">
            Airfield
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
        <div ref={elRef} style={{ height, width: '100%' }} />
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 text-[8.5px] font-bold text-on-surface-dim uppercase">
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          <span style={{ color: '#3b82f6' }}>● On job</span>
          <span style={{ color: '#10b981' }}>● Available</span>
          <span style={{ color: '#f97316' }}>● Break</span>
          <span style={{ color: '#f59e0b' }}>● Outside airport</span>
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
