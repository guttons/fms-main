import { FlightLog } from '../../types';

export type JetSalesCategory =
  | 'International'
  | 'Domestic'
  | 'Ad-hoc Int'
  | 'Ad-hoc Dom'
  | 'Seaplane'
  | 'Local Sales';

export type JetSalesViewMode =
  | 'overview'
  | 'weekly'
  | 'spike'
  | 'equipment'
  | 'volatility';

export interface JetSalesRecord {
  txDate: string;          // YYYY-MM-DD
  airline: string;
  flightNumber: string;
  aircraftType: string;
  volume: number;
  category: JetSalesCategory | string;
  arrivedTime: string;     // HH:MM (MVT UTC+5)
  occupiedMins: number;
  refuelingMins: number;
  equipmentId: string;
  pitNumber: string;
  stand: string;
  psi: number;
  lpm: number;
}

export interface JetSalesMetadata {
  airlines: string[];
  flights: string[];
  equipmentIds: string[];
}

export interface WeeklySummaryRow {
  weekStart: string; // YYYY-MM-DD (Sunday)
  date: string;      // YYYY-MM-DD
  category: string;  // International | Domestic | Ad-hoc & Extra | Seaplane | Local Sales
  customer: string;
  vol: number;
  flights: number;
  details: string;   // FLIGHT::VOL||FLIGHT::VOL
}

export interface YoySpikeRow {
  txDate: string;
  yr: number;
  dayKey: string; // MM-DD
  customer: string;
  category: string;
  flightNumber: string;
  volume: number;
  refuelings: number;
}

export interface EquipmentDailyRow {
  period: 'A' | 'B';
  equipmentId: string;
  txDate: string;
  category: string;
  vol: number;
  refs: number;
  occMins: number;
  refMins: number;
  flowVol: number;
}

export interface EquipmentEntityRow {
  period: 'A' | 'B';
  equipmentId: string;
  category: string;
  name: string;
  vol: number;
  refs: number;
}

export interface EquipmentComparePayload {
  daily: EquipmentDailyRow[];
  customers: EquipmentEntityRow[];
  flights: EquipmentEntityRow[];
}

export interface PatternDailyRow {
  txDate: string;
  dailyVolume: number;
  flightCount: number;
  refuelingCount: number;
  avgUplift: number;
}

export interface PatternCustomerRow {
  customer: string;
  txDate: string;
  category: string;
  dailyVolume: number;
  refuelingCount: number;
  avgUplift: number;
}

export interface PatternFlightRow {
  customer: string;
  flightNumber: string;
  txDate: string;
  category: string;
  aircraftType: string;
  volume: number;
  refuelings: number;
}

export interface PatternAircraftRow {
  aircraftType: string;
  totalVolume: number;
  refuelingCount: number;
  avgUplift: number;
  upliftStd: number;
}

export interface PatternVolatilityPayload {
  daily: PatternDailyRow[];
  customers: PatternCustomerRow[];
  flights: PatternFlightRow[];
  aircraftTypes: PatternAircraftRow[];
}

export const JET_CATEGORIES: JetSalesCategory[] = [
  'International',
  'Domestic',
  'Ad-hoc Int',
  'Ad-hoc Dom',
  'Seaplane',
  'Local Sales',
];

export const CATEGORY_COLORS: Record<string, string> = {
  International: '#0ea5e9',
  Domestic: '#22c55e',
  'Ad-hoc Int': '#f59e0b',
  'Ad-hoc Dom': '#ef4444',
  'Ad-hoc & Extra': '#f59e0b',
  Seaplane: '#8b5cf6',
  'Local Sales': '#94a3b8',
  Unknown: '#64748b',
};

export const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const WEEKDAYS_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const pad2 = (n: number) => String(n).padStart(2, '0');

export const parseIsoUtc = (iso: string): Date => {
  const [y, m, d] = (iso || '2026-01-01').split('-').map(Number);
  return new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
};

export const formatIsoUtc = (d: Date): string =>
  `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;

export const addDaysIso = (iso: string, days: number): string => {
  const dt = parseIsoUtc(iso);
  dt.setUTCDate(dt.getUTCDate() + days);
  return formatIsoUtc(dt);
};

export const shiftYearIso = (iso: string, yearsBack: number): string => {
  const [y, m, d] = iso.split('-').map(Number);
  const targetY = y - yearsBack;
  const dt = new Date(Date.UTC(targetY, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return `${targetY}-02-28`;
  return `${targetY}-${pad2(m)}-${pad2(d)}`;
};

export const daysBetweenIso = (startIso: string, endIso: string): number => {
  const a = parseIsoUtc(startIso).getTime();
  const b = parseIsoUtc(endIso).getTime();
  return Math.max(1, Math.round((b - a) / 86400000) + 1);
};

export const formatDateShort = (iso: string): string => {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso || '-';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return `${pad2(d)} ${MONTHS_SHORT[(m || 1) - 1]} '${String(y).slice(-2)}`;
};

export const formatDateDayMonth = (iso: string): string => {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso || '-';
  const [, m, d] = iso.slice(0, 10).split('-').map(Number);
  return `${d} ${MONTHS_SHORT[(m || 1) - 1]}`;
};

export const formatLiters = (v: number, decimals = 0): string => {
  const num = Number.isFinite(v) ? v : 0;
  return `${num.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })} L`;
};

export const formatNum = (v: number, decimals = 0): string => {
  const num = Number.isFinite(v) ? v : 0;
  return num.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
};

export const formatCompactLiters = (v: number): string => {
  const abs = Math.abs(v);
  if (abs >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${(v / 1_000).toFixed(0)}k`;
  return `${Math.round(v)}`;
};

export const cleanAdhocCustomerName = (name: string): string => {
  if (!name) return 'Unknown';
  const upper = name.toUpperCase();
  if (upper.includes('AD-HOC') || upper.includes('ADHOC') || upper.includes('EXTRA')) {
    const cleaned = name
      .replace(/extra\s*\/?\s*ad-?hoc\s*(flights?)?\s*[-–/:]?\s*/gi, '')
      .replace(/ad-?hoc\s*(int|dom)?\s*[-–/:]?\s*/gi, '')
      .trim();
    return cleaned || 'AD-HOC / EXTRA';
  }
  return name.trim();
};

export const getBaseCustomerName = (name: string, category?: string): string => {
  const raw = (name || 'Unknown').trim();
  const upper = raw.toUpperCase();
  if (upper.includes('CANCELLED') || upper.includes('MALDIVES AIRPORTS COMPANY') || upper === 'MACL') {
    return '';
  }
  if (
    category === 'Ad-hoc & Extra' ||
    category === 'Ad-hoc Int' ||
    category === 'Ad-hoc Dom' ||
    upper.includes('EXTRA') ||
    upper.includes('AD-HOC') ||
    upper.includes('ADHOC')
  ) {
    return 'EXTRA / ADHOC FLIGHTS';
  }
  if (category === 'Local Sales' || upper.includes('LOCAL SALES') || upper.includes('LOCAL SALE')) {
    return 'LOCAL SALES';
  }
  if (upper.includes('ISLAND AVIATION SERVICES')) {
    const catUpper = (category || '').toUpperCase();
    if (catUpper.includes('INT') || upper.includes('(INT)') || upper.includes('(WB)')) {
      return '(INT) ISLAND AVIATION SERVICES';
    }
    if (catUpper.includes('SEA') || upper.includes('SEAPLANE')) {
      return '(SEAPLANE) ISLAND AVIATION SERVICES';
    }
    return 'ISLAND AVIATION SERVICES';
  }
  return raw
    .replace(/^\((WB|INT|DOM)\)\s*/i, '')
    .replace(/\s*\((INT|DOM)\)$/i, '')
    .replace(/\s+DOM\)/i, ')')
    .replace(/\s+DOM$/i, '')
    .trim() || raw;
};

export const classifyFlightLogCategory = (l: FlightLog): JetSalesCategory => {
  const airlineUpper = (l.co || l.airline || '').toUpperCase();
  const fltUpper = (l.flightNumber || '').toUpperCase();
  const intDomUpper = (l.intDom || '').toUpperCase();
  const isSea = l.logType === 'SEAPLANE' || fltUpper.startsWith('SEAPLANE') || intDomUpper === 'SEA';

  if (isSea) return 'Seaplane';
  if (airlineUpper.includes('LOCAL SALES') || airlineUpper.includes('LOCAL SALE')) return 'Local Sales';
  if (
    l.isAdhoc ||
    airlineUpper.includes('EXTRA') ||
    airlineUpper.includes('AD-HOC') ||
    airlineUpper.includes('ADHOC')
  ) {
    return l.isDomestic || intDomUpper === 'DOM' ? 'Ad-hoc Dom' : 'Ad-hoc Int';
  }
  if (l.isDomestic || intDomUpper === 'DOM') return 'Domestic';
  return 'International';
};

export const isStrictJetA1Log = (l: FlightLog): boolean => {
  if (!l) return false;
  const flt = (l.flightNumber || '').toUpperCase();
  const cust = (l.co || l.airline || '').toUpperCase();
  const intDom = (l.intDom || '').toUpperCase();
  if (intDom === 'VOID') return false;
  if (l.logType === 'BRIDGING' || l.logType === 'FILLING_STATION' || l.logType === 'MARINE') return false;
  if (flt.startsWith('GROUND') || flt.startsWith('VESSEL') || flt.startsWith('LOAD-')) return false;
  if (cust.includes('CANCELLED') || cust.includes('MALDIVES AIRPORTS COMPANY')) return false;
  if (!l.volume || Number(l.volume) <= 0) return false;
  return true;
};

export const chartTooltipStyle = {
  contentStyle: {
    backgroundColor: 'var(--color-surface-container-lowest)',
    borderRadius: '12px',
    border: '1px solid var(--color-outline)',
    color: 'var(--color-on-surface)',
    boxShadow: 'var(--shadow-lg)',
    fontSize: '11px',
    fontWeight: 600,
  },
  itemStyle: { color: 'var(--color-on-surface)' },
  labelStyle: { color: 'var(--color-on-surface-dim)', fontWeight: 800, marginBottom: '4px' },
  cursor: { fill: 'var(--color-surface-dim)', opacity: 0.25 },
};

export const downloadCsv = (filename: string, headers: string[], rows: Array<Array<string | number>>) => {
  const escapeCell = (val: string | number) => {
    const s = String(val ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  const csv = [headers.map(escapeCell).join(','), ...rows.map(r => r.map(escapeCell).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};
