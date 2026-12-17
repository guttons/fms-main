import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  ChevronDown,
  Download,
  Droplet,
  Flame,
  Lightbulb,
  Plane,
  RefreshCw,
  Search,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { FlightLog } from '../../types';
import { serverTimeService } from '../../services/serverTimeService';
import { jetSalesAnalyticsService } from '../../services/jetSalesAnalyticsService';
import {
  CATEGORY_COLORS,
  JET_CATEGORIES,
  MONTHS_SHORT,
  WEEKDAYS_SHORT,
  YoySpikeRow,
  addDaysIso,
  chartTooltipStyle,
  downloadCsv,
  formatCompactLiters,
  formatLiters,
  formatNum,
  getBaseCustomerName,
  pad2,
  parseIsoUtc,
} from './types';

interface YoySpikeAnalysisViewProps {
  flightLogs: FlightLog[];
}

const STACK_COLORS = [
  '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6',
  '#ec4899', '#14b8a6', '#f97316', '#6366f1', '#84cc16', '#94a3b8',
];

export const YoySpikeAnalysisView: React.FC<YoySpikeAnalysisViewProps> = ({ flightLogs }) => {
  const todayIso = useMemo(() => serverTimeService.getServerDate(), []);
  const yesterdayIso = useMemo(() => addDaysIso(todayIso, -1), [todayIso]);

  const [tempStart, setTempStart] = useState<string>(() => addDaysIso(yesterdayIso, -20));
  const [tempEnd, setTempEnd] = useState<string>(() => yesterdayIso);
  const [startDate, setStartDate] = useState<string>(() => addDaysIso(yesterdayIso, -20));
  const [endDate, setEndDate] = useState<string>(() => yesterdayIso);

  const [compareMode, setCompareMode] = useState<'prev_year' | 'prev_avg'>('prev_year');
  const [category, setCategory] = useState<string>('All');
  const [customer, setCustomer] = useState<string>('All');
  const [attributionTab, setAttributionTab] = useState<'airline' | 'flight'>('airline');
  const [insightsOpen, setInsightsOpen] = useState<boolean>(false);

  const [rawRows, setRawRows] = useState<YoySpikeRow[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [refreshNonce, setRefreshNonce] = useState<number>(0);

  // Dynamic 4-year array derived from startDate (fixes legacy hardcoded 2026!)
  const targetYear = useMemo(() => parseInt(startDate.slice(0, 4), 10) || 2026, [startDate]);
  const years = useMemo(() => [targetYear, targetYear - 1, targetYear - 2, targetYear - 3], [targetYear]);
  const [y0, y1, y2, y3] = years;

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    jetSalesAnalyticsService
      .getYoySpikeData(startDate, endDate, flightLogs, refreshNonce > 0)
      .then(res => {
        if (!cancelled) {
          // Normalize customer names cleanly
          const normalized = res.rows
            .map(r => ({
              ...r,
              customer: getBaseCustomerName(r.customer, r.category) || r.customer,
            }))
            .filter(r => r.customer !== '');
          setRawRows(normalized);
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [startDate, endDate, flightLogs, refreshNonce]);

  const customerOptions = useMemo(() => {
    const s = new Set<string>();
    rawRows.forEach(r => {
      if (category !== 'All' && r.category !== category) return;
      if (r.customer) s.add(r.customer);
    });
    return Array.from(s).sort((a, b) => a.localeCompare(b));
  }, [rawRows, category]);

  useEffect(() => {
    if (customer !== 'All' && !customerOptions.includes(customer)) {
      setCustomer('All');
    }
  }, [customerOptions, customer]);

  // Build aligned calendar date list (MM-DD keys)
  const dateEntries = useMemo(() => {
    const list: Array<{ dayKey: string; label: string; weekday: string }> = [];
    let cur = parseIsoUtc(startDate);
    const stop = parseIsoUtc(endDate);
    let guard = 0;
    while (cur <= stop && guard < 185) {
      const mm = pad2(cur.getUTCMonth() + 1);
      const dd = pad2(cur.getUTCDate());
      list.push({
        dayKey: `${mm}-${dd}`,
        label: `${cur.getUTCDate()} ${MONTHS_SHORT[cur.getUTCMonth()]}`,
        weekday: WEEKDAYS_SHORT[cur.getUTCDay()],
      });
      cur.setUTCDate(cur.getUTCDate() + 1);
      guard++;
    }
    return list;
  }, [startDate, endDate]);

  const filtered = useMemo(() => {
    return rawRows.filter(r => {
      if (category !== 'All' && r.category !== category) return false;
      if (customer !== 'All' && r.customer !== customer) return false;
      return true;
    });
  }, [rawRows, category, customer]);

  // Core YoY Spike Analytics Computation
  const analysis = useMemo(() => {
    const dailyVol: Record<number, Record<string, number>> = { [y0]: {}, [y1]: {}, [y2]: {}, [y3]: {} };
    const dailyRefs: Record<number, Record<string, number>> = { [y0]: {}, [y1]: {}, [y2]: {}, [y3]: {} };
    const dowSum: Record<number, number[]> = {
      [y0]: Array(7).fill(0),
      [y1]: Array(7).fill(0),
      [y2]: Array(7).fill(0),
      [y3]: Array(7).fill(0),
    };

    filtered.forEach(r => {
      if (dailyVol[r.yr]) {
        dailyVol[r.yr][r.dayKey] = (dailyVol[r.yr][r.dayKey] || 0) + r.volume;
        dailyRefs[r.yr][r.dayKey] = (dailyRefs[r.yr][r.dayKey] || 0) + r.refuelings;
      }
      if (dowSum[r.yr] && r.txDate) {
        const dow = parseIsoUtc(r.txDate).getUTCDay();
        dowSum[r.yr][dow] += r.volume;
      }
    });

    // Per-year KPIs
    const kpiByYear: Record<
      number,
      { totalVol: number; totalRefs: number; avgVol: number; peakVol: number; peakLabel: string }
    > = {};
    years.forEach(yr => {
      let totalVol = 0;
      let totalRefs = 0;
      let peakVol = 0;
      let peakLabel = '-';
      dateEntries.forEach(de => {
        const v = dailyVol[yr][de.dayKey] || 0;
        const rf = dailyRefs[yr][de.dayKey] || 0;
        totalVol += v;
        totalRefs += rf;
        if (v > peakVol) {
          peakVol = v;
          peakLabel = de.label;
        }
      });
      kpiByYear[yr] = {
        totalVol,
        totalRefs,
        avgVol: dateEntries.length > 0 ? totalVol / dateEntries.length : 0,
        peakVol,
        peakLabel,
      };
    });

    const getBaseline = (v1: number, v2: number, v3: number) =>
      compareMode === 'prev_year' ? v1 : (v1 + v2 + v3) / 3;

    // Daily Comparison Rows & Overlay Chart
    const dailyRows = dateEntries.map(de => {
      const v0 = dailyVol[y0][de.dayKey] || 0;
      const v1 = dailyVol[y1][de.dayKey] || 0;
      const v2 = dailyVol[y2][de.dayKey] || 0;
      const v3 = dailyVol[y3][de.dayKey] || 0;
      const baseline = getBaseline(v1, v2, v3);
      const diff = v0 - baseline;
      const varPct = baseline > 0 ? (diff / baseline) * 100 : v0 > 0 ? 100 : 0;

      // Top customer on targetYear day
      const dayCust: Record<string, number> = {};
      filtered.forEach(r => {
        if (r.yr === y0 && r.dayKey === de.dayKey) {
          dayCust[r.customer] = (dayCust[r.customer] || 0) + r.volume;
        }
      });
      let topCustomer = '-';
      let topCustomerVol = 0;
      Object.entries(dayCust).forEach(([c, v]) => {
        if (v > topCustomerVol) {
          topCustomerVol = v;
          topCustomer = c;
        }
      });

      return {
        ...de,
        v0: Math.round(v0),
        v1: Math.round(v1),
        v2: Math.round(v2),
        v3: Math.round(v3),
        baseline: Math.round(baseline),
        diff: Math.round(diff),
        varPct,
        topCustomer,
        topCustomerVol: Math.round(topCustomerVol),
      };
    });

    // Top Spike Days (positive deviation) + Attribution
    const positiveDays = dailyRows.filter(d => d.diff > 0).sort((a, b) => b.diff - a.diff);
    const spikeAttribution = positiveDays.map(day => {
      const custVols: Record<string, Record<number, number>> = {};
      const fltVols: Record<string, Record<number, number>> = {};
      filtered.forEach(r => {
        if (r.dayKey !== day.dayKey) return;
        if (!custVols[r.customer]) custVols[r.customer] = { [y0]: 0, [y1]: 0, [y2]: 0, [y3]: 0 };
        if (custVols[r.customer][r.yr] !== undefined) custVols[r.customer][r.yr] += r.volume;

        if (r.flightNumber && r.flightNumber !== 'N/A' && r.customer !== 'LOCAL SALES') {
          if (!fltVols[r.flightNumber]) fltVols[r.flightNumber] = { [y0]: 0, [y1]: 0, [y2]: 0, [y3]: 0 };
          if (fltVols[r.flightNumber][r.yr] !== undefined) fltVols[r.flightNumber][r.yr] += r.volume;
        }
      });

      let topAir = 'N/A';
      let topAirDelta = -Infinity;
      Object.entries(custVols).forEach(([c, vols]) => {
        const inc = (vols[y0] || 0) - getBaseline(vols[y1] || 0, vols[y2] || 0, vols[y3] || 0);
        if (inc > topAirDelta) {
          topAirDelta = inc;
          topAir = c;
        }
      });

      let topFlt = 'N/A';
      let topFltDelta = -Infinity;
      Object.entries(fltVols).forEach(([f, vols]) => {
        const inc = (vols[y0] || 0) - getBaseline(vols[y1] || 0, vols[y2] || 0, vols[y3] || 0);
        if (inc > topFltDelta) {
          topFltDelta = inc;
          topFlt = f;
        }
      });

      return {
        ...day,
        topAirline: topAir,
        topAirlineSpike: Math.max(0, Math.round(topAirDelta)),
        topFlight: topFlt,
        topFlightSpike: Math.max(0, Math.round(topFltDelta)),
      };
    });

    // Segment Spike Contribution (only positive segment deltas across positive spike days)
    const segSpikeVols: Record<string, number> = {};
    let totalSegSpike = 0;
    const positiveKeySet = new Set(positiveDays.map(d => d.dayKey));
    JET_CATEGORIES.forEach(cat => {
      let sumPos = 0;
      positiveKeySet.forEach(dk => {
        const yv: Record<number, number> = { [y0]: 0, [y1]: 0, [y2]: 0, [y3]: 0 };
        filtered.forEach(r => {
          if (r.dayKey === dk && r.category === cat && yv[r.yr] !== undefined) {
            yv[r.yr] += r.volume;
          }
        });
        const diff = yv[y0] - getBaseline(yv[y1], yv[y2], yv[y3]);
        if (diff > 0) sumPos += diff;
      });
      segSpikeVols[cat] = Math.round(sumPos);
      totalSegSpike += sumPos;
    });
    const segmentContributions = JET_CATEGORIES.map(cat => ({
      category: cat,
      vol: segSpikeVols[cat] || 0,
      share: totalSegSpike > 0 ? ((segSpikeVols[cat] || 0) / totalSegSpike) * 100 : 0,
      color: CATEGORY_COLORS[cat],
    }))
      .filter(s => s.vol > 0)
      .sort((a, b) => b.vol - a.vol);

    // Daily Customer Stacked Breakdown (Union of top 2 customers per day in targetYear)
    const custTotalsY0: Record<string, number> = {};
    const topSet = new Set<string>();
    dateEntries.forEach(de => {
      const m: Record<string, number> = {};
      filtered.forEach(r => {
        if (r.yr === y0 && r.dayKey === de.dayKey) {
          m[r.customer] = (m[r.customer] || 0) + r.volume;
          custTotalsY0[r.customer] = (custTotalsY0[r.customer] || 0) + r.volume;
        }
      });
      Object.entries(m)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 2)
        .forEach(([c]) => topSet.add(c));
    });
    const stackedCustomers = Array.from(topSet)
      .sort((a, b) => (custTotalsY0[b] || 0) - (custTotalsY0[a] || 0))
      .slice(0, 10);

    const customerBreakdownChart = dateEntries.map(de => {
      const row: any = { label: de.label };
      stackedCustomers.forEach(c => (row[c] = 0));
      row.Others = 0;
      filtered.forEach(r => {
        if (r.yr !== y0 || r.dayKey !== de.dayKey) return;
        if (stackedCustomers.includes(r.customer)) {
          row[r.customer] += Math.round(r.volume);
        } else {
          row.Others += Math.round(r.volume);
        }
      });
      return row;
    });

    // YoY Day of Week Profile (Mon-Sun)
    const dowCounts: Record<number, number[]> = {
      [y0]: Array(7).fill(0),
      [y1]: Array(7).fill(0),
      [y2]: Array(7).fill(0),
      [y3]: Array(7).fill(0),
    };
    dateEntries.forEach(de => {
      years.forEach(yr => {
        const dt = parseIsoUtc(`${yr}-${de.dayKey}`);
        if (!isNaN(dt.getTime())) dowCounts[yr][dt.getUTCDay()]++;
      });
    });
    const dowOrder = [1, 2, 3, 4, 5, 6, 0];
    const dowLabels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const yoyDowChart = dowOrder.map((dowIdx, i) => ({
      day: dowLabels[i],
      [y0]: Math.round(dowSum[y0][dowIdx] / Math.max(1, dowCounts[y0][dowIdx])),
      [y1]: Math.round(dowSum[y1][dowIdx] / Math.max(1, dowCounts[y1][dowIdx])),
      [y2]: Math.round(dowSum[y2][dowIdx] / Math.max(1, dowCounts[y2][dowIdx])),
      [y3]: Math.round(dowSum[y3][dowIdx] / Math.max(1, dowCounts[y3][dowIdx])),
    }));

    // Customer Flight YoY Drilldown (when customer !== 'All')
    const flightDrilldown = (() => {
      if (customer === 'All') return [];
      const map: Record<string, Record<number, number>> = {};
      filtered.forEach(r => {
        const flt = r.flightNumber && r.flightNumber !== 'N/A' ? r.flightNumber : 'LOCAL / OTHER';
        if (!map[flt]) map[flt] = { [y0]: 0, [y1]: 0, [y2]: 0, [y3]: 0 };
        if (map[flt][r.yr] !== undefined) map[flt][r.yr] += r.volume;
      });
      return Object.entries(map)
        .map(([flight, vols]) => {
          const base = getBaseline(vols[y1] || 0, vols[y2] || 0, vols[y3] || 0);
          const v0Val = vols[y0] || 0;
          const varPct = base > 0 ? ((v0Val - base) / base) * 100 : v0Val > 0 ? 100 : 0;
          return {
            flight,
            v0: Math.round(v0Val),
            v1: Math.round(vols[y1] || 0),
            v2: Math.round(vols[y2] || 0),
            v3: Math.round(vols[y3] || 0),
            varPct,
          };
        })
        .sort((a, b) => b.v0 - a.v0);
    })();

    // Automated Spike Insights
    const baseTotalVol = getBaseline(kpiByYear[y1].totalVol, kpiByYear[y2].totalVol, kpiByYear[y3].totalVol);
    const diffVol = kpiByYear[y0].totalVol - baseTotalVol;
    const diffPct = baseTotalVol > 0 ? (diffVol / baseTotalVol) * 100 : kpiByYear[y0].totalVol > 0 ? 100 : 0;
    const baseAvgDaily = dateEntries.length > 0 ? baseTotalVol / dateEntries.length : 0;
    const peakAbovePct = baseAvgDaily > 0 ? ((kpiByYear[y0].peakVol - baseAvgDaily) / baseAvgDaily) * 100 : 0;

    // Overall period top airline & flight spike drivers
    const custPeriodDelta: Record<string, number> = {};
    const fltPeriodDelta: Record<string, number> = {};
    filtered.forEach(r => {
      const weight = r.yr === y0 ? 1 : compareMode === 'prev_year' ? (r.yr === y1 ? -1 : 0) : -1 / 3;
      if (weight === 0) return;
      custPeriodDelta[r.customer] = (custPeriodDelta[r.customer] || 0) + r.volume * weight;
      if (r.flightNumber && r.flightNumber !== 'N/A') {
        fltPeriodDelta[r.flightNumber] = (fltPeriodDelta[r.flightNumber] || 0) + r.volume * weight;
      }
    });
    const topCustEntry = Object.entries(custPeriodDelta).sort((a, b) => b[1] - a[1])[0];
    const topFltEntry = Object.entries(fltPeriodDelta).sort((a, b) => b[1] - a[1])[0];

    const totalPosSpike = positiveDays.reduce((s, d) => s + d.diff, 0);
    const top5PosSpike = positiveDays.slice(0, 5).reduce((s, d) => s + d.diff, 0);
    const top5ConcPct = totalPosSpike > 0 ? (top5PosSpike / totalPosSpike) * 100 : 0;

    const baseLbl = compareMode === 'prev_year' ? `${y1} (Previous Year)` : `3-Year Historical Avg (${y1}–${y3})`;
    const insights: string[] = [
      `Total ${y0} period volume is ${formatLiters(kpiByYear[y0].totalVol)}, ${
        diffVol >= 0 ? `up +${formatLiters(diffVol)} (+${diffPct.toFixed(1)}%)` : `down ${formatLiters(diffVol)} (${diffPct.toFixed(1)}%)`
      } vs ${baseLbl} (${formatLiters(baseTotalVol)}).`,
      `Peak single day occurred on ${kpiByYear[y0].peakLabel} with ${formatLiters(kpiByYear[y0].peakVol)} (${
        peakAbovePct >= 0 ? '+' : ''
      }${peakAbovePct.toFixed(1)}% vs baseline daily average).`,
    ];
    if (topCustEntry && topCustEntry[1] > 0) {
      insights.push(`Primary airline growth driver: ${topCustEntry[0]} (+${formatLiters(topCustEntry[1])} over baseline).`);
    }
    if (topFltEntry && topFltEntry[1] > 0) {
      insights.push(`Leading flight contributor: ${topFltEntry[0]} (+${formatLiters(topFltEntry[1])} additional volume).`);
    }
    if (top5ConcPct > 0 && positiveDays.length > 0) {
      insights.push(
        `Spike concentration: Top ${Math.min(5, positiveDays.length)} spike days account for ${top5ConcPct.toFixed(
          1
        )}% of all positive YoY surge volume.`
      );
    }

    return {
      kpiByYear,
      dailyRows,
      spikeAttribution,
      segmentContributions,
      stackedCustomers,
      customerBreakdownChart,
      yoyDowChart,
      flightDrilldown,
      insights,
    };
  }, [filtered, dateEntries, years, y0, y1, y2, y3, compareMode, customer]);

  const applyPreset = (preset: '14d' | '30d' | 'month' | 'dec') => {
    let s = addDaysIso(yesterdayIso, -13);
    let e = yesterdayIso;
    if (preset === '30d') s = addDaysIso(yesterdayIso, -29);
    else if (preset === 'month') s = `${yesterdayIso.slice(0, 7)}-01`;
    else if (preset === 'dec') {
      s = `${targetYear}-12-01`;
      e = `${targetYear}-12-31`;
    }
    setTempStart(s);
    setTempEnd(e);
    setStartDate(s);
    setEndDate(e);
  };

  const handleExportCsv = () => {
    const headers = ['Day', 'Weekday', 'Top Customer', `${y0} (L)`, `${y1} (L)`, `${y2} (L)`, `${y3} (L)`, 'Baseline (L)', 'Diff (L)', 'YoY %'];
    const rows = analysis.dailyRows.map(r => [
      r.label,
      r.weekday,
      r.topCustomer,
      r.v0,
      r.v1,
      r.v2,
      r.v3,
      r.baseline,
      r.diff,
      r.varPct.toFixed(1),
    ]);
    downloadCsv(`jet_a1_yoy_spike_${startDate}_${endDate}.csv`, headers, rows);
  };

  const renderYoYSubRows = (curr: number, getter: (yr: number) => number, isLiters = true) => {
    const compYears = compareMode === 'prev_year' ? [y1] : [y1, y2, y3];
    return compYears.map(yr => {
      const prev = getter(yr);
      const pct = prev > 0 ? ((curr - prev) / prev) * 100 : curr > 0 ? 100 : 0;
      return (
        <div key={yr} className="flex items-center justify-between text-xs font-mono">
          <span className="text-on-surface-dim font-semibold">
            vs {yr} ({isLiters ? formatCompactLiters(prev) : formatNum(prev)})
          </span>
          <span className={`font-black ${pct > 0 ? 'text-emerald-400' : pct < 0 ? 'text-rose-400' : 'text-on-surface-dim'}`}>
            {pct > 0 ? '▲ +' : pct < 0 ? '▼ ' : ''}
            {pct.toFixed(1)}%
          </span>
        </div>
      );
    });
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* Controls Bar */}
      <div className="card-premium p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-outline/40 pb-3.5">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-xl bg-purple-500/15 text-purple-400 border border-purple-500/25 shrink-0">
              <TrendingUp className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-black text-on-surface uppercase tracking-tight leading-snug">
                YoY Sales Spike Analysis
              </h2>
              <p className="text-xs font-medium text-on-surface-dim mt-0.5 leading-snug">
                Dynamic 4-year calendar-aligned comparison ({y0} vs {y1}–{y3}) to isolate surge root causes
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {[
              { id: '14d', label: '14D' },
              { id: '30d', label: '30D' },
              { id: 'month', label: 'MTD' },
              { id: 'dec', label: 'Dec Peak' },
            ].map(p => (
              <button
                key={p.id}
                onClick={() => applyPreset(p.id as any)}
                className="px-2.5 py-1 rounded-lg text-[11px] font-black uppercase bg-surface-dim hover-kinetic-gradient border border-outline/50 transition-colors cursor-pointer"
              >
                {p.label}
              </button>
            ))}
            <button
              onClick={handleExportCsv}
              className="px-2.5 py-1 rounded-lg text-[11px] font-black uppercase bg-surface-dim hover-kinetic-gradient border border-outline/50 flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> CSV
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 items-end">
          <div>
            <label className="block text-[11px] font-extrabold uppercase tracking-wider text-on-surface-dim mb-1">
              Start Date
            </label>
            <input
              type="date"
              value={tempStart}
              onChange={e => setTempStart(e.target.value)}
              className="w-full px-2.5 py-2 bg-surface-container-lowest border border-outline rounded-lg text-xs font-mono font-bold"
            />
          </div>
          <div>
            <label className="block text-[11px] font-extrabold uppercase tracking-wider text-on-surface-dim mb-1">
              End Date
            </label>
            <input
              type="date"
              value={tempEnd}
              onChange={e => setTempEnd(e.target.value)}
              className="w-full px-2.5 py-2 bg-surface-container-lowest border border-outline rounded-lg text-xs font-mono font-bold"
            />
          </div>
          <div>
            <label className="block text-[11px] font-extrabold uppercase tracking-wider text-on-surface-dim mb-1">
              Baseline Mode
            </label>
            <select
              value={compareMode}
              onChange={e => setCompareMode(e.target.value as any)}
              className="w-full px-2.5 py-2 bg-surface-container-lowest border border-outline rounded-lg text-xs font-bold uppercase cursor-pointer"
            >
              <option value="prev_year">Prev Year Only ({y1})</option>
              <option value="prev_avg">3-Yr Avg ({y1}–{y3})</option>
            </select>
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
          <div>
            <label className="block text-[11px] font-extrabold uppercase tracking-wider text-on-surface-dim mb-1">
              Customer / Airline
            </label>
            <select
              value={customer}
              onChange={e => setCustomer(e.target.value)}
              className="w-full px-2.5 py-2 bg-surface-container-lowest border border-outline rounded-lg text-xs font-bold uppercase cursor-pointer"
            >
              <option value="All">All Customers</option>
              {customerOptions.map(c => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <button
              onClick={() => {
                if (tempStart && tempEnd && tempStart <= tempEnd) {
                  setStartDate(tempStart);
                  setEndDate(tempEnd);
                  setRefreshNonce(n => n + 1);
                }
              }}
              className="w-full py-2 px-3 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 shadow h-[34px] cursor-pointer"
            >
              {isLoading ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
              Analyze
            </button>
          </div>
        </div>
      </div>

      {/* Collapsible Spike Insights Box */}
      <div className="card-premium p-4 border-l-4 border-l-purple-500 bg-gradient-to-r from-purple-500/[0.08] via-surface-dim/40 to-transparent border border-purple-500/20">
        <button
          type="button"
          onClick={() => setInsightsOpen(o => !o)}
          className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
        >
          <span className="text-xs sm:text-sm font-black uppercase tracking-wider flex items-center gap-2.5 text-on-surface">
            <span className="p-1.5 rounded-lg bg-purple-500/15 text-purple-400 border border-purple-500/25 shrink-0">
              <Lightbulb className="w-4 h-4" />
            </span>
            Sales Spike Insights &amp; Summary
          </span>
          <ChevronDown className={`w-4 h-4 text-purple-400 shrink-0 transition-transform ${insightsOpen ? '' : '-rotate-90'}`} />
        </button>
        {insightsOpen && (
          <div className="mt-3 pt-3 border-t border-outline/40 space-y-2 text-xs sm:text-[13px] text-on-surface">
            {analysis.insights.map((line, i) => (
              <div key={i} className="flex items-start gap-2">
                <span className="text-purple-400 font-black">•</span>
                <span className="font-medium leading-relaxed">{line}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 4 Multi-Year KPI Cards (Vibrant Color-Coded Cards) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="card-premium p-5 bg-gradient-to-br from-purple-500/[0.12] via-surface-dim/50 to-transparent border border-purple-500/25 border-l-4 border-l-purple-500 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider text-purple-400">
              Total Period Volume ({y0})
            </span>
            <div className="p-2 rounded-xl bg-purple-500/15 text-purple-400 border border-purple-500/25 shrink-0">
              <Droplet className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl sm:text-3xl font-black font-mono text-on-surface my-2.5 tracking-tight">
            {formatLiters(analysis.kpiByYear[y0].totalVol)}
          </p>
          <div className="pt-2.5 border-t border-outline/30 space-y-1">
            {renderYoYSubRows(analysis.kpiByYear[y0].totalVol, yr => analysis.kpiByYear[yr].totalVol, true)}
          </div>
        </div>

        <div className="card-premium p-5 bg-gradient-to-br from-sky-500/[0.12] via-surface-dim/50 to-transparent border border-sky-500/25 border-l-4 border-l-sky-500 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider text-sky-400">
              Total Refuelings ({y0})
            </span>
            <div className="p-2 rounded-xl bg-sky-500/15 text-sky-400 border border-sky-500/25 shrink-0">
              <Plane className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl sm:text-3xl font-black font-mono text-on-surface my-2.5 tracking-tight">
            {formatNum(analysis.kpiByYear[y0].totalRefs)}
          </p>
          <div className="pt-2.5 border-t border-outline/30 space-y-1">
            {renderYoYSubRows(analysis.kpiByYear[y0].totalRefs, yr => analysis.kpiByYear[yr].totalRefs, false)}
          </div>
        </div>

        <div className="card-premium p-5 bg-gradient-to-br from-emerald-500/[0.12] via-surface-dim/50 to-transparent border border-emerald-500/25 border-l-4 border-l-emerald-500 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-400">
              Daily Avg Volume ({y0})
            </span>
            <div className="p-2 rounded-xl bg-emerald-500/15 text-emerald-400 border border-emerald-500/25 shrink-0">
              <BarChart3 className="w-4 h-4" />
            </div>
          </div>
          <p className="text-2xl sm:text-3xl font-black font-mono text-on-surface my-2.5 tracking-tight">
            {formatLiters(analysis.kpiByYear[y0].avgVol)}
          </p>
          <div className="pt-2.5 border-t border-outline/30 space-y-1">
            {renderYoYSubRows(analysis.kpiByYear[y0].avgVol, yr => analysis.kpiByYear[yr].avgVol, true)}
          </div>
        </div>

        <div className="card-premium p-5 bg-gradient-to-br from-amber-500/[0.12] via-surface-dim/50 to-transparent border border-amber-500/25 border-l-4 border-l-amber-500 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider text-amber-400">
              Peak Single Day ({y0})
            </span>
            <div className="p-2 rounded-xl bg-amber-500/15 text-amber-400 border border-amber-500/25 shrink-0">
              <Flame className="w-4 h-4" />
            </div>
          </div>
          <div className="my-2.5">
            <p className="text-2xl sm:text-3xl font-black font-mono text-on-surface tracking-tight">
              {formatLiters(analysis.kpiByYear[y0].peakVol)}
            </p>
            <span className="text-xs font-mono font-semibold text-amber-400/90 mt-0.5 block">
              on {analysis.kpiByYear[y0].peakLabel}
            </span>
          </div>
          <div className="pt-2.5 border-t border-outline/30 space-y-1">
            {renderYoYSubRows(analysis.kpiByYear[y0].peakVol, yr => analysis.kpiByYear[yr].peakVol, true)}
          </div>
        </div>
      </div>

      {/* Daily Comparison Table & Top Spike Days Attribution */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="card-premium overflow-hidden xl:col-span-7 flex flex-col">
          <div className="px-5 py-3.5 border-b border-outline bg-surface-dim/40">
            <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider">Daily Comparison Table</h3>
            <p className="text-xs text-on-surface-dim mt-0.5">Click any customer name to open Flight YoY drilldown</p>
          </div>
          <div className="overflow-auto max-h-[400px]">
            <table className="w-full text-xs text-right">
              <thead className="sticky top-0 bg-surface-dim z-10">
                <tr className="border-b border-outline text-[11px] font-black uppercase text-on-surface-dim">
                  <th className="px-3 py-2.5 text-left">Day</th>
                  <th className="px-3 py-2.5 text-left">Top Customer</th>
                  <th className="px-2.5 py-2.5">{y0}</th>
                  <th className="px-2.5 py-2.5">{y1}</th>
                  {compareMode === 'prev_year' ? (
                    <th className="px-2.5 py-2.5">Diff</th>
                  ) : (
                    <>
                      <th className="px-2.5 py-2.5">{y2}</th>
                      <th className="px-2.5 py-2.5">{y3}</th>
                    </>
                  )}
                  <th className="px-3 py-2.5">YoY %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline/30">
                {analysis.dailyRows.map(r => {
                  const isHighSpike = r.v0 > 10000 && r.varPct > 30;
                  const isMedSpike = r.v0 > 10000 && r.varPct > 15 && !isHighSpike;
                  return (
                    <tr
                      key={r.dayKey}
                      className={`${
                        isHighSpike ? 'bg-rose-500/10' : isMedSpike ? 'bg-amber-500/10' : ''
                      } hover:bg-primary/[0.04]`}
                    >
                      <td className="px-3 py-2 text-left font-mono font-bold whitespace-nowrap">
                        {r.label} <span className="text-[9px] text-on-surface-dim">{r.weekday}</span>
                      </td>
                      <td className="px-3 py-2 text-left truncate max-w-[165px]">
                        {r.topCustomer !== '-' ? (
                          <button
                            onClick={() => setCustomer(r.topCustomer)}
                            className="font-bold hover:text-primary underline-offset-2 hover:underline text-left truncate max-w-[160px] cursor-pointer"
                            title={`${r.topCustomer} (${formatLiters(r.topCustomerVol)})`}
                          >
                            {r.topCustomer}
                          </button>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-2.5 py-2 font-mono font-black">{formatNum(r.v0)}</td>
                      <td className="px-2.5 py-2 font-mono text-on-surface-dim">{formatNum(r.v1)}</td>
                      {compareMode === 'prev_year' ? (
                        <td className={`px-2.5 py-2 font-mono font-bold ${r.diff >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {r.diff >= 0 ? '+' : ''}
                          {formatNum(r.diff)}
                        </td>
                      ) : (
                        <>
                          <td className="px-2.5 py-2 font-mono text-on-surface-dim">{formatNum(r.v2)}</td>
                          <td className="px-2.5 py-2 font-mono text-on-surface-dim">{formatNum(r.v3)}</td>
                        </>
                      )}
                      <td className={`px-3 py-2 font-mono font-black ${r.varPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {r.varPct > 0 ? '+' : ''}
                        {r.varPct.toFixed(1)}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Top Spike Days Root Cause Attribution */}
        <div className="card-premium overflow-hidden xl:col-span-5 flex flex-col">
          <div className="px-5 py-3 border-b border-outline bg-surface-dim/40 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider">Top Spike Days Attribution</h3>
              <p className="text-xs text-on-surface-dim mt-0.5">Highest positive surge over baseline</p>
            </div>
            <div className="flex bg-surface-dim p-0.5 rounded-lg border border-outline/40 text-[10px] font-black uppercase shrink-0">
              <button
                onClick={() => setAttributionTab('airline')}
                className={`px-2.5 py-1 rounded cursor-pointer ${
                  attributionTab === 'airline' ? 'bg-purple-600 text-white shadow' : 'text-on-surface-dim'
                }`}
              >
                Airline
              </button>
              <button
                onClick={() => setAttributionTab('flight')}
                className={`px-2.5 py-1 rounded cursor-pointer ${
                  attributionTab === 'flight' ? 'bg-purple-600 text-white shadow' : 'text-on-surface-dim'
                }`}
              >
                Flight
              </button>
            </div>
          </div>
          <div className="overflow-auto max-h-[400px]">
            <table className="w-full text-xs text-right">
              <thead className="sticky top-0 bg-surface-dim z-10">
                <tr className="border-b border-outline text-[11px] font-black uppercase text-on-surface-dim">
                  <th className="px-3 py-2.5 text-left">Date</th>
                  <th className="px-2 py-2.5">{y0} Vol</th>
                  <th className="px-2 py-2.5">Spike</th>
                  <th className="px-2 py-2.5">Contrib</th>
                  <th className="px-2 py-2.5">YoY %</th>
                  <th className="px-3 py-2.5 text-left">{attributionTab === 'airline' ? 'Top Airline' : 'Top Flight'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline/30">
                {analysis.spikeAttribution.map(row => (
                  <tr key={row.dayKey} className="hover:bg-primary/[0.04]">
                    <td className="px-3 py-2 text-left font-mono font-bold whitespace-nowrap">{row.label}</td>
                    <td className="px-2 py-2 font-mono">{formatCompactLiters(row.v0)}</td>
                    <td className="px-2 py-2 font-mono font-bold text-emerald-400">+{formatCompactLiters(row.diff)}</td>
                    <td className="px-2 py-2 font-mono text-purple-400">
                      +{formatCompactLiters(attributionTab === 'airline' ? row.topAirlineSpike : row.topFlightSpike)}
                    </td>
                    <td className="px-2 py-2 font-mono font-black text-emerald-400">+{row.varPct.toFixed(1)}%</td>
                    <td className="px-3 py-2 text-left font-bold truncate max-w-[130px]">
                      {attributionTab === 'airline' ? row.topAirline : row.topFlight}
                    </td>
                  </tr>
                ))}
                {analysis.spikeAttribution.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-on-surface-dim">
                      No positive YoY spike days in this period.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* YoY Daily Overlay + Segment Spike Contribution */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="card-premium p-5 xl:col-span-9">
          <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider mb-1">YoY Daily Volume Overlay</h3>
          <p className="text-xs text-on-surface-dim mb-4">Day-by-day calendar-aligned Jet A-1 uplift comparison</p>
          <div className="h-[310px]">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={analysis.dailyRows}>
                <defs>
                  <linearGradient id="spikeCurrGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#8b5cf6" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#8b5cf6" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline-variant)" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={formatCompactLiters} tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <Tooltip {...chartTooltipStyle} formatter={(v: any, n: any) => [formatLiters(Number(v)), n]} />
                <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 900 }} />
                <Area isAnimationActive={false} type="monotone" dataKey="v0" name={`${y0} Volume`} stroke="#8b5cf6" strokeWidth={2.4} fill="url(#spikeCurrGrad)" />
                <Line isAnimationActive={false} type="monotone" dataKey="v1" name={`${y1} Volume`} stroke="#0ea5e9" strokeWidth={1.8} dot={false} />
                {compareMode === 'prev_avg' && (
                  <>
                    <Line isAnimationActive={false} type="monotone" dataKey="v2" name={`${y2} Volume`} stroke="#10b981" strokeWidth={1.5} strokeDasharray="4 4" dot={false} />
                    <Line isAnimationActive={false} type="monotone" dataKey="v3" name={`${y3} Volume`} stroke="#f59e0b" strokeWidth={1.5} strokeDasharray="3 3" dot={false} />
                  </>
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card-premium p-5 xl:col-span-3 flex flex-col">
          <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider mb-1">Segment Spike Contribution</h3>
          <p className="text-xs text-on-surface-dim mb-4">Positive surge share by operational segment</p>
          <div className="space-y-4 flex-1">
            {analysis.segmentContributions.map(seg => (
              <div key={seg.category}>
                <div className="flex justify-between text-[11px] font-bold mb-1">
                  <span className="uppercase">{seg.category}</span>
                  <span className="font-mono text-on-surface-dim">
                    +{formatCompactLiters(seg.vol)} L ({seg.share.toFixed(1)}%)
                  </span>
                </div>
                <div className="h-2.5 rounded-full bg-surface-dim overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{ width: `${Math.min(100, seg.share)}%`, backgroundColor: seg.color }}
                  />
                </div>
              </div>
            ))}
            {analysis.segmentContributions.length === 0 && (
              <div className="text-xs text-on-surface-dim py-6 text-center">No positive segment surge recorded.</div>
            )}
          </div>
        </div>
      </div>

      {/* Daily Customer Contribution + YoY DoW Profile */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="card-premium p-5 xl:col-span-7">
          <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider mb-1">Daily Customer Volume Contribution ({y0})</h3>
          <p className="text-xs text-on-surface-dim mb-4">Top daily airlines stacked to pinpoint who drove daily peaks</p>
          <div className="h-[300px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={analysis.customerBreakdownChart}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline-variant)" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={formatCompactLiters} tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <Tooltip {...chartTooltipStyle} formatter={(v: any, n: any) => [formatLiters(Number(v)), n]} />
                <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 900 }} />
                {analysis.stackedCustomers.map((c, idx) => (
                  <Bar key={c} isAnimationActive={false} dataKey={c} stackId="c" fill={STACK_COLORS[idx % (STACK_COLORS.length - 1)]} />
                ))}
                <Bar isAnimationActive={false} dataKey="Others" stackId="c" fill="#64748b" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card-premium p-5 xl:col-span-5">
          <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider mb-1">YoY Day-of-Week Sales Profile</h3>
          <p className="text-xs text-on-surface-dim mb-4">Average weekday volume across years (Mon–Sun)</p>
          <div className="h-[300px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={analysis.yoyDowChart}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline-variant)" />
                <XAxis dataKey="day" tick={{ fontSize: 10, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={formatCompactLiters} tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <Tooltip {...chartTooltipStyle} formatter={(v: any, n: any) => [formatLiters(Number(v)), `${n} Avg`]} />
                <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 900 }} />
                <Bar isAnimationActive={false} dataKey={y0} name={String(y0)} fill="#8b5cf6" radius={[4, 4, 0, 0]} />
                <Bar isAnimationActive={false} dataKey={y1} name={String(y1)} fill="#0ea5e9" radius={[4, 4, 0, 0]} />
                {compareMode === 'prev_avg' && (
                  <>
                    <Bar isAnimationActive={false} dataKey={y2} name={String(y2)} fill="#10b981" radius={[4, 4, 0, 0]} />
                    <Bar isAnimationActive={false} dataKey={y3} name={String(y3)} fill="#f59e0b" radius={[4, 4, 0, 0]} />
                  </>
                )}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Customer Flight YoY Breakdown Drilldown (auto-shown when specific customer selected) */}
      {customer !== 'All' && (
        <div className="card-premium overflow-hidden border-l-4 border-l-purple-500">
          <div className="px-5 py-3.5 border-b border-outline bg-surface-dim/40 flex items-center justify-between">
            <div>
              <h3 className="text-xs font-black uppercase tracking-wider text-purple-400">
                Customer Flight YoY Breakdown — {customer}
              </h3>
              <p className="text-[10px] text-on-surface-dim">4-year flight-by-flight uplift comparison</p>
            </div>
            <button
              onClick={() => setCustomer('All')}
              className="px-2.5 py-1 rounded-lg bg-surface-dim text-[10px] font-black uppercase text-on-surface-dim hover:text-on-surface cursor-pointer"
            >
              Show All Customers
            </button>
          </div>
          <div className="overflow-auto max-h-[360px]">
            <table className="w-full text-xs text-right">
              <thead className="sticky top-0 bg-surface-dim z-10">
                <tr className="border-b border-outline text-[11px] font-black uppercase text-on-surface-dim">
                  <th className="px-4 py-2.5 text-left">Flight Number</th>
                  <th className="px-3 py-2.5">{y0} Vol (L)</th>
                  <th className="px-3 py-2.5">{y1} Vol (L)</th>
                  <th className="px-3 py-2.5">{y2} Vol (L)</th>
                  <th className="px-3 py-2.5">{y3} Vol (L)</th>
                  <th className="px-4 py-2.5">YoY Change %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline/30">
                {analysis.flightDrilldown.map(f => (
                  <tr key={f.flight} className={f.v0 > 1000 && f.varPct > 30 ? 'bg-rose-500/10' : f.v0 > 1000 && f.varPct > 15 ? 'bg-amber-500/10' : ''}>
                    <td className="px-4 py-2 text-left font-mono font-black">{f.flight}</td>
                    <td className="px-3 py-2 font-mono font-black">{formatNum(f.v0)}</td>
                    <td className="px-3 py-2 font-mono text-on-surface-dim">{formatNum(f.v1)}</td>
                    <td className="px-3 py-2 font-mono text-on-surface-dim">{formatNum(f.v2)}</td>
                    <td className="px-3 py-2 font-mono text-on-surface-dim">{formatNum(f.v3)}</td>
                    <td className={`px-4 py-2 font-mono font-black ${f.varPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {f.varPct > 0 ? '+' : ''}
                      {f.varPct.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
