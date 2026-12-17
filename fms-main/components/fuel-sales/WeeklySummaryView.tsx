import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  BarChart3,
  ChevronDown,
  ChevronRight,
  Download,
  Droplet,
  Info,
  Plane,
  RefreshCw,
  TrendingDown,
  TrendingUp,
  Zap,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import { FlightLog } from '../../types';
import { jetSalesAnalyticsService } from '../../services/jetSalesAnalyticsService';
import {
  CATEGORY_COLORS,
  MONTHS_SHORT,
  WEEKDAYS_SHORT,
  WeeklySummaryRow,
  addDaysIso,
  chartTooltipStyle,
  cleanAdhocCustomerName,
  downloadCsv,
  formatCompactLiters,
  formatLiters,
  formatNum,
  getBaseCustomerName,
  parseIsoUtc,
} from './types';

interface WeeklySummaryViewProps {
  flightLogs: FlightLog[];
}

interface ProcessedWeek {
  weekStart: string;
  label: string;
  totalVol: number;
  totalFlights: number;
  byCategory: Record<string, { vol: number; flights: number }>;
  byCustomer: Record<
    string,
    { vol: number; flights: number; category: string; byFlight: Record<string, { vol: number; count: number }> }
  >;
  prevWeek: ProcessedWeek | null;
  wowChange: number;
  wowPct: number;
  topGainer: { name: string; pct: number; diff: number };
  topLoser: { name: string; pct: number; diff: number };
}

interface FlightMovementRow {
  customer: string;
  flight: string;
  category: string;
  firstVol: number;
  lastVol: number;
  volDiff: number;
  firstCnt: number;
  lastCnt: number;
  cntDiff: number;
  avgFirst: number;
  avgLast: number;
  avgDiff: number;
}

const WS_CATEGORIES = ['International', 'Domestic', 'Ad-hoc & Extra', 'Seaplane', 'Local Sales'];

export const WeeklySummaryView: React.FC<WeeklySummaryViewProps> = ({ flightLogs }) => {
  const [category, setCategory] = useState<string>('All');
  const [customer, setCustomer] = useState<string>('All');
  const [numWeeks, setNumWeeks] = useState<number>(4);
  const [rawRows, setRawRows] = useState<WeeklySummaryRow[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [refreshNonce, setRefreshNonce] = useState<number>(0);

  const [insightsOpen, setInsightsOpen] = useState<boolean>(false);
  const [expandedWeek, setExpandedWeek] = useState<string | null>(null);
  const [expandedHeatmapCust, setExpandedHeatmapCust] = useState<string | null>(null);
  const [cfTab, setCfTab] = useState<'changed' | 'new' | 'lost'>('changed');

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    jetSalesAnalyticsService
      .getWeeklySummary(numWeeks, flightLogs, refreshNonce > 0)
      .then(res => {
        if (!cancelled) setRawRows(res.rows);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [numWeeks, flightLogs, refreshNonce]);

  // Customer dropdown options cascading from category
  const customerOptions = useMemo(() => {
    const s = new Set<string>();
    rawRows.forEach(r => {
      if (category !== 'All' && r.category !== category) return;
      const base = getBaseCustomerName(r.customer, r.category);
      if (base) s.add(base);
    });
    return Array.from(s).sort((a, b) => a.localeCompare(b));
  }, [rawRows, category]);

  useEffect(() => {
    if (customer !== 'All' && !customerOptions.includes(customer)) {
      setCustomer('All');
    }
  }, [customerOptions, customer]);

  // Filtered rows
  const filteredRows = useMemo(() => {
    return rawRows.filter(r => {
      if (category !== 'All' && r.category !== category) return false;
      const base = getBaseCustomerName(r.customer, r.category);
      if (!base) return false;
      if (customer !== 'All' && base !== customer) return false;
      return true;
    });
  }, [rawRows, category, customer]);

  // Build completed weeks (Sunday to Saturday)
  const weeks = useMemo<ProcessedWeek[]>(() => {
    const weekMap: Record<string, ProcessedWeek> = {};

    filteredRows.forEach(r => {
      if (!weekMap[r.weekStart]) {
        const ws = parseIsoUtc(r.weekStart);
        const we = parseIsoUtc(addDaysIso(r.weekStart, 6));
        const lbl = `${String(ws.getUTCDate()).padStart(2, '0')} ${MONTHS_SHORT[ws.getUTCMonth()]} – ${String(
          we.getUTCDate()
        ).padStart(2, '0')} ${MONTHS_SHORT[we.getUTCMonth()]}`;
        weekMap[r.weekStart] = {
          weekStart: r.weekStart,
          label: lbl,
          totalVol: 0,
          totalFlights: 0,
          byCategory: {},
          byCustomer: {},
          prevWeek: null,
          wowChange: 0,
          wowPct: 0,
          topGainer: { name: '-', pct: 0, diff: 0 },
          topLoser: { name: '-', pct: 0, diff: 0 },
        };
      }
      const w = weekMap[r.weekStart];
      w.totalVol += r.vol;
      w.totalFlights += r.flights;

      if (!w.byCategory[r.category]) w.byCategory[r.category] = { vol: 0, flights: 0 };
      w.byCategory[r.category].vol += r.vol;
      w.byCategory[r.category].flights += r.flights;

      const baseCust = getBaseCustomerName(r.customer, r.category);
      if (!w.byCustomer[baseCust]) {
        w.byCustomer[baseCust] = { vol: 0, flights: 0, category: r.category, byFlight: {} };
      }
      w.byCustomer[baseCust].vol += r.vol;
      w.byCustomer[baseCust].flights += r.flights;

      if (baseCust === 'EXTRA / ADHOC FLIGHTS') {
        const cleanLabel = cleanAdhocCustomerName(r.customer);
        if (!w.byCustomer[baseCust].byFlight[cleanLabel]) {
          w.byCustomer[baseCust].byFlight[cleanLabel] = { vol: 0, count: 0 };
        }
        w.byCustomer[baseCust].byFlight[cleanLabel].vol += r.vol;
        w.byCustomer[baseCust].byFlight[cleanLabel].count += r.flights;
      } else if (r.details) {
        r.details.split('||').forEach(item => {
          const [fNumRaw, fVolRaw] = item.split('::');
          const fNum = fNumRaw || 'Unknown';
          const fVol = parseFloat(fVolRaw || '0') || 0;
          if (!w.byCustomer[baseCust].byFlight[fNum]) {
            w.byCustomer[baseCust].byFlight[fNum] = { vol: 0, count: 0 };
          }
          w.byCustomer[baseCust].byFlight[fNum].vol += fVol;
          w.byCustomer[baseCust].byFlight[fNum].count += 1;
        });
      }
    });

    const sorted = Object.values(weekMap).sort((a, b) => a.weekStart.localeCompare(b.weekStart));
    for (let i = 0; i < sorted.length; i++) {
      const w = sorted[i];
      w.prevWeek = i > 0 ? sorted[i - 1] : null;
      if (w.prevWeek) {
        w.wowChange = w.totalVol - w.prevWeek.totalVol;
        w.wowPct = w.prevWeek.totalVol > 0 ? (w.wowChange / w.prevWeek.totalVol) * 100 : 0;

        let topG = { name: '-', pct: 0, diff: 0 };
        let topL = { name: '-', pct: 0, diff: 0 };
        const allCusts = new Set([...Object.keys(w.byCustomer), ...Object.keys(w.prevWeek.byCustomer)]);
        allCusts.forEach(cName => {
          const currV = w.byCustomer[cName]?.vol || 0;
          const prevV = w.prevWeek!.byCustomer[cName]?.vol || 0;
          const diff = currV - prevV;
          const pct = prevV > 0 ? (diff / prevV) * 100 : currV > 0 ? 100 : 0;
          if (diff > topG.diff) topG = { name: cName, pct, diff };
          if (diff < topL.diff) topL = { name: cName, pct, diff };
        });
        w.topGainer = topG;
        w.topLoser = topL;
      }
    }

    return sorted.slice(-numWeeks);
  }, [filteredRows, numWeeks]);

  // ── KPIs ──────────────────────────────────────────────────────────────────
  const kpis = useMemo(() => {
    if (weeks.length === 0) return null;
    const latest = weeks[weeks.length - 1];
    const avgWeeklyVol = weeks.reduce((s, w) => s + w.totalVol, 0) / weeks.length;

    const latestUplift = latest.totalFlights > 0 ? latest.totalVol / latest.totalFlights : 0;
    const prevUplift =
      latest.prevWeek && latest.prevWeek.totalFlights > 0
        ? latest.prevWeek.totalVol / latest.prevWeek.totalFlights
        : 0;
    const upliftPct = prevUplift > 0 ? ((latestUplift - prevUplift) / prevUplift) * 100 : 0;

    let biggestSpike: { pct: number; detail: string } = { pct: -Infinity, detail: 'No positive WoW spike' };
    let biggestDrop: { val: string; detail: string } = { val: '—', detail: 'No WoW drop' };
    let worstWeekPct = Infinity;
    let worstWeekDetail = '';

    weeks.forEach(w => {
      if (w.prevWeek && w.wowChange > 0 && w.wowPct > biggestSpike.pct) {
        biggestSpike = { pct: w.wowPct, detail: `${w.label} — ${w.topGainer.name}` };
      }
      if (w.prevWeek && w.wowChange < 0 && w.wowPct < worstWeekPct) {
        worstWeekPct = w.wowPct;
        worstWeekDetail = `${w.label} — ${w.topLoser.name}`;
      }
    });

    if (worstWeekPct < Infinity) {
      biggestDrop = { val: `${worstWeekPct.toFixed(1)}%`, detail: worstWeekDetail };
    } else {
      // Fallback to steepest customer decline across period
      let worstCust = { name: '-', diff: 0, pct: 0 };
      weeks.forEach(w => {
        if (w.topLoser.diff < worstCust.diff) worstCust = w.topLoser;
      });
      if (worstCust.diff < 0) {
        biggestDrop = {
          val: formatLiters(worstCust.diff),
          detail: `${worstCust.name} (${worstCust.pct.toFixed(1)}%)`,
        };
      }
    }

    return {
      latest,
      avgWeeklyVol,
      latestUplift,
      upliftPct,
      biggestSpike: biggestSpike.pct > -Infinity ? { val: `+${biggestSpike.pct.toFixed(1)}%`, detail: biggestSpike.detail } : { val: '—', detail: biggestSpike.detail },
      biggestDrop,
    };
  }, [weeks]);

  // ── Latest Week Trend Drivers (Top 6 Gainers & Decliners) ─────────────────
  const trendDrivers = useMemo(() => {
    if (weeks.length === 0) return { gainers: [], losers: [], label: '' };
    const latest = weeks[weeks.length - 1];
    const prev = latest.prevWeek;
    if (!prev) return { gainers: [], losers: [], label: latest.label };

    const allCusts = new Set([...Object.keys(latest.byCustomer), ...Object.keys(prev.byCustomer)]);
    const changes = Array.from(allCusts).map(cust => {
      const currV = latest.byCustomer[cust]?.vol || 0;
      const prevV = prev.byCustomer[cust]?.vol || 0;
      const diff = currV - prevV;
      const pct = prevV > 0 ? (diff / prevV) * 100 : currV > 0 ? 100 : 0;
      return { cust, currV, prevV, diff, pct };
    });

    const totalGain = changes.filter(c => c.diff > 0).reduce((s, c) => s + c.diff, 0);
    const totalLoss = changes.filter(c => c.diff < 0).reduce((s, c) => s + c.diff, 0);

    return {
      label: `Latest Week (${latest.label}) vs Previous Week (${prev.label})`,
      gainers: changes
        .filter(c => c.diff > 0)
        .sort((a, b) => b.diff - a.diff)
        .slice(0, 6)
        .map(g => ({ ...g, share: totalGain > 0 ? Math.round((g.diff / totalGain) * 100) : 0 })),
      losers: changes
        .filter(c => c.diff < 0)
        .sort((a, b) => a.diff - b.diff)
        .slice(0, 6)
        .map(l => ({ ...l, share: totalLoss < 0 ? Math.round((l.diff / totalLoss) * 100) : 0 })),
    };
  }, [weeks]);

  // ── Charts Data ───────────────────────────────────────────────────────────
  const stackedWeeklyData = useMemo(() => {
    return weeks.map(w => {
      const row: any = { week: w.label, total: Math.round(w.totalVol) };
      WS_CATEGORIES.forEach(c => {
        row[c] = Math.round(w.byCategory[c]?.vol || 0);
      });
      return row;
    });
  }, [weeks]);

  const categoryMixData = useMemo(() => {
    const sums: Record<string, number> = {};
    weeks.forEach(w => {
      Object.entries(w.byCategory).forEach(([cat, st]) => {
        sums[cat] = (sums[cat] || 0) + st.vol;
      });
    });
    const total = Object.values(sums).reduce((s, v) => s + v, 0);
    return WS_CATEGORIES.map(c => ({
      name: c,
      value: Math.round(sums[c] || 0),
      pct: total > 0 ? ((sums[c] || 0) / total) * 100 : 0,
      color: CATEGORY_COLORS[c] || '#94a3b8',
    })).filter(x => x.value > 0);
  }, [weeks]);

  const dowProfileData = useMemo(() => {
    const shownWeekStarts = new Set(weeks.map(w => w.weekStart));
    const dayTotalsByDate: Record<string, number> = {};
    filteredRows.forEach(r => {
      if (!shownWeekStarts.has(r.weekStart)) return;
      dayTotalsByDate[r.date] = (dayTotalsByDate[r.date] || 0) + r.vol;
    });
    const dowSum = Array(7).fill(0);
    const dowCnt = Array(7).fill(0);
    Object.entries(dayTotalsByDate).forEach(([dStr, vol]) => {
      const dow = parseIsoUtc(dStr).getUTCDay();
      dowSum[dow] += vol;
      dowCnt[dow] += 1;
    });
    return WEEKDAYS_SHORT.map((day, idx) => ({
      day,
      avgVol: dowCnt[idx] > 0 ? Math.round(dowSum[idx] / dowCnt[idx]) : 0,
      totalVol: Math.round(dowSum[idx]),
    }));
  }, [weeks, filteredRows]);

  const upliftComboData = useMemo(() => {
    return weeks.map(w => ({
      week: w.label,
      flights: w.totalFlights,
      avgUplift: w.totalFlights > 0 ? Math.round(w.totalVol / w.totalFlights) : 0,
    }));
  }, [weeks]);

  // ── Customer Heatmap ──────────────────────────────────────────────────────
  const heatmapData = useMemo(() => {
    const custTotals: Record<string, number> = {};
    let maxCellVol = 0;

    weeks.forEach(w => {
      Object.entries(w.byCustomer).forEach(([cust, obj]) => {
        custTotals[cust] = (custTotals[cust] || 0) + obj.vol;
        if (obj.vol > maxCellVol) maxCellVol = obj.vol;
      });
    });

    const rows = Object.entries(custTotals)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 35)
      .map(([cust, periodTotal]) => {
        const weekCells = weeks.map((w, idx) => {
          const vol = w.byCustomer[cust]?.vol || 0;
          const prevV = idx > 0 ? weeks[idx - 1].byCustomer[cust]?.vol || 0 : 0;
          const wowPct = idx > 0 && prevV > 0 ? ((vol - prevV) / prevV) * 100 : null;
          return { weekStart: w.weekStart, vol, wowPct };
        });

        // Collect child flights for expandable heatmap row
        const flightTotals: Record<string, number> = {};
        weeks.forEach(w => {
          const bf = w.byCustomer[cust]?.byFlight || {};
          Object.entries(bf).forEach(([flt, st]) => {
            flightTotals[flt] = (flightTotals[flt] || 0) + st.vol;
          });
        });
        const flights = Object.entries(flightTotals)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 12)
          .map(([flt, total]) => ({
            flight: flt,
            total,
            cells: weeks.map(w => w.byCustomer[cust]?.byFlight?.[flt]?.vol || 0),
          }));

        return { customer: cust, periodTotal, weekCells, flights };
      });

    return { rows, maxCellVol };
  }, [weeks]);

  // ── Contributing Factors: Flight Movements, Waterfall, Scatter & Insights ─
  const contributingFactors = useMemo(() => {
    if (weeks.length < 2) {
      return {
        changedFlights: [] as FlightMovementRow[],
        newRoutes: [] as FlightMovementRow[],
        lostRoutes: [] as FlightMovementRow[],
        waterfall: [] as Array<{ customer: string; shortName: string; delta: number }>,
        scatterPos: [] as any[],
        scatterNeg: [] as any[],
        insights: [] as Array<{ tone: 'up' | 'down' | 'info' | 'warn'; html: string }>,
        periodLabel: '',
      };
    }

    const lastWeek = weeks[weeks.length - 1];
    const prevWeeks = weeks.slice(0, weeks.length - 1);
    const prevCount = prevWeeks.length;

    const allCusts = new Set<string>();
    weeks.forEach(w => Object.keys(w.byCustomer).forEach(c => allCusts.add(c)));

    const changedFlights: FlightMovementRow[] = [];
    const newRoutes: FlightMovementRow[] = [];
    const lostRoutes: FlightMovementRow[] = [];
    const custDeltas: Array<{ customer: string; delta: number; flightDiff: number; upliftDiff: number }> = [];

    allCusts.forEach(cust => {
      const lastCust = lastWeek.byCustomer[cust] || { vol: 0, flights: 0, category: '', byFlight: {} };
      let cat = lastCust.category || '';
      if (!cat) {
        for (const pw of prevWeeks) {
          if (pw.byCustomer[cust]?.category) {
            cat = pw.byCustomer[cust].category;
            break;
          }
        }
      }

      const prevVolSum = prevWeeks.reduce((s, w) => s + (w.byCustomer[cust]?.vol || 0), 0);
      const prevFltSum = prevWeeks.reduce((s, w) => s + (w.byCustomer[cust]?.flights || 0), 0);
      const prevVolAvg = prevVolSum / prevCount;
      const prevFltAvg = prevFltSum / prevCount;
      const volDiff = lastCust.vol - prevVolAvg;
      const flightDiff = parseFloat((lastCust.flights - prevFltAvg).toFixed(1));
      const avgLast = lastCust.flights > 0 ? lastCust.vol / lastCust.flights : 0;
      const avgPrev = prevFltSum > 0 ? prevVolSum / prevFltSum : 0;
      const upliftDiff = Math.round(avgLast - avgPrev);

      if (Math.abs(volDiff) > 1) {
        custDeltas.push({ customer: cust, delta: Math.round(volDiff), flightDiff, upliftDiff });
      }

      // Per-flight movement analysis
      const prevFlightStats: Record<string, { volSum: number; countSum: number }> = {};
      prevWeeks.forEach(w => {
        const bf = w.byCustomer[cust]?.byFlight || {};
        Object.entries(bf).forEach(([flt, st]) => {
          if (!prevFlightStats[flt]) prevFlightStats[flt] = { volSum: 0, countSum: 0 };
          prevFlightStats[flt].volSum += st.vol;
          prevFlightStats[flt].countSum += st.count;
        });
      });

      const allFlights = new Set([...Object.keys(prevFlightStats), ...Object.keys(lastCust.byFlight || {})]);
      allFlights.forEach(flt => {
        const pStat = prevFlightStats[flt];
        const fLast = lastCust.byFlight?.[flt];
        const hasPrev = !!pStat && pStat.countSum > 0;
        const hasLast = !!fLast && fLast.count > 0;

        const prevV = hasPrev ? pStat.volSum / prevCount : 0;
        const prevC = hasPrev ? pStat.countSum / prevCount : 0;
        const prevU = hasPrev ? pStat.volSum / pStat.countSum : 0;
        const lastV = hasLast ? fLast.vol : 0;
        const lastC = hasLast ? fLast.count : 0;
        const lastU = hasLast ? fLast.vol / fLast.count : 0;

        if (hasPrev && hasLast) {
          const vd = lastV - prevV;
          const ad = lastU - prevU;
          if (Math.abs(vd) > 0 || Math.abs(ad) > 10) {
            changedFlights.push({
              customer: cust,
              flight: flt,
              category: cat,
              firstVol: prevV,
              lastVol: lastV,
              volDiff: vd,
              firstCnt: prevC,
              lastCnt: lastC,
              cntDiff: lastC - prevC,
              avgFirst: prevU,
              avgLast: lastU,
              avgDiff: ad,
            });
          }
        } else if (!hasPrev && hasLast) {
          newRoutes.push({
            customer: cust,
            flight: flt,
            category: cat,
            firstVol: 0,
            lastVol: lastV,
            volDiff: lastV,
            firstCnt: 0,
            lastCnt: lastC,
            cntDiff: lastC,
            avgFirst: 0,
            avgLast: lastU,
            avgDiff: lastU,
          });
        } else if (hasPrev && !hasLast) {
          lostRoutes.push({
            customer: cust,
            flight: flt,
            category: cat,
            firstVol: prevV,
            lastVol: 0,
            volDiff: -prevV,
            firstCnt: prevC,
            lastCnt: 0,
            cntDiff: -prevC,
            avgFirst: prevU,
            avgLast: 0,
            avgDiff: -prevU,
          });
        }
      });
    });

    changedFlights.sort((a, b) => Math.abs(b.volDiff) - Math.abs(a.volDiff));
    newRoutes.sort((a, b) => b.lastVol - a.lastVol);
    lostRoutes.sort((a, b) => a.volDiff - b.volDiff);

    const posDeltas = custDeltas.filter(c => c.delta > 0).sort((a, b) => b.delta - a.delta).slice(0, 10);
    const negDeltas = custDeltas.filter(c => c.delta < 0).sort((a, b) => a.delta - b.delta).slice(0, 10).reverse();
    const waterfall = [...posDeltas, ...negDeltas].map(c => ({
      customer: c.customer,
      shortName: c.customer.length > 18 ? `${c.customer.slice(0, 17)}…` : c.customer,
      delta: c.delta,
    }));

    const scatterPos = custDeltas
      .filter(c => c.delta >= 0)
      .map(c => ({ x: c.flightDiff, y: c.upliftDiff, z: Math.abs(c.delta), customer: c.customer, delta: c.delta }));
    const scatterNeg = custDeltas
      .filter(c => c.delta < 0)
      .map(c => ({ x: c.flightDiff, y: c.upliftDiff, z: Math.abs(c.delta), customer: c.customer, delta: c.delta }));

    // Automated Executive Insights
    const prevAvgVol = prevWeeks.reduce((s, w) => s + w.totalVol, 0) / prevCount;
    const prevAvgFlights = prevWeeks.reduce((s, w) => s + w.totalFlights, 0) / prevCount;
    const totalDiff = lastWeek.totalVol - prevAvgVol;
    const totalPct = prevAvgVol > 0 ? (totalDiff / prevAvgVol) * 100 : 0;
    const fltDiff = lastWeek.totalFlights - prevAvgFlights;
    const fltPct = prevAvgFlights > 0 ? (fltDiff / prevAvgFlights) * 100 : 0;
    const avgUpliftPrev = prevAvgFlights > 0 ? prevAvgVol / prevAvgFlights : 0;
    const avgUpliftLast = lastWeek.totalFlights > 0 ? lastWeek.totalVol / lastWeek.totalFlights : 0;
    const upliftChange = avgUpliftLast - avgUpliftPrev;
    const upliftPct = avgUpliftPrev > 0 ? (upliftChange / avgUpliftPrev) * 100 : 0;

    const baselineLbl =
      prevCount === 1 ? `previous week (${prevWeeks[0].label})` : `prior ${prevCount}-wk average`;

    const insights: Array<{ tone: 'up' | 'down' | 'info' | 'warn'; html: string }> = [
      {
        tone: totalDiff >= 0 ? 'up' : 'down',
        html: `Overall Volume: Latest week (${lastWeek.label}) changed by ${totalDiff >= 0 ? '+' : ''}${formatLiters(
          totalDiff
        )} (${totalPct >= 0 ? '+' : ''}${totalPct.toFixed(1)}%) vs ${baselineLbl}.`,
      },
    ];

    if (lastWeek.prevWeek) {
      const wDiff = lastWeek.totalVol - lastWeek.prevWeek.totalVol;
      const wFltDiff = lastWeek.totalFlights - lastWeek.prevWeek.totalFlights;
      insights.push({
        tone: 'info',
        html: `Latest WoW Shift: ${wDiff >= 0 ? '+' : ''}${formatLiters(wDiff)} (${lastWeek.wowPct >= 0 ? '+' : ''}${lastWeek.wowPct.toFixed(
          1
        )}%) vs ${lastWeek.prevWeek.label}, driven by ${wFltDiff >= 0 ? '+' : ''}${wFltDiff} movements.`,
      });
    }

    const freqContrib = fltDiff * avgUpliftPrev;
    const upliftContrib = upliftChange * lastWeek.totalFlights;
    if (Math.abs(fltDiff) > 0 || Math.abs(upliftChange) > 100) {
      if (Math.abs(freqContrib) >= Math.abs(upliftContrib)) {
        insights.push({
          tone: fltDiff >= 0 ? 'up' : 'down',
          html: `Primary Volume Driver: Flight Frequency (${fltDiff >= 0 ? '+' : ''}${fltDiff.toFixed(
            1
          )} movements, ${fltPct >= 0 ? '+' : ''}${fltPct.toFixed(1)}%), while avg uplift shifted ${
            upliftChange >= 0 ? '+' : ''
          }${formatLiters(upliftChange)}/flt.`,
        });
      } else {
        insights.push({
          tone: upliftChange >= 0 ? 'up' : 'down',
          html: `Primary Volume Driver: Payload Uplift per Flight (${upliftPct >= 0 ? '+' : ''}${upliftPct.toFixed(
            1
          )}% to ${formatLiters(avgUpliftLast)}/flt), with flight count changing by ${fltDiff >= 0 ? '+' : ''}${fltDiff.toFixed(1)}.`,
        });
      }
    }

    if (newRoutes.length > 0) {
      const newVol = newRoutes.reduce((s, r) => s + r.lastVol, 0);
      const topNew = newRoutes
        .slice(0, 4)
        .map(r => `${r.customer} (${r.flight})`)
        .join(', ');
      insights.push({
        tone: 'up',
        html: `${newRoutes.length} New Route${newRoutes.length > 1 ? 's' : ''} appeared, adding +${formatLiters(newVol)}. Top: ${topNew}.`,
      });
    }
    if (lostRoutes.length > 0) {
      const lostVol = lostRoutes.reduce((s, r) => s + Math.abs(r.volDiff), 0);
      const topLost = lostRoutes
        .slice(0, 4)
        .map(r => `${r.customer} (${r.flight})`)
        .join(', ');
      insights.push({
        tone: 'warn',
        html: `${lostRoutes.length} Route${lostRoutes.length > 1 ? 's' : ''} dropped, reducing volume by -${formatLiters(lostVol)}. Top: ${topLost}.`,
      });
    }

    return {
      changedFlights,
      newRoutes,
      lostRoutes,
      waterfall,
      scatterPos,
      scatterNeg,
      insights,
      periodLabel: `${lastWeek.label} vs ${baselineLbl}`,
    };
  }, [weeks]);

  const handleExportCsv = () => {
    const headers = ['Week Start', 'Week Label', 'Total Volume (L)', 'WoW Change (L)', 'WoW %', 'Flights', 'Avg Uplift (L)', 'Top Gainer', 'Top Loser'];
    const rows = weeks.map(w => [
      w.weekStart,
      w.label,
      Math.round(w.totalVol),
      Math.round(w.wowChange),
      w.wowPct.toFixed(1),
      w.totalFlights,
      w.totalFlights > 0 ? Math.round(w.totalVol / w.totalFlights) : 0,
      w.topGainer.name,
      w.topLoser.name,
    ]);
    downloadCsv(`jet_a1_weekly_summary_${numWeeks}wks.csv`, headers, rows);
  };

  const activeMovementList =
    cfTab === 'changed'
      ? contributingFactors.changedFlights
      : cfTab === 'new'
      ? contributingFactors.newRoutes
      : contributingFactors.lostRoutes;

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* Header + Filter Controls */}
      <div className="card-premium p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-outline/40 pb-3.5">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-xl bg-sky-500/15 text-sky-400 border border-sky-500/25 shrink-0">
              <TrendingUp className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-black text-on-surface uppercase tracking-tight leading-snug">
                Weekly Summary Intelligence
              </h2>
              <p className="text-xs font-medium text-on-surface-dim mt-0.5 leading-snug">
                Completed Sunday–Saturday week-on-week executive performance &amp; contributing factors
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={handleExportCsv}
              className="px-3 py-1.5 rounded-lg bg-surface-dim hover-kinetic-gradient border border-outline/50 text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> CSV
            </button>
            <button
              onClick={() => setRefreshNonce(n => n + 1)}
              className="px-3 py-1.5 rounded-lg kinetic-gradient text-white text-[11px] font-black uppercase tracking-wider flex items-center gap-1.5 shadow cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} /> Refresh
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-[11px] font-extrabold uppercase tracking-wider text-on-surface-dim mb-1">
              Category
            </label>
            <select
              value={category}
              onChange={e => setCategory(e.target.value)}
              className="w-full px-3 py-2 bg-surface-container-lowest border border-outline rounded-lg text-xs font-bold uppercase cursor-pointer"
            >
              <option value="All">All Categories</option>
              {WS_CATEGORIES.map(c => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-extrabold uppercase tracking-wider text-on-surface-dim mb-1">
              Customer / Airline
            </label>
            <select
              value={customer}
              onChange={e => setCustomer(e.target.value)}
              className="w-full px-3 py-2 bg-surface-container-lowest border border-outline rounded-lg text-xs font-bold uppercase cursor-pointer"
            >
              <option value="All">All Customers ({customerOptions.length})</option>
              {customerOptions.map(c => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-extrabold uppercase tracking-wider text-on-surface-dim mb-1">
              Completed Weeks Window
            </label>
            <select
              value={numWeeks}
              onChange={e => setNumWeeks(parseInt(e.target.value, 10))}
              className="w-full px-3 py-2 bg-surface-container-lowest border border-outline rounded-lg text-xs font-bold uppercase cursor-pointer"
            >
              {[2, 3, 4, 8, 12, 16].map(n => (
                <option key={n} value={n}>
                  Last {n} Completed Weeks
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Collapsible Executive Insights Banner */}
      {contributingFactors.insights.length > 0 && (
        <div className="card-premium p-4 border-l-4 border-l-sky-500 bg-gradient-to-r from-sky-500/[0.08] via-surface-dim/40 to-transparent border border-sky-500/20">
          <button
            type="button"
            onClick={() => setInsightsOpen(o => !o)}
            className="w-full flex items-center justify-between gap-3 text-left cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="p-1.5 rounded-lg bg-sky-500/15 text-sky-400 border border-sky-500/25 shrink-0">
                <Info className="w-4 h-4" />
              </div>
              <span className="text-xs sm:text-sm font-black uppercase tracking-wider text-on-surface truncate">
                Contributing Factors &amp; Key Findings
              </span>
              <span className="text-[11px] font-mono font-bold px-2.5 py-0.5 rounded-full bg-sky-500/15 text-sky-400 border border-sky-500/25 hidden sm:inline shrink-0">
                {contributingFactors.periodLabel}
              </span>
            </div>
            <ChevronDown
              className={`w-4 h-4 text-sky-400 shrink-0 transition-transform duration-200 ${insightsOpen ? '' : '-rotate-90'}`}
            />
          </button>
          {insightsOpen && (
            <div className="mt-3 pt-3 border-t border-outline/40 space-y-2 text-xs sm:text-[13px] text-on-surface">
              {contributingFactors.insights.map((ins, idx) => (
                <div key={idx} className="flex items-start gap-2.5">
                  <span
                    className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${
                      ins.tone === 'up'
                        ? 'bg-emerald-500'
                        : ins.tone === 'down'
                        ? 'bg-rose-500'
                        : ins.tone === 'warn'
                        ? 'bg-amber-500'
                        : 'bg-sky-500'
                    }`}
                  />
                  <span className="leading-relaxed font-medium">{ins.html}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 6 Executive KPI Cards (Vibrant Color-Coded Cards) */}
      {kpis ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3.5">
          <div className="card-premium p-4 sm:p-5 bg-gradient-to-br from-sky-500/[0.12] via-surface-dim/50 to-transparent border border-sky-500/25 border-l-4 border-l-sky-500 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-sky-400">
                Latest Week Vol
              </span>
              <div className="p-1.5 rounded-lg bg-sky-500/15 text-sky-400 border border-sky-500/25 shrink-0">
                <Droplet className="w-3.5 h-3.5" />
              </div>
            </div>
            <p className="text-xl sm:text-2xl font-black font-mono text-on-surface my-2 tracking-tight">
              {formatLiters(kpis.latest.totalVol)}
            </p>
            <span
              className={`text-xs font-mono font-bold ${
                kpis.latest.wowPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {kpis.latest.wowPct >= 0 ? '▲ +' : '▼ '}
              {kpis.latest.wowPct.toFixed(1)}% WoW
            </span>
          </div>

          <div className="card-premium p-4 sm:p-5 bg-gradient-to-br from-indigo-500/[0.12] via-surface-dim/50 to-transparent border border-indigo-500/25 border-l-4 border-l-indigo-500 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-indigo-400">
                Avg Weekly Vol
              </span>
              <div className="p-1.5 rounded-lg bg-indigo-500/15 text-indigo-400 border border-indigo-500/25 shrink-0">
                <BarChart3 className="w-3.5 h-3.5" />
              </div>
            </div>
            <p className="text-xl sm:text-2xl font-black font-mono text-on-surface my-2 tracking-tight">
              {formatLiters(kpis.avgWeeklyVol)}
            </p>
            <span className="text-xs font-semibold text-on-surface-dim">Across {weeks.length} completed wks</span>
          </div>

          <div className="card-premium p-4 sm:p-5 bg-gradient-to-br from-cyan-500/[0.12] via-surface-dim/50 to-transparent border border-cyan-500/25 border-l-4 border-l-cyan-400 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-cyan-400">
                Avg Uplift / Flt
              </span>
              <div className="p-1.5 rounded-lg bg-cyan-500/15 text-cyan-400 border border-cyan-500/25 shrink-0">
                <Plane className="w-3.5 h-3.5" />
              </div>
            </div>
            <p className="text-xl sm:text-2xl font-black font-mono text-on-surface my-2 tracking-tight">
              {formatLiters(kpis.latestUplift)}
            </p>
            <span
              className={`text-xs font-mono font-bold ${
                kpis.upliftPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {kpis.upliftPct >= 0 ? '▲ +' : '▼ '}
              {kpis.upliftPct.toFixed(1)}% vs prev wk
            </span>
          </div>

          <div className="card-premium p-4 sm:p-5 bg-gradient-to-br from-emerald-500/[0.12] via-surface-dim/50 to-transparent border border-emerald-500/25 border-l-4 border-l-emerald-500 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-400">
                Top Growth Driver
              </span>
              <div className="p-1.5 rounded-lg bg-emerald-500/15 text-emerald-400 border border-emerald-500/25 shrink-0">
                <ArrowUpRight className="w-3.5 h-3.5" />
              </div>
            </div>
            <p className="text-sm sm:text-base font-black uppercase text-emerald-400 my-2 truncate" title={kpis.latest.topGainer.name}>
              {kpis.latest.topGainer.diff > 0 ? kpis.latest.topGainer.name : 'None'}
            </p>
            <span className="text-xs font-mono font-semibold text-on-surface-dim truncate">
              {kpis.latest.topGainer.diff > 0
                ? `+${formatLiters(kpis.latest.topGainer.diff)} (+${kpis.latest.topGainer.pct.toFixed(1)}%)`
                : 'No positive mover'}
            </span>
          </div>

          <div className="card-premium p-4 sm:p-5 bg-gradient-to-br from-teal-500/[0.12] via-surface-dim/50 to-transparent border border-teal-500/25 border-l-4 border-l-teal-500 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-teal-400">
                Biggest Spike
              </span>
              <div className="p-1.5 rounded-lg bg-teal-500/15 text-teal-400 border border-teal-500/25 shrink-0">
                <TrendingUp className="w-3.5 h-3.5" />
              </div>
            </div>
            <p className="text-xl sm:text-2xl font-black font-mono text-emerald-400 my-2 tracking-tight">
              {kpis.biggestSpike.val}
            </p>
            <span className="text-xs font-medium text-on-surface-dim truncate" title={kpis.biggestSpike.detail}>
              {kpis.biggestSpike.detail}
            </span>
          </div>

          <div className="card-premium p-4 sm:p-5 bg-gradient-to-br from-rose-500/[0.12] via-surface-dim/50 to-transparent border border-rose-500/25 border-l-4 border-l-rose-500 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-rose-400">
                Biggest Drop
              </span>
              <div className="p-1.5 rounded-lg bg-rose-500/15 text-rose-400 border border-rose-500/25 shrink-0">
                <TrendingDown className="w-3.5 h-3.5" />
              </div>
            </div>
            <p className="text-xl sm:text-2xl font-black font-mono text-rose-400 my-2 tracking-tight">
              {kpis.biggestDrop.val}
            </p>
            <span className="text-xs font-medium text-on-surface-dim truncate" title={kpis.biggestDrop.detail}>
              {kpis.biggestDrop.detail}
            </span>
          </div>
        </div>
      ) : (
        <div className="card-premium p-8 text-center text-xs font-bold text-on-surface-dim">
          {isLoading ? 'Loading completed weekly summaries from BigQuery…' : 'No completed week data available for this selection.'}
        </div>
      )}

      {/* Latest Week Trend Drivers */}
      {weeks.length >= 2 && (
        <div className="card-premium p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider text-on-surface flex items-center gap-2">
              <Zap className="w-4 h-4 text-primary" /> Latest Week Trend Drivers
            </h3>
            <span className="text-xs font-mono text-on-surface-dim">{trendDrivers.label}</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-xl bg-gradient-to-br from-emerald-500/[0.08] via-surface-dim/30 to-transparent border border-emerald-500/25 p-4">
              <h4 className="text-xs font-black uppercase tracking-wider text-emerald-400 mb-2.5">
                ▲ Top Volume Gainers
              </h4>
              <div className="divide-y divide-outline/30 text-xs">
                {trendDrivers.gainers.map(g => (
                  <div key={g.cust} className="py-1.5 flex items-center justify-between gap-2">
                    <span className="font-bold truncate">{g.cust}</span>
                    <span className="font-mono font-bold text-emerald-400 shrink-0">
                      +{formatLiters(g.diff)}{' '}
                      <span className="text-[10px] text-on-surface-dim font-normal">
                        (+{g.pct.toFixed(1)}% · {g.share}% share)
                      </span>
                    </span>
                  </div>
                ))}
                {trendDrivers.gainers.length === 0 && (
                  <div className="py-2 text-on-surface-dim text-[11px]">No major gainers this week.</div>
                )}
              </div>
            </div>

            <div className="rounded-xl bg-gradient-to-br from-rose-500/[0.08] via-surface-dim/30 to-transparent border border-rose-500/25 p-4">
              <h4 className="text-xs font-black uppercase tracking-wider text-rose-400 mb-2.5">
                ▼ Top Volume Decline Drivers
              </h4>
              <div className="divide-y divide-outline/30 text-xs">
                {trendDrivers.losers.map(l => (
                  <div key={l.cust} className="py-1.5 flex items-center justify-between gap-2">
                    <span className="font-bold truncate">{l.cust}</span>
                    <span className="font-mono font-bold text-rose-400 shrink-0">
                      {formatLiters(l.diff)}{' '}
                      <span className="text-[10px] text-on-surface-dim font-normal">
                        ({l.pct.toFixed(1)}% · {l.share}% share)
                      </span>
                    </span>
                  </div>
                ))}
                {trendDrivers.losers.length === 0 && (
                  <div className="py-2 text-on-surface-dim text-[11px]">No major declines this week.</div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Main Charts Row: Weekly Stacked + Category Mix Donut */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="card-premium p-5 lg:col-span-2">
          <h3 className="text-xs font-black uppercase tracking-wider mb-4">Weekly Volume by Category</h3>
          <div className="h-[300px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stackedWeeklyData}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline-variant)" />
                <XAxis dataKey="week" tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={formatCompactLiters} tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <Tooltip {...chartTooltipStyle} formatter={(v: any, n: any) => [formatLiters(Number(v)), n]} />
                <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 900 }} />
                {WS_CATEGORIES.map(c => (
                  <Bar key={c} isAnimationActive={false} dataKey={c} stackId="wk" fill={CATEGORY_COLORS[c]} />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card-premium p-5 flex flex-col justify-between">
          <h3 className="text-xs font-black uppercase tracking-wider mb-2">Category Mix</h3>
          <div className="h-[210px]">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={categoryMixData} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={52} outerRadius={78} paddingAngle={3}>
                  {categoryMixData.map((entry, idx) => (
                    <Cell key={idx} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip {...chartTooltipStyle} formatter={(v: any, n: any) => [formatLiters(Number(v)), n]} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="space-y-1.5 border-t border-outline/40 pt-3">
            {categoryMixData.map(item => (
              <div key={item.name} className="flex items-center justify-between text-xs font-bold">
                <span className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: item.color }} />
                  <span className="uppercase">{item.name}</span>
                </span>
                <span className="font-mono text-on-surface-dim">
                  {formatCompactLiters(item.value)} L ({item.pct.toFixed(1)}%)
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Day of Week Profile & Flights vs Avg Uplift */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="card-premium p-5">
          <h3 className="text-xs font-black uppercase tracking-wider mb-4">Day-of-Week Sales Profile (Avg Daily)</h3>
          <div className="h-[260px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dowProfileData}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline-variant)" />
                <XAxis dataKey="day" tick={{ fontSize: 10, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={formatCompactLiters} tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <Tooltip {...chartTooltipStyle} formatter={(v: any) => [formatLiters(Number(v)), 'Avg Daily Vol']} />
                <Bar isAnimationActive={false} dataKey="avgVol" name="Avg Daily Volume" fill="#0ea5e9" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card-premium p-5">
          <h3 className="text-xs font-black uppercase tracking-wider mb-4">Flight Count vs Avg Uplift per Flight</h3>
          <div className="h-[260px]">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={upliftComboData}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline-variant)" />
                <XAxis dataKey="week" tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <YAxis yAxisId="left" tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <YAxis yAxisId="right" orientation="right" tickFormatter={formatCompactLiters} tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <Tooltip
                  {...chartTooltipStyle}
                  formatter={(v: any, n: any) => [String(n).includes('Uplift') ? formatLiters(Number(v)) : formatNum(Number(v)), n]}
                />
                <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 900 }} />
                <Bar isAnimationActive={false} yAxisId="left" dataKey="flights" name="Unique Flights" fill="#6366f1" fillOpacity={0.75} radius={[6, 6, 0, 0]} />
                <Line isAnimationActive={false} yAxisId="right" type="monotone" dataKey="avgUplift" name="Avg Uplift (L/flt)" stroke="#f59e0b" strokeWidth={2.4} dot={{ r: 3.5 }} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Expandable Week-on-Week Breakdown Table */}
      <div className="card-premium overflow-hidden">
        <div className="px-5 py-3.5 border-b border-outline bg-surface-dim/40 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider">Week-on-Week Breakdown</h3>
          <span className="text-xs text-on-surface-dim">Click any week to inspect category mix</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead>
              <tr className="bg-surface-dim/60 border-b border-outline text-[11px] font-black uppercase text-on-surface-dim">
                <th className="px-4 py-2.5 text-left">Week</th>
                <th className="px-3 py-2.5">Total Volume</th>
                <th className="px-3 py-2.5">WoW Change</th>
                <th className="px-3 py-2.5">Flights</th>
                <th className="px-3 py-2.5">Avg Uplift</th>
                <th className="px-3 py-2.5 text-left">Top Gainer</th>
                <th className="px-4 py-2.5 text-left">Top Loser</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline/40">
              {[...weeks].reverse().map(w => {
                const isExp = expandedWeek === w.weekStart;
                const avgUplift = w.totalFlights > 0 ? w.totalVol / w.totalFlights : 0;
                return (
                  <React.Fragment key={w.weekStart}>
                    <tr
                      onClick={() => setExpandedWeek(isExp ? null : w.weekStart)}
                      className="hover:bg-primary/[0.04] cursor-pointer transition-colors"
                    >
                      <td className="px-4 py-2.5 text-left font-black flex items-center gap-1.5">
                        <ChevronRight className={`w-3.5 h-3.5 text-primary transition-transform ${isExp ? 'rotate-90' : ''}`} />
                        {w.label}
                      </td>
                      <td className="px-3 py-2.5 font-mono font-black">{formatLiters(w.totalVol)}</td>
                      <td className={`px-3 py-2.5 font-mono font-bold ${w.wowPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {w.prevWeek ? `${w.wowPct >= 0 ? '+' : ''}${w.wowPct.toFixed(1)}%` : '—'}
                      </td>
                      <td className="px-3 py-2.5 font-mono">{formatNum(w.totalFlights)}</td>
                      <td className="px-3 py-2.5 font-mono">{formatLiters(avgUplift)}</td>
                      <td className="px-3 py-2.5 text-left text-emerald-400 font-bold truncate max-w-[160px]" title={w.topGainer.name}>
                        {w.topGainer.diff > 0 ? `${w.topGainer.name} (+${formatCompactLiters(w.topGainer.diff)})` : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-left text-rose-400 font-bold truncate max-w-[160px]" title={w.topLoser.name}>
                        {w.topLoser.diff < 0 ? `${w.topLoser.name} (${formatCompactLiters(w.topLoser.diff)})` : '—'}
                      </td>
                    </tr>
                    {isExp && (
                      <tr className="bg-surface-dim/30">
                        <td colSpan={7} className="px-6 py-3 text-left">
                          <div className="flex flex-wrap gap-3">
                            {Object.entries(w.byCategory)
                              .sort((a, b) => b[1].vol - a[1].vol)
                              .map(([cat, st]) => (
                                <div key={cat} className="px-3 py-1.5 rounded-lg bg-surface-container-lowest border border-outline/50 text-[10px]">
                                  <span className="font-black uppercase text-on-surface-dim">{cat}: </span>
                                  <span className="font-mono font-bold text-on-surface">{formatLiters(st.vol)}</span>
                                  <span className="font-mono text-on-surface-dim ml-1">({st.flights} flts)</span>
                                </div>
                              ))}
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Customer Volume Heatmap */}
      <div className="card-premium overflow-hidden">
        <div className="px-5 py-3.5 border-b border-outline bg-surface-dim/40 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider">Customer Volume Heatmap</h3>
          <span className="text-xs text-on-surface-dim">Click any airline to expand per-flight matrix</span>
        </div>
        <div className="overflow-auto max-h-[480px]">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-surface-dim z-10">
              <tr className="border-b border-outline text-[11px] font-black uppercase text-on-surface-dim">
                <th className="px-4 py-2.5 text-left min-w-[200px]">Customer / Airline</th>
                {weeks.map(w => (
                  <th key={w.weekStart} className="px-3 py-2.5 text-right whitespace-nowrap">
                    {w.label}
                  </th>
                ))}
                <th className="px-4 py-2.5 text-right">Period Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline/30">
              {heatmapData.rows.map(row => {
                const isExp = expandedHeatmapCust === row.customer;
                return (
                  <React.Fragment key={row.customer}>
                    <tr
                      onClick={() => setExpandedHeatmapCust(isExp ? null : row.customer)}
                      className="hover:bg-primary/[0.04] cursor-pointer"
                    >
                      <td className="px-4 py-2 font-black uppercase flex items-center gap-1.5">
                        <ChevronRight className={`w-3.5 h-3.5 text-primary shrink-0 transition-transform ${isExp ? 'rotate-90' : ''}`} />
                        <span className="truncate max-w-[200px]" title={row.customer}>
                          {row.customer}
                        </span>
                      </td>
                      {row.weekCells.map(cell => {
                        const intensity = heatmapData.maxCellVol > 0 ? Math.min(cell.vol / heatmapData.maxCellVol, 1) : 0;
                        const alpha = cell.vol > 0 ? intensity * 0.65 + 0.08 : 0;
                        return (
                          <td
                            key={cell.weekStart}
                            className="px-3 py-2 text-right font-mono whitespace-nowrap"
                            style={{
                              backgroundColor: cell.vol > 0 ? `rgba(14, 165, 233, ${alpha})` : 'transparent',
                              color: intensity > 0.52 ? '#ffffff' : undefined,
                            }}
                          >
                            <div className="font-bold">{cell.vol > 0 ? formatNum(Math.round(cell.vol)) : '—'}</div>
                            {cell.wowPct !== null && (
                              <div
                                className={`text-[9px] font-bold ${
                                  intensity > 0.52
                                    ? cell.wowPct >= 0
                                      ? 'text-emerald-200'
                                      : 'text-rose-200'
                                    : cell.wowPct >= 0
                                    ? 'text-emerald-400'
                                    : 'text-rose-400'
                                }`}
                              >
                                {cell.wowPct >= 0 ? '+' : ''}
                                {cell.wowPct.toFixed(0)}%
                              </div>
                            )}
                          </td>
                        );
                      })}
                      <td className="px-4 py-2 text-right font-mono font-black">{formatNum(Math.round(row.periodTotal))}</td>
                    </tr>
                    {isExp &&
                      row.flights.map(f => (
                        <tr key={`${row.customer}-${f.flight}`} className="bg-surface-dim/25 text-[11px]">
                          <td className="pl-9 pr-4 py-1.5 font-mono font-bold text-on-surface-dim flex items-center gap-1.5">
                            <Plane className="w-3 h-3 opacity-60" /> {f.flight}
                          </td>
                          {f.cells.map((v, i) => (
                            <td key={i} className="px-3 py-1.5 text-right font-mono text-on-surface-dim">
                              {v > 0 ? formatNum(Math.round(v)) : '—'}
                            </td>
                          ))}
                          <td className="px-4 py-1.5 text-right font-mono font-bold text-on-surface-dim">
                            {formatNum(Math.round(f.total))}
                          </td>
                        </tr>
                      ))}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Contributing Factors Deep Dive */}
      {weeks.length >= 2 && (
        <div className="space-y-6">
          <div className="flex items-center gap-3 pt-2">
            <div className="w-1 h-6 rounded-full bg-primary" />
            <h3 className="text-sm font-black uppercase tracking-wider">Contributing Factors Analysis</h3>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-primary/10 text-primary font-bold">
              {contributingFactors.periodLabel}
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Waterfall / Customer Delta Bar Chart */}
            <div className="card-premium p-5">
              <h4 className="text-xs sm:text-sm font-black uppercase tracking-wider mb-1">Volume Change Breakdown by Customer</h4>
              <p className="text-xs text-on-surface-dim mb-4">Top positive &amp; negative contributors vs prior weeks avg</p>
              <div className="h-[340px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={contributingFactors.waterfall} layout="vertical" margin={{ left: 8, right: 16 }}>
                    <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="var(--color-outline-variant)" />
                    <XAxis type="number" tickFormatter={formatCompactLiters} tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                    <YAxis dataKey="shortName" type="category" width={115} tick={{ fontSize: 10, fontWeight: 700, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                    <ReferenceLine x={0} stroke="var(--color-outline)" />
                    <Tooltip {...chartTooltipStyle} formatter={(v: any) => [`${Number(v) >= 0 ? '+' : ''}${formatLiters(Number(v))}`, 'Net Volume Δ']} />
                    <Bar isAnimationActive={false} dataKey="delta" radius={[4, 4, 4, 4]}>
                      {contributingFactors.waterfall.map((entry, idx) => (
                        <Cell key={idx} fill={entry.delta >= 0 ? '#10b981' : '#ef4444'} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Growth Drivers: Frequency vs Uplift Scatter */}
            <div className="card-premium p-5">
              <h4 className="text-xs sm:text-sm font-black uppercase tracking-wider mb-1">Growth Drivers: Frequency vs Uplift</h4>
              <p className="text-xs text-on-surface-dim mb-4">X = Flight Freq Δ &middot; Y = Avg Uplift Δ (L/flt) &middot; Bubble = |Volume Δ|</p>
              <div className="h-[340px]">
                <ResponsiveContainer width="100%" height="100%">
                  <ScatterChart margin={{ top: 10, right: 16, bottom: 10, left: 6 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--color-outline-variant)" />
                    <XAxis type="number" dataKey="x" name="Flights Δ" tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                    <YAxis type="number" dataKey="y" name="Uplift Δ" tickFormatter={formatCompactLiters} tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                    <ZAxis type="number" dataKey="z" range={[45, 420]} />
                    <ReferenceLine x={0} stroke="var(--color-outline)" strokeDasharray="4 4" />
                    <ReferenceLine y={0} stroke="var(--color-outline)" strokeDasharray="4 4" />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload?.length) return null;
                        const d = payload[0].payload;
                        return (
                          <div className="bg-surface-container-lowest/95 border border-outline rounded-xl p-2.5 text-xs shadow-lg">
                            <div className="font-black uppercase">{d.customer}</div>
                            <div className="font-mono text-[10px] text-on-surface-dim mt-1 space-y-0.5">
                              <div>Net Vol Δ: <strong className={d.delta >= 0 ? 'text-emerald-400' : 'text-rose-400'}>{d.delta >= 0 ? '+' : ''}{formatLiters(d.delta)}</strong></div>
                              <div>Freq Δ: <strong>{d.x >= 0 ? '+' : ''}{d.x} flts</strong></div>
                              <div>Avg Uplift Δ: <strong>{d.y >= 0 ? '+' : ''}{formatLiters(d.y)}/flt</strong></div>
                            </div>
                          </div>
                        );
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 900 }} />
                    <Scatter isAnimationActive={false} name="Volume Increase" data={contributingFactors.scatterPos} fill="#10b981" fillOpacity={0.75} />
                    <Scatter isAnimationActive={false} name="Volume Decrease" data={contributingFactors.scatterNeg} fill="#ef4444" fillOpacity={0.75} />
                  </ScatterChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Flight Movement Analysis Table */}
          <div className="card-premium overflow-hidden">
            <div className="px-5 py-3.5 border-b border-outline bg-surface-dim/40 flex flex-wrap items-center justify-between gap-3">
              <h4 className="text-xs font-black uppercase tracking-wider">Flight Movement Analysis</h4>
              <div className="flex bg-surface-dim p-1 rounded-xl border border-outline/50 gap-1">
                {[
                  { id: 'changed', label: `Changed Uplift (${contributingFactors.changedFlights.length})` },
                  { id: 'new', label: `New Routes (${contributingFactors.newRoutes.length})` },
                  { id: 'lost', label: `Lost Routes (${contributingFactors.lostRoutes.length})` },
                ].map(t => (
                  <button
                    key={t.id}
                    onClick={() => setCfTab(t.id as any)}
                    className={`px-3 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer ${
                      cfTab === t.id ? 'kinetic-gradient text-white shadow' : 'text-on-surface-dim hover:text-on-surface'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-auto max-h-[380px]">
              <table className="w-full text-xs text-right">
                <thead className="sticky top-0 bg-surface-dim z-10">
                  <tr className="border-b border-outline text-[11px] font-black uppercase text-on-surface-dim">
                    <th className="px-4 py-2.5 text-left">Customer</th>
                    <th className="px-3 py-2.5 text-left">Flight</th>
                    <th className="px-3 py-2.5">Prev Avg Vol</th>
                    <th className="px-3 py-2.5">Latest Vol</th>
                    <th className="px-3 py-2.5">Vol Δ</th>
                    <th className="px-3 py-2.5">Flts (Prev → Last)</th>
                    <th className="px-4 py-2.5">Avg Uplift Δ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline/30">
                  {activeMovementList.slice(0, 60).map((r, i) => (
                    <tr key={`${r.customer}-${r.flight}-${i}`} className="hover:bg-primary/[0.03]">
                      <td className="px-4 py-2 text-left font-bold truncate max-w-[180px]">{r.customer}</td>
                      <td className="px-3 py-2 text-left font-mono font-black">{r.flight}</td>
                      <td className="px-3 py-2 font-mono text-on-surface-dim">{formatLiters(r.firstVol)}</td>
                      <td className="px-3 py-2 font-mono font-bold">{formatLiters(r.lastVol)}</td>
                      <td className={`px-3 py-2 font-mono font-black ${r.volDiff >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {r.volDiff >= 0 ? '+' : ''}
                        {formatLiters(r.volDiff)}
                      </td>
                      <td className="px-3 py-2 font-mono text-on-surface-dim">
                        {r.firstCnt.toFixed(1)} → <strong className="text-on-surface">{r.lastCnt}</strong>
                      </td>
                      <td className={`px-4 py-2 font-mono font-bold ${r.avgDiff >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {r.avgDiff >= 0 ? '+' : ''}
                        {formatLiters(r.avgDiff)}
                      </td>
                    </tr>
                  ))}
                  {activeMovementList.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-on-surface-dim">
                        No route movements detected in this category.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
