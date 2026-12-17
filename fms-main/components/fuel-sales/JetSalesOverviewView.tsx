import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Calendar,
  Clock,
  Download,
  Droplet,
  FileText,
  Filter,
  Gauge,
  Globe,
  Home,
  Plane,
  RefreshCw,
  RotateCcw,
  Sailboat,
  Search,
  Store,
  TrendingDown,
  TrendingUp,
  X,
  Zap,
} from 'lucide-react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import { Equipment, FlightLog } from '../../types';
import { PIT_MAPPING } from '../../constants';
import { MACL_LOGO_BASE64 } from '../../services/maclLogoBase64';
import { serverTimeService } from '../../services/serverTimeService';
import { jetSalesAnalyticsService } from '../../services/jetSalesAnalyticsService';
import { escapeHtml } from '../../utils/sanitize';
import {
  CATEGORY_COLORS,
  JET_CATEGORIES,
  JetSalesMetadata,
  JetSalesRecord,
  MONTHS_SHORT,
  WEEKDAYS_FULL,
  addDaysIso,
  chartTooltipStyle,
  daysBetweenIso,
  formatCompactLiters,
  formatDateDayMonth,
  formatDateShort,
  formatIsoUtc,
  formatLiters,
  formatNum,
  parseIsoUtc,
  shiftYearIso,
} from './types';

interface JetSalesOverviewViewProps {
  flightLogs: FlightLog[];
  equipment: Equipment[];
  metadata: JetSalesMetadata;
}

type CompareMode =
  | 'prev'
  | 'prevPeriod'
  | 'lastWeek'
  | 'currMonth'
  | 'compareAirline'
  | 'compareFlight'
  | 'custom'
  | string; // dynamic year e.g. '2025', '2024', '2023'

interface PeriodMetrics {
  totalVolume: number;
  uniqueRefs: number;
  avgVolume: number;
  peakDay: number;
  avgOccupied: number;
  avgRefueling: number;
  activeHrsOccupied: number;
  activeHrsFueling: number;
  avgFlowRate: number;
  longRefCount: number;
}

const computePeriodMetrics = (recs: JetSalesRecord[]): PeriodMetrics => {
  let totalVolume = 0;
  const uniqueKeys = new Set<string>();
  const dailyTotals: Record<string, number> = {};
  let occSum = 0;
  let occCount = 0;
  let refSum = 0;
  let refCount = 0;
  let flowVolSum = 0;
  let longRefCount = 0;

  recs.forEach((r, idx) => {
    totalVolume += r.volume;
    const fKey =
      r.flightNumber && r.flightNumber !== 'N/A' && r.flightNumber !== '-'
        ? `${r.txDate}_${r.flightNumber}`
        : `${r.txDate}_u_${idx}`;
    uniqueKeys.add(fKey);
    dailyTotals[r.txDate] = (dailyTotals[r.txDate] || 0) + r.volume;

    if (r.occupiedMins > 0) {
      occSum += r.occupiedMins;
      occCount += 1;
      if (r.occupiedMins > 45) longRefCount += 1;
    }
    if (r.refuelingMins > 0) {
      refSum += r.refuelingMins;
      refCount += 1;
      flowVolSum += r.volume;
    }
  });

  const uniqueRefs = uniqueKeys.size;
  const peakDay = Object.values(dailyTotals).length > 0 ? Math.max(...Object.values(dailyTotals)) : 0;

  return {
    totalVolume,
    uniqueRefs,
    avgVolume: uniqueRefs > 0 ? Math.round(totalVolume / uniqueRefs) : 0,
    peakDay,
    avgOccupied: occCount > 0 ? parseFloat((occSum / occCount).toFixed(1)) : 0,
    avgRefueling: refCount > 0 ? parseFloat((refSum / refCount).toFixed(1)) : 0,
    activeHrsOccupied: parseFloat((occSum / 60).toFixed(1)),
    activeHrsFueling: parseFloat((refSum / 60).toFixed(1)),
    avgFlowRate: refSum > 0 ? Math.round(flowVolSum / refSum) : 0,
    longRefCount,
  };
};

const calcGrowth = (curr: number, prev: number): number | null => {
  if (prev <= 0) return curr > 0 ? null : 0;
  return parseFloat((((curr - prev) / prev) * 100).toFixed(1));
};

const naturalCompare = (a: string, b: string) =>
  a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

const formatMonthLabel = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return `${MONTHS_SHORT[(m || 1) - 1]} ${y}`;
};

const parseTimeToMins = (hhmm: string): number | null => {
  if (!hhmm || !/^\d{1,2}:\d{2}/.test(hhmm)) return null;
  const [h, m] = hhmm.split(':').map(Number);
  if (isNaN(h) || isNaN(m)) return null;
  return h * 60 + m;
};

const formatMinsToHHMM = (mins: number): string => {
  const clamped = ((Math.round(mins) % 1440) + 1440) % 1440;
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

const CustomScatterTooltip = ({ active, payload }: any) => {
  if (!active || !payload || !payload.length) return null;
  const d = payload[0].payload;
  return (
    <div className="bg-surface-container-lowest/95 text-on-surface px-3 py-2 rounded-xl text-xs border border-outline shadow-lg backdrop-blur-md">
      <div className="flex items-center gap-2 font-black uppercase tracking-wide">
        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: d.color || '#0ea5e9' }} />
        <span>
          {d.airline}
          {d.flight && d.flight !== d.airline ? ` (${d.flight})` : ''}
        </span>
      </div>
      <div className="mt-1 font-mono text-[11px] text-on-surface-dim space-y-0.5">
        <div>
          Volume: <strong className="text-on-surface">{formatLiters(d.y)}</strong> &middot; Duration:{' '}
          <strong className="text-on-surface">{d.x} mins</strong>
        </div>
        {d.count ? <div>Sample: {d.count} refuelings</div> : null}
        {d.date ? <div>Date: {d.date}</div> : null}
      </div>
    </div>
  );
};

export const JetSalesOverviewView: React.FC<JetSalesOverviewViewProps> = ({
  flightLogs,
  equipment,
  metadata,
}) => {
  const todayIso = useMemo(() => serverTimeService.getServerDate(), []);
  const currentYear = useMemo(() => parseInt(todayIso.slice(0, 4), 10) || 2026, [todayIso]);

  // Default to last 14 days so rich trends + comparisons load fast on open
  const [tempStartDate, setTempStartDate] = useState<string>(() => addDaysIso(todayIso, -13));
  const [tempEndDate, setTempEndDate] = useState<string>(() => todayIso);
  const [startDate, setStartDate] = useState<string>(() => addDaysIso(todayIso, -13));
  const [endDate, setEndDate] = useState<string>(() => todayIso);

  const [compareMode, setCompareMode] = useState<CompareMode>('prev');
  const [compStartDate, setCompStartDate] = useState<string>(() => shiftYearIso(addDaysIso(todayIso, -13), 1));
  const [compEndDate, setCompEndDate] = useState<string>(() => shiftYearIso(todayIso, 1));
  const [airline2, setAirline2] = useState<string>('');
  const [flightNo2, setFlightNo2] = useState<string>('');

  const [category, setCategory] = useState<string>('All');
  const [dayOfWeek, setDayOfWeek] = useState<string>('All');
  const [airline, setAirline] = useState<string>('');
  const [flightNo, setFlightNo] = useState<string>('');

  // Interactive drilldowns & UI toggles
  const [selectedDayIso, setSelectedDayIso] = useState<string | null>(null);
  const [turnaroundView, setTurnaroundView] = useState<'aggregate' | 'individual'>('aggregate');
  const [standChartMode, setStandChartMode] = useState<'category' | 'pit'>('category');
  const [selectedPressureEq, setSelectedPressureEq] = useState<string>('');
  const [showUnusedPits, setShowUnusedPits] = useState<boolean>(false);

  // Table sort states
  const [airlineSort, setAirlineSort] = useState<{ col: 'airline' | 'volume' | 'reps' | 'avg'; dir: 'asc' | 'desc' }>({
    col: 'volume',
    dir: 'desc',
  });
  const [flightSort, setFlightSort] = useState<{ col: 'flight' | 'volume' | 'reps' | 'avg'; dir: 'asc' | 'desc' }>({
    col: 'volume',
    dir: 'desc',
  });
  const [pitSort, setPitSort] = useState<{ col: 'pit' | 'stand' | 'volume' | 'reps'; dir: 'asc' | 'desc' }>({
    col: 'volume',
    dir: 'desc',
  });

  // Monthly Pit PDF modal
  const [showPitPdfModal, setShowPitPdfModal] = useState<boolean>(false);
  const [pitPdfMonth, setPitPdfMonth] = useState<string>('ALL');
  const [pitPdfType, setPitPdfType] = useState<'both' | 'used' | 'unused'>('both');

  // Fetched data state
  const [primaryRecords, setPrimaryRecords] = useState<JetSalesRecord[]>([]);
  const [compRecords, setCompRecords] = useState<JetSalesRecord[]>([]);
  const [last30Records, setLast30Records] = useState<JetSalesRecord[]>([]);
  const [dataSource, setDataSource] = useState<'bigquery-analytics' | 'fallback'>('bigquery-analytics');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [refreshNonce, setRefreshNonce] = useState<number>(0);

  // Hover state for Gantt Equipment Timeline
  const [hoveredGantt, setHoveredGantt] = useState<{
    rec: JetSalesRecord;
    startStr: string;
    endStr: string;
    dur: number;
  } | null>(null);

  // Resolve effective comparison date range
  const resolvedCompRange = useMemo(() => {
    const len = daysBetweenIso(startDate, endDate);
    if (compareMode === 'compareAirline' || compareMode === 'compareFlight') {
      return { start: startDate, end: endDate, label: compareMode === 'compareAirline' ? 'Airline vs Airline' : 'Flight vs Flight' };
    }
    if (compareMode === 'custom') {
      return { start: compStartDate, end: compEndDate, label: `${formatDateShort(compStartDate)} – ${formatDateShort(compEndDate)}` };
    }
    if (compareMode === 'lastWeek' || compareMode === 'prevPeriod') {
      const pEnd = addDaysIso(startDate, -1);
      const pStart = addDaysIso(pEnd, -(len - 1));
      return { start: pStart, end: pEnd, label: `${formatDateShort(pStart)} – ${formatDateShort(pEnd)}` };
    }
    if (compareMode === 'currMonth') {
      const sDt = parseIsoUtc(startDate);
      const eDt = parseIsoUtc(endDate);
      const pStartDt = new Date(Date.UTC(sDt.getUTCFullYear(), sDt.getUTCMonth() - 1, 1));
      const pLastDayOfPrevMonth = new Date(Date.UTC(sDt.getUTCFullYear(), sDt.getUTCMonth(), 0)).getUTCDate();
      const clampedDay = Math.min(eDt.getUTCDate(), pLastDayOfPrevMonth);
      const pEndDt = new Date(Date.UTC(pStartDt.getUTCFullYear(), pStartDt.getUTCMonth(), clampedDay));
      const pStart = formatIsoUtc(pStartDt);
      const pEnd = formatIsoUtc(pEndDt);
      return { start: pStart, end: pEnd, label: `${formatDateShort(pStart)} – ${formatDateShort(pEnd)}` };
    }
    if (/^\d{4}$/.test(compareMode)) {
      const yr = parseInt(compareMode, 10);
      const s = `${yr}-${startDate.slice(5)}`;
      const e = `${yr}-${endDate.slice(5)}`;
      return { start: s, end: e, label: `${formatDateShort(s)} – ${formatDateShort(e)}` };
    }
    // Default: Previous Year
    const pStart = shiftYearIso(startDate, 1);
    const pEnd = shiftYearIso(endDate, 1);
    return { start: pStart, end: pEnd, label: `${formatDateShort(pStart)} – ${formatDateShort(pEnd)}` };
  }, [startDate, endDate, compareMode, compStartDate, compEndDate]);

  // Fetch Primary + Comparison + Last 30 Days data from BigQuery (with seamless fallback)
  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    const force = refreshNonce > 0;
    const isEntityComp = compareMode === 'compareAirline' || compareMode === 'compareFlight';
    const last30Start = addDaysIso(todayIso, -29);

    Promise.all([
      jetSalesAnalyticsService.getRecords(startDate, endDate, flightLogs, force),
      isEntityComp
        ? Promise.resolve({ records: [] as JetSalesRecord[], source: 'bigquery-analytics' as const })
        : jetSalesAnalyticsService.getRecords(resolvedCompRange.start, resolvedCompRange.end, flightLogs, force),
      jetSalesAnalyticsService.getRecords(last30Start, todayIso, flightLogs, force),
    ])
      .then(([pRes, cRes, l30Res]) => {
        if (cancelled) return;
        setPrimaryRecords(pRes.records);
        setCompRecords(isEntityComp ? pRes.records : cRes.records);
        setLast30Records(l30Res.records);
        setDataSource(pRes.source);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [startDate, endDate, resolvedCompRange.start, resolvedCompRange.end, compareMode, flightLogs, todayIso, refreshNonce]);

  // Handle comparison dropdown presets that auto-adjust dates (matching WebApp.html)
  const handleCompareModeChange = (val: CompareMode) => {
    setCompareMode(val);
    setSelectedDayIso(null);
    const yesterday = addDaysIso(todayIso, -1);
    if (val === 'lastWeek') {
      const s = addDaysIso(yesterday, -6);
      setTempStartDate(s);
      setTempEndDate(yesterday);
      setStartDate(s);
      setEndDate(yesterday);
    } else if (val === 'currMonth') {
      const firstOfMonth = `${todayIso.slice(0, 7)}-01`;
      const end = yesterday >= firstOfMonth ? yesterday : todayIso;
      setTempStartDate(firstOfMonth);
      setTempEndDate(end);
      setStartDate(firstOfMonth);
      setEndDate(end);
    }
  };

  const applyDatePreset = (preset: 'today' | '7d' | '14d' | '30d' | 'mtd' | 'ytd') => {
    setSelectedDayIso(null);
    let s = todayIso;
    let e = todayIso;
    if (preset === '7d') s = addDaysIso(todayIso, -6);
    else if (preset === '14d') s = addDaysIso(todayIso, -13);
    else if (preset === '30d') s = addDaysIso(todayIso, -29);
    else if (preset === 'mtd') s = `${todayIso.slice(0, 7)}-01`;
    else if (preset === 'ytd') s = `${todayIso.slice(0, 4)}-01-01`;
    setTempStartDate(s);
    setTempEndDate(e);
    setStartDate(s);
    setEndDate(e);
  };

  const handleResetFilters = () => {
    setCategory('All');
    setDayOfWeek('All');
    setAirline('');
    setAirline2('');
    setFlightNo('');
    setFlightNo2('');
    setCompareMode('prev');
    setSelectedDayIso(null);
    applyDatePreset('14d');
  };

  const handleRunQuery = () => {
    if (tempStartDate && tempEndDate && tempStartDate <= tempEndDate) {
      setSelectedDayIso(null);
      setStartDate(tempStartDate);
      setEndDate(tempEndDate);
    }
  };

  // Helper to apply common filters to any JetSalesRecord array
  const applyFilters = (
    recs: JetSalesRecord[],
    opts: {
      ignoreEntityFilters?: boolean;
      overrideAirline?: string;
      overrideFlight?: string;
      specificDate?: string | null;
    } = {}
  ) => {
    const targetAir = (opts.overrideAirline ?? airline).trim().toUpperCase();
    const targetFlt = (opts.overrideFlight ?? flightNo).trim().toUpperCase();
    return recs.filter(r => {
      if (opts.specificDate && r.txDate !== opts.specificDate) return false;
      if (category !== 'All' && r.category !== category) return false;
      if (dayOfWeek !== 'All') {
        const dow = WEEKDAYS_FULL[parseIsoUtc(r.txDate).getUTCDay()];
        if (dow !== dayOfWeek) return false;
      }
      if (!opts.ignoreEntityFilters) {
        if (targetAir && r.airline.toUpperCase() !== targetAir) return false;
        if (targetFlt && !r.flightNumber.toUpperCase().includes(targetFlt)) return false;
      }
      return true;
    });
  };

  // Filtered full-period primary records (for Daily Pattern trend chart)
  const periodFilteredPrimary = useMemo(() => {
    if (compareMode === 'compareAirline' && airline && airline2) {
      const a1 = airline.trim().toUpperCase();
      const a2 = airline2.trim().toUpperCase();
      return applyFilters(primaryRecords, { ignoreEntityFilters: true }).filter(
        r => r.airline.toUpperCase() === a1 || r.airline.toUpperCase() === a2
      );
    }
    if (compareMode === 'compareFlight' && flightNo && flightNo2) {
      const f1 = flightNo.trim().toUpperCase();
      const f2 = flightNo2.trim().toUpperCase();
      return applyFilters(primaryRecords, { ignoreEntityFilters: true }).filter(
        r => r.flightNumber.toUpperCase() === f1 || r.flightNumber.toUpperCase() === f2
      );
    }
    return applyFilters(primaryRecords);
  }, [primaryRecords, category, dayOfWeek, airline, airline2, flightNo, flightNo2, compareMode]);

  // Active dataset (respects single-day drilldown if clicked!)
  const activeRecords = useMemo(() => {
    if (!selectedDayIso) return periodFilteredPrimary;
    return periodFilteredPrimary.filter(r => r.txDate === selectedDayIso);
  }, [periodFilteredPrimary, selectedDayIso]);

  // Comparison dataset (fixes the legacy single-day prev_year bug!)
  const { activeCompRecords, compPrimarySubset, compLabel1, compLabel2, compSubtitle } = useMemo(() => {
    const isAirComp = compareMode === 'compareAirline' && airline.trim() !== '' && airline2.trim() !== '';
    const isFltComp = compareMode === 'compareFlight' && flightNo.trim() !== '' && flightNo2.trim() !== '';

    if (isAirComp) {
      const base = applyFilters(primaryRecords, { ignoreEntityFilters: true, specificDate: selectedDayIso });
      const a1 = airline.trim().toUpperCase();
      const a2 = airline2.trim().toUpperCase();
      return {
        compPrimarySubset: base.filter(r => r.airline.toUpperCase() === a1),
        activeCompRecords: base.filter(r => r.airline.toUpperCase() === a2),
        compLabel1: airline.trim(),
        compLabel2: airline2.trim(),
        compSubtitle: `${airline.trim()} vs ${airline2.trim()} (${selectedDayIso ? formatDateShort(selectedDayIso) : `${formatDateShort(startDate)} – ${formatDateShort(endDate)}`})`,
      };
    }

    if (isFltComp) {
      const base = applyFilters(primaryRecords, { ignoreEntityFilters: true, specificDate: selectedDayIso });
      const f1 = flightNo.trim().toUpperCase();
      const f2 = flightNo2.trim().toUpperCase();
      return {
        compPrimarySubset: base.filter(r => r.flightNumber.toUpperCase() === f1),
        activeCompRecords: base.filter(r => r.flightNumber.toUpperCase() === f2),
        compLabel1: f1,
        compLabel2: f2,
        compSubtitle: `${f1} vs ${f2} (${selectedDayIso ? formatDateShort(selectedDayIso) : `${formatDateShort(startDate)} – ${formatDateShort(endDate)}`})`,
      };
    }

    let compDateFilter: string | null = null;
    if (selectedDayIso) {
      const offsetDays = Math.round(
        (parseIsoUtc(selectedDayIso).getTime() - parseIsoUtc(startDate).getTime()) / 86400000
      );
      compDateFilter = addDaysIso(resolvedCompRange.start, offsetDays);
    }

    const filteredComp = applyFilters(compRecords, { specificDate: compDateFilter });
    return {
      compPrimarySubset: activeRecords,
      activeCompRecords: filteredComp,
      compLabel1: 'Current',
      compLabel2: 'Previous',
      compSubtitle: selectedDayIso
        ? `${formatDateShort(selectedDayIso)} vs ${formatDateShort(compDateFilter || '')}`
        : `${formatDateShort(startDate)} – ${formatDateShort(endDate)} vs ${resolvedCompRange.label}`,
    };
  }, [
    compareMode,
    airline,
    airline2,
    flightNo,
    flightNo2,
    primaryRecords,
    compRecords,
    activeRecords,
    selectedDayIso,
    startDate,
    endDate,
    resolvedCompRange,
    category,
    dayOfWeek,
  ]);

  // Available filter options (merged BigQuery metadata + loaded records)
  const airlineOptions = useMemo(() => {
    const s = new Set<string>(metadata.airlines);
    primaryRecords.forEach(r => {
      if (r.airline && r.category !== 'Seaplane' && r.category !== 'Local Sales') s.add(r.airline);
    });
    return Array.from(s).sort((a, b) => a.localeCompare(b));
  }, [metadata.airlines, primaryRecords]);

  const flightOptions = useMemo(() => {
    const s = new Set<string>(metadata.flights);
    primaryRecords.forEach(r => {
      if (r.flightNumber && r.flightNumber !== 'N/A' && !r.flightNumber.startsWith('SEAPLANE')) s.add(r.flightNumber);
    });
    return Array.from(s).sort((a, b) => a.localeCompare(b));
  }, [metadata.flights, primaryRecords]);

  // ── 1. Segment KPI Totals ─────────────────────────────────────────────────
  const segmentKpis = useMemo(() => {
    const sums = {
      total: 0,
      International: 0,
      Domestic: 0,
      'Ad-hoc Int': 0,
      'Ad-hoc Dom': 0,
      Seaplane: 0,
      'Local Sales': 0,
    };
    activeRecords.forEach(r => {
      sums.total += r.volume;
      if (r.category in sums) {
        (sums as any)[r.category] += r.volume;
      }
    });
    return sums;
  }, [activeRecords]);

  // ── 2. Comparison Metrics ─────────────────────────────────────────────────
  const { currMetrics, prevMetrics, hasCompBaseline } = useMemo(() => {
    const c = computePeriodMetrics(compPrimarySubset);
    const p = computePeriodMetrics(activeCompRecords);
    return { currMetrics: c, prevMetrics: p, hasCompBaseline: activeCompRecords.length > 0 };
  }, [compPrimarySubset, activeCompRecords]);

  // ── 3. Daily Fueling Pattern (with real comparison period alignment!) ─────
  const dailyPatternData = useMemo(() => {
    const isAirComp = compareMode === 'compareAirline' && airline.trim() !== '' && airline2.trim() !== '';
    const isFltComp = compareMode === 'compareFlight' && flightNo.trim() !== '' && flightNo2.trim() !== '';
    const len = Math.min(daysBetweenIso(startDate, endDate), 366);

    const mapA: Record<string, number> = {};
    const mapB: Record<string, number> = {};

    if (isAirComp || isFltComp) {
      const k1 = (isAirComp ? airline : flightNo).trim().toUpperCase();
      const k2 = (isAirComp ? airline2 : flightNo2).trim().toUpperCase();
      periodFilteredPrimary.forEach(r => {
        const val = (isAirComp ? r.airline : r.flightNumber).toUpperCase();
        if (val === k1) mapA[r.txDate] = (mapA[r.txDate] || 0) + r.volume;
        else if (val === k2) mapB[r.txDate] = (mapB[r.txDate] || 0) + r.volume;
      });
    } else {
      periodFilteredPrimary.forEach(r => {
        mapA[r.txDate] = (mapA[r.txDate] || 0) + r.volume;
      });
      const filteredFullComp = applyFilters(compRecords);
      filteredFullComp.forEach(r => {
        mapB[r.txDate] = (mapB[r.txDate] || 0) + r.volume;
      });
    }

    const rows: Array<{
      iso: string;
      dateLabel: string;
      compIso: string;
      volume: number;
      compVolume: number | null;
      avg7Day: number;
    }> = [];

    for (let i = 0; i < len; i++) {
      const iso = addDaysIso(startDate, i);
      const compIso = isAirComp || isFltComp ? iso : addDaysIso(resolvedCompRange.start, i);
      const vol = Math.round(mapA[iso] || 0);
      const compHasDate = isAirComp || isFltComp ? true : compIso <= resolvedCompRange.end;
      const compVol = compHasDate && (mapB[compIso] !== undefined || Object.keys(mapB).length > 0)
        ? Math.round(mapB[compIso] || 0)
        : null;
      rows.push({
        iso,
        dateLabel: formatDateDayMonth(iso),
        compIso,
        volume: vol,
        compVolume: compVol,
        avg7Day: 0,
      });
    }

    // 7-day rolling mean
    rows.forEach((row, idx) => {
      const slice = rows.slice(Math.max(0, idx - 6), idx + 1);
      row.avg7Day = Math.round(slice.reduce((s, x) => s + x.volume, 0) / slice.length);
    });

    return rows;
  }, [
    periodFilteredPrimary,
    compRecords,
    startDate,
    endDate,
    resolvedCompRange,
    compareMode,
    airline,
    airline2,
    flightNo,
    flightNo2,
    category,
    dayOfWeek,
  ]);

  // ── 4. Sales - Last 30 Days ───────────────────────────────────────────────
  const sales30DaysData = useMemo(() => {
    const filtered30 = applyFilters(last30Records);
    const byDate: Record<string, number> = {};
    filtered30.forEach(r => {
      byDate[r.txDate] = (byDate[r.txDate] || 0) + r.volume;
    });
    const rows: Array<{ iso: string; dateLabel: string; volume: number; avg7Day: number }> = [];
    for (let i = 29; i >= 0; i--) {
      const iso = addDaysIso(todayIso, -i);
      rows.push({
        iso,
        dateLabel: formatDateDayMonth(iso),
        volume: Math.round(byDate[iso] || 0),
        avg7Day: 0,
      });
    }
    rows.forEach((r, idx) => {
      const slice = rows.slice(Math.max(0, idx - 6), idx + 1);
      r.avg7Day = Math.round(slice.reduce((s, x) => s + x.volume, 0) / slice.length);
    });
    return rows;
  }, [last30Records, todayIso, category, dayOfWeek, airline, flightNo]);

  // ── 5. Equipment Timeline (Single-Day 24h Gantt) ──────────────────────────
  const isSingleDayView = selectedDayIso !== null || startDate === endDate;
  const activeTimelineDate = selectedDayIso || (startDate === endDate ? startDate : null);

  const equipmentTimeline = useMemo(() => {
    if (!isSingleDayView) return { lanes: [], minMins: 0, maxMins: 1440, peakConcurrent: 0, totalOps: 0 };

    const byEq = new Map<
      string,
      Array<{ rec: JetSalesRecord; startMins: number; endMins: number; dur: number }>
    >();
    const events: Array<{ t: number; delta: number }> = [];
    let minM = 1440;
    let maxM = 0;
    let totalOps = 0;

    activeRecords.forEach(r => {
      const eq = (r.equipmentId || '').trim();
      if (!eq || ['UNKNOWN', 'N/A', 'SCADA', '-'].includes(eq.toUpperCase())) return;
      const startMins = parseTimeToMins(r.arrivedTime);
      if (startMins === null) return;
      const dur = r.occupiedMins > 0 ? r.occupiedMins : r.refuelingMins > 0 ? r.refuelingMins + 8 : 20;
      const endMins = Math.min(1440, startMins + dur);
      if (startMins < minM) minM = startMins;
      if (endMins > maxM) maxM = endMins;

      const list = byEq.get(eq) || [];
      list.push({ rec: r, startMins, endMins, dur });
      byEq.set(eq, list);

      events.push({ t: startMins, delta: 1 }, { t: endMins, delta: -1 });
      totalOps += 1;
    });

    events.sort((a, b) => a.t - b.t || a.delta - b.delta);
    let cur = 0;
    let peakConcurrent = 0;
    events.forEach(e => {
      cur += e.delta;
      if (cur > peakConcurrent) peakConcurrent = cur;
    });

    const viewMin = totalOps > 0 ? Math.max(0, Math.floor((minM - 30) / 60) * 60) : 0;
    const viewMax = totalOps > 0 ? Math.min(1440, Math.ceil((maxM + 30) / 60) * 60) : 1440;

    const lanes = Array.from(byEq.entries())
      .sort(([a], [b]) => naturalCompare(a, b))
      .map(([eqId, items]) => ({
        eqId,
        items: items.sort((a, b) => a.startMins - b.startMins),
        totalVol: items.reduce((s, x) => s + x.rec.volume, 0),
      }));

    return { lanes, minMins: viewMin, maxMins: Math.max(viewMin + 60, viewMax), peakConcurrent, totalOps };
  }, [isSingleDayView, activeRecords]);

  // ── 6. Turnaround Efficiency Scatter ──────────────────────────────────────
  const { scatterSeriesA, scatterSeriesB } = useMemo(() => {
    const isEntityComp =
      (compareMode === 'compareAirline' && airline.trim() && airline2.trim()) ||
      (compareMode === 'compareFlight' && flightNo.trim() && flightNo2.trim());

    const buildPts = (recs: JetSalesRecord[], color: string) => {
      const valid = recs.filter(r => {
        const d = r.occupiedMins || r.refuelingMins;
        return r.volume > 0 && d > 0 && d < 300;
      });
      if (turnaroundView === 'individual') {
        return valid.slice(0, 800).map(r => ({
          x: r.occupiedMins || r.refuelingMins,
          y: Math.round(r.volume),
          airline: r.airline,
          flight: r.flightNumber,
          date: formatDateShort(r.txDate),
          color,
        }));
      }
      const grp = new Map<string, { airline: string; flight: string; vol: number; dur: number; count: number }>();
      valid.forEach(r => {
        const key = `${r.flightNumber}||${r.airline}`;
        const g = grp.get(key) || { airline: r.airline, flight: r.flightNumber, vol: 0, dur: 0, count: 0 };
        g.vol += r.volume;
        g.dur += r.occupiedMins || r.refuelingMins;
        g.count += 1;
        grp.set(key, g);
      });
      return Array.from(grp.values()).map(g => ({
        x: Math.round(g.dur / g.count),
        y: Math.round(g.vol / g.count),
        airline: g.airline,
        flight: g.flight,
        count: g.count,
        color,
      }));
    };

    if (isEntityComp) {
      return {
        scatterSeriesA: buildPts(compPrimarySubset, '#0ea5e9'),
        scatterSeriesB: buildPts(activeCompRecords, '#f59e0b'),
      };
    }
    return {
      scatterSeriesA: buildPts(activeRecords, turnaroundView === 'individual' ? '#f59e0b' : '#0ea5e9'),
      scatterSeriesB: [],
    };
  }, [activeRecords, compPrimarySubset, activeCompRecords, turnaroundView, compareMode, airline, airline2, flightNo, flightNo2]);

  // ── 7. Hourly Pattern & Equipment Usage ───────────────────────────────────
  const hourlyPatternData = useMemo(() => {
    const buckets = Array.from({ length: 24 }, (_, h) => ({
      hour: `${String(h).padStart(2, '0')}:00`,
      volume: 0,
      count: 0,
    }));
    activeRecords.forEach(r => {
      const m = parseTimeToMins(r.arrivedTime);
      if (m !== null) {
        const h = Math.floor(m / 60) % 24;
        buckets[h].volume += Math.round(r.volume);
        buckets[h].count += 1;
      }
    });
    return buckets;
  }, [activeRecords]);

  const eqUsageData = useMemo(() => {
    const map = new Map<string, { name: string; volume: number; count: number }>();
    activeRecords.forEach(r => {
      const id = (r.equipmentId || '').trim();
      if (!id || ['UNKNOWN', 'N/A', 'SCADA', '-'].includes(id.toUpperCase())) return;
      const eqObj = equipment.find(e => e.id === id);
      const label = eqObj ? eqObj.name : id;
      const item = map.get(label) || { name: label, volume: 0, count: 0 };
      item.volume += Math.round(r.volume);
      item.count += 1;
      map.set(label, item);
    });
    return Array.from(map.values())
      .sort((a, b) => b.volume - a.volume)
      .slice(0, 20);
  }, [activeRecords, equipment]);

  // ── 8. Weekly Pattern & Stand/Pit Utilization ─────────────────────────────
  const weeklyPatternData = useMemo(() => {
    const map: Record<string, number> = {};
    periodFilteredPrimary.forEach(r => {
      const dt = parseIsoUtc(r.txDate);
      const day = dt.getUTCDay();
      const diff = day === 0 ? -6 : 1 - day;
      dt.setUTCDate(dt.getUTCDate() + diff);
      const mondayIso = formatIsoUtc(dt);
      map[mondayIso] = (map[mondayIso] || 0) + Math.round(r.volume);
    });
    return Object.keys(map)
      .sort()
      .map(iso => ({ week: formatDateDayMonth(iso), volume: map[iso] }));
  }, [periodFilteredPrimary]);

  const { standByCategoryData, standByPitData, maxPitRanks } = useMemo(() => {
    const catMap: Record<string, Record<string, number>> = {};
    const pitMap: Record<string, { totalVol: number; totalRefs: number; pits: Record<string, { count: number; vol: number }> }> = {};

    const standKnownPits: Record<string, string[]> = {};
    PIT_MAPPING.forEach(m => {
      if (!standKnownPits[m.stand]) standKnownPits[m.stand] = [];
      if (!standKnownPits[m.stand].includes(m.pit)) standKnownPits[m.stand].push(m.pit);
    });

    activeRecords.forEach(r => {
      const s = (r.stand || '').trim();
      if (!s || ['-', 'UNKNOWN', 'N/A'].includes(s.toUpperCase())) return;

      if (!catMap[s]) {
        catMap[s] = { International: 0, Domestic: 0, 'Ad-hoc Int': 0, 'Ad-hoc Dom': 0, Seaplane: 0, 'Local Sales': 0 };
      }
      catMap[s][r.category] = (catMap[s][r.category] || 0) + Math.round(r.volume);

      if (!pitMap[s]) pitMap[s] = { totalVol: 0, totalRefs: 0, pits: {} };
      pitMap[s].totalVol += r.volume;
      pitMap[s].totalRefs += 1;
      const p = (r.pitNumber || '').trim();
      if (p && !['-', 'UNKNOWN', 'N/A'].includes(p.toUpperCase())) {
        if (!pitMap[s].pits[p]) pitMap[s].pits[p] = { count: 0, vol: 0 };
        pitMap[s].pits[p].count += 1;
        pitMap[s].pits[p].vol += r.volume;
      }
    });

    const catRows = Object.keys(catMap)
      .sort(naturalCompare)
      .map(stand => ({ stand, ...catMap[stand] }));

    const allStands = Array.from(new Set([...Object.keys(standKnownPits), ...Object.keys(pitMap)])).sort(naturalCompare);
    let maxRanks = 0;
    const pitRows = allStands
      .filter(s => pitMap[s] || standKnownPits[s])
      .map(stand => {
        const info = pitMap[stand] || { totalVol: 0, totalRefs: 0, pits: {} };
        const sortedPits = Object.entries(info.pits).sort((a, b) => b[1].count - a[1].count);
        if (sortedPits.length > maxRanks) maxRanks = sortedPits.length;
        const usedNames = new Set(sortedPits.map(([p]) => p));
        const unusedPits = (standKnownPits[stand] || []).filter(p => !usedNames.has(p));

        const row: any = {
          stand,
          totalVol: Math.round(info.totalVol),
          totalRefs: info.totalRefs,
          unusedCount: unusedPits.length,
          unusedPits,
          pitDetails: sortedPits.map(([pit, st]) => ({ pit, count: st.count, vol: Math.round(st.vol) })),
        };
        sortedPits.forEach(([, st], idx) => {
          row[`pit_${idx}`] = st.count;
        });
        return row;
      });

    return { standByCategoryData: catRows, standByPitData: pitRows, maxPitRanks: Math.min(maxRanks, 6) };
  }, [activeRecords]);

  // ── 9. Pressure Analysis (PSI vs LPM) ─────────────────────────────────────
  const pressureEquipments = useMemo(() => {
    const s = new Set<string>();
    activeRecords.forEach(r => {
      const id = (r.equipmentId || '').trim();
      if (id && !['UNKNOWN', 'N/A', 'SCADA', '-'].includes(id.toUpperCase()) && (r.psi > 0 || r.lpm > 0)) {
        s.add(id);
      }
    });
    return Array.from(s).sort(naturalCompare);
  }, [activeRecords]);

  useEffect(() => {
    if (pressureEquipments.length > 0 && (!selectedPressureEq || !pressureEquipments.includes(selectedPressureEq))) {
      setSelectedPressureEq(pressureEquipments[0]);
    }
  }, [pressureEquipments, selectedPressureEq]);

  const pressureAnalysis = useMemo(() => {
    if (!selectedPressureEq) return { points: [], avgPsi: 0, avgLpm: 0, peakLpm: 0, count: 0 };
    const pts = activeRecords
      .filter(r => r.equipmentId === selectedPressureEq && (r.psi > 0 || r.lpm > 0))
      .sort((a, b) => (a.txDate !== b.txDate ? a.txDate.localeCompare(b.txDate) : a.arrivedTime.localeCompare(b.arrivedTime)))
      .map(r => ({
        label: isSingleDayView ? r.arrivedTime || r.txDate : `${formatDateDayMonth(r.txDate)} ${r.arrivedTime || ''}`.trim(),
        psi: r.psi,
        lpm: r.lpm,
        flight: r.flightNumber,
        airline: r.airline,
        volume: Math.round(r.volume),
      }));

    const psiVals = pts.filter(p => p.psi > 0).map(p => p.psi);
    const lpmVals = pts.filter(p => p.lpm > 0).map(p => p.lpm);
    return {
      points: pts,
      avgPsi: psiVals.length ? parseFloat((psiVals.reduce((s, v) => s + v, 0) / psiVals.length).toFixed(1)) : 0,
      avgLpm: lpmVals.length ? Math.round(lpmVals.reduce((s, v) => s + v, 0) / lpmVals.length) : 0,
      peakLpm: lpmVals.length ? Math.round(Math.max(...lpmVals)) : 0,
      count: pts.length,
    };
  }, [activeRecords, selectedPressureEq, isSingleDayView]);

  // ── 10. Top 15 Customers, Top 15 Flights, Category Pie ────────────────────
  const { topCustomers, topFlights, pieData } = useMemo(() => {
    const cMap = new Map<string, { airline: string; volume: number; reps: number }>();
    const fMap = new Map<string, { flight: string; volume: number; reps: number }>();
    activeRecords.forEach(r => {
      const c = cMap.get(r.airline) || { airline: r.airline, volume: 0, reps: 0 };
      c.volume += Math.round(r.volume);
      c.reps += 1;
      cMap.set(r.airline, c);

      if (r.flightNumber && r.flightNumber !== 'N/A' && r.flightNumber !== '-') {
        const f = fMap.get(r.flightNumber) || { flight: r.flightNumber, volume: 0, reps: 0 };
        f.volume += Math.round(r.volume);
        f.reps += 1;
        fMap.set(r.flightNumber, f);
      }
    });

    const pie = JET_CATEGORIES.map(cat => ({
      name: cat,
      value: Math.round((segmentKpis as any)[cat] || 0),
      color: CATEGORY_COLORS[cat],
    })).filter(x => x.value > 0);

    return {
      topCustomers: Array.from(cMap.values())
        .sort((a, b) => b.volume - a.volume)
        .slice(0, 15),
      topFlights: Array.from(fMap.values())
        .sort((a, b) => b.volume - a.volume)
        .slice(0, 15),
      pieData: pie,
    };
  }, [activeRecords, segmentKpis]);

  // ── 11. Sortable Breakdown Tables ─────────────────────────────────────────
  const intAirlinesTable = useMemo(() => {
    const map = new Map<string, { airline: string; volume: number; uniqueKeys: Set<string> }>();
    activeRecords.forEach((r, idx) => {
      if (r.category !== 'International') return;
      let name = r.airline;
      if (name.toUpperCase().includes('(WB) ISLAND AVIATION SERVICES')) {
        name = '(INT) ISLAND AVIATION SERVICES';
      }
      const entry = map.get(name) || { airline: name, volume: 0, uniqueKeys: new Set() };
      entry.volume += r.volume;
      const uKey =
        r.flightNumber && r.flightNumber !== 'N/A' ? `${r.txDate}_${r.flightNumber}` : `${r.txDate}_u_${idx}`;
      entry.uniqueKeys.add(uKey);
      map.set(name, entry);
    });
    const rows = Array.from(map.values()).map(e => ({
      airline: e.airline,
      volume: Math.round(e.volume),
      reps: e.uniqueKeys.size,
      avg: e.uniqueKeys.size > 0 ? Math.round(e.volume / e.uniqueKeys.size) : 0,
    }));
    const mult = airlineSort.dir === 'asc' ? 1 : -1;
    return rows.sort((a, b) =>
      airlineSort.col === 'airline'
        ? naturalCompare(a.airline, b.airline) * mult
        : ((a[airlineSort.col] as number) - (b[airlineSort.col] as number)) * mult
    );
  }, [activeRecords, airlineSort]);

  const flightTable = useMemo(() => {
    const map = new Map<string, { flight: string; volume: number; uniqueKeys: Set<string> }>();
    activeRecords.forEach((r, idx) => {
      if (r.category !== 'International') return;
      if (!r.flightNumber || r.flightNumber === 'N/A' || r.flightNumber === '-') return;
      const entry = map.get(r.flightNumber) || { flight: r.flightNumber, volume: 0, uniqueKeys: new Set() };
      entry.volume += r.volume;
      entry.uniqueKeys.add(`${r.txDate}_${r.flightNumber}_${idx}`);
      map.set(r.flightNumber, entry);
    });
    const rows = Array.from(map.values()).map(e => ({
      flight: e.flight,
      volume: Math.round(e.volume),
      reps: e.uniqueKeys.size,
      avg: e.uniqueKeys.size > 0 ? Math.round(e.volume / e.uniqueKeys.size) : 0,
    }));
    const mult = flightSort.dir === 'asc' ? 1 : -1;
    return rows
      .sort((a, b) =>
        flightSort.col === 'flight'
          ? naturalCompare(a.flight, b.flight) * mult
          : ((a[flightSort.col] as number) - (b[flightSort.col] as number)) * mult
      )
      .slice(0, 100);
  }, [activeRecords, flightSort]);

  const { activePitsTable, unusedPitsTable } = useMemo(() => {
    const pitMap = new Map<string, { pit: string; stand: string; volume: number; reps: number }>();
    activeRecords.forEach(r => {
      const pit = (r.pitNumber || '').trim();
      const stand = (r.stand || '').trim();
      if (!pit || ['-', 'N/A', 'UNKNOWN'].includes(pit.toUpperCase())) return;
      const mappedStand = stand && stand !== '-' ? stand : PIT_MAPPING.find(m => m.pit === pit)?.stand || '-';
      const key = `${pit}__${mappedStand}`;
      const existing = pitMap.get(key) || { pit, stand: mappedStand, volume: 0, reps: 0 };
      existing.volume += Math.round(r.volume);
      existing.reps += 1;
      pitMap.set(key, existing);
    });

    const usedPitIds = new Set(Array.from(pitMap.values()).map(x => x.pit.toUpperCase()));
    const unused = PIT_MAPPING.filter(m => !usedPitIds.has(m.pit.toUpperCase())).map(m => ({
      pit: m.pit,
      stand: m.stand,
      volume: 0,
      reps: 0,
    }));

    const mult = pitSort.dir === 'asc' ? 1 : -1;
    const sorter = (a: { pit: string; stand: string; volume: number; reps: number }, b: { pit: string; stand: string; volume: number; reps: number }) => {
      if (pitSort.col === 'pit') return naturalCompare(a.pit, b.pit) * mult;
      if (pitSort.col === 'stand') return naturalCompare(a.stand, b.stand) * mult;
      return ((a[pitSort.col] as number) - (b[pitSort.col] as number)) * mult;
    };

    return {
      activePitsTable: Array.from(pitMap.values()).sort(sorter),
      unusedPitsTable: unused.sort((a, b) => naturalCompare(a.stand, b.stand) || naturalCompare(a.pit, b.pit)),
    };
  }, [activeRecords, pitSort]);

  // Available months for Monthly Pit Usage PDF Export
  const availablePitPdfMonths = useMemo(() => {
    const set = new Set<string>();
    activeRecords.forEach(r => {
      if (r.txDate && r.txDate.length >= 7) set.add(r.txDate.slice(0, 7));
    });
    if (!selectedDayIso) {
      let cursor = parseIsoUtc(`${startDate.slice(0, 7)}-01`);
      const endM = parseIsoUtc(`${endDate.slice(0, 7)}-01`);
      while (cursor <= endM) {
        set.add(formatIsoUtc(cursor).slice(0, 7));
        cursor = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1));
      }
    }
    return Array.from(set).sort();
  }, [activeRecords, startDate, endDate, selectedDayIso]);

  // Official MACL Print/PDF Export for Monthly Pit Usage
  const handleExportMonthlyPitPdf = () => {
    const targetMonths = pitPdfMonth === 'ALL' ? availablePitPdfMonths : [pitPdfMonth];
    if (targetMonths.length === 0) return;

    const pagesHtml = targetMonths
      .map(ym => {
        const monthRecs = activeRecords.filter(r => r.txDate.startsWith(ym));
        const usedMap = new Map<string, { pit: string; stand: string; vol: number; refs: number }>();
        monthRecs.forEach(r => {
          const pit = (r.pitNumber || '').trim();
          if (!pit || ['-', 'N/A', 'UNKNOWN'].includes(pit.toUpperCase())) return;
          const stand = (r.stand && r.stand !== '-' ? r.stand : PIT_MAPPING.find(m => m.pit === pit)?.stand) || '-';
          const row = usedMap.get(pit) || { pit, stand, vol: 0, refs: 0 };
          row.vol += r.volume;
          row.refs += 1;
          usedMap.set(pit, row);
        });

        const usedRows = Array.from(usedMap.values()).sort(
          (a, b) => naturalCompare(a.stand, b.stand) || naturalCompare(a.pit, b.pit)
        );
        const usedSet = new Set(usedRows.map(u => u.pit.toUpperCase()));
        const unusedRows = PIT_MAPPING.filter(m => !usedSet.has(m.pit.toUpperCase())).sort(
          (a, b) => naturalCompare(a.stand, b.stand) || naturalCompare(a.pit, b.pit)
        );

        const totalVol = usedRows.reduce((s, r) => s + r.vol, 0);
        const totalRefs = usedRows.reduce((s, r) => s + r.refs, 0);

        const usedTable = `
          <div class="col">
            <h3 class="sec-title used">Active / Used Hydrant Pits (${usedRows.length})</h3>
            <table>
              <thead><tr><th>Pit ID</th><th>Stand</th><th class="r">Volume (L)</th><th class="c">Refs</th></tr></thead>
              <tbody>
                ${
                  usedRows.length
                    ? usedRows
                        .map(
                          r =>
                            `<tr><td class="mono b">${escapeHtml(r.pit)}</td><td>${escapeHtml(r.stand)}</td><td class="r mono">${Math.round(r.vol).toLocaleString()}</td><td class="c mono">${r.refs}</td></tr>`
                        )
                        .join('')
                    : `<tr><td colspan="4" class="c muted">No active pit usage recorded</td></tr>`
                }
                <tr class="tot"><td colspan="2">TOTAL</td><td class="r mono">${Math.round(totalVol).toLocaleString()}</td><td class="c mono">${totalRefs}</td></tr>
              </tbody>
            </table>
          </div>`;

        const unusedTable = `
          <div class="col">
            <h3 class="sec-title unused">Unused Hydrant Pits (${unusedRows.length})</h3>
            <table>
              <thead><tr><th>Pit ID</th><th>Stand</th></tr></thead>
              <tbody>
                ${
                  unusedRows.length
                    ? unusedRows
                        .map(r => `<tr><td class="mono b">${escapeHtml(r.pit)}</td><td>${escapeHtml(r.stand)}</td></tr>`)
                        .join('')
                    : `<tr><td colspan="2" class="c muted">All hydrant pits utilized</td></tr>`
                }
              </tbody>
            </table>
          </div>`;

        return `
          <div class="page">
            <div class="hdr">
              <div class="hdr-left">
                <img src="${MACL_LOGO_BASE64}" class="logo" />
                <div>
                  <div class="org">MALDIVES AIRPORTS COMPANY LTD.</div>
                  <div class="sub">Fuel Services Section &middot; Velana International Airport</div>
                </div>
              </div>
              <div class="hdr-right">
                <div class="doc-title">MONTHLY HYDRANT PIT USAGE REPORT</div>
                <div class="doc-meta">${escapeHtml(formatMonthLabel(ym))} &middot; Jet A-1 Operations</div>
              </div>
            </div>
            <div class="grid ${pitPdfType === 'both' ? 'two' : 'one'}">
              ${pitPdfType !== 'unused' ? usedTable : ''}
              ${pitPdfType !== 'used' ? unusedTable : ''}
            </div>
            <div class="ftr">
              <span>Generated: ${escapeHtml(new Date().toLocaleString())}</span>
              <span>MACL Fuel Management System</span>
            </div>
          </div>`;
      })
      .join('');

    const html = `<!DOCTYPE html><html><head><title>Pit_Usage_${pitPdfMonth}</title><style>
      @page { size: A4 portrait; margin: 12mm; }
      body { font-family: Inter, system-ui, sans-serif; color: #0f172a; margin: 0; font-size: 10px; }
      .page { page-break-after: always; }
      .page:last-child { page-break-after: auto; }
      .hdr { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #002046; padding-bottom: 8px; margin-bottom: 12px; }
      .hdr-left { display: flex; align-items: center; gap: 10px; }
      .logo { height: 34px; }
      .org { font-weight: 800; font-size: 12px; color: #002046; }
      .sub { font-size: 9px; color: #475569; }
      .hdr-right { text-align: right; }
      .doc-title { font-weight: 900; font-size: 12px; color: #002046; }
      .doc-meta { font-size: 9px; color: #0369a1; font-weight: 700; margin-top: 2px; }
      .grid.two { display: grid; grid-template-columns: 1.45fr 1fr; gap: 14px; align-items: start; }
      .grid.one { display: block; }
      .sec-title { margin: 0 0 6px; padding: 5px 8px; font-size: 10px; font-weight: 800; text-transform: uppercase; border-radius: 4px; color: #fff; }
      .sec-title.used { background: #002046; }
      .sec-title.unused { background: #d97706; }
      table { width: 100%; border-collapse: collapse; font-size: 9px; }
      th, td { border-bottom: 1px solid #e2e8f0; padding: 4px 6px; text-align: left; }
      th { background: #f1f5f9; font-weight: 800; text-transform: uppercase; font-size: 8px; color: #334155; }
      .r { text-align: right; } .c { text-align: center; } .b { font-weight: 700; } .mono { font-family: monospace; }
      .muted { color: #94a3b8; font-style: italic; }
      .tot td { font-weight: 900; background: #e0f2fe; border-top: 1.5px solid #0284c7; }
      .ftr { margin-top: 12px; padding-top: 6px; border-top: 1px solid #cbd5e1; display: flex; justify-content: space-between; font-size: 8px; color: #64748b; }
    </style></head><body>${pagesHtml}</body></html>`;

    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = 'none';
    document.body.appendChild(iframe);
    const doc = iframe.contentWindow?.document || iframe.contentDocument;
    if (doc) {
      doc.open();
      doc.write(html);
      doc.close();
      setTimeout(() => {
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
        } catch {}
        setTimeout(() => {
          try {
            document.body.removeChild(iframe);
          } catch {}
        }, 1500);
      }, 400);
    }
    setShowPitPdfModal(false);
  };

  // Sort toggle helper
  const toggleSort = <T extends string>(
    current: { col: T; dir: 'asc' | 'desc' },
    setter: React.Dispatch<React.SetStateAction<{ col: T; dir: 'asc' | 'desc' }>>,
    col: T
  ) => {
    if (current.col === col) {
      setter({ col, dir: current.dir === 'desc' ? 'asc' : 'desc' });
    } else {
      setter({ col, dir: col === 'airline' || col === 'flight' || col === 'pit' || col === 'stand' ? 'asc' : 'desc' });
    }
  };

  const SortIcon = ({ active, dir }: { active: boolean; dir: 'asc' | 'desc' }) =>
    !active ? (
      <ArrowUpDown className="w-3 h-3 inline ml-1 opacity-35" />
    ) : dir === 'asc' ? (
      <ArrowUp className="w-3 h-3 inline ml-1 text-primary" />
    ) : (
      <ArrowDown className="w-3 h-3 inline ml-1 text-primary" />
    );

  // Comparison KPI Card Renderer (matches FMS visual language, no fake baselines!)
  const renderComparisonCard = (
    title: string,
    curr: number,
    prev: number,
    fmt: (v: number) => string,
    invertColor = false
  ) => {
    const pct = hasCompBaseline ? calcGrowth(curr, prev) : null;
    const isNull = pct === null;
    const isPos = !isNull && pct >= 0;
    const isGood = isNull ? true : invertColor ? pct <= 0 : pct >= 0;

    const borderClass = isNull
      ? 'border-outline/50 border-l-slate-400 from-slate-500/[0.08]'
      : isGood
      ? 'border-emerald-500/25 border-l-emerald-500 from-emerald-500/[0.12]'
      : 'border-rose-500/25 border-l-rose-500 from-rose-500/[0.12]';
    const labelCol = isNull ? 'text-on-surface-dim' : isGood ? 'text-emerald-400' : 'text-rose-400';
    const textCol = isNull ? 'text-on-surface-dim' : isGood ? 'text-emerald-400' : 'text-rose-400';
    const badgeBg = isNull
      ? 'bg-slate-500/15 text-slate-400 border-slate-500/25'
      : isGood
      ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/25'
      : 'bg-rose-500/15 text-rose-400 border-rose-500/25';

    return (
      <div className={`p-4 sm:p-5 rounded-2xl bg-gradient-to-br ${borderClass} via-surface-dim/50 to-transparent border border-l-4 flex flex-col justify-between transition-all hover:shadow-md`}>
        <div className="flex items-center justify-between gap-2">
          <span className={`text-[11px] sm:text-xs font-extrabold uppercase tracking-wider ${labelCol}`}>{title}</span>
          <div className={`p-1.5 rounded-lg border shrink-0 ${badgeBg}`}>
            {isNull ? (
              <Activity className="w-3.5 h-3.5" />
            ) : isPos ? (
              <TrendingUp className="w-3.5 h-3.5" />
            ) : (
              <TrendingDown className="w-3.5 h-3.5" />
            )}
          </div>
        </div>
        <div className="mt-2.5 flex items-baseline gap-1.5">
          {isNull ? (
            <span className="text-xl sm:text-2xl font-black font-mono text-on-surface-dim">
              {hasCompBaseline && curr > 0 ? 'NEW' : 'N/A'}
            </span>
          ) : (
            <span className={`text-2xl sm:text-3xl font-black font-mono tracking-tight ${textCol}`}>
              {pct > 0 ? '+' : ''}
              {pct}%
            </span>
          )}
        </div>
        <div className="mt-3 pt-2.5 border-t border-outline/25 text-xs font-semibold space-y-1 text-on-surface-dim">
          <div className="flex justify-between items-center gap-2">
            <span className="opacity-80 truncate">{compLabel1}:</span>
            <span className="font-mono text-on-surface font-black shrink-0">{fmt(curr)}</span>
          </div>
          <div className="flex justify-between items-center gap-2">
            <span className="opacity-80 truncate">{compLabel2}:</span>
            <span className="font-mono text-on-surface-dim shrink-0">
              {hasCompBaseline ? fmt(prev) : 'No prior data'}
            </span>
          </div>
        </div>
      </div>
    );
  };

  const pitRankColors = ['#0ea5e9', '#22c55e', '#f59e0b', '#8b5cf6', '#ec4899', '#14b8a6'];
  const isEntityCompMode =
    (compareMode === 'compareAirline' && airline.trim() && airline2.trim()) ||
    (compareMode === 'compareFlight' && flightNo.trim() && flightNo2.trim());

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* ── Filter & Comparison Control Bar ── */}
      <div className="card-premium p-4 space-y-3">
        {/* Top Row: Quick Date Presets + Data Source Status */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-outline/40">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-on-surface-dim mr-1 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-primary" /> Quick Range:
            </span>
            {[
              { id: 'today', label: 'Today' },
              { id: '7d', label: '7D' },
              { id: '14d', label: '14D' },
              { id: '30d', label: '30D' },
              { id: 'mtd', label: 'MTD' },
              { id: 'ytd', label: 'YTD' },
            ].map(p => (
              <button
                key={p.id}
                onClick={() => applyDatePreset(p.id as any)}
                className="px-2.5 py-1 rounded-lg text-[11px] font-black uppercase tracking-wider bg-surface-dim hover-kinetic-gradient border border-outline/50 transition-colors cursor-pointer"
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[11px] font-mono font-bold px-2.5 py-1 rounded-full bg-sky-500/10 border border-sky-500/25 text-sky-400">
              {isLoading ? 'Syncing BigQuery…' : `${formatNum(activeRecords.length)} ops · ${dataSource === 'bigquery-analytics' ? 'BQ Analytics' : 'Live Sync'}`}
            </span>
            <button
              onClick={() => setRefreshNonce(n => n + 1)}
              className="p-1.5 rounded-lg bg-surface-dim hover-kinetic-gradient text-on-surface-dim border border-outline/40 transition-colors cursor-pointer"
              title="Force refresh from BigQuery"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
            <button
              onClick={handleResetFilters}
              className="px-2.5 py-1 rounded-lg text-[11px] font-black uppercase tracking-wider bg-surface-dim hover:bg-rose-500/15 hover:text-rose-400 border border-outline/40 transition-colors flex items-center gap-1 cursor-pointer"
              title="Reset all filters"
            >
              <RotateCcw className="w-3 h-3" /> Reset
            </button>
          </div>
        </div>

        {/* Filter Inputs Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-8 gap-2.5 items-end">
          <div>
            <label className="block text-[11px] font-extrabold text-on-surface-dim uppercase tracking-wider mb-1">
              Start Date
            </label>
            <input
              type="date"
              value={tempStartDate}
              onChange={e => setTempStartDate(e.target.value)}
              className="w-full px-2.5 py-2 bg-surface-container-lowest border border-outline rounded-lg text-xs font-mono font-bold"
            />
          </div>

          <div>
            <label className="block text-[11px] font-extrabold text-on-surface-dim uppercase tracking-wider mb-1">
              End Date
            </label>
            <input
              type="date"
              value={tempEndDate}
              onChange={e => setTempEndDate(e.target.value)}
              className="w-full px-2.5 py-2 bg-surface-container-lowest border border-outline rounded-lg text-xs font-mono font-bold"
            />
          </div>

          <div>
            <label className="block text-[11px] font-extrabold text-on-surface-dim uppercase tracking-wider mb-1">
              Compare To
            </label>
            <select
              value={compareMode}
              onChange={e => handleCompareModeChange(e.target.value)}
              className="w-full px-2.5 py-2 bg-surface-container-lowest border border-outline rounded-lg text-xs font-bold uppercase cursor-pointer"
            >
              <option value="prev">Previous Year</option>
              <option value="prevPeriod">Previous Period</option>
              <option value="lastWeek">Last Wk vs Prev Wk</option>
              <option value="currMonth">Curr Mo vs Last Mo</option>
              <option value="compareAirline">Compare Airlines</option>
              <option value="compareFlight">Compare Flights</option>
              <option value="custom">Custom Dates</option>
              <option value={String(currentYear - 1)}>{currentYear - 1}</option>
              <option value={String(currentYear - 2)}>{currentYear - 2}</option>
              <option value={String(currentYear - 3)}>{currentYear - 3}</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-extrabold text-on-surface-dim uppercase tracking-wider mb-1">
              Category
            </label>
            <select
              value={category}
              onChange={e => setCategory(e.target.value)}
              className="w-full px-2.5 py-2 bg-surface-container-lowest border border-outline rounded-lg text-xs font-bold uppercase cursor-pointer"
            >
              <option value="All">All Categories</option>
              {JET_CATEGORIES.map(c => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-extrabold text-on-surface-dim uppercase tracking-wider mb-1">
              Day of Week
            </label>
            <select
              value={dayOfWeek}
              onChange={e => setDayOfWeek(e.target.value)}
              className="w-full px-2.5 py-2 bg-surface-container-lowest border border-outline rounded-lg text-xs font-bold uppercase cursor-pointer"
            >
              <option value="All">All Weekdays</option>
              {WEEKDAYS_FULL.map(d => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-extrabold text-on-surface-dim uppercase tracking-wider mb-1">
              Airline Name
            </label>
            <input
              type="text"
              list="jet-sales-airlines-dl"
              placeholder="All Airlines"
              value={airline}
              onChange={e => setAirline(e.target.value)}
              className="w-full px-2.5 py-2 bg-surface-container-lowest border border-outline rounded-lg text-xs font-bold"
            />
            <datalist id="jet-sales-airlines-dl">
              {airlineOptions.map(a => (
                <option key={a} value={a} />
              ))}
            </datalist>
          </div>

          <div>
            <label className="block text-[11px] font-extrabold text-on-surface-dim uppercase tracking-wider mb-1">
              Flight Number
            </label>
            <input
              type="text"
              list="jet-sales-flights-dl"
              placeholder="All Flights"
              value={flightNo}
              onChange={e => setFlightNo(e.target.value)}
              className="w-full px-2.5 py-2 bg-surface-container-lowest border border-outline rounded-lg text-xs font-mono font-bold uppercase"
            />
            <datalist id="jet-sales-flights-dl">
              {flightOptions.map(f => (
                <option key={f} value={f} />
              ))}
            </datalist>
          </div>

          <div>
            <button
              onClick={handleRunQuery}
              className="w-full py-2 px-3 kinetic-gradient text-white rounded-lg text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 shadow-md active:scale-95 transition-transform h-[34px] cursor-pointer"
            >
              <Search className="w-3.5 h-3.5" /> Apply
            </button>
          </div>
        </div>

        {/* Conditional Secondary Comparison Inputs */}
        {(compareMode === 'custom' || compareMode === 'compareAirline' || compareMode === 'compareFlight') && (
          <div className="pt-2.5 border-t border-outline/40 flex flex-wrap items-end gap-3">
            {compareMode === 'custom' && (
              <>
                <div className="w-40">
                  <label className="block text-[9px] font-black text-primary uppercase tracking-wider mb-1">
                    Comp Start Date
                  </label>
                  <input
                    type="date"
                    value={compStartDate}
                    onChange={e => setCompStartDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-surface-container-lowest border border-primary/50 rounded-lg text-xs font-mono font-bold"
                  />
                </div>
                <div className="w-40">
                  <label className="block text-[9px] font-black text-primary uppercase tracking-wider mb-1">
                    Comp End Date
                  </label>
                  <input
                    type="date"
                    value={compEndDate}
                    onChange={e => setCompEndDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-surface-container-lowest border border-primary/50 rounded-lg text-xs font-mono font-bold"
                  />
                </div>
              </>
            )}
            {compareMode === 'compareAirline' && (
              <div className="w-64">
                <label className="block text-[9px] font-black text-amber-500 uppercase tracking-wider mb-1">
                  Compare Against Airline #2
                </label>
                <input
                  type="text"
                  list="jet-sales-airlines-dl"
                  placeholder="Select 2nd Airline…"
                  value={airline2}
                  onChange={e => setAirline2(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-surface-container-lowest border border-amber-500/50 rounded-lg text-xs font-bold"
                />
              </div>
            )}
            {compareMode === 'compareFlight' && (
              <div className="w-52">
                <label className="block text-[9px] font-black text-amber-500 uppercase tracking-wider mb-1">
                  Compare Against Flight #2
                </label>
                <input
                  type="text"
                  list="jet-sales-flights-dl"
                  placeholder="Select 2nd Flight…"
                  value={flightNo2}
                  onChange={e => setFlightNo2(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-surface-container-lowest border border-amber-500/50 rounded-lg text-xs font-mono font-bold uppercase"
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Single-Day Drilldown Active Banner */}
      {selectedDayIso && (
        <div className="px-4 py-2.5 rounded-xl bg-primary/10 border border-primary/30 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-bold text-on-surface">
            <Filter className="w-4 h-4 text-primary shrink-0" />
            <span>
              Single-Day Drilldown Active:{' '}
              <strong className="font-mono text-primary">{formatDateShort(selectedDayIso)}</strong> — All KPIs,
              Equipment Timeline, PSI/LPM hourly trace, and tables are focused on this day.
            </span>
          </div>
          <button
            onClick={() => setSelectedDayIso(null)}
            className="px-3 py-1 rounded-lg kinetic-gradient text-white text-[10px] font-black uppercase tracking-wider flex items-center gap-1 shrink-0 cursor-pointer"
          >
            <X className="w-3 h-3" /> Clear Day Focus
          </button>
        </div>
      )}

      {/* ── 7 Category Volume KPI Cards (Vibrant Color-Coded Cards) ── */}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-7 gap-3">
        {[
          { label: 'Total Volume', val: segmentKpis.total, style: 'from-sky-500/[0.14] border-sky-500/30 border-l-sky-500', labelCol: 'text-sky-400', iconBg: 'bg-sky-500/15 text-sky-400 border-sky-500/25', icon: Droplet, showPct: false },
          { label: 'International', val: segmentKpis.International, style: 'from-blue-500/[0.12] border-blue-500/25 border-l-blue-500', labelCol: 'text-blue-400', iconBg: 'bg-blue-500/15 text-blue-400 border-blue-500/25', icon: Globe, showPct: true },
          { label: 'Domestic', val: segmentKpis.Domestic, style: 'from-emerald-500/[0.12] border-emerald-500/25 border-l-emerald-500', labelCol: 'text-emerald-400', iconBg: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/25', icon: Home, showPct: true },
          { label: 'Ad-hoc Int', val: segmentKpis['Ad-hoc Int'], style: 'from-amber-500/[0.12] border-amber-500/25 border-l-amber-500', labelCol: 'text-amber-400', iconBg: 'bg-amber-500/15 text-amber-400 border-amber-500/25', icon: Zap, showPct: true },
          { label: 'Ad-hoc Dom', val: segmentKpis['Ad-hoc Dom'], style: 'from-rose-500/[0.12] border-rose-500/25 border-l-rose-500', labelCol: 'text-rose-400', iconBg: 'bg-rose-500/15 text-rose-400 border-rose-500/25', icon: Plane, showPct: true },
          { label: 'Seaplane', val: segmentKpis.Seaplane, style: 'from-purple-500/[0.12] border-purple-500/25 border-l-purple-500', labelCol: 'text-purple-400', iconBg: 'bg-purple-500/15 text-purple-400 border-purple-500/25', icon: Sailboat, showPct: true },
          { label: 'Local Sales', val: segmentKpis['Local Sales'], style: 'from-slate-500/[0.12] border-slate-500/25 border-l-slate-400', labelCol: 'text-slate-400', iconBg: 'bg-slate-500/15 text-slate-400 border-slate-500/25', icon: Store, showPct: true },
        ].map(k => {
          const share = segmentKpis.total > 0 ? ((k.val / segmentKpis.total) * 100).toFixed(1) : '0.0';
          const Icon = k.icon;
          return (
            <div key={k.label} className={`card-premium p-4 bg-gradient-to-br ${k.style} via-surface-dim/50 to-transparent border border-l-4 flex flex-col justify-between`}>
              <div className="flex items-center justify-between gap-1.5">
                <span className={`text-[11px] font-extrabold uppercase tracking-wider truncate ${k.labelCol}`}>
                  {k.label}
                </span>
                <div className={`p-1.5 rounded-lg border shrink-0 ${k.iconBg}`}>
                  <Icon className="w-3.5 h-3.5" />
                </div>
              </div>
              <div className="mt-2.5">
                <span className="text-lg sm:text-xl font-black font-mono text-on-surface tracking-tight block">
                  {Math.round(k.val).toLocaleString()} <span className={`text-xs font-bold ${k.labelCol}`}>L</span>
                </span>
                <span className="text-[11px] font-mono font-bold text-on-surface-dim mt-1 block">
                  {k.showPct ? `${share}% of total` : 'All Jet A-1 Ops'}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* ── Comparison Analysis (8 Cards + Flow Rate & Long Turnarounds) ── */}
      <div className="card-premium p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-outline pb-3.5 mb-5">
          <h3 className="text-xs sm:text-sm font-black text-on-surface uppercase tracking-wider">
            Comparison Analysis{' '}
            <span className="text-on-surface-dim font-bold font-mono normal-case text-xs ml-1">({compSubtitle})</span>
          </h3>
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
            <span className="px-2.5 py-1 rounded-lg bg-sky-500/10 border border-sky-500/25 font-bold text-on-surface">
              Avg Flow: <strong className="text-sky-400">{formatNum(currMetrics.avgFlowRate)} L/min</strong>
              {hasCompBaseline && prevMetrics.avgFlowRate > 0 && (
                <span className="text-on-surface-dim ml-1">(vs {formatNum(prevMetrics.avgFlowRate)})</span>
              )}
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/25 font-bold text-on-surface">
              Turnarounds &gt;45m: <strong className="text-amber-400">{currMetrics.longRefCount}</strong>
              {hasCompBaseline && <span className="text-on-surface-dim ml-1">(vs {prevMetrics.longRefCount})</span>}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {renderComparisonCard('Total Volume Growth', currMetrics.totalVolume, prevMetrics.totalVolume, v => formatLiters(v))}
          {renderComparisonCard('Unique Refuelings', currMetrics.uniqueRefs, prevMetrics.uniqueRefs, v => formatNum(v))}
          {renderComparisonCard('True Avg Uplift', currMetrics.avgVolume, prevMetrics.avgVolume, v => formatLiters(v))}
          {renderComparisonCard('Peak Single Day', currMetrics.peakDay, prevMetrics.peakDay, v => formatLiters(v))}
          {renderComparisonCard('Avg Occupied Time', currMetrics.avgOccupied, prevMetrics.avgOccupied, v => `${v.toFixed(1)} mins`, true)}
          {renderComparisonCard('Avg Refueling Time', currMetrics.avgRefueling, prevMetrics.avgRefueling, v => `${v.toFixed(1)} mins`, true)}
          {renderComparisonCard('Active Hrs (Occupied)', currMetrics.activeHrsOccupied, prevMetrics.activeHrsOccupied, v => `${v.toFixed(1)} hrs`)}
          {renderComparisonCard('Active Hrs (Fueling)', currMetrics.activeHrsFueling, prevMetrics.activeHrsFueling, v => `${v.toFixed(1)} hrs`)}
        </div>
      </div>

      {/* ── Daily Fueling Pattern & Sales Last 30 Days ── */}
      <div className={`grid grid-cols-1 ${selectedDayIso ? '' : 'lg:grid-cols-2'} gap-6`}>
        <div className="card-premium p-5 sm:p-6">
          <div className="flex items-start justify-between gap-2 mb-4">
            <div>
              <h3 className="text-xs sm:text-sm font-black text-on-surface uppercase tracking-wider">Daily Fueling Pattern</h3>
              <p className="text-xs text-on-surface-dim font-medium mt-0.5">
                Click any day to open 24h Equipment Timeline &amp; hourly drilldown
              </p>
            </div>
            {selectedDayIso && (
              <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-primary/15 text-primary">
                {formatDateShort(selectedDayIso)}
              </span>
            )}
          </div>
          <div className="h-[290px]">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={dailyPatternData}
                onClick={(state: any) => {
                  const clickedIso = state?.activePayload?.[0]?.payload?.iso;
                  if (clickedIso) {
                    setSelectedDayIso(prev => (prev === clickedIso ? null : clickedIso));
                  }
                }}
              >
                <defs>
                  <linearGradient id="jetOverviewVolGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0ea5e9" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#0ea5e9" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline-variant)" />
                <XAxis dataKey="dateLabel" tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={formatCompactLiters} tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <Tooltip
                  {...chartTooltipStyle}
                  formatter={(v: any, name: any) => [v != null ? formatLiters(Number(v)) : '—', name]}
                />
                <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 900 }} />
                <Area
                  isAnimationActive={false}
                  type="monotone"
                  dataKey="volume"
                  name={isEntityCompMode ? compLabel1 : 'Daily Volume'}
                  stroke="#0ea5e9"
                  strokeWidth={2.2}
                  fill="url(#jetOverviewVolGrad)"
                  activeDot={{ r: 5, cursor: 'pointer' }}
                />
                {!isEntityCompMode && (
                  <Line
                    isAnimationActive={false}
                    type="monotone"
                    dataKey="avg7Day"
                    name="7-Day Moving Avg"
                    stroke="#f59e0b"
                    strokeWidth={1.6}
                    strokeDasharray="5 4"
                    dot={false}
                  />
                )}
                <Line
                  isAnimationActive={false}
                  type="monotone"
                  dataKey="compVolume"
                  name={isEntityCompMode ? compLabel2 : 'Comparison Period'}
                  stroke={isEntityCompMode ? '#f59e0b' : '#94a3b8'}
                  strokeWidth={isEntityCompMode ? 2.2 : 1.6}
                  strokeDasharray={isEntityCompMode ? undefined : '3 3'}
                  dot={false}
                  connectNulls
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        {!selectedDayIso && (
          <div className="card-premium p-5 sm:p-6">
            <div className="mb-4">
              <h3 className="text-xs sm:text-sm font-black text-on-surface uppercase tracking-wider">Sales — Last 30 Days</h3>
              <p className="text-xs text-on-surface-dim font-medium mt-0.5">
                Rolling 30-day Jet A-1 uplift trajectory &amp; 7-day trend
              </p>
            </div>
            <div className="h-[290px]">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={sales30DaysData}>
                  <defs>
                    <linearGradient id="jet30dGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#8b5cf6" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#8b5cf6" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline-variant)" />
                  <XAxis dataKey="dateLabel" tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                  <YAxis tickFormatter={formatCompactLiters} tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                  <Tooltip {...chartTooltipStyle} formatter={(v: any, name: any) => [formatLiters(Number(v)), name]} />
                  <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 900 }} />
                  <Area
                    isAnimationActive={false}
                    type="monotone"
                    dataKey="volume"
                    name="Daily Volume"
                    stroke="#8b5cf6"
                    strokeWidth={2}
                    fill="url(#jet30dGrad)"
                  />
                  <Line
                    isAnimationActive={false}
                    type="monotone"
                    dataKey="avg7Day"
                    name="7-Day Moving Avg"
                    stroke="#f59e0b"
                    strokeWidth={1.6}
                    strokeDasharray="5 4"
                    dot={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
      </div>

      {/* ── NEW: Equipment Timeline (24-Hour Gantt — visible on Single Day or Clicked Date) ── */}
      {isSingleDayView && (
        <div className="card-premium p-5 sm:p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 pb-3 border-b border-outline/40">
            <div>
              <h3 className="text-xs font-black text-on-surface uppercase tracking-wider flex items-center gap-2">
                <Clock className="w-4 h-4 text-primary" />
                Equipment Timeline (24-Hour Operational Gantt)
              </h3>
              <p className="text-[10px] text-on-surface-dim font-bold uppercase mt-0.5">
                {activeTimelineDate ? formatDateShort(activeTimelineDate) : ''} &middot; Maldives Local Time (MVT UTC+5)
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[10px] font-mono font-bold">
              <span className="px-2.5 py-1 rounded-lg bg-surface-dim border border-outline/40">
                Active Units: <strong className="text-primary">{equipmentTimeline.lanes.length}</strong>
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-surface-dim border border-outline/40">
                Peak Concurrency: <strong className="text-amber-400">{equipmentTimeline.peakConcurrent} units</strong>
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-surface-dim border border-outline/40">
                Ops Plotted: <strong className="text-emerald-400">{equipmentTimeline.totalOps}</strong>
              </span>
            </div>
          </div>

          {/* Category Legend */}
          <div className="flex flex-wrap items-center gap-3 mb-4 text-[10px] font-black uppercase text-on-surface-dim">
            {JET_CATEGORIES.map(c => (
              <span key={c} className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: CATEGORY_COLORS[c] }} />
                {c}
              </span>
            ))}
          </div>

          {equipmentTimeline.lanes.length === 0 ? (
            <div className="py-10 text-center text-xs text-on-surface-dim font-bold">
              No timestamped equipment fueling bars available for this date.
            </div>
          ) : (
            <div className="space-y-2 overflow-x-auto pb-2">
              <div className="min-w-[680px]">
                {/* Time Axis Header */}
                <div className="flex items-center mb-2">
                  <div className="w-24 shrink-0 text-[9px] font-black uppercase text-on-surface-dim">Equipment</div>
                  <div className="flex-1 relative h-5 border-b border-outline/50">
                    {Array.from(
                      { length: Math.max(2, Math.floor((equipmentTimeline.maxMins - equipmentTimeline.minMins) / 120) + 1) },
                      (_, i) => {
                        const mins = equipmentTimeline.minMins + i * 120;
                        if (mins > equipmentTimeline.maxMins) return null;
                        const pct =
                          ((mins - equipmentTimeline.minMins) / (equipmentTimeline.maxMins - equipmentTimeline.minMins)) *
                          100;
                        return (
                          <span
                            key={mins}
                            className="absolute top-0 -translate-x-1/2 text-[9px] font-mono font-bold text-on-surface-dim"
                            style={{ left: `${pct}%` }}
                          >
                            {formatMinsToHHMM(mins)}
                          </span>
                        );
                      }
                    )}
                  </div>
                  <div className="w-24 shrink-0 text-right text-[9px] font-black uppercase text-on-surface-dim">Total Vol</div>
                </div>

                {/* Swimlanes */}
                <div className="space-y-1.5">
                  {equipmentTimeline.lanes.map(lane => {
                    const span = equipmentTimeline.maxMins - equipmentTimeline.minMins;
                    return (
                      <div key={lane.eqId} className="flex items-center group">
                        <div className="w-24 shrink-0 text-[11px] font-mono font-black text-on-surface pr-2 truncate">
                          {lane.eqId}
                        </div>
                        <div className="flex-1 relative h-7 rounded-lg bg-surface-dim/60 border border-outline/30 overflow-hidden">
                          {lane.items.map((item, idx) => {
                            const leftPct = ((item.startMins - equipmentTimeline.minMins) / span) * 100;
                            const widthPct = Math.max(1.2, ((item.endMins - item.startMins) / span) * 100);
                            const color = CATEGORY_COLORS[item.rec.category] || '#94a3b8';
                            return (
                              <div
                                key={`${lane.eqId}-${idx}`}
                                onMouseEnter={() =>
                                  setHoveredGantt({
                                    rec: item.rec,
                                    startStr: formatMinsToHHMM(item.startMins),
                                    endStr: formatMinsToHHMM(item.endMins),
                                    dur: item.dur,
                                  })
                                }
                                onMouseLeave={() => setHoveredGantt(null)}
                                className="absolute top-1 bottom-1 rounded cursor-pointer transition-opacity hover:opacity-100 opacity-85 border border-white/20 flex items-center px-1 overflow-hidden"
                                style={{
                                  left: `${leftPct}%`,
                                  width: `${widthPct}%`,
                                  backgroundColor: color,
                                }}
                              >
                                <span className="text-[8px] font-mono font-black text-white truncate drop-shadow">
                                  {item.rec.flightNumber}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                        <div className="w-24 shrink-0 text-right text-[10px] font-mono font-bold text-on-surface-dim pl-2">
                          {formatCompactLiters(lane.totalVol)} L
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Active Gantt Inspection Bar */}
              <div className="mt-3 px-3 py-2 rounded-lg bg-surface-dim/50 border border-outline/30 text-[11px] font-mono flex flex-wrap items-center justify-between gap-2 min-h-[34px]">
                {hoveredGantt ? (
                  <>
                    <span className="font-black text-on-surface">
                      {hoveredGantt.rec.equipmentId} &middot; {hoveredGantt.rec.flightNumber} ({hoveredGantt.rec.airline})
                    </span>
                    <span className="text-on-surface-dim">
                      {hoveredGantt.startStr} – {hoveredGantt.endStr} ({hoveredGantt.dur}m) &middot; Stand{' '}
                      {hoveredGantt.rec.stand} &middot;{' '}
                      <strong className="text-primary">{formatLiters(hoveredGantt.rec.volume)}</strong>
                    </span>
                  </>
                ) : (
                  <span className="text-on-surface-dim opacity-70">
                    Hover any bar on the timeline to inspect flight number, stand, duration, and uplift volume.
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Turnaround Efficiency Scatter ── */}
      <div className="card-premium p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
          <div>
            <h3 className="text-xs sm:text-sm font-black text-on-surface uppercase tracking-wider">Turnaround Efficiency</h3>
            <p className="text-xs text-on-surface-dim font-medium mt-0.5">
              Volume (L) vs Occupied Duration (mins)
            </p>
          </div>
          <div className="relative flex bg-surface-dim p-1 rounded-xl border border-outline shrink-0 overflow-hidden w-[230px] shadow-inner">
            <div
              className="absolute top-1 bottom-1 left-1 rounded-lg kinetic-gradient shadow-md transition-transform duration-300 ease-out"
              style={{
                width: 'calc(50% - 4px)',
                transform: `translateX(${turnaroundView === 'aggregate' ? '100%' : '0%'})`,
              }}
            />
            <button
              onClick={() => setTurnaroundView('individual')}
              className={`relative z-10 flex-1 py-1 text-[9px] font-black tracking-wider uppercase cursor-pointer ${
                turnaroundView === 'individual' ? 'text-white' : 'text-on-surface-dim hover:text-on-surface'
              }`}
            >
              Individual
            </button>
            <button
              onClick={() => setTurnaroundView('aggregate')}
              className={`relative z-10 flex-1 py-1 text-[9px] font-black tracking-wider uppercase cursor-pointer ${
                turnaroundView === 'aggregate' ? 'text-white' : 'text-on-surface-dim hover:text-on-surface'
              }`}
            >
              Aggregate Avg
            </button>
          </div>
        </div>
        <div className="h-[280px]">
          <ResponsiveContainer width="100%" height="100%">
            <ScatterChart margin={{ top: 10, right: 16, bottom: 10, left: 6 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--color-outline-variant)" />
              <XAxis
                type="number"
                dataKey="x"
                name="Duration"
                unit="m"
                tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                type="number"
                dataKey="y"
                name="Volume"
                tickFormatter={formatCompactLiters}
                tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }}
                axisLine={false}
                tickLine={false}
              />
              <ZAxis type="number" range={[36, 36]} />
              <Tooltip content={<CustomScatterTooltip />} cursor={{ strokeDasharray: '3 3' }} />
              {isEntityCompMode && <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 900 }} />}
              <Scatter
                isAnimationActive={false}
                name={isEntityCompMode ? compLabel1 : turnaroundView === 'individual' ? 'Individual Flights' : 'Flight/Carrier Avg'}
                data={scatterSeriesA}
                fill={isEntityCompMode ? '#0ea5e9' : turnaroundView === 'individual' ? '#f59e0b' : '#0ea5e9'}
              />
              {scatterSeriesB.length > 0 && (
                <Scatter isAnimationActive={false} name={compLabel2} data={scatterSeriesB} fill="#f59e0b" />
              )}
            </ScatterChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* ── Hourly Fueling Pattern & Equipment Usage ── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="card-premium p-5 sm:p-6">
          <div className="mb-4">
            <h3 className="text-xs sm:text-sm font-black text-on-surface uppercase tracking-wider">Hourly Fueling Pattern</h3>
            <p className="text-xs text-on-surface-dim font-medium mt-0.5">
              24-Hour MVT operational distribution (Volume &amp; Refuelings)
            </p>
          </div>
          <div className="h-[280px]">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={hourlyPatternData}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline-variant)" />
                <XAxis dataKey="hour" tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <YAxis yAxisId="left" tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <YAxis yAxisId="right" orientation="right" tickFormatter={formatCompactLiters} tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <Tooltip {...chartTooltipStyle} formatter={(v: any, n: any) => [String(n).includes('Vol') ? formatLiters(Number(v)) : formatNum(Number(v)), n]} />
                <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 900 }} />
                <Bar isAnimationActive={false} yAxisId="left" dataKey="count" name="Refuelings" fill="#ef4444" fillOpacity={0.65} radius={[4, 4, 0, 0]} />
                <Line isAnimationActive={false} yAxisId="right" type="monotone" dataKey="volume" name="Volume (L)" stroke="#0ea5e9" strokeWidth={2.2} dot={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card-premium p-5 sm:p-6">
          <div className="mb-4">
            <h3 className="text-xs sm:text-sm font-black text-on-surface uppercase tracking-wider">Equipment Usage</h3>
            <p className="text-xs text-on-surface-dim font-medium mt-0.5">
              Refuellers &amp; hydrant dispensers ranked by uplift volume
            </p>
          </div>
          <div className="h-[280px]">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={eqUsageData}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline-variant)" />
                <XAxis dataKey="name" tick={{ fontSize: 10, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <YAxis yAxisId="left" tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <YAxis yAxisId="right" orientation="right" tickFormatter={formatCompactLiters} tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <Tooltip {...chartTooltipStyle} formatter={(v: any, n: any) => [String(n).includes('Vol') ? formatLiters(Number(v)) : formatNum(Number(v)), n]} />
                <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 900 }} />
                <Bar isAnimationActive={false} yAxisId="left" dataKey="count" name="Refuelings" fill="#f59e0b" fillOpacity={0.75} radius={[4, 4, 0, 0]} />
                <Line isAnimationActive={false} yAxisId="right" type="monotone" dataKey="volume" name="Total Volume (L)" stroke="#0ea5e9" strokeWidth={2.2} dot={{ r: 3 }} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* ── Weekly Fueling Pattern & Stand/Pit Utilization ── */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="card-premium p-5 sm:p-6 xl:col-span-4">
          <div className="mb-4">
            <h3 className="text-xs sm:text-sm font-black text-on-surface uppercase tracking-wider">Weekly Fueling Pattern</h3>
            <p className="text-xs text-on-surface-dim font-medium mt-0.5">Volume by week start</p>
          </div>
          <div className="h-[280px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={weeklyPatternData}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline-variant)" />
                <XAxis dataKey="week" tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={formatCompactLiters} tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <Tooltip {...chartTooltipStyle} formatter={(v: any) => [formatLiters(Number(v)), 'Weekly Volume']} />
                <Bar isAnimationActive={false} dataKey="volume" name="Weekly Volume" fill="#10b981" fillOpacity={0.8} radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card-premium p-5 sm:p-6 xl:col-span-8">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
            <div>
              <h3 className="text-xs sm:text-sm font-black text-on-surface uppercase tracking-wider">Stand &amp; Pit Utilization</h3>
              <p className="text-xs text-on-surface-dim font-medium mt-0.5">
                {standChartMode === 'category'
                  ? 'Volume stacked by operational category per stand'
                  : 'Hydrant pit refueling count per stand with unused pit visibility'}
              </p>
            </div>
            <div className="relative flex bg-surface-dim p-1 rounded-xl border border-outline w-[210px] shrink-0">
              <div
                className="absolute top-1 bottom-1 left-1 rounded-lg kinetic-gradient shadow transition-transform duration-300"
                style={{
                  width: 'calc(50% - 4px)',
                  transform: `translateX(${standChartMode === 'pit' ? '100%' : '0%'})`,
                }}
              />
              <button
                onClick={() => setStandChartMode('category')}
                className={`relative z-10 flex-1 py-1 text-[9px] font-black uppercase tracking-wider cursor-pointer ${
                  standChartMode === 'category' ? 'text-white' : 'text-on-surface-dim'
                }`}
              >
                By Category
              </button>
              <button
                onClick={() => setStandChartMode('pit')}
                className={`relative z-10 flex-1 py-1 text-[9px] font-black uppercase tracking-wider cursor-pointer ${
                  standChartMode === 'pit' ? 'text-white' : 'text-on-surface-dim'
                }`}
              >
                By Pit
              </button>
            </div>
          </div>

          <div className="h-[280px]">
            <ResponsiveContainer width="100%" height="100%">
              {standChartMode === 'category' ? (
                <BarChart data={standByCategoryData}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline-variant)" />
                  <XAxis dataKey="stand" tick={{ fontSize: 10, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                  <YAxis tickFormatter={formatCompactLiters} tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                  <Tooltip {...chartTooltipStyle} formatter={(v: any, n: any) => [formatLiters(Number(v)), n]} />
                  <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 900 }} />
                  {JET_CATEGORIES.map(c => (
                    <Bar key={c} isAnimationActive={false} dataKey={c} stackId="s" fill={CATEGORY_COLORS[c]} />
                  ))}
                </BarChart>
              ) : (
                <BarChart data={standByPitData}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline-variant)" />
                  <XAxis dataKey="stand" tick={{ fontSize: 10, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload || !payload.length) return null;
                      const d = payload[0].payload;
                      return (
                        <div className="bg-surface-container-lowest/95 border border-outline rounded-xl p-3 text-xs shadow-lg max-w-xs">
                          <div className="font-black uppercase text-on-surface mb-1">
                            Stand {d.stand} &middot; {d.totalRefs} refs ({formatLiters(d.totalVol)})
                          </div>
                          {d.pitDetails?.map((p: any) => (
                            <div key={p.pit} className="font-mono text-[10px] text-on-surface-dim flex justify-between gap-3">
                              <span>Pit {p.pit}</span>
                              <span>
                                {p.count} refs ({formatLiters(p.vol)})
                              </span>
                            </div>
                          ))}
                          {d.unusedPits?.length > 0 && (
                            <div className="mt-1.5 pt-1.5 border-t border-outline/40 text-[10px] text-rose-400 font-bold">
                              Unused Pits: {d.unusedPits.join(', ')}
                            </div>
                          )}
                        </div>
                      );
                    }}
                  />
                  {Array.from({ length: Math.max(1, maxPitRanks) }, (_, idx) => (
                    <Bar
                      key={idx}
                      isAnimationActive={false}
                      dataKey={`pit_${idx}`}
                      name={`Used Pit #${idx + 1}`}
                      stackId="p"
                      fill={pitRankColors[idx % pitRankColors.length]}
                    />
                  ))}
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* ── NEW: Pressure & Flow Rate Analysis (PSI vs LPM) ── */}
      <div className="card-premium p-5 sm:p-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-4 pb-3 border-b border-outline/40">
          <div>
            <h3 className="text-xs sm:text-sm font-black text-on-surface uppercase tracking-wider flex items-center gap-2">
              <Gauge className="w-4 h-4 text-amber-400 shrink-0" />
              Pressure &amp; Flow Rate Analysis (PSI vs LPM)
            </h3>
            <p className="text-xs text-on-surface-dim font-medium mt-0.5">
              Delivery pressure telemetry vs pumping rate per refueller / hydrant dispenser
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {pressureAnalysis.count > 0 && (
              <div className="flex items-center gap-2 text-[10px] font-mono font-bold">
                <span className="px-2 py-1 rounded-lg bg-amber-500/10 border border-amber-500/25 text-amber-400">
                  Avg PSI: {pressureAnalysis.avgPsi}
                </span>
                <span className="px-2 py-1 rounded-lg bg-sky-500/10 border border-sky-500/25 text-sky-400">
                  Avg LPM: {formatNum(pressureAnalysis.avgLpm)}
                </span>
                <span className="px-2 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-400">
                  Peak: {formatNum(pressureAnalysis.peakLpm)} L/m
                </span>
              </div>
            )}
            <select
              value={selectedPressureEq}
              onChange={e => setSelectedPressureEq(e.target.value)}
              className="px-3 py-1.5 bg-surface-container-lowest border border-outline rounded-lg text-xs font-mono font-bold cursor-pointer min-w-[155px]"
            >
              {pressureEquipments.length === 0 ? (
                <option value="">No PSI/LPM telemetry</option>
              ) : (
                pressureEquipments.map(eq => (
                  <option key={eq} value={eq}>
                    {eq}
                  </option>
                ))
              )}
            </select>
          </div>
        </div>

        {pressureAnalysis.points.length === 0 ? (
          <div className="h-[180px] flex flex-col items-center justify-center text-xs text-on-surface-dim font-bold gap-1">
            <Activity className="w-5 h-5 opacity-40" />
            <span>No PSI / LPM readings recorded for the selected period &amp; equipment.</span>
          </div>
        ) : (
          <div className="h-[260px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={pressureAnalysis.points}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline-variant)" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <YAxis yAxisId="psi" tick={{ fontSize: 11, fill: '#f59e0b' }} axisLine={false} tickLine={false} />
                <YAxis yAxisId="lpm" orientation="right" tick={{ fontSize: 11, fill: '#0ea5e9' }} axisLine={false} tickLine={false} />
                <Tooltip
                  {...chartTooltipStyle}
                  formatter={(v: any, name: any) => [
                    name === 'PSI' ? `${v} PSI` : `${formatNum(Number(v))} LPM`,
                    name,
                  ]}
                />
                <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 900 }} />
                <Line isAnimationActive={false} yAxisId="psi" type="monotone" dataKey="psi" name="PSI" stroke="#f59e0b" strokeWidth={2} dot={{ r: 2.5 }} />
                <Line isAnimationActive={false} yAxisId="lpm" type="monotone" dataKey="lpm" name="LPM" stroke="#0ea5e9" strokeWidth={2} dot={{ r: 2.5 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* ── Top 15 Customers / Top 15 Flights / Category Mix Donut ── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="card-premium p-5 sm:p-6">
          <h3 className="text-xs font-black text-on-surface uppercase tracking-wider mb-4">Top 15 Customers</h3>
          <div className="h-[340px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={topCustomers} layout="vertical" margin={{ left: 6, right: 12 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="var(--color-outline-variant)" />
                <XAxis type="number" tickFormatter={formatCompactLiters} tick={{ fontSize: 10, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <YAxis
                  dataKey="airline"
                  type="category"
                  width={105}
                  tick={{ fontSize: 10, fontWeight: 700, fill: 'var(--color-on-surface-dim)' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: string) => (v.length > 16 ? `${v.slice(0, 15)}…` : v)}
                />
                <Tooltip {...chartTooltipStyle} formatter={(v: any) => [formatLiters(Number(v)), 'Volume']} />
                <Bar isAnimationActive={false} dataKey="volume" name="Volume (L)" fill="#0ea5e9" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card-premium p-5 sm:p-6">
          <h3 className="text-xs font-black text-on-surface uppercase tracking-wider mb-4">Top 15 Flight Numbers</h3>
          <div className="h-[340px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={topFlights} layout="vertical" margin={{ left: 6, right: 12 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="var(--color-outline-variant)" />
                <XAxis type="number" tickFormatter={formatCompactLiters} tick={{ fontSize: 10, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <YAxis dataKey="flight" type="category" width={68} tick={{ fontSize: 11, fontWeight: 700, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <Tooltip {...chartTooltipStyle} formatter={(v: any) => [formatLiters(Number(v)), 'Volume']} />
                <Bar isAnimationActive={false} dataKey="volume" name="Volume (L)" fill="#8b5cf6" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card-premium p-5 sm:p-6 flex flex-col justify-between">
          <h3 className="text-xs font-black text-on-surface uppercase tracking-wider mb-2">Fueling by Category</h3>
          <div className="h-[220px]">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={pieData} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={52} outerRadius={80} paddingAngle={3}>
                  {pieData.map((entry, idx) => (
                    <Cell key={`cell-${idx}`} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip {...chartTooltipStyle} formatter={(v: any, n: any) => [formatLiters(Number(v)), n]} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="grid grid-cols-2 gap-2.5 border-t border-outline/40 pt-3 mt-2">
            {pieData.map(item => {
              const pct = segmentKpis.total > 0 ? ((item.value / segmentKpis.total) * 100).toFixed(1) : '0.0';
              return (
                <div key={item.name} className="flex items-center justify-between gap-1.5 text-[11px] font-extrabold uppercase text-on-surface-dim">
                  <span className="flex items-center gap-1.5 truncate">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: item.color }} />
                    <span className="truncate">{item.name}</span>
                  </span>
                  <span className="font-mono text-on-surface">{pct}%</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* ── Sortable Breakdown Tables Grid ── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Table 1: International Airlines */}
        <div className="lg:col-span-5 card-premium overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 border-b border-outline bg-surface-dim/40 flex items-center justify-between">
            <h3 className="text-xs font-black text-on-surface uppercase tracking-wider">
              International Airline Breakdown ({intAirlinesTable.length})
            </h3>
          </div>
          <div className="overflow-auto max-h-[420px]">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-surface-dim z-10">
                <tr className="border-b border-outline text-[11px] font-black text-on-surface-dim uppercase">
                  <th onClick={() => toggleSort(airlineSort, setAirlineSort, 'airline')} className="px-4 py-2.5 cursor-pointer select-none">
                    Airline <SortIcon active={airlineSort.col === 'airline'} dir={airlineSort.dir} />
                  </th>
                  <th onClick={() => toggleSort(airlineSort, setAirlineSort, 'volume')} className="px-3 py-2.5 text-right cursor-pointer select-none">
                    Vol (L) <SortIcon active={airlineSort.col === 'volume'} dir={airlineSort.dir} />
                  </th>
                  <th onClick={() => toggleSort(airlineSort, setAirlineSort, 'reps')} className="px-3 py-2.5 text-center cursor-pointer select-none">
                    Refs <SortIcon active={airlineSort.col === 'reps'} dir={airlineSort.dir} />
                  </th>
                  <th onClick={() => toggleSort(airlineSort, setAirlineSort, 'avg')} className="px-4 py-2.5 text-right cursor-pointer select-none">
                    Avg <SortIcon active={airlineSort.col === 'avg'} dir={airlineSort.dir} />
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline/40">
                {intAirlinesTable.map(row => (
                  <tr key={row.airline} className="hover:bg-primary/[0.03] transition-colors">
                    <td className="px-4 py-2 font-black uppercase truncate max-w-[200px]" title={row.airline}>
                      {row.airline}
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-bold">{row.volume.toLocaleString()}</td>
                    <td className="px-3 py-2 text-center font-mono font-bold">{row.reps}</td>
                    <td className="px-4 py-2 text-right font-mono text-on-surface-dim">{row.avg.toLocaleString()}</td>
                  </tr>
                ))}
                {intAirlinesTable.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-on-surface-dim">
                      No international airline records for this filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Table 2: Flight Numbers */}
        <div className="lg:col-span-3 card-premium overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 border-b border-outline bg-surface-dim/40">
            <h3 className="text-xs font-black text-on-surface uppercase tracking-wider">
              Flight Number Breakdown ({flightTable.length})
            </h3>
          </div>
          <div className="overflow-auto max-h-[420px]">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-surface-dim z-10">
                <tr className="border-b border-outline text-[11px] font-black text-on-surface-dim uppercase">
                  <th onClick={() => toggleSort(flightSort, setFlightSort, 'flight')} className="px-3 py-2.5 cursor-pointer select-none">
                    Flight <SortIcon active={flightSort.col === 'flight'} dir={flightSort.dir} />
                  </th>
                  <th onClick={() => toggleSort(flightSort, setFlightSort, 'volume')} className="px-2.5 py-2.5 text-right cursor-pointer select-none">
                    Vol (L) <SortIcon active={flightSort.col === 'volume'} dir={flightSort.dir} />
                  </th>
                  <th onClick={() => toggleSort(flightSort, setFlightSort, 'reps')} className="px-2 py-2.5 text-center cursor-pointer select-none">
                    Refs <SortIcon active={flightSort.col === 'reps'} dir={flightSort.dir} />
                  </th>
                  <th onClick={() => toggleSort(flightSort, setFlightSort, 'avg')} className="px-3 py-2.5 text-right cursor-pointer select-none">
                    Avg <SortIcon active={flightSort.col === 'avg'} dir={flightSort.dir} />
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline/40">
                {flightTable.map(row => (
                  <tr key={row.flight} className="hover:bg-primary/[0.03] transition-colors">
                    <td className="px-3 py-2 font-black uppercase font-mono">{row.flight}</td>
                    <td className="px-2.5 py-2 text-right font-mono font-bold">{row.volume.toLocaleString()}</td>
                    <td className="px-2 py-2 text-center font-mono font-bold">{row.reps}</td>
                    <td className="px-3 py-2 text-right font-mono text-on-surface-dim">{row.avg.toLocaleString()}</td>
                  </tr>
                ))}
                {flightTable.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-on-surface-dim">
                      No flight records.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Table 3: Pit & Stand Usage + Monthly PDF Export */}
        <div className="lg:col-span-4 card-premium overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-outline bg-surface-dim/40 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-black text-on-surface uppercase tracking-wider">Pit &amp; Stand Usage</h3>
            <div className="flex items-center gap-2">
              <div className="flex bg-surface-dim p-0.5 rounded-lg relative w-32 h-[26px] items-center border border-outline/40 shrink-0">
                <div
                  className="absolute h-[20px] kinetic-gradient rounded transition-transform duration-300 ease-out shadow"
                  style={{
                    width: 'calc(50% - 2px)',
                    transform: `translateX(${showUnusedPits ? '100%' : '0%'})`,
                  }}
                />
                <button
                  onClick={() => setShowUnusedPits(false)}
                  className={`flex-1 text-[10px] font-black uppercase relative z-10 cursor-pointer ${
                    !showUnusedPits ? 'text-white' : 'text-on-surface-dim'
                  }`}
                >
                  Active
                </button>
                <button
                  onClick={() => setShowUnusedPits(true)}
                  className={`flex-1 text-[10px] font-black uppercase relative z-10 cursor-pointer ${
                    showUnusedPits ? 'text-white' : 'text-on-surface-dim'
                  }`}
                >
                  Unused
                </button>
              </div>
              <button
                onClick={() => setShowPitPdfModal(true)}
                className="px-2.5 py-1 rounded-lg bg-surface-container-lowest hover-kinetic-gradient border border-outline/60 text-[10px] font-black uppercase tracking-wider flex items-center gap-1 transition-colors cursor-pointer"
                title="Export Monthly Hydrant Pit Usage PDF"
              >
                <FileText className="w-3 h-3" /> PDF
              </button>
            </div>
          </div>

          <div className="overflow-auto max-h-[420px]">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-surface-dim z-10">
                <tr className="border-b border-outline text-[11px] font-black text-on-surface-dim uppercase">
                  <th onClick={() => toggleSort(pitSort, setPitSort, 'pit')} className="px-4 py-2.5 cursor-pointer select-none">
                    Pit ID <SortIcon active={pitSort.col === 'pit'} dir={pitSort.dir} />
                  </th>
                  <th onClick={() => toggleSort(pitSort, setPitSort, 'stand')} className="px-3 py-2.5 cursor-pointer select-none">
                    Stand <SortIcon active={pitSort.col === 'stand'} dir={pitSort.dir} />
                  </th>
                  {!showUnusedPits && (
                    <th onClick={() => toggleSort(pitSort, setPitSort, 'volume')} className="px-3 py-2.5 text-right cursor-pointer select-none">
                      Vol (L) <SortIcon active={pitSort.col === 'volume'} dir={pitSort.dir} />
                    </th>
                  )}
                  {!showUnusedPits && (
                    <th onClick={() => toggleSort(pitSort, setPitSort, 'reps')} className="px-3 py-2.5 text-center cursor-pointer select-none">
                      Refs <SortIcon active={pitSort.col === 'reps'} dir={pitSort.dir} />
                    </th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-outline/40">
                {(showUnusedPits ? unusedPitsTable : activePitsTable).map(row => (
                  <tr key={`${row.pit}-${row.stand}`} className="hover:bg-primary/[0.03] transition-colors">
                    <td className="px-4 py-2 font-black uppercase font-mono">{row.pit}</td>
                    <td className="px-3 py-2 font-bold text-on-surface-dim">{row.stand}</td>
                    {!showUnusedPits && <td className="px-3 py-2 text-right font-mono font-bold">{row.volume.toLocaleString()}</td>}
                    {!showUnusedPits && <td className="px-3 py-2 text-center font-mono font-bold">{row.reps}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* ── Monthly Pit Usage PDF Export Modal ── */}
      {showPitPdfModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="card-premium w-full max-w-md p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-outline pb-3">
              <h3 className="text-sm font-black uppercase tracking-wider flex items-center gap-2">
                <FileText className="w-4 h-4 text-primary" /> Monthly Pit Usage PDF Export
              </h3>
              <button
                onClick={() => setShowPitPdfModal(false)}
                className="p-1 rounded-lg hover:bg-surface-dim text-on-surface-dim cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-[10px] font-black uppercase tracking-wider text-on-surface-dim mb-1.5">
                  Select Month(s)
                </label>
                <select
                  value={pitPdfMonth}
                  onChange={e => setPitPdfMonth(e.target.value)}
                  className="w-full px-3 py-2 bg-surface-container-lowest border border-outline rounded-lg text-xs font-bold"
                >
                  <option value="ALL">All Months in Range ({availablePitPdfMonths.length})</option>
                  {availablePitPdfMonths.map(ym => (
                    <option key={ym} value={ym}>
                      {formatMonthLabel(ym)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-black uppercase tracking-wider text-on-surface-dim mb-2">
                  Report Scope
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'both', label: 'Used & Unused' },
                    { id: 'used', label: 'Used Only' },
                    { id: 'unused', label: 'Unused Only' },
                  ].map(opt => (
                    <button
                      key={opt.id}
                      onClick={() => setPitPdfType(opt.id as any)}
                      className={`py-2 px-2 rounded-lg text-[10px] font-black uppercase tracking-wider border transition-all cursor-pointer ${
                        pitPdfType === opt.id
                          ? 'kinetic-gradient text-white border-transparent shadow'
                          : 'bg-surface-dim text-on-surface-dim border-outline/50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-outline/40">
              <button
                onClick={() => setShowPitPdfModal(false)}
                className="px-4 py-2 rounded-lg bg-surface-dim text-xs font-black uppercase tracking-wider text-on-surface-dim cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleExportMonthlyPitPdf}
                className="px-4 py-2 rounded-lg kinetic-gradient text-white text-xs font-black uppercase tracking-wider flex items-center gap-1.5 shadow cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> Generate PDF
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
