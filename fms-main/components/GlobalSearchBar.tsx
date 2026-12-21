/**
 * GlobalSearchBar.tsx — Modern Spotlight / Command-K Global Search & Palette
 *
 * Uses Okapi BM25 + Damerau-Levenshtein fuzzy matching + domain synonyms
 * to search across ALL RBAC-permitted FMS entities:
 *  - Modules & Pages (so typing "equip" immediately finds "Equipment Status"!)
 *  - Equipment Fleet
 *  - Active Flight Jobs
 *  - Live Staff (real Supabase staff directory)
 *  - Bulk Storage Tanks
 *  - Recent & Live BigQuery Operational Logs
 *  - Shipments, Vessels & Discharges
 *  - Alerts & Delay Records
 *  - Finance Customers (strictly finance-authorized roles)
 */

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  Search,
  Sparkles,
  ArrowRight,
  X,
  Plane,
  Truck,
  Users,
  Droplet,
  History,
  Ship,
  AlertTriangle,
  Receipt,
  LayoutGrid,
  Clock,
  CornerDownLeft,
  Loader2,
  Tv,
  Settings,
} from 'lucide-react';
import {
  User,
  UserRole,
  Equipment,
  FlightJob,
  StaffMember,
  Tank,
  FlightLog,
  BridgingLog,
  ShipmentData,
  Vessel,
  Alert,
  DelayLog,
} from '../types';
import { MOCK_USERS } from '../constants';
import { getRoleMenuItems, canAccessItpTvDisplay } from '../utils/navigation';
import { PermissionMatrix } from '../services/roleService';
import { supabaseService } from '../services/supabaseService';
import { getMarineDischargeRecords } from '../utils/marineDischarges';
import { BM25SearchIndex, getHighlightSegments, tokenize } from '../services/searchEngine';

export type SearchCategory =
  | 'all'
  | 'module'
  | 'flight'
  | 'equipment'
  | 'staff'
  | 'tank'
  | 'log'
  | 'marine'
  | 'alert'
  | 'finance';

interface SearchItem {
  id: string;
  category: Exclude<SearchCategory, 'all'>;
  title: string;
  subtitle: string;
  meta?: string;
  badge?: string;
  badgeTone?: 'primary' | 'success' | 'warning' | 'error' | 'neutral';
  icon?: React.ElementType;
  avatar?: string;
  raw?: any;
  onSelect: () => void;
}

interface GlobalSearchBarProps {
  currentUser: User;
  permissions?: PermissionMatrix;
  canView: (moduleKey: string) => boolean;
  equipment: Equipment[];
  flightJobs: FlightJob[];
  staff: StaffMember[];
  tanks: Tank[];
  flightLogs: FlightLog[];
  bridgingLogs?: BridgingLog[];
  fillingStationLogs?: FlightLog[];
  shipments?: ShipmentData[];
  vessels?: Vessel[];
  alerts?: Alert[];
  delayLogs?: DelayLog[];
  financeCustomers?: any[];
  onNavigate: (view: string) => void;
  onSelectFlightJob: (job: FlightJob) => void;
  onSelectEquipment: (equipmentId: string) => void;
  onOpenAssistant: (query: string) => void;
  /** External trigger counter so mobile search button can open the Command Palette */
  paletteOpenTrigger?: number;
}

const RECENT_SEARCHES_KEY = 'fms_recent_searches';

const MODULE_KEYWORDS: Record<string, string[]> = {
  dashboard: ['home', 'overview', 'main', 'kpi', 'live', 'tasks'],
  briefing: ['shift', 'handover', 'attendance', 'roster', 'vvip', 'diesel needs', 'notes'],
  'assignment-logs': ['assignments', 'rotation', 'matrix', 'domestic teams', 'equipment assignments'],
  'qc-checks': ['quality', 'control', 'om-001', 'o-003', 'sampling', 'water', 'sediment', 'inspection', 'jig'],
  schedule: ['assign', 'timetable', 'arrivals', 'departures', 'adhoc', 'fids'],
  intoplane: ['refuel', 'refueling', 'flight', 'fueling', 'apron', 'hydrant', 'job', 'delivery'],
  equipment: ['equip', 'equipment', 'fleet', 'refueller', 'refueler', 'dispenser', 'bowser', 'truck', 'vehicle', 'maintenance', 'breakdown', 'rf', 'hd', 'qr'],
  history: ['log', 'logs', 'archive', 'operation archive', 'past', 'ticket', 'invoice', 'totalizer', 'audit', 'csv'],
  'staff-tracker': ['staff', 'personnel', 'gps', 'live map', 'location', 'online', 'employee', 'tracker'],
  performance: ['turnaround', 'delay', 'delays', 'kpi', 'aocc', 'efficiency', 'lpm', 'refueling performance'],
  'depot-reports': ['fuel reports', 'analytics', 'daily sales', 'weekly', 'summary', 'export'],
  stock: ['tank', 'tanks', 'storage', 'inventory', 'reconciliation', 'ullage', 'level', 'jet a1'],
  bridging: ['refueler loading', 'loading', 'transfer', 'replenish', 'depot transfer'],
  'marine-loading': ['marine', 'vessel', 'barge', 'provisioning', 'local sales'],
  marine: ['tanker', 'discharge', 'shipment', 'cargo', 'receipt', 'bl'],
  seaplane: ['tma', 'dhc-6', 'float', 'manta', 'pump'],
  'lfs-afs': ['filling station', 'diesel', 'petrol', 'lfs', 'afs', 'landside', 'airside', 'ground'],
  forecasting: ['forecast', 'trend', 'runway', 'demand', 'prediction', 'projection', 'days left'],
  executive: ['exec', 'board', 'multi-year', 'yoy', 'comparison', 'management'],
  'commercial-reports': ['commercial', 'sales', 'volume', 'revenue', 'airlines'],
  finance: ['billing', 'balance', 'credit', 'advance', 'payment', 'prepayment', 'customer account', 'rate'],
  reports: ['financial reports', 'pdf', 'export'],
  'customer-portal': ['portal', 'airline', 'my flights'],
  admin: ['settings', 'system settings', 'roles', 'permissions', 'users', 'tickets', 'master db'],
  'tv-display': ['tv', 'kiosk', 'portrait', 'display', 'screen'],
};

const FINANCE_ROLES = new Set<UserRole>([
  UserRole.ADMIN,
  UserRole.FINANCE,
  UserRole.COMMERCIAL,
  UserRole.EXECUTIVE,
  UserRole.FUEL_MANAGEMENT,
  UserRole.MACL_MANAGEMENT,
]);

const CATEGORY_META: Record<Exclude<SearchCategory, 'all'>, { label: string; icon: React.ElementType; tone: string }> = {
  module: { label: 'Modules', icon: LayoutGrid, tone: 'text-primary bg-primary/10' },
  flight: { label: 'Flights', icon: Plane, tone: 'text-primary bg-primary/10' },
  equipment: { label: 'Equipment', icon: Truck, tone: 'text-warning bg-warning/10' },
  staff: { label: 'Staff', icon: Users, tone: 'text-success bg-success/10' },
  tank: { label: 'Tanks', icon: Droplet, tone: 'text-primary bg-primary/10' },
  log: { label: 'Logs', icon: History, tone: 'text-on-surface bg-surface-container' },
  marine: { label: 'Marine', icon: Ship, tone: 'text-primary bg-primary/10' },
  alert: { label: 'Alerts', icon: AlertTriangle, tone: 'text-error bg-error/10' },
  finance: { label: 'Finance', icon: Receipt, tone: 'text-success bg-success/10' },
};

const HighlightText: React.FC<{ text: string; tokens: string[]; className?: string }> = ({ text, tokens, className }) => {
  if (!text || tokens.length === 0) return <span className={className}>{text}</span>;
  const segs = getHighlightSegments(text, tokens);
  return (
    <span className={className}>
      {segs.map((s, idx) =>
        s.match ? (
          <mark key={idx} className="bg-primary/25 text-on-surface rounded px-0.5 font-extrabold">
            {s.text}
          </mark>
        ) : (
          <React.Fragment key={idx}>{s.text}</React.Fragment>
        )
      )}
    </span>
  );
};

function isQuestionQuery(q: string): boolean {
  const s = q.trim().toLowerCase();
  if (!s) return false;
  if (s.includes('?')) return true;
  if (s.split(/\s+/).length >= 4) return true;
  return /^(how|what|which|who|when|why|where|compare|total|average|avg|predict|forecast|detect|find\s+anomal|any\s+anomal|show\s+top|top\s+\d)\b/i.test(s);
}

function loadRecentSearches(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(s => typeof s === 'string').slice(0, 6) : [];
  } catch {
    return [];
  }
}

function saveRecentSearch(q: string) {
  const clean = q.trim();
  if (clean.length < 2) return;
  try {
    const prev = loadRecentSearches().filter(x => x.toLowerCase() !== clean.toLowerCase());
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify([clean, ...prev].slice(0, 6)));
  } catch {}
}

export const GlobalSearchBar: React.FC<GlobalSearchBarProps> = ({
  currentUser,
  permissions,
  canView,
  equipment,
  flightJobs,
  staff,
  tanks,
  flightLogs,
  bridgingLogs = [],
  fillingStationLogs = [],
  shipments = [],
  vessels = [],
  alerts = [],
  delayLogs = [],
  financeCustomers = [],
  onNavigate,
  onSelectFlightJob,
  onSelectEquipment,
  onOpenAssistant,
  paletteOpenTrigger = 0,
}) => {
  const [query, setQuery] = useState('');
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);
  const [activeCategory, setActiveCategory] = useState<SearchCategory>('all');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => loadRecentSearches());
  const [remoteLogs, setRemoteLogs] = useState<FlightLog[]>([]);
  const [isSearchingRemote, setIsSearchingRemote] = useState(false);

  const inlineContainerRef = useRef<HTMLDivElement>(null);
  const inlineInputRef = useRef<HTMLInputElement>(null);
  const paletteInputRef = useRef<HTMLInputElement>(null);

  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
  const isCustomer = currentUser?.role === UserRole.CUSTOMER;
  const canSeeFinance = Boolean(currentUser?.role && FINANCE_ROLES.has(currentUser.role));
  const canSeeHistory = Boolean(currentUser?.role === UserRole.ADMIN || canView('history'));
  const canSeeStaff = !isCustomer;

  // Open Command Palette when triggered externally (e.g., mobile header search icon)
  useEffect(() => {
    if (paletteOpenTrigger > 0) {
      setIsPaletteOpen(true);
      setIsDropdownOpen(false);
      setTimeout(() => paletteInputRef.current?.focus(), 40);
    }
  }, [paletteOpenTrigger]);

  // Global Cmd+K / Ctrl+K shortcut
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsPaletteOpen(prev => {
          const next = !prev;
          if (next) {
            setIsDropdownOpen(false);
            setTimeout(() => paletteInputRef.current?.focus(), 40);
          }
          return next;
        });
      } else if (e.key === 'Escape') {
        setIsPaletteOpen(false);
        setIsDropdownOpen(false);
        inlineInputRef.current?.blur();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  // Close inline dropdown on outside click
  useEffect(() => {
    if (!isDropdownOpen) return;
    const onDown = (e: MouseEvent) => {
      if (inlineContainerRef.current && !inlineContainerRef.current.contains(e.target as Node)) {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [isDropdownOpen]);

  const jumpToLogHistory = useCallback((tab: string, search: string) => {
    try {
      localStorage.setItem('fms_log_history_default_tab', tab);
      localStorage.setItem('fms_log_history_initial_search', search);
    } catch {}
    window.dispatchEvent(new CustomEvent('fms-open-log-history', { detail: { tab, search } }));
    onNavigate('history');
  }, [onNavigate]);

  // Debounced live BigQuery log lookup when query >= 3 chars
  useEffect(() => {
    const trimmed = query.trim();
    if ((!isDropdownOpen && !isPaletteOpen) || !canSeeHistory || trimmed.length < 3 || isCustomer) {
      setRemoteLogs([]);
      setIsSearchingRemote(false);
      return;
    }

    let cancelled = false;
    setIsSearchingRemote(true);
    const timer = setTimeout(async () => {
      try {
        const res = await supabaseService.getFlightLogs({ searchTerm: trimmed, limit: 8, page: 1 });
        if (!cancelled) {
          setRemoteLogs(res.logs || []);
        }
      } catch {
        if (!cancelled) setRemoteLogs([]);
      } finally {
        if (!cancelled) setIsSearchingRemote(false);
      }
    }, 320);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, isDropdownOpen, isPaletteOpen, canSeeHistory, isCustomer]);

  // Build BM25 Search Index over ALL RBAC-permitted entities
  const { index, moduleItems } = useMemo(() => {
    const docs: Array<{ id: string; item: SearchItem; fields: Record<string, string | string[] | undefined>; boost?: number }> = [];
    const mods: SearchItem[] = [];

    // 1. Modules & Pages (RBAC filtered)
    const navItems = getRoleMenuItems(currentUser?.role, permissions);
    const extraNav: Array<{ id: string; label: string; icon: React.ElementType }> = [];
    if (currentUser?.role === UserRole.ADMIN || canView('system-admin')) {
      if (!navItems.some(n => n.id === 'admin')) {
        extraNav.push({ id: 'admin', label: 'System Settings', icon: Settings });
      }
    }
    if (canAccessItpTvDisplay(currentUser?.role)) {
      extraNav.push({ id: 'tv-display', label: 'ITP TV Portrait Display', icon: Tv });
    }

    [...navItems, ...extraNav].forEach(nav => {
      const item: SearchItem = {
        id: `mod-${nav.id}`,
        category: 'module',
        title: nav.label,
        subtitle: 'Open module',
        badge: 'PAGE',
        badgeTone: 'primary',
        icon: nav.icon,
        onSelect: () => onNavigate(nav.id),
      };
      mods.push(item);
      docs.push({
        id: item.id,
        item,
        boost: 1.55,
        fields: {
          title: nav.label,
          id: nav.id,
          keywords: MODULE_KEYWORDS[nav.id] || [],
        },
      });
    });

    if (!isCustomer) {
      // 2. Equipment Fleet
      (equipment || []).forEach(eq => {
        const tone = eq.status === 'Available' ? 'success'
          : eq.status === 'Maintenance' || eq.status === 'Out of Service' ? 'error'
          : eq.status === 'In Use' || eq.status === 'Refuelling' ? 'warning'
          : 'neutral';
        const item: SearchItem = {
          id: `eq-${eq.id}`,
          category: 'equipment',
          title: eq.id,
          subtitle: `${eq.name || eq.type}${eq.maxCapacity ? ` • ${Math.round(eq.currentVolume || 0).toLocaleString()} / ${eq.maxCapacity.toLocaleString()} L` : ''}`,
          badge: eq.status,
          badgeTone: tone,
          icon: Truck,
          onSelect: () => onSelectEquipment(eq.id),
        };
        docs.push({
          id: item.id,
          item,
          boost: 1.25,
          fields: {
            code: eq.id,
            title: eq.name,
            type: eq.type,
            status: eq.status,
            notes: [eq.maintenanceDetails?.jobType || '', eq.maintenanceDetails?.description || '', 'equipment', 'fleet'],
          },
        });
      });

      // 3. Active Flight Jobs
      (flightJobs || []).forEach(job => {
        const tone = job.status === 'COMPLETED' ? 'success' : job.status === 'IN_PROGRESS' ? 'warning' : 'primary';
        const item: SearchItem = {
          id: `job-${job.id}`,
          category: 'flight',
          title: job.flightNumber,
          subtitle: `${job.aircraftType || 'Aircraft'} ${job.aircraftReg ? `(${job.aircraftReg})` : ''} • Stand ${job.stand || '-'}${job.std ? ` • STD ${job.std}` : ''}`,
          meta: job.route || job.co || '',
          badge: job.status,
          badgeTone: tone,
          icon: Plane,
          onSelect: () => onSelectFlightJob(job),
        };
        docs.push({
          id: item.id,
          item,
          boost: 1.2,
          fields: {
            code: job.flightNumber,
            reg: job.aircraftReg,
            type: job.aircraftType,
            stand: job.stand,
            route: job.route,
            airline: job.co,
            vehicle: job.vehicleId,
            ticket: job.deliveryNumber,
            operator: job.operatorName,
            status: job.status,
            notes: job.remarks,
          },
        });
      });

      // 4. Bulk Storage Tanks
      (tanks || []).forEach(tank => {
        const pct = tank.capacity > 0 ? Math.round((tank.currentLevel / tank.capacity) * 100) : 0;
        const isLow = tank.currentLevel < tank.safeMinLevel;
        const item: SearchItem = {
          id: `tank-${tank.id}`,
          category: 'tank',
          title: tank.name || tank.id,
          subtitle: `${tank.type} • ${(tank.currentLevel || 0).toLocaleString()} / ${(tank.capacity || 0).toLocaleString()} L (${pct}%)`,
          badge: isLow ? 'LOW' : (tank.status || 'ACTIVE'),
          badgeTone: isLow ? 'error' : 'primary',
          icon: Droplet,
          onSelect: () => onNavigate('stock'),
        };
        docs.push({
          id: item.id,
          item,
          boost: 1.1,
          fields: {
            code: tank.id,
            title: tank.name,
            type: tank.type,
            status: tank.status,
            keywords: ['tank', 'storage', 'stock', 'level'],
          },
        });
      });

      // 5. Marine Shipments, Vessels & Discharges
      (shipments || []).forEach(sh => {
        const item: SearchItem = {
          id: `ship-${sh.id}`,
          category: 'marine',
          title: sh.vessel || sh.shipmentNumber,
          subtitle: `${sh.shipmentNoCode || sh.shipmentNumber} • ${sh.orderQtyMt?.toLocaleString() || 0} MT • ETA ${sh.arrivalDate || '-'}`,
          badge: sh.isCancelled ? 'CANCELLED' : (sh.status || (sh.isConfirmed ? 'CONFIRMED' : 'PLANNED')),
          badgeTone: sh.isCancelled ? 'error' : sh.isConfirmed ? 'success' : 'warning',
          icon: Ship,
          onSelect: () => onNavigate('marine'),
        };
        docs.push({
          id: item.id,
          item,
          boost: 1.0,
          fields: {
            code: sh.shipmentNoCode || sh.shipmentNumber,
            title: sh.vessel,
            fuel: sh.fuelType,
            status: sh.status,
            date: sh.arrivalDate,
          },
        });
      });

      (vessels || []).forEach(v => {
        const item: SearchItem = {
          id: `vessel-${v.id}`,
          category: 'marine',
          title: v.name,
          subtitle: `Vessel${v.imo ? ` • IMO ${v.imo}` : ''}${v.flag ? ` • ${v.flag}` : ''}`,
          badge: v.status.toUpperCase(),
          badgeTone: v.status === 'active' ? 'success' : 'neutral',
          icon: Ship,
          onSelect: () => onNavigate('marine-loading'),
        };
        docs.push({
          id: item.id,
          item,
          boost: 0.9,
          fields: { title: v.name, code: v.imo, keywords: ['vessel', 'marine'] },
        });
      });

      const discharges = getMarineDischargeRecords();
      discharges.slice(0, 30).forEach(d => {
        const item: SearchItem = {
          id: `dis-${d.id}`,
          category: 'marine',
          title: `${d.vesselName} (${d.shipmentNo})`,
          subtitle: `${d.date} • ${d.product} • ${d.tanksLabel} • ${d.quantityMt.toLocaleString()} MT`,
          badge: d.status,
          badgeTone: d.status === 'COMPLETED' ? 'success' : 'warning',
          icon: Ship,
          onSelect: () => jumpToLogHistory('SHIPMENTS', d.shipmentNo || d.vesselName),
        };
        docs.push({
          id: item.id,
          item,
          boost: 0.95,
          fields: {
            code: d.shipmentNo,
            title: d.vesselName,
            date: d.date,
            fuel: d.product,
            tank: d.tanksLabel,
            notes: d.remarks,
          },
        });
      });

      // 6. Alerts & Delay Logs
      (alerts || []).filter(a => !a.acknowledged).slice(0, 25).forEach(a => {
        const item: SearchItem = {
          id: `alert-${a.id}`,
          category: 'alert',
          title: a.flightNumber ? `Alert: ${a.flightNumber}` : (a.alertType || 'Operational Alert').replace(/_/g, ' '),
          subtitle: a.message,
          badge: a.severity.toUpperCase(),
          badgeTone: a.severity === 'critical' ? 'error' : a.severity === 'warning' || a.severity === 'medium' ? 'warning' : 'primary',
          icon: AlertTriangle,
          onSelect: () => onNavigate('dashboard'),
        };
        docs.push({
          id: item.id,
          item,
          boost: 0.85,
          fields: { title: a.flightNumber, type: a.alertType, notes: a.message, status: a.severity },
        });
      });

      (delayLogs || []).slice(0, 40).forEach(dl => {
        const item: SearchItem = {
          id: `delay-${dl.id}`,
          category: 'alert',
          title: `Delay ${dl.flightNumber} (Code ${dl.delayCode})`,
          subtitle: `${dl.date} • ${dl.operator} • ${dl.delayReason}`,
          badge: dl.status || 'LOGGED',
          badgeTone: dl.status === 'DISPUTED' ? 'error' : 'warning',
          icon: AlertTriangle,
          onSelect: () => onNavigate('performance'),
        };
        docs.push({
          id: item.id,
          item,
          boost: 0.9,
          fields: {
            code: dl.flightNumber,
            title: dl.operator,
            type: dl.delayCode,
            date: dl.date,
            notes: `${dl.delayReason} ${dl.remarks || ''}`,
          },
        });
      });

      // 7. In-Memory Recent Logs (Flight, Filling Station, Bridging)
      if (canSeeHistory) {
        (flightLogs || []).slice(0, 120).forEach(l => {
          const tab = l.logType === 'SEAPLANE' || (l.flightNumber || '').startsWith('SEAPLANE')
            ? 'SEAPLANE'
            : l.logType === 'MARINE' || (l.flightNumber || '').startsWith('VESSEL-')
            ? 'MARINE'
            : 'FLIGHT';
          const item: SearchItem = {
            id: `flog-${l.id}`,
            category: 'log',
            title: `${l.flightNumber || 'LOG'}${l.deliveryNumber ? ` • ${l.deliveryNumber}` : ''}`,
            subtitle: `${l.operationalDate || ''} • ${l.co || l.airline || ''} • ${l.vehicleId || '-'} • ${(l.volume || 0).toLocaleString()} L`,
            badge: tab === 'FLIGHT' ? (l.intDom || 'LOG') : tab,
            badgeTone: 'neutral',
            icon: History,
            onSelect: () => jumpToLogHistory(tab, l.deliveryNumber || l.flightNumber || l.aircraftReg || ''),
          };
          docs.push({
            id: item.id,
            item,
            boost: 0.95,
            fields: {
              code: l.flightNumber,
              ticket: l.deliveryNumber,
              reg: l.aircraftReg,
              type: l.aircraftType,
              airline: `${l.co || ''} ${l.airline || ''}`,
              eq: l.vehicleId,
              date: l.operationalDate,
              stand: l.stand,
              operator: `${l.operatorName || ''} ${l.tacticalOperator || ''} ${l.officer || ''}`,
              notes: l.remarks,
            },
          });
        });

        (fillingStationLogs || []).slice(0, 50).forEach(l => {
          const item: SearchItem = {
            id: `fslog-${l.id}`,
            category: 'log',
            title: `${l.aircraftReg || l.flightNumber}${l.deliveryNumber ? ` • ${l.deliveryNumber}` : ''}`,
            subtitle: `${l.operationalDate || ''} • Filling Station • ${(l.volume || 0).toLocaleString()} L`,
            badge: 'STATION',
            badgeTone: 'neutral',
            icon: History,
            onSelect: () => jumpToLogHistory('FILLING_STATION', l.deliveryNumber || l.aircraftReg || ''),
          };
          docs.push({
            id: item.id,
            item,
            boost: 0.85,
            fields: { code: l.flightNumber, reg: l.aircraftReg, ticket: l.deliveryNumber, notes: l.remarks, date: l.operationalDate },
          });
        });

        (bridgingLogs || []).slice(0, 50).forEach(b => {
          const item: SearchItem = {
            id: `blog-${b.id}`,
            category: 'log',
            title: `Load ${b.vehicleId} ← ${b.sourceTankId}`,
            subtitle: `${b.date || ''} • ${(b.volume || 0).toLocaleString()} L`,
            badge: 'LOAD',
            badgeTone: 'neutral',
            icon: History,
            onSelect: () => jumpToLogHistory('BRIDGING', b.vehicleId || b.sourceTankId || ''),
          };
          docs.push({
            id: item.id,
            item,
            boost: 0.85,
            fields: { eq: b.vehicleId, tank: b.sourceTankId, date: b.date, operator: b.operatorId },
          });
        });
      }
    }

    // 8. Live Staff Directory (RBAC: hidden from Customers)
    if (canSeeStaff) {
      const staffDir = staff && staff.length > 0 ? staff : MOCK_USERS;
      staffDir.forEach(s => {
        const empId = (s as StaffMember).employeeId || '';
        const desig = (s as StaffMember).designation || '';
        const status = (s as StaffMember).currentStatus || (s as StaffMember).status || '';
        const item: SearchItem = {
          id: `staff-${s.id}`,
          category: 'staff',
          title: s.name,
          subtitle: `${s.role.replace(/_/g, ' ')}${empId ? ` • RC ${empId}` : ''}${desig ? ` • ${desig}` : ''}`,
          badge: status ? String(status).toUpperCase() : undefined,
          badgeTone: status === 'ONLINE' || status === 'active' ? 'success' : status === 'ON_JOB' ? 'warning' : 'neutral',
          avatar: s.avatar,
          icon: Users,
          onSelect: () => {
            if (canView('staff-tracker') || currentUser?.role === UserRole.ADMIN) {
              onNavigate('staff-tracker');
            } else if (canView('briefing')) {
              onNavigate('briefing');
            } else {
              onNavigate('dashboard');
            }
          },
        };
        docs.push({
          id: item.id,
          item,
          boost: 1.15,
          fields: {
            title: s.name,
            code: empId,
            role: s.role.replace(/_/g, ' '),
            designation: desig,
            email: (s as StaffMember).email,
            vehicle: (s as StaffMember).currentVehicleId,
            status: String(status),
          },
        });
      });
    }

    // 9. Finance Customers (strictly finance-authorized roles)
    if (canSeeFinance) {
      (financeCustomers || []).forEach(c => {
        if (!c?.name) return;
        const curr = c.currency || 'USD';
        const bal = c.classification === 'ADVANCE' ? (c.advanceBalance ?? c.runningBalance ?? 0) : (c.runningBalance ?? 0);
        const item: SearchItem = {
          id: `fin-${c.id || c.name}`,
          category: 'finance',
          title: c.name,
          subtitle: `${c.classification || 'ACCOUNT'} • ${curr} ${Number(bal).toLocaleString()}`,
          badge: c.classification,
          badgeTone: bal < 0 ? 'error' : c.classification === 'ADVANCE' ? 'primary' : 'success',
          icon: Receipt,
          onSelect: () => onNavigate('finance'),
        };
        docs.push({
          id: item.id,
          item,
          boost: 1.05,
          fields: {
            title: c.name,
            type: c.classification,
            code: [...(c.associatedAirlines || []), ...(c.associatedRegs || [])].join(' '),
            keywords: ['finance', 'customer', 'balance', 'billing'],
          },
        });
      });
    }

    const idx = new BM25SearchIndex<SearchItem>();
    idx.addDocuments(docs);
    return { index: idx, moduleItems: mods };
  }, [
    currentUser,
    permissions,
    canView,
    isCustomer,
    canSeeStaff,
    canSeeFinance,
    canSeeHistory,
    equipment,
    flightJobs,
    staff,
    tanks,
    flightLogs,
    bridgingLogs,
    fillingStationLogs,
    shipments,
    vessels,
    alerts,
    delayLogs,
    financeCustomers,
    onNavigate,
    onSelectFlightJob,
    onSelectEquipment,
    jumpToLogHistory,
  ]);

  const queryTokens = useMemo(() => tokenize(query), [query]);
  const promoteAssistant = useMemo(() => isQuestionQuery(query), [query]);

  // Compute ranked results (merging live BigQuery remote logs)
  const { allMatches, categoryCounts, filteredResults } = useMemo(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      return {
        allMatches: [] as SearchItem[],
        categoryCounts: {} as Record<string, number>,
        filteredResults: [] as SearchItem[],
      };
    }

    const localHits = index.search(trimmed, {
      limit: 40,
      useSynonyms: true,
      matchMode: 'and',
      fieldWeights: {
        code: 2.2,
        title: 2.0,
        ticket: 1.9,
        reg: 1.7,
        airline: 1.4,
        keywords: 1.2,
        type: 1.1,
        notes: 0.7,
      },
    });

    const items: SearchItem[] = localHits.map(h => h.item);
    const existingIds = new Set(items.map(i => i.id));

    // Append deduplicated live BigQuery historical log hits
    remoteLogs.forEach(l => {
      const id = `flog-${l.id}`;
      if (existingIds.has(id)) return;
      existingIds.add(id);
      const tab = l.logType === 'SEAPLANE' || (l.flightNumber || '').startsWith('SEAPLANE')
        ? 'SEAPLANE'
        : l.logType === 'MARINE' || (l.flightNumber || '').startsWith('VESSEL-')
        ? 'MARINE'
        : 'FLIGHT';
      items.push({
        id,
        category: 'log',
        title: `${l.flightNumber || 'LOG'}${l.deliveryNumber ? ` • ${l.deliveryNumber}` : ''}`,
        subtitle: `${l.operationalDate || ''} • ${l.co || l.airline || ''} • ${l.vehicleId || '-'} • ${(l.volume || 0).toLocaleString()} L`,
        badge: 'ARCHIVE',
        badgeTone: 'primary',
        icon: History,
        onSelect: () => jumpToLogHistory(tab, l.deliveryNumber || l.flightNumber || trimmed),
      });
    });

    const counts: Record<string, number> = { all: items.length };
    items.forEach(it => {
      counts[it.category] = (counts[it.category] || 0) + 1;
    });

    const filtered = activeCategory === 'all'
      ? items
      : items.filter(it => it.category === activeCategory);

    return { allMatches: items, categoryCounts: counts, filteredResults: filtered.slice(0, 20) };
  }, [query, index, remoteLogs, activeCategory, jumpToLogHistory]);

  // Reset selected index when result list changes
  useEffect(() => {
    setSelectedIndex(0);
  }, [query, activeCategory, filteredResults.length]);

  const executeItem = useCallback((item: SearchItem) => {
    if (query.trim()) {
      saveRecentSearch(query);
      setRecentSearches(loadRecentSearches());
    }
    setIsDropdownOpen(false);
    setIsPaletteOpen(false);
    setQuery('');
    setActiveCategory('all');
    item.onSelect();
  }, [query]);

  const executeAssistant = useCallback((qText?: string) => {
    const finalQ = (qText ?? query).trim();
    if (!finalQ) return;
    saveRecentSearch(finalQ);
    setRecentSearches(loadRecentSearches());
    setIsDropdownOpen(false);
    setIsPaletteOpen(false);
    setQuery('');
    setActiveCategory('all');
    onOpenAssistant(finalQ);
  }, [query, onOpenAssistant]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const hasQuery = query.trim().length > 0;
    const totalOptions = hasQuery ? filteredResults.length + 1 : 0; // +1 for Assistant button

    if (e.key === 'ArrowDown' && totalOptions > 0) {
      e.preventDefault();
      setSelectedIndex(prev => (prev + 1) % totalOptions);
    } else if (e.key === 'ArrowUp' && totalOptions > 0) {
      e.preventDefault();
      setSelectedIndex(prev => (prev - 1 + totalOptions) % totalOptions);
    } else if (e.key === 'Enter') {
      if (!hasQuery) return;
      e.preventDefault();
      if (e.shiftKey || (promoteAssistant && selectedIndex === 0)) {
        executeAssistant();
        return;
      }
      if (promoteAssistant) {
        const picked = filteredResults[selectedIndex - 1];
        if (picked) executeItem(picked);
        else executeAssistant();
      } else {
        if (selectedIndex < filteredResults.length) {
          executeItem(filteredResults[selectedIndex]);
        } else {
          executeAssistant();
        }
      }
    } else if (e.key === 'Escape') {
      setIsDropdownOpen(false);
      setIsPaletteOpen(false);
    }
  };

  const badgeToneClass = (tone?: SearchItem['badgeTone']) => {
    switch (tone) {
      case 'success': return 'bg-success/15 text-success border-success/25';
      case 'warning': return 'bg-warning/15 text-warning border-warning/25';
      case 'error': return 'bg-error/15 text-error border-error/25';
      case 'primary': return 'bg-primary/15 text-primary border-primary/25';
      default: return 'bg-surface-container text-on-surface-dim border-outline';
    }
  };

  const renderResultBody = (isModal: boolean) => {
    const trimmed = query.trim();
    const availableCats = (Object.keys(CATEGORY_META) as Array<Exclude<SearchCategory, 'all'>>)
      .filter(c => (categoryCounts[c] || 0) > 0);

    const assistantRow = trimmed ? (
      <button
        type="button"
        onMouseDown={(e) => {
          e.preventDefault();
          executeAssistant();
        }}
        className={`w-full text-left p-3 rounded-xl flex items-center justify-between transition-all cursor-pointer border ${
          (promoteAssistant ? selectedIndex === 0 : selectedIndex === filteredResults.length)
            ? 'bg-primary/20 border-primary/60 text-primary shadow-sm'
            : 'bg-primary/10 hover:bg-primary/20 border-primary/25 text-primary'
        }`}
      >
        <div className="flex items-center space-x-2.5 min-w-0">
          <Sparkles className="w-4 h-4 text-primary shrink-0" />
          <div className="min-w-0">
            <div className="text-xs font-black truncate">Ask FMS Assistant: "{trimmed}"</div>
            <div className="text-[10px] opacity-70 font-semibold">ML analytics, forecasts, comparisons & live logs • Shift+Enter</div>
          </div>
        </div>
        <ArrowRight className="w-3.5 h-3.5 shrink-0 ml-2" />
      </button>
    ) : null;

    if (!trimmed) {
      return (
        <div className="p-3 space-y-3">
          {recentSearches.length > 0 && (
            <div>
              <div className="px-2 pb-1.5 flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-widest text-on-surface-dim opacity-50 flex items-center gap-1.5">
                  <Clock className="w-3 h-3" /> Recent Searches
                </span>
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    localStorage.removeItem(RECENT_SEARCHES_KEY);
                    setRecentSearches([]);
                  }}
                  className="text-[9px] font-bold uppercase tracking-wider text-on-surface-dim hover:text-error cursor-pointer"
                >
                  Clear
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5 px-1">
                {recentSearches.map(r => (
                  <button
                    key={r}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setQuery(r);
                    }}
                    className="px-2.5 py-1 rounded-full bg-surface-dim hover:bg-primary/10 border border-outline hover:border-primary/40 text-[11px] font-semibold text-on-surface transition-colors cursor-pointer"
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div>
            <div className="px-2 pb-1.5 text-[10px] font-black uppercase tracking-widest text-on-surface-dim opacity-50">
              Quick Jump
            </div>
            <div className={`grid ${isModal ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'} gap-1`}>
              {moduleItems.slice(0, isModal ? 8 : 5).map(m => {
                const Icon = m.icon || LayoutGrid;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      executeItem(m);
                    }}
                    className="w-full text-left px-3 py-2 hover:bg-surface-container-low rounded-xl flex items-center justify-between group transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-7 h-7 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
                        <Icon className="w-3.5 h-3.5" />
                      </div>
                      <span className="text-xs font-bold text-on-surface group-hover:text-primary truncate">{m.title}</span>
                    </div>
                    <ArrowRight className="w-3 h-3 opacity-0 group-hover:opacity-60 transition-opacity shrink-0" />
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="p-2.5 space-y-2">
        {/* Promote AI assistant at top when query reads like a question */}
        {promoteAssistant && assistantRow}

        {/* Category Filter Tabs */}
        {availableCats.length > 1 && (
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-1 px-0.5">
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                setActiveCategory('all');
              }}
              className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider shrink-0 transition-colors cursor-pointer ${
                activeCategory === 'all'
                  ? 'bg-primary text-white'
                  : 'bg-surface-dim text-on-surface-dim hover:text-on-surface'
              }`}
            >
              All ({categoryCounts.all || 0})
            </button>
            {availableCats.map(cat => (
              <button
                key={cat}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  setActiveCategory(cat);
                }}
                className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider shrink-0 transition-colors cursor-pointer ${
                  activeCategory === cat
                    ? 'bg-primary text-white'
                    : 'bg-surface-dim text-on-surface-dim hover:text-on-surface'
                }`}
              >
                {CATEGORY_META[cat].label} ({categoryCounts[cat]})
              </button>
            ))}
          </div>
        )}

        {/* Ranked Result Items */}
        {filteredResults.length > 0 && (
          <div className="space-y-0.5">
            {filteredResults.map((item, idx) => {
              const rowIdx = promoteAssistant ? idx + 1 : idx;
              const isSelected = selectedIndex === rowIdx;
              const meta = CATEGORY_META[item.category];
              const Icon = item.icon || meta.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setSelectedIndex(rowIdx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    executeItem(item);
                  }}
                  className={`w-full text-left px-3 py-2.5 rounded-xl flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    isSelected ? 'bg-primary/10 ring-1 ring-primary/30' : 'hover:bg-surface-container-low'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    {item.avatar ? (
                      <img src={item.avatar} alt={item.title} className="w-8 h-8 rounded-full border border-outline object-cover shrink-0" />
                    ) : (
                      <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${meta.tone}`}>
                        <Icon className="w-4 h-4" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <HighlightText
                          text={item.title}
                          tokens={queryTokens}
                          className={`text-xs sm:text-sm font-bold truncate ${isSelected ? 'text-primary' : 'text-on-surface'}`}
                        />
                        {item.badge && (
                          <span className={`px-1.5 py-0.5 rounded-md border text-[9px] font-black uppercase tracking-wider shrink-0 ${badgeToneClass(item.badgeTone)}`}>
                            {item.badge}
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-on-surface-dim opacity-70 truncate font-medium mt-0.5">
                        <HighlightText text={item.subtitle} tokens={queryTokens} />
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="hidden sm:inline text-[9px] font-black uppercase tracking-widest opacity-40">{meta.label}</span>
                    {isSelected && <CornerDownLeft className="w-3.5 h-3.5 text-primary" />}
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Loading indicator for live BigQuery archive lookup */}
        {isSearchingRemote && (
          <div className="flex items-center justify-center gap-2 py-2 text-[10px] font-bold text-on-surface-dim opacity-60">
            <Loader2 className="w-3 h-3 animate-spin text-primary" />
            <span>Searching historical BigQuery archive...</span>
          </div>
        )}

        {/* Empty state */}
        {filteredResults.length === 0 && !isSearchingRemote && (
          <div className="p-5 text-center">
            <Search className="w-6 h-6 mx-auto opacity-20 mb-2" />
            <div className="text-xs font-bold text-on-surface opacity-70">No direct record matches for "{trimmed}"</div>
            <div className="text-[10px] opacity-50 mt-1">
              {canSeeHistory ? 'Press Enter to ask FMS Assistant, or ' : 'Press Enter to ask FMS Assistant.'}
              {canSeeHistory && (
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setIsDropdownOpen(false);
                    setIsPaletteOpen(false);
                    jumpToLogHistory('FLIGHT', trimmed);
                  }}
                  className="text-primary font-bold underline cursor-pointer"
                >
                  search full Log History archive
                </button>
              )}
            </div>
          </div>
        )}

        {/* Non-question queries keep Assistant row easily reachable at bottom */}
        {!promoteAssistant && assistantRow}
      </div>
    );
  };

  return (
    <>
      {/* Desktop Inline Top Bar Search */}
      <div
        ref={inlineContainerRef}
        className="hidden lg:flex ml-8 items-center bg-surface-dim border border-outline rounded-[18px] px-4 py-2 w-[420px] xl:w-[460px] max-w-xl group focus-within:border-primary focus-within:ring-4 focus-within:ring-primary/10 transition-all relative z-[60]"
      >
        <Search className="w-4 h-4 text-on-surface-dim opacity-50 mr-2.5 shrink-0" />
        <input
          ref={inlineInputRef}
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!isDropdownOpen) setIsDropdownOpen(true);
          }}
          onFocus={() => setIsDropdownOpen(true)}
          onKeyDown={handleKeyDown}
          placeholder="Search pages, flights, equipment, staff, logs..."
          className="bg-transparent border-none outline-none text-sm w-full font-bold placeholder:opacity-35 placeholder:font-semibold text-on-surface"
        />
        {query ? (
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              setQuery('');
              setActiveCategory('all');
              inlineInputRef.current?.focus();
            }}
            className="p-1 rounded-lg text-on-surface-dim hover:text-error hover:bg-error/10 transition-colors cursor-pointer mr-1.5"
            title="Clear search"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              setIsPaletteOpen(true);
              setIsDropdownOpen(false);
              setTimeout(() => paletteInputRef.current?.focus(), 40);
            }}
            className="px-1.5 py-0.5 rounded-md border border-outline bg-surface text-[10px] font-mono font-bold text-on-surface-dim opacity-60 hover:opacity-100 hover:border-primary/40 transition-all shrink-0 mr-2 cursor-pointer"
            title="Open Command Palette"
          >
            {isMac ? '⌘K' : 'Ctrl K'}
          </button>
        )}
        <div className="flex items-center space-x-1.5 shrink-0">
          <div className="dot-live"></div>
          <span className="text-[9px] font-black opacity-30 uppercase whitespace-nowrap tracking-widest text-on-surface">Live</span>
        </div>

        {/* Rich Inline Dropdown */}
        {isDropdownOpen && (
          <div className="absolute top-full left-0 right-0 mt-2.5 bg-surface-lowest border border-outline rounded-2xl max-h-[460px] overflow-y-auto custom-scrollbar animate-in fade-in slide-in-from-top-2 duration-150 z-[100] shadow-premium">
            {renderResultBody(false)}
            <div className="px-3.5 py-2 bg-surface-dim/60 border-t border-outline flex items-center justify-between text-[9px] font-bold uppercase tracking-widest text-on-surface-dim opacity-60">
              <span>↑↓ Navigate • ↵ Open</span>
              <span>Shift+↵ Ask AI</span>
            </div>
          </div>
        )}
      </div>

      {/* Full Command Palette Overlay (Cmd+K / Ctrl+K or Mobile Search Button) */}
      {isPaletteOpen && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 z-[220] bg-black/60 backdrop-blur-md flex items-start justify-center pt-[10vh] sm:pt-[14vh] px-3 sm:px-4 animate-in fade-in duration-150"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setIsPaletteOpen(false);
          }}
        >
          <div className="w-full max-w-2xl bg-surface-lowest border border-outline rounded-3xl shadow-premium overflow-hidden flex flex-col max-h-[75dvh]">
            <div className="flex items-center px-5 py-4 border-b border-outline bg-surface-dim/50">
              <Search className="w-5 h-5 text-primary mr-3 shrink-0" />
              <input
                ref={paletteInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Search pages, flights, equipment, staff, logs, or ask AI..."
                className="flex-1 bg-transparent border-none outline-none text-sm sm:text-base font-bold text-on-surface placeholder:opacity-40"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setActiveCategory('all');
                    paletteInputRef.current?.focus();
                  }}
                  className="p-1.5 rounded-lg text-on-surface-dim hover:text-error hover:bg-error/10 mr-1 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsPaletteOpen(false)}
                className="px-2 py-1 rounded-lg border border-outline text-[10px] font-mono font-bold text-on-surface-dim hover:text-on-surface cursor-pointer"
              >
                ESC
              </button>
            </div>
            <div className="flex-1 overflow-y-auto custom-scrollbar">
              {renderResultBody(true)}
            </div>
            <div className="px-5 py-2.5 bg-surface-dim/60 border-t border-outline flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-on-surface-dim opacity-60">
              <span>{allMatches.length > 0 ? `${allMatches.length} matches across FMS` : 'Spotlight Search • BM25 + Fuzzy'}</span>
              <span className="hidden sm:inline">↑↓ Move • ↵ Select • Shift+↵ Ask AI</span>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
};
