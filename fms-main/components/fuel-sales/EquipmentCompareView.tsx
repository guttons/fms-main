import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  Check,
  ChevronDown,
  Clock,
  Download,
  Droplet,
  Gauge,
  Lightbulb,
  Plane,
  RefreshCw,
  SlidersHorizontal,
  Timer,
  Truck,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { FlightLog } from '../../types';
import { serverTimeService } from '../../services/serverTimeService';
import { jetSalesAnalyticsService } from '../../services/jetSalesAnalyticsService';
import { getEquipmentHexColor } from '../../utils/equipmentColors';
import {
  EquipmentComparePayload,
  JET_CATEGORIES,
  WEEKDAYS_FULL,
  WEEKDAYS_SHORT,
  addDaysIso,
  chartTooltipStyle,
  daysBetweenIso,
  downloadCsv,
  formatCompactLiters,
  formatDateShort,
  formatIsoUtc,
  formatLiters,
  formatNum,
  getBaseCustomerName,
  parseIsoUtc,
  shiftYearIso,
} from './types';

interface EquipmentCompareViewProps {
  flightLogs: FlightLog[];
}

type EqPreset = 'lastYear' | 'prevPeriod' | 'month' | 'week' | 'custom';
type EqMetricKey = 'vol' | 'refs' | 'occHrs' | 'refHrs' | 'avgVol' | 'flow' | 'avgOcc' | 'activeDays';

interface EqAggBucket {
  vol: number;
  refs: number;
  occ: number;
  refm: number;
  flowVol: number;
  daily: Record<string, number>;
  cats: Record<string, { vol: number; refs: number }>;
}

const emptyBucket = (): EqAggBucket => ({
  vol: 0,
  refs: 0,
  occ: 0,
  refm: 0,
  flowVol: 0,
  daily: {},
  cats: {},
});

const deriveMetrics = (s?: EqAggBucket) => {
  const b = s || emptyBucket();
  const activeDays = Object.keys(b.daily).length;
  const peakDay = Object.values(b.daily).length > 0 ? Math.max(...Object.values(b.daily)) : 0;
  return {
    vol: b.vol,
    refs: b.refs,
    activeDays,
    avgVol: b.refs > 0 ? b.vol / b.refs : 0,
    flow: b.refm > 0 ? b.flowVol / b.refm : 0,
    avgOcc: b.refs > 0 ? b.occ / b.refs : 0,
    occHrs: b.occ / 60,
    refHrs: b.refm / 60,
    refsPerDay: activeDays > 0 ? b.refs / activeDays : 0,
    peakDay,
  };
};

const eqPct = (a: number, b: number): number | null => {
  if (b > 0) return ((a - b) / b) * 100;
  return a > 0 ? null : 0;
};

const METRIC_LABELS: Record<EqMetricKey, string> = {
  vol: 'Volume (L)',
  refs: 'Refuelings',
  occHrs: 'Occupied Hours',
  refHrs: 'Fueling Hours',
  avgVol: 'Avg Uplift (L)',
  flow: 'Avg Flow (L/min)',
  avgOcc: 'Avg Occupied (min)',
  activeDays: 'Active Days',
};

const SHARE_PALETTE = ['#14b8a6', '#0ea5e9', '#6366f1', '#f59e0b', '#ec4899', '#10b981', '#8b5cf6', '#ef4444', '#84cc16', '#f97316', '#64748b'];

export const EquipmentCompareView: React.FC<EquipmentCompareViewProps> = ({ flightLogs }) => {
  const todayIso = useMemo(() => serverTimeService.getServerDate(), []);
  const yesterdayIso = useMemo(() => addDaysIso(todayIso, -1), [todayIso]);

  const initAS = useMemo(() => addDaysIso(yesterdayIso, -29), [yesterdayIso]);
  const initAE = yesterdayIso;

  const [preset, setPreset] = useState<EqPreset>('lastYear');
  const [aStart, setAStart] = useState<string>(initAS);
  const [aEnd, setAEnd] = useState<string>(initAE);
  const [bStart, setBStart] = useState<string>(() => shiftYearIso(initAS, 1));
  const [bEnd, setBEnd] = useState<string>(() => shiftYearIso(initAE, 1));

  // Committed query dates
  const [queryDates, setQueryDates] = useState({
    aS: initAS,
    aE: initAE,
    bS: shiftYearIso(initAS, 1),
    bE: shiftYearIso(initAE, 1),
  });
  const [validationError, setValidationError] = useState<string | null>(null);

  const [category, setCategory] = useState<string>('All');
  const [metric, setMetric] = useState<EqMetricKey>('vol');
  const [trendMode, setTrendMode] = useState<'daily' | 'weekday'>('daily');
  const [topMode, setTopMode] = useState<'airlines' | 'flights'>('airlines');
  const [insightsOpen, setInsightsOpen] = useState<boolean>(false);

  // Multi-select equipment picker
  const [selectedEq, setSelectedEq] = useState<Set<string>>(new Set());
  const [eqPanelOpen, setEqPanelOpen] = useState<boolean>(false);
  const [eqSearch, setEqSearch] = useState<string>('');
  const eqWrapRef = useRef<HTMLDivElement | null>(null);

  // Sortable table state
  const [sortCol, setSortCol] = useState<string>('volA');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const [payload, setPayload] = useState<EquipmentComparePayload>({ daily: [], customers: [], flights: [] });
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [refreshNonce, setRefreshNonce] = useState<number>(0);

  // Close dropdown on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (eqWrapRef.current && !eqWrapRef.current.contains(e.target as Node)) {
        setEqPanelOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // Fetch Period A + B equipment data
  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    jetSalesAnalyticsService
      .getEquipmentCompare(queryDates.aS, queryDates.aE, queryDates.bS, queryDates.bE, flightLogs, refreshNonce > 0)
      .then(res => {
        if (!cancelled) setPayload(res.data);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [queryDates, flightLogs, refreshNonce]);

  // All equipment IDs ranked by combined A+B volume
  const allEquipmentIds = useMemo(() => {
    const totals: Record<string, number> = {};
    payload.daily.forEach(r => {
      totals[r.equipmentId] = (totals[r.equipmentId] || 0) + r.vol;
    });
    return Object.keys(totals).sort((a, b) => (totals[b] || 0) - (totals[a] || 0));
  }, [payload.daily]);

  // Auto-select top 5 on initial load if none selected
  useEffect(() => {
    if (allEquipmentIds.length > 0) {
      setSelectedEq(prev => {
        const validPrev = Array.from(prev).filter(id => allEquipmentIds.includes(id));
        if (validPrev.length > 0) return new Set(validPrev);
        return new Set(allEquipmentIds.slice(0, 5));
      });
    }
  }, [allEquipmentIds]);

  const applyPresetDates = (nextPreset: EqPreset, curAS = aStart, curAE = aEnd) => {
    setPreset(nextPreset);
    setValidationError(null);
    if (nextPreset === 'custom') return;
    let nAS = curAS;
    let nAE = curAE;
    let nBS = bStart;
    let nBE = bEnd;

    if (nextPreset === 'lastYear') {
      nBS = shiftYearIso(nAS, 1);
      nBE = shiftYearIso(nAE, 1);
    } else if (nextPreset === 'prevPeriod') {
      const len = daysBetweenIso(nAS, nAE);
      nBE = addDaysIso(nAS, -1);
      nBS = addDaysIso(nBE, -(len - 1));
    } else if (nextPreset === 'week') {
      nAE = yesterdayIso;
      nAS = addDaysIso(yesterdayIso, -6);
      nBE = addDaysIso(yesterdayIso, -7);
      nBS = addDaysIso(yesterdayIso, -13);
    } else if (nextPreset === 'month') {
      const firstCurr = `${todayIso.slice(0, 7)}-01`;
      if (yesterdayIso < firstCurr) {
        const prevMonthEnd = parseIsoUtc(firstCurr);
        prevMonthEnd.setUTCDate(0);
        nAE = formatIsoUtc(prevMonthEnd);
        nAS = `${nAE.slice(0, 7)}-01`;
      } else {
        nAS = firstCurr;
        nAE = yesterdayIso;
      }
      const len = daysBetweenIso(nAS, nAE);
      const aDt = parseIsoUtc(nAS);
      const pFirstDt = new Date(Date.UTC(aDt.getUTCFullYear(), aDt.getUTCMonth() - 1, 1));
      const pLastDt = new Date(Date.UTC(aDt.getUTCFullYear(), aDt.getUTCMonth(), 0));
      nBS = formatIsoUtc(pFirstDt);
      const candBE = addDaysIso(nBS, len - 1);
      const pLastIso = formatIsoUtc(pLastDt);
      nBE = candBE <= pLastIso ? candBE : pLastIso;
    }

    setAStart(nAS);
    setAEnd(nAE);
    setBStart(nBS);
    setBEnd(nBE);
  };

  const handleRunCompare = () => {
    if (!aStart || !aEnd || !bStart || !bEnd) {
      setValidationError('Please select valid start and end dates for both Period A and Period B.');
      return;
    }
    if (aStart > aEnd || bStart > bEnd) {
      setValidationError('Start date must be on or before end date.');
      return;
    }
    if (!(aEnd < bStart || bEnd < aStart)) {
      setValidationError('Period A and Period B must not overlap.');
      return;
    }
    setValidationError(null);
    setQueryDates({ aS: aStart, aE: aEnd, bS: bStart, bE: bEnd });
    setRefreshNonce(n => n + 1);
  };

  const quickSelect = (mode: 'all' | 'top5' | 'top10' | 'hd' | 'rf' | 'none') => {
    if (mode === 'all') setSelectedEq(new Set(allEquipmentIds));
    else if (mode === 'top5') setSelectedEq(new Set(allEquipmentIds.slice(0, 5)));
    else if (mode === 'top10') setSelectedEq(new Set(allEquipmentIds.slice(0, 10)));
    else if (mode === 'hd') setSelectedEq(new Set(allEquipmentIds.filter(id => id.toUpperCase().startsWith('HD'))));
    else if (mode === 'rf') setSelectedEq(new Set(allEquipmentIds.filter(id => id.toUpperCase().startsWith('RF'))));
    else setSelectedEq(new Set());
  };

  // Core Aggregations for Period A & Period B
  const computed = useMemo(() => {
    const aggA: Record<string, EqAggBucket> = {};
    const aggB: Record<string, EqAggBucket> = {};

    payload.daily.forEach(r => {
      if (!selectedEq.has(r.equipmentId)) return;
      if (category !== 'All' && r.category !== category) return;
      const target = r.period === 'A' ? aggA : aggB;
      const b = target[r.equipmentId] || (target[r.equipmentId] = emptyBucket());
      b.vol += r.vol;
      b.refs += r.refs;
      b.occ += r.occMins;
      b.refm += r.refMins;
      b.flowVol += r.flowVol;
      b.daily[r.txDate] = (b.daily[r.txDate] || 0) + r.vol;
      const cs = b.cats[r.category] || (b.cats[r.category] = { vol: 0, refs: 0 });
      cs.vol += r.vol;
      cs.refs += r.refs;
    });

    const ids = allEquipmentIds.filter(id => selectedEq.has(id));
    const rows = ids.map(id => {
      const a = deriveMetrics(aggA[id]);
      const b = deriveMetrics(aggB[id]);
      return {
        id,
        volA: a.vol, volB: b.vol, volD: eqPct(a.vol, b.vol),
        refsA: a.refs, refsB: b.refs, refsD: eqPct(a.refs, b.refs),
        activeDaysA: a.activeDays, activeDaysB: b.activeDays,
        avgVolA: a.avgVol, avgVolB: b.avgVol,
        flowA: a.flow, flowB: b.flow, flowD: eqPct(a.flow, b.flow),
        avgOccA: a.avgOcc, avgOccB: b.avgOcc,
        occHrsA: a.occHrs, occHrsB: b.occHrs, occHrsD: eqPct(a.occHrs, b.occHrs),
        refHrsA: a.refHrs, refHrsB: b.refHrs,
        refsPerDayA: a.refsPerDay, refsPerDayB: b.refsPerDay,
        peakDayA: a.peakDay, peakDayB: b.peakDay,
        shareA: 0,
        shareB: 0,
      };
    });

    const totVolA = rows.reduce((s, r) => s + r.volA, 0);
    const totVolB = rows.reduce((s, r) => s + r.volB, 0);
    rows.forEach(r => {
      r.shareA = totVolA > 0 ? (r.volA / totVolA) * 100 : 0;
      r.shareB = totVolB > 0 ? (r.volB / totVolB) * 100 : 0;
    });

    // Combined fleet buckets
    const combine = (agg: Record<string, EqAggBucket>) => {
      const c = emptyBucket();
      ids.forEach(id => {
        const s = agg[id];
        if (!s) return;
        c.vol += s.vol;
        c.refs += s.refs;
        c.occ += s.occ;
        c.refm += s.refm;
        c.flowVol += s.flowVol;
        Object.entries(s.daily).forEach(([d, v]) => (c.daily[d] = (c.daily[d] || 0) + v));
        Object.entries(s.cats).forEach(([k, v]) => {
          const cs = c.cats[k] || (c.cats[k] = { vol: 0, refs: 0 });
          cs.vol += v.vol;
          cs.refs += v.refs;
        });
      });
      return c;
    };

    const combA = combine(aggA);
    const combB = combine(aggB);
    const fleetA = deriveMetrics(combA);
    const fleetB = deriveMetrics(combB);
    const lenA = daysBetweenIso(queryDates.aS, queryDates.aE);
    const lenB = daysBetweenIso(queryDates.bS, queryDates.bE);

    // Trend Chart Data (Daily aligned Day 1..N vs Weekday Sun..Sat)
    const maxLen = Math.max(lenA, lenB);
    const dailyTrend = Array.from({ length: Math.min(maxLen, 185) }, (_, i) => {
      const dA = i < lenA ? addDaysIso(queryDates.aS, i) : null;
      const dB = i < lenB ? addDaysIso(queryDates.bS, i) : null;
      return {
        label: `Day ${i + 1}`,
        dateA: dA ? formatDateShort(dA) : '—',
        dateB: dB ? formatDateShort(dB) : '—',
        volA: dA ? Math.round(combA.daily[dA] || 0) : null,
        volB: dB ? Math.round(combB.daily[dB] || 0) : null,
      };
    });

    const wdA = Array(7).fill(0);
    const wdB = Array(7).fill(0);
    const wdCntA = Array(7).fill(0);
    const wdCntB = Array(7).fill(0);
    for (let i = 0; i < lenA; i++) {
      const iso = addDaysIso(queryDates.aS, i);
      const dow = parseIsoUtc(iso).getUTCDay();
      wdA[dow] += combA.daily[iso] || 0;
      wdCntA[dow]++;
    }
    for (let i = 0; i < lenB; i++) {
      const iso = addDaysIso(queryDates.bS, i);
      const dow = parseIsoUtc(iso).getUTCDay();
      wdB[dow] += combB.daily[iso] || 0;
      wdCntB[dow]++;
    }
    const weekdayTrend = WEEKDAYS_SHORT.map((day, i) => ({
      label: day,
      volA: Math.round(wdA[i]),
      volB: Math.round(wdB[i]),
      avgA: wdCntA[i] ? Math.round(wdA[i] / wdCntA[i]) : 0,
      avgB: wdCntB[i] ? Math.round(wdB[i] / wdCntB[i]) : 0,
    }));

    // Concentric Workload Share Donut (Top 10 + Others)
    const shareTop = [...rows].sort((a, b) => b.volA + b.volB - (a.volA + a.volB));
    const shareRingA: Array<{ name: string; value: number; color: string }> = [];
    const shareRingB: Array<{ name: string; value: number; color: string }> = [];
    let othA = 0;
    let othB = 0;
    shareTop.forEach((r, idx) => {
      if (idx < 10) {
        const col = SHARE_PALETTE[idx % (SHARE_PALETTE.length - 1)];
        shareRingA.push({ name: r.id, value: Math.round(r.volA), color: col });
        shareRingB.push({ name: r.id, value: Math.round(r.volB), color: col });
      } else {
        othA += r.volA;
        othB += r.volB;
      }
    });
    if (othA > 0 || othB > 0) {
      shareRingA.push({ name: 'Others', value: Math.round(othA), color: '#64748b' });
      shareRingB.push({ name: 'Others', value: Math.round(othB), color: '#64748b' });
    }

    // Category Mix Comparison
    const allCats = Array.from(new Set([...Object.keys(combA.cats), ...Object.keys(combB.cats)]));
    const categoryMix = allCats
      .map(catName => {
        const va = combA.cats[catName]?.vol || 0;
        const vb = combB.cats[catName]?.vol || 0;
        const ra = combA.cats[catName]?.refs || 0;
        const rb = combB.cats[catName]?.refs || 0;
        return {
          category: catName,
          volA: Math.round(va),
          volB: Math.round(vb),
          volD: eqPct(va, vb),
          refsA: ra,
          refsB: rb,
        };
      })
      .sort((a, b) => b.volA + b.volB - (a.volA + a.volB));

    // Top Airlines / Top Flights for Selected Equipment
    const buildTopEntities = (list: typeof payload.customers, cleanCustomer: boolean) => {
      const m: Record<string, { name: string; volA: number; volB: number; refsA: number; refsB: number }> = {};
      list.forEach(r => {
        if (!selectedEq.has(r.equipmentId)) return;
        if (category !== 'All' && r.category !== category) return;
        const key = cleanCustomer ? getBaseCustomerName(r.name, r.category) : r.name || 'Unknown';
        if (!key) return;
        const it = m[key] || (m[key] = { name: key, volA: 0, volB: 0, refsA: 0, refsB: 0 });
        if (r.period === 'A') {
          it.volA += r.vol;
          it.refsA += r.refs;
        } else {
          it.volB += r.vol;
          it.refsB += r.refs;
        }
      });
      return Object.values(m)
        .sort((a, b) => b.volA + b.volB - (a.volA + a.volB))
        .slice(0, 10)
        .map(x => ({
          ...x,
          shortName: x.name.length > 20 ? `${x.name.slice(0, 19)}…` : x.name,
          volA: Math.round(x.volA),
          volB: Math.round(x.volB),
        }));
    };

    const topAirlines = buildTopEntities(payload.customers, true);
    const topFlights = buildTopEntities(payload.flights, false);

    // Automated 9-Rule Key Findings
    const insights: Array<{ tone: 'info' | 'up' | 'down' | 'warn'; text: string }> = [];
    if (rows.length > 0) {
      const pVol = eqPct(totVolA, totVolB);
      const pRefs = eqPct(fleetA.refs, fleetB.refs);
      const pUp = eqPct(fleetA.avgVol, fleetB.avgVol);
      const fmtP = (p: number | null) => (p === null ? 'NEW' : `${p > 0 ? '+' : ''}${p.toFixed(1)}%`);

      insights.push({
        tone: pVol === null || pVol >= 0 ? 'up' : 'down',
        text: `Combined volume for ${rows.length} selected units is ${formatLiters(totVolA)} in Period A vs ${formatLiters(
          totVolB
        )} in Period B (${fmtP(pVol)}), driven by refuelings (${fmtP(pRefs)}) and avg uplift (${fmtP(pUp)}).`,
      });

      const byDiff = [...rows].sort((a, b) => b.volA - b.volB - (a.volA - a.volB));
      const riser = byDiff[0];
      const faller = byDiff[byDiff.length - 1];
      if (riser && riser.volA - riser.volB > 0) {
        insights.push({
          tone: 'up',
          text: `Biggest equipment increase: ${riser.id} (+${formatLiters(riser.volA - riser.volB)}, ${fmtP(riser.volD)}).`,
        });
      }
      if (faller && faller.volA - faller.volB < 0) {
        insights.push({
          tone: 'down',
          text: `Biggest equipment decrease: ${faller.id} (${formatLiters(faller.volA - faller.volB)}, ${fmtP(faller.volD)}).`,
        });
      }

      const idleA = rows.filter(r => r.refsA === 0 && r.refsB > 0).map(r => r.id);
      const newA = rows.filter(r => r.refsB === 0 && r.refsA > 0).map(r => r.id);
      if (idleA.length > 0) {
        insights.push({ tone: 'warn', text: `No usage in Period A (active in Period B): ${idleA.slice(0, 8).join(', ')}.` });
      }
      if (newA.length > 0) {
        insights.push({ tone: 'up', text: `Newly active in Period A: ${newA.slice(0, 8).join(', ')}.` });
      }

      const activeA = rows.filter(r => r.volA > 0).sort((a, b) => b.volA - a.volA);
      if (activeA.length > 1) {
        const hi = activeA[0];
        const lo = activeA[activeA.length - 1];
        const gap = hi.shareA - lo.shareA;
        const spread = gap <= 10 ? 'evenly balanced' : gap <= 25 ? 'moderately spread' : 'heavily concentrated';
        insights.push({
          tone: gap > 25 ? 'warn' : 'info',
          text: `Workload spread is ${spread}: busiest unit ${hi.id} handled ${hi.shareA.toFixed(1)}% (${formatLiters(
            hi.volA
          )}) vs lowest active ${lo.id} at ${lo.shareA.toFixed(1)}%.`,
        });
      }

      // Busiest weekday & Peak single day
      let bestWdIdx = 0;
      let bestWdAvg = 0;
      weekdayTrend.forEach((w, i) => {
        if (w.avgA > bestWdAvg) {
          bestWdAvg = w.avgA;
          bestWdIdx = i;
        }
      });
      if (fleetA.peakDay > 0) {
        insights.push({
          tone: 'info',
          text: `Busiest weekday in Period A: ${WEEKDAYS_FULL[bestWdIdx]} (avg ${formatLiters(
            bestWdAvg
          )}/day); Peak single day: ${formatLiters(fleetA.peakDay)} (vs ${formatLiters(fleetB.peakDay)} in Period B).`,
        });
      }

      // Turnaround shift
      const pOcc = eqPct(fleetA.avgOcc, fleetB.avgOcc);
      if (fleetA.avgOcc > 0 && fleetB.avgOcc > 0 && pOcc !== null && Math.abs(pOcc) >= 5) {
        insights.push({
          tone: pOcc < 0 ? 'up' : 'warn',
          text: `Turnaround time: avg occupied time shifted ${fmtP(pOcc)} (${fleetB.avgOcc.toFixed(1)} → ${fleetA.avgOcc.toFixed(
            1
          )} min/ref).`,
        });
      }

      // Downtime / Active Days alert
      const downUnits = rows.filter(
        r => r.activeDaysB >= 5 && r.activeDaysA > 0 && r.activeDaysB - r.activeDaysA >= 4 && (r.activeDaysB - r.activeDaysA) / r.activeDaysB >= 0.2
      );
      if (downUnits.length > 0) {
        insights.push({
          tone: 'warn',
          text: `Lower active days (possible maintenance/downtime): ${downUnits
            .slice(0, 4)
            .map(r => `${r.id} (${r.activeDaysA} vs ${r.activeDaysB}d)`)
            .join(', ')}.`,
        });
      }

      // Flow rate degradation maintenance alert
      const withBothFlow = rows.filter(r => r.flowA > 0 && r.flowB > 0);
      if (withBothFlow.length > 0) {
        const worst = [...withBothFlow].sort((a, b) => (b.flowB - b.flowA) / b.flowB - (a.flowB - a.flowA) / a.flowB)[0];
        const dropPct = ((worst.flowB - worst.flowA) / worst.flowB) * 100;
        if (dropPct > 10) {
          insights.push({
            tone: 'down',
            text: `Flow rate drop alert: ${worst.id} fell -${dropPct.toFixed(0)}% (${worst.flowB.toFixed(0)} → ${worst.flowA.toFixed(
              0
            )} L/min) — inspect pump/filter performance.`,
          });
        }
      }
    }

    return {
      rows,
      fleetA,
      fleetB,
      lenA,
      lenB,
      dailyTrend,
      weekdayTrend,
      shareRingA,
      shareRingB,
      categoryMix,
      topAirlines,
      topFlights,
      insights,
    };
  }, [payload, selectedEq, category, allEquipmentIds, queryDates]);

  // Equipment grouped bar data for selected metric
  const metricBarData = useMemo(() => {
    const keyA = `${metric}A` as keyof (typeof computed.rows)[number];
    const keyB = `${metric}B` as keyof (typeof computed.rows)[number];
    return [...computed.rows]
      .sort((a, b) => Number(b[keyA]) + Number(b[keyB]) - (Number(a[keyA]) + Number(a[keyB])))
      .slice(0, 30)
      .map(r => ({
        id: r.id,
        valA: parseFloat(Number(r[keyA]).toFixed(1)),
        valB: parseFloat(Number(r[keyB]).toFixed(1)),
      }));
  }, [computed.rows, metric]);

  // Sorted detail table rows
  const sortedRows = useMemo(() => {
    const mult = sortDir === 'asc' ? 1 : -1;
    return [...computed.rows].sort((a, b) => {
      if (sortCol === 'id') return a.id.localeCompare(b.id, undefined, { numeric: true }) * mult;
      const va = (a as any)[sortCol];
      const vb = (b as any)[sortCol];
      const na = va === null ? 1e9 : Number(va || 0);
      const nb = vb === null ? 1e9 : Number(vb || 0);
      return (na - nb) * mult;
    });
  }, [computed.rows, sortCol, sortDir]);

  const handleSort = (col: string) => {
    if (sortCol === col) setSortDir(d => (d === 'desc' ? 'asc' : 'desc'));
    else {
      setSortCol(col);
      setSortDir(col === 'id' ? 'asc' : 'desc');
    }
  };

  const handleExportCsv = () => {
    const headers = [
      'Equipment', 'Vol A (L)', 'Vol B (L)', 'Vol Δ%', 'Share A', 'Share B',
      'Refs A', 'Refs B', 'Refs Δ%', 'Days A', 'Days B', 'Avg Uplift A', 'Avg Uplift B',
      'Flow A (L/min)', 'Flow B (L/min)', 'Flow Δ%', 'Avg Occ A (min)', 'Avg Occ B (min)',
      'Occ Hrs A', 'Occ Hrs B', 'Occ Hrs Δ%', 'Refs/Day A', 'Refs/Day B', 'Peak Day A (L)', 'Peak Day B (L)',
    ];
    const fmtDelta = (d: number | null) => (d === null ? 'NEW' : d.toFixed(1));
    const rows = computed.rows.map(r => [
      r.id, r.volA.toFixed(2), r.volB.toFixed(2), fmtDelta(r.volD), r.shareA.toFixed(2), r.shareB.toFixed(2),
      r.refsA, r.refsB, fmtDelta(r.refsD), r.activeDaysA, r.activeDaysB, r.avgVolA.toFixed(2), r.avgVolB.toFixed(2),
      r.flowA.toFixed(2), r.flowB.toFixed(2), fmtDelta(r.flowD), r.avgOccA.toFixed(2), r.avgOccB.toFixed(2),
      r.occHrsA.toFixed(2), r.occHrsB.toFixed(2), fmtDelta(r.occHrsD), r.refsPerDayA.toFixed(2), r.refsPerDayB.toFixed(2),
      r.peakDayA.toFixed(2), r.peakDayB.toFixed(2),
    ]);
    downloadCsv(`equipment_comparison_${queryDates.aS}_${queryDates.aE}_vs_${queryDates.bS}_${queryDates.bE}.csv`, headers, rows);
  };

  const renderDeltaBadge = (a: number, b: number, invert = false) => {
    const p = eqPct(a, b);
    if (p === null) return <span className="text-emerald-400 font-black">NEW</span>;
    if (Math.abs(p) < 0.05) return <span className="text-on-surface-dim font-bold">0.0%</span>;
    const good = invert ? p < 0 : p > 0;
    return (
      <span className={`font-mono font-black ${good ? 'text-emerald-400' : 'text-rose-400'}`}>
        {p > 0 ? '▲ +' : '▼ '}
        {p.toFixed(1)}%
      </span>
    );
  };

  const filteredEqOptions = useMemo(() => {
    const q = eqSearch.trim().toUpperCase();
    return q ? allEquipmentIds.filter(id => id.toUpperCase().includes(q)) : allEquipmentIds;
  }, [allEquipmentIds, eqSearch]);

  const tagA = `${formatDateShort(queryDates.aS)} – ${formatDateShort(queryDates.aE)}`;
  const tagB = `${formatDateShort(queryDates.bS)} – ${formatDateShort(queryDates.bE)}`;

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* Controls Card */}
      <div className="card-premium p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-outline/40 pb-3.5">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-xl bg-teal-500/15 text-teal-400 border border-teal-500/25 shrink-0">
              <Truck className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-black text-on-surface uppercase tracking-tight leading-snug">
                Equipment Usage Comparison
              </h2>
              <p className="text-xs font-medium text-on-surface-dim mt-0.5 leading-snug">
                Compare refuellers &amp; hydrant dispensers across two periods — workload, flow efficiency &amp; downtime diagnostics
              </p>
            </div>
          </div>
          <span className="text-[11px] font-mono font-bold px-3 py-1.5 rounded-xl bg-teal-500/10 text-teal-400 border border-teal-500/25 shrink-0 self-start sm:self-center">
            A: {tagA} &nbsp;vs&nbsp; B: {tagB}
          </span>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-2.5 items-end">
          <div>
            <label className="block text-[11px] font-extrabold uppercase tracking-wider text-on-surface-dim mb-1">
              Comparison Preset
            </label>
            <select
              value={preset}
              onChange={e => applyPresetDates(e.target.value as EqPreset)}
              className="w-full px-2.5 py-2 bg-surface-container-lowest border border-outline rounded-lg text-xs font-bold cursor-pointer"
            >
              <option value="lastYear">Same Period Last Year</option>
              <option value="prevPeriod">Previous Period (Same Len)</option>
              <option value="month">This Month vs Last Month</option>
              <option value="week">Last 7d vs Prior 7d</option>
              <option value="custom">Custom Dates</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-extrabold uppercase tracking-wider text-teal-400 mb-1">Period A Start</label>
            <input
              type="date"
              value={aStart}
              onChange={e => {
                const v = e.target.value;
                setAStart(v);
                if (preset === 'month' || preset === 'week') applyPresetDates('prevPeriod', v, aEnd);
                else if (preset !== 'custom') applyPresetDates(preset, v, aEnd);
              }}
              className="w-full px-2.5 py-2 bg-surface-container-lowest border border-teal-500/40 rounded-lg text-xs font-mono font-bold"
            />
          </div>

          <div>
            <label className="block text-[11px] font-extrabold uppercase tracking-wider text-teal-400 mb-1">Period A End</label>
            <input
              type="date"
              value={aEnd}
              onChange={e => {
                const v = e.target.value;
                setAEnd(v);
                if (preset === 'month' || preset === 'week') applyPresetDates('prevPeriod', aStart, v);
                else if (preset !== 'custom') applyPresetDates(preset, aStart, v);
              }}
              className="w-full px-2.5 py-2 bg-surface-container-lowest border border-teal-500/40 rounded-lg text-xs font-mono font-bold"
            />
          </div>

          <div>
            <label className="block text-[11px] font-extrabold uppercase tracking-wider text-on-surface-dim mb-1">
              Period B Start
            </label>
            <input
              type="date"
              value={bStart}
              onChange={e => {
                setBStart(e.target.value);
                setPreset('custom');
              }}
              className="w-full px-2.5 py-2 bg-surface-container-lowest border border-outline rounded-lg text-xs font-mono font-bold"
            />
          </div>

          <div>
            <label className="block text-[11px] font-extrabold uppercase tracking-wider text-on-surface-dim mb-1">
              Period B End
            </label>
            <input
              type="date"
              value={bEnd}
              onChange={e => {
                setBEnd(e.target.value);
                setPreset('custom');
              }}
              className="w-full px-2.5 py-2 bg-surface-container-lowest border border-outline rounded-lg text-xs font-mono font-bold"
            />
          </div>

          <div>
            <label className="block text-[11px] font-extrabold uppercase tracking-wider text-on-surface-dim mb-1">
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

          {/* Multi-select Equipment Dropdown */}
          <div className="relative" ref={eqWrapRef}>
            <label className="block text-[11px] font-extrabold uppercase tracking-wider text-on-surface-dim mb-1">
              Equipment ({selectedEq.size}/{allEquipmentIds.length})
            </label>
            <button
              type="button"
              onClick={() => setEqPanelOpen(o => !o)}
              className="w-full px-2.5 py-2 bg-surface-container-lowest border border-outline rounded-lg text-xs font-bold flex items-center justify-between gap-1 cursor-pointer"
            >
              <span className="truncate">
                {selectedEq.size === 0
                  ? 'Select units…'
                  : selectedEq.size === allEquipmentIds.length
                  ? `All (${selectedEq.size})`
                  : `${selectedEq.size} selected`}
              </span>
              <SlidersHorizontal className="w-3.5 h-3.5 text-teal-400 shrink-0" />
            </button>

            {eqPanelOpen && (
              <div className="absolute right-0 top-full mt-1.5 z-40 w-72 max-w-[90vw] card-premium p-3 shadow-2xl border border-outline space-y-2.5">
                <input
                  type="text"
                  value={eqSearch}
                  onChange={e => setEqSearch(e.target.value)}
                  placeholder="Search RF / HD unit…"
                  className="w-full px-2.5 py-1.5 bg-surface-dim border border-outline rounded-lg text-xs font-bold"
                />
                <div className="flex flex-wrap gap-1">
                  {[
                    { id: 'all', label: 'All' },
                    { id: 'top5', label: 'Top 5' },
                    { id: 'top10', label: 'Top 10' },
                    { id: 'hd', label: 'Hydrants' },
                    { id: 'rf', label: 'Refuellers' },
                    { id: 'none', label: 'Clear' },
                  ].map(q => (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => quickSelect(q.id as any)}
                      className="px-2 py-0.5 rounded bg-surface-dim hover-kinetic-gradient text-[10px] font-black uppercase cursor-pointer"
                    >
                      {q.label}
                    </button>
                  ))}
                </div>
                <div className="max-h-52 overflow-y-auto divide-y divide-outline/30">
                  {filteredEqOptions.map(id => {
                    const checked = selectedEq.has(id);
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          setSelectedEq(prev => {
                            const next = new Set(prev);
                            if (next.has(id)) next.delete(id);
                            else next.add(id);
                            return next;
                          });
                        }}
                        className="w-full py-1.5 px-2 flex items-center justify-between text-xs hover:bg-primary/[0.05] cursor-pointer"
                      >
                        <span className="font-mono font-bold flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full" style={{ backgroundColor: getEquipmentHexColor(id) }} />
                          {id}
                        </span>
                        <span
                          className={`w-4 h-4 rounded flex items-center justify-center border ${
                            checked ? 'bg-teal-600 border-teal-600 text-white' : 'border-outline'
                          }`}
                        >
                          {checked && <Check className="w-3 h-3" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div>
            <button
              onClick={handleRunCompare}
              className="w-full py-2 px-3 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 shadow h-[34px] cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} /> Compare
            </button>
          </div>
        </div>

        {/* Selected Chips */}
        {selectedEq.size > 0 && selectedEq.size <= 16 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {Array.from(selectedEq).map(id => (
              <span
                key={id}
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-teal-500/15 text-teal-400 border border-teal-500/30"
              >
                {id}
                <button
                  onClick={() =>
                    setSelectedEq(prev => {
                      const next = new Set(prev);
                      next.delete(id);
                      return next;
                    })
                  }
                  className="hover:text-white cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        {validationError && (
          <div className="px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs font-bold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" /> {validationError}
          </div>
        )}
      </div>

      {/* Collapsible Key Findings */}
      {computed.insights.length > 0 && (
        <div className="card-premium p-4 border-l-4 border-l-teal-500 bg-gradient-to-r from-teal-500/[0.08] via-surface-dim/40 to-transparent border border-teal-500/20">
          <button
            type="button"
            onClick={() => setInsightsOpen(o => !o)}
            className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
          >
            <span className="text-xs sm:text-sm font-black uppercase tracking-wider flex items-center gap-2.5">
              <span className="p-1.5 rounded-lg bg-teal-500/15 text-teal-400 border border-teal-500/25 shrink-0">
                <Lightbulb className="w-4 h-4" />
              </span>
              Fleet Key Findings &amp; Maintenance Alerts
            </span>
            <ChevronDown className={`w-4 h-4 text-teal-400 shrink-0 transition-transform ${insightsOpen ? '' : '-rotate-90'}`} />
          </button>
          {insightsOpen && (
            <div className="mt-3 pt-3 border-t border-outline/40 space-y-2 text-xs sm:text-[13px]">
              {computed.insights.map((ins, i) => (
                <div key={i} className="flex items-start gap-2">
                  <span
                    className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${
                      ins.tone === 'up'
                        ? 'bg-emerald-500'
                        : ins.tone === 'down'
                        ? 'bg-rose-500'
                        : ins.tone === 'warn'
                        ? 'bg-amber-500'
                        : 'bg-teal-400'
                    }`}
                  />
                  <span className="font-medium leading-relaxed">{ins.text}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 6 Fleet KPI Delta Cards (Vibrant Color-Coded Cards) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3.5">
        {[
          { label: 'Total Volume', a: formatLiters(computed.fleetA.vol), b: formatLiters(computed.fleetB.vol), na: computed.fleetA.vol, nb: computed.fleetB.vol, style: 'from-sky-500/[0.12] border-sky-500/25 border-l-sky-500', labelCol: 'text-sky-400', iconBg: 'bg-sky-500/15 text-sky-400 border-sky-500/25', icon: Droplet, inv: false },
          { label: 'Refuelings', a: formatNum(computed.fleetA.refs), b: formatNum(computed.fleetB.refs), na: computed.fleetA.refs, nb: computed.fleetB.refs, style: 'from-indigo-500/[0.12] border-indigo-500/25 border-l-indigo-500', labelCol: 'text-indigo-400', iconBg: 'bg-indigo-500/15 text-indigo-400 border-indigo-500/25', icon: Plane, inv: false },
          { label: 'Daily Avg Vol', a: formatLiters(computed.fleetA.vol / computed.lenA), b: formatLiters(computed.fleetB.vol / computed.lenB), na: computed.fleetA.vol / computed.lenA, nb: computed.fleetB.vol / computed.lenB, style: 'from-teal-500/[0.12] border-teal-500/25 border-l-teal-500', labelCol: 'text-teal-400', iconBg: 'bg-teal-500/15 text-teal-400 border-teal-500/25', icon: BarChart3, inv: false },
          { label: 'Avg Uplift', a: formatLiters(computed.fleetA.avgVol), b: formatLiters(computed.fleetB.avgVol), na: computed.fleetA.avgVol, nb: computed.fleetB.avgVol, style: 'from-emerald-500/[0.12] border-emerald-500/25 border-l-emerald-500', labelCol: 'text-emerald-400', iconBg: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/25', icon: Gauge, inv: false },
          { label: 'Avg Occupied Time', a: `${computed.fleetA.avgOcc.toFixed(1)} min`, b: `${computed.fleetB.avgOcc.toFixed(1)} min`, na: computed.fleetA.avgOcc, nb: computed.fleetB.avgOcc, style: 'from-amber-500/[0.12] border-amber-500/25 border-l-amber-500', labelCol: 'text-amber-400', iconBg: 'bg-amber-500/15 text-amber-400 border-amber-500/25', icon: Timer, inv: true },
          { label: 'Total Occupied Hrs', a: `${computed.fleetA.occHrs.toFixed(1)} hrs`, b: `${computed.fleetB.occHrs.toFixed(1)} hrs`, na: computed.fleetA.occHrs, nb: computed.fleetB.occHrs, style: 'from-purple-500/[0.12] border-purple-500/25 border-l-purple-500', labelCol: 'text-purple-400', iconBg: 'bg-purple-500/15 text-purple-400 border-purple-500/25', icon: Clock, inv: false },
        ].map(k => {
          const Icon = k.icon;
          return (
            <div key={k.label} className={`card-premium p-4 sm:p-5 bg-gradient-to-br ${k.style} via-surface-dim/50 to-transparent border border-l-4 flex flex-col justify-between`}>
              <div className="flex items-center justify-between gap-2">
                <span className={`text-[11px] font-extrabold uppercase tracking-wider ${k.labelCol}`}>{k.label}</span>
                <div className={`p-1.5 rounded-lg border shrink-0 ${k.iconBg}`}>
                  <Icon className="w-3.5 h-3.5" />
                </div>
              </div>
              <p className="text-xl sm:text-2xl font-black font-mono text-on-surface my-2 tracking-tight">{k.a}</p>
              <div className="flex items-center justify-between gap-2 text-xs pt-2 border-t border-outline/30">
                <span className="text-on-surface-dim font-mono font-semibold truncate">B: {k.b}</span>
                <span className="shrink-0">{renderDeltaBadge(k.na, k.nb, k.inv)}</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Equipment Grouped Bar + Trend Overlay */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="card-premium p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider">Equipment by Period</h3>
              <p className="text-xs text-on-surface-dim mt-0.5">Period A vs Period B per selected unit</p>
            </div>
            <select
              value={metric}
              onChange={e => setMetric(e.target.value as EqMetricKey)}
              className="px-2.5 py-1.5 bg-surface-container-lowest border border-outline rounded-lg text-xs font-bold cursor-pointer"
            >
              {Object.entries(METRIC_LABELS).map(([k, lbl]) => (
                <option key={k} value={k}>
                  {lbl}
                </option>
              ))}
            </select>
          </div>
          <div className="h-[300px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={metricBarData}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline-variant)" />
                <XAxis dataKey="id" tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={v => (metric === 'vol' || metric === 'avgVol' ? formatCompactLiters(v) : String(v))} tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <Tooltip {...chartTooltipStyle} />
                <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 900 }} />
                <Bar isAnimationActive={false} dataKey="valA" name={`Period A (${METRIC_LABELS[metric]})`} fill="#14b8a6" radius={[4, 4, 0, 0]} />
                <Bar isAnimationActive={false} dataKey="valB" name={`Period B (${METRIC_LABELS[metric]})`} fill="#64748b" fillOpacity={0.7} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card-premium p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider">
                {trendMode === 'daily' ? 'Daily Volume Trend (Aligned Day 1..N)' : 'Weekday Volume Profile'}
              </h3>
              <p className="text-xs text-on-surface-dim mt-0.5">Selected fleet combined comparison</p>
            </div>
            <select
              value={trendMode}
              onChange={e => setTrendMode(e.target.value as any)}
              className="px-2.5 py-1.5 bg-surface-container-lowest border border-outline rounded-lg text-xs font-bold cursor-pointer"
            >
              <option value="daily">Daily Trend</option>
              <option value="weekday">By Weekday</option>
            </select>
          </div>
          <div className="h-[300px]">
            <ResponsiveContainer width="100%" height="100%">
              {trendMode === 'daily' ? (
                <LineChart data={computed.dailyTrend}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline-variant)" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                  <YAxis tickFormatter={formatCompactLiters} tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const d = payload[0].payload;
                      return (
                        <div className="bg-surface-container-lowest/95 border border-outline rounded-xl p-2.5 text-xs shadow-lg">
                          <div className="font-black">{d.label}</div>
                          <div className="font-mono text-[10px] mt-1 space-y-0.5">
                            <div className="text-teal-400">
                              Period A ({d.dateA}): <strong>{d.volA != null ? formatLiters(d.volA) : '—'}</strong>
                            </div>
                            <div className="text-on-surface-dim">
                              Period B ({d.dateB}): <strong>{d.volB != null ? formatLiters(d.volB) : '—'}</strong>
                            </div>
                          </div>
                        </div>
                      );
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 900 }} />
                  <Line isAnimationActive={false} type="monotone" dataKey="volA" name="Period A" stroke="#14b8a6" strokeWidth={2.4} dot={{ r: 2.5 }} connectNulls />
                  <Line isAnimationActive={false} type="monotone" dataKey="volB" name="Period B" stroke="#94a3b8" strokeWidth={1.8} strokeDasharray="4 4" dot={false} connectNulls />
                </LineChart>
              ) : (
                <BarChart data={computed.weekdayTrend}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline-variant)" />
                  <XAxis dataKey="label" tick={{ fontSize: 10, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                  <YAxis tickFormatter={formatCompactLiters} tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                  <Tooltip {...chartTooltipStyle} formatter={(v: any, n: any) => [formatLiters(Number(v)), n]} />
                  <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 900 }} />
                  <Bar isAnimationActive={false} dataKey="volA" name="Period A Total" fill="#14b8a6" radius={[4, 4, 0, 0]} />
                  <Bar isAnimationActive={false} dataKey="volB" name="Period B Total" fill="#64748b" fillOpacity={0.7} radius={[4, 4, 0, 0]} />
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Concentric Share Donut + Category Mix Table + Top Airlines/Flights */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="card-premium p-5 xl:col-span-3 flex flex-col justify-between">
          <div>
            <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider">Workload Share</h3>
            <p className="text-xs text-on-surface-dim mt-0.5">Outer ring: Period A &middot; Inner: Period B</p>
          </div>
          <div className="h-[240px]">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={computed.shareRingB} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={30} outerRadius={52} paddingAngle={2} stroke="var(--color-surface-container-lowest)" strokeWidth={1.5}>
                  {computed.shareRingB.map((e, i) => (
                    <Cell key={i} fill={e.color} fillOpacity={0.55} />
                  ))}
                </Pie>
                <Pie data={computed.shareRingA} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={60} outerRadius={86} paddingAngle={2} stroke="var(--color-surface-container-lowest)" strokeWidth={1.5}>
                  {computed.shareRingA.map((e, i) => (
                    <Cell key={i} fill={e.color} />
                  ))}
                </Pie>
                <Tooltip {...chartTooltipStyle} formatter={(v: any, n: any) => [formatLiters(Number(v)), n]} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-1.5 pt-3 border-t border-outline/40">
            {computed.shareRingA.map(x => (
              <span key={x.name} className="text-[11px] font-mono font-bold flex items-center gap-1.5 text-on-surface">
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: x.color }} />
                {x.name}
              </span>
            ))}
          </div>
        </div>

        <div className="card-premium overflow-hidden xl:col-span-5 flex flex-col">
          <div className="px-5 py-3.5 border-b border-outline bg-surface-dim/40">
            <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider">Category Mix (Selected Fleet)</h3>
          </div>
          <div className="overflow-auto flex-1">
            <table className="w-full text-xs text-right">
              <thead className="bg-surface-dim/60 border-b border-outline text-[11px] font-black uppercase text-on-surface-dim">
                <tr>
                  <th className="px-4 py-2.5 text-left">Category</th>
                  <th className="px-2.5 py-2.5">Vol A</th>
                  <th className="px-2.5 py-2.5">Vol B</th>
                  <th className="px-2.5 py-2.5">Δ%</th>
                  <th className="px-3 py-2.5">Refs A / B</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline/30">
                {computed.categoryMix.map(c => (
                  <tr key={c.category} className="hover:bg-primary/[0.03]">
                    <td className="px-4 py-2 text-left font-bold uppercase">{c.category}</td>
                    <td className="px-2.5 py-2 font-mono font-black">{formatCompactLiters(c.volA)} L</td>
                    <td className="px-2.5 py-2 font-mono text-on-surface-dim">{formatCompactLiters(c.volB)} L</td>
                    <td className="px-2.5 py-2">{renderDeltaBadge(c.volA, c.volB)}</td>
                    <td className="px-3 py-2 font-mono text-on-surface-dim">
                      <strong className="text-on-surface">{c.refsA}</strong> / {c.refsB}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card-premium p-5 xl:col-span-4">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h3 className="text-xs font-black uppercase tracking-wider">
              Top {topMode === 'airlines' ? 'Airlines' : 'Flights'}
            </h3>
            <select
              value={topMode}
              onChange={e => setTopMode(e.target.value as any)}
              className="px-2 py-1 bg-surface-container-lowest border border-outline rounded-lg text-[10px] font-bold uppercase cursor-pointer"
            >
              <option value="airlines">Airlines</option>
              <option value="flights">Flights</option>
            </select>
          </div>
          <div className="h-[265px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={topMode === 'airlines' ? computed.topAirlines : computed.topFlights}
                layout="vertical"
                margin={{ left: 4, right: 10 }}
              >
                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="var(--color-outline-variant)" />
                <XAxis type="number" tickFormatter={formatCompactLiters} tick={{ fontSize: 10, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <YAxis dataKey="shortName" type="category" width={105} tick={{ fontSize: 10, fontWeight: 700, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <Tooltip {...chartTooltipStyle} formatter={(v: any, n: any) => [formatLiters(Number(v)), n]} />
                <Bar isAnimationActive={false} dataKey="volA" name="Period A" fill="#14b8a6" radius={[0, 4, 4, 0]} />
                <Bar isAnimationActive={false} dataKey="volB" name="Period B" fill="#64748b" fillOpacity={0.65} radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Sortable Full Equipment Detail Table + CSV Export */}
      <div className="card-premium overflow-hidden">
        <div className="px-5 py-3.5 border-b border-outline bg-surface-dim/40 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider">Equipment Detail Comparison</h3>
            <p className="text-xs text-on-surface-dim mt-0.5">Click any column header to sort &middot; A = Current Period, B = Baseline</p>
          </div>
          <button
            onClick={handleExportCsv}
            className="px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 shadow cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export 25-Col CSV
          </button>
        </div>

        <div className="overflow-auto max-h-[480px]">
          <table className="w-full text-xs text-right whitespace-nowrap">
            <thead className="sticky top-0 bg-surface-dim z-10">
              <tr className="border-b border-outline text-[11px] font-black uppercase text-on-surface-dim">
                {[
                  { id: 'id', lbl: 'Unit', left: true },
                  { id: 'volA', lbl: 'Vol A (L)' },
                  { id: 'volB', lbl: 'Vol B (L)' },
                  { id: 'volD', lbl: 'Vol Δ%' },
                  { id: 'shareA', lbl: 'Share A' },
                  { id: 'refsA', lbl: 'Refs A' },
                  { id: 'refsB', lbl: 'Refs B' },
                  { id: 'refsD', lbl: 'Refs Δ%' },
                  { id: 'activeDaysA', lbl: 'Days A/B' },
                  { id: 'avgVolA', lbl: 'Uplift A' },
                  { id: 'flowA', lbl: 'Flow A (LPM)' },
                  { id: 'flowB', lbl: 'Flow B' },
                  { id: 'flowD', lbl: 'Flow Δ%' },
                  { id: 'avgOccA', lbl: 'Avg Occ A' },
                  { id: 'occHrsA', lbl: 'Occ Hrs A' },
                  { id: 'occHrsD', lbl: 'Occ Δ%' },
                ].map(col => (
                  <th
                    key={col.id}
                    onClick={() => handleSort(col.id)}
                    className={`px-3 py-2.5 cursor-pointer select-none ${col.left ? 'text-left' : 'text-right'}`}
                  >
                    {col.lbl}
                    {sortCol === col.id ? (
                      sortDir === 'asc' ? (
                        <ArrowUp className="w-3 h-3 inline ml-0.5 text-teal-400" />
                      ) : (
                        <ArrowDown className="w-3 h-3 inline ml-0.5 text-teal-400" />
                      )
                    ) : (
                      <ArrowUpDown className="w-2.5 h-2.5 inline ml-0.5 opacity-30" />
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-outline/30 font-mono">
              {sortedRows.map(r => (
                <tr key={r.id} className="hover:bg-primary/[0.04]">
                  <td className="px-3 py-2 text-left font-black flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: getEquipmentHexColor(r.id) }} />
                    {r.id}
                  </td>
                  <td className="px-3 py-2 font-black">{formatNum(Math.round(r.volA))}</td>
                  <td className="px-3 py-2 text-on-surface-dim">{formatNum(Math.round(r.volB))}</td>
                  <td className="px-3 py-2">{renderDeltaBadge(r.volA, r.volB)}</td>
                  <td className="px-3 py-2">{r.shareA.toFixed(1)}%</td>
                  <td className="px-3 py-2 font-bold">{r.refsA}</td>
                  <td className="px-3 py-2 text-on-surface-dim">{r.refsB}</td>
                  <td className="px-3 py-2">{renderDeltaBadge(r.refsA, r.refsB)}</td>
                  <td className="px-3 py-2 text-on-surface-dim">
                    <strong className="text-on-surface">{r.activeDaysA}</strong>/{r.activeDaysB}
                  </td>
                  <td className="px-3 py-2">{formatNum(Math.round(r.avgVolA))}</td>
                  <td className="px-3 py-2 font-bold text-sky-400">{r.flowA > 0 ? Math.round(r.flowA) : '—'}</td>
                  <td className="px-3 py-2 text-on-surface-dim">{r.flowB > 0 ? Math.round(r.flowB) : '—'}</td>
                  <td className="px-3 py-2">{r.flowA > 0 || r.flowB > 0 ? renderDeltaBadge(r.flowA, r.flowB) : '—'}</td>
                  <td className="px-3 py-2">{r.avgOccA > 0 ? `${r.avgOccA.toFixed(1)}m` : '—'}</td>
                  <td className="px-3 py-2">{r.occHrsA.toFixed(1)}h</td>
                  <td className="px-3 py-2">{renderDeltaBadge(r.occHrsA, r.occHrsB, true)}</td>
                </tr>
              ))}
              {sortedRows.length > 0 && (
                <tr className="bg-surface-dim/60 font-black border-t-2 border-outline">
                  <td className="px-3 py-2.5 text-left uppercase font-sans">TOTAL ({sortedRows.length})</td>
                  <td className="px-3 py-2.5">{formatNum(Math.round(computed.fleetA.vol))}</td>
                  <td className="px-3 py-2.5 text-on-surface-dim">{formatNum(Math.round(computed.fleetB.vol))}</td>
                  <td className="px-3 py-2.5">{renderDeltaBadge(computed.fleetA.vol, computed.fleetB.vol)}</td>
                  <td className="px-3 py-2.5">100%</td>
                  <td className="px-3 py-2.5">{formatNum(computed.fleetA.refs)}</td>
                  <td className="px-3 py-2.5 text-on-surface-dim">{formatNum(computed.fleetB.refs)}</td>
                  <td className="px-3 py-2.5">{renderDeltaBadge(computed.fleetA.refs, computed.fleetB.refs)}</td>
                  <td className="px-3 py-2.5">—</td>
                  <td className="px-3 py-2.5">{formatNum(Math.round(computed.fleetA.avgVol))}</td>
                  <td className="px-3 py-2.5 text-sky-400">{computed.fleetA.flow > 0 ? Math.round(computed.fleetA.flow) : '—'}</td>
                  <td className="px-3 py-2.5 text-on-surface-dim">{computed.fleetB.flow > 0 ? Math.round(computed.fleetB.flow) : '—'}</td>
                  <td className="px-3 py-2.5">—</td>
                  <td className="px-3 py-2.5">{computed.fleetA.avgOcc > 0 ? `${computed.fleetA.avgOcc.toFixed(1)}m` : '—'}</td>
                  <td className="px-3 py-2.5">{computed.fleetA.occHrs.toFixed(1)}h</td>
                  <td className="px-3 py-2.5">{renderDeltaBadge(computed.fleetA.occHrs, computed.fleetB.occHrs, true)}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
