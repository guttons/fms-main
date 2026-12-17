import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  ArrowUpDown,
  ChevronDown,
  Download,
  Gauge,
  Lightbulb,
  RefreshCw,
  TrendingUp,
  Users,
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
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { FlightLog } from '../../types';
import { jetSalesAnalyticsService } from '../../services/jetSalesAnalyticsService';
import {
  JET_CATEGORIES,
  PatternVolatilityPayload,
  WEEKDAYS_SHORT,
  chartTooltipStyle,
  downloadCsv,
  formatCompactLiters,
  formatDateDayMonth,
  formatDateShort,
  formatLiters,
  formatNum,
  parseIsoUtc,
} from './types';

interface PatternVolatilityViewProps {
  flightLogs: FlightLog[];
}

const calcMean = (arr: number[]) => (arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : 0);
const calcStd = (arr: number[], mean: number) => {
  if (arr.length < 2) return 0;
  return Math.sqrt(arr.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / (arr.length - 1));
};

const gradeBadgeClass = (grade: string) => {
  if (grade === 'A+' || grade === 'A') return 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30';
  if (grade === 'B') return 'bg-sky-500/15 text-sky-400 border-sky-500/30';
  if (grade === 'C') return 'bg-amber-500/15 text-amber-400 border-amber-500/30';
  if (grade === 'D') return 'bg-orange-500/15 text-orange-400 border-orange-500/30';
  return 'bg-rose-500/15 text-rose-400 border-rose-500/30';
};

export const PatternVolatilityView: React.FC<PatternVolatilityViewProps> = ({ flightLogs }) => {
  const [lookbackDays, setLookbackDays] = useState<number>(30);
  const [category, setCategory] = useState<string>('All');
  const [customer, setCustomer] = useState<string>('All');
  const [sensitivity, setSensitivity] = useState<number>(2.0);
  const [insightsOpen, setInsightsOpen] = useState<boolean>(false);

  const [raw, setRaw] = useState<PatternVolatilityPayload>({
    daily: [],
    customers: [],
    flights: [],
    aircraftTypes: [],
  });
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [refreshNonce, setRefreshNonce] = useState<number>(0);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    jetSalesAnalyticsService
      .getPatternVolatility(lookbackDays, flightLogs, refreshNonce > 0)
      .then(res => {
        if (!cancelled) setRaw(res.data);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [lookbackDays, flightLogs, refreshNonce]);

  // Customer dropdown cascading from category
  const customerOptions = useMemo(() => {
    const s = new Set<string>();
    raw.customers.forEach(c => {
      const upper = (c.customer || '').toUpperCase();
      if (upper.includes('MALDIVES AIRPORTS COMPANY') || upper === 'MACL') return;
      if (category !== 'All' && c.category !== category) return;
      s.add(c.customer);
    });
    return Array.from(s).sort((a, b) => a.localeCompare(b));
  }, [raw.customers, category]);

  useEffect(() => {
    if (customer !== 'All' && !customerOptions.includes(customer)) {
      setCustomer('All');
    }
  }, [customerOptions, customer]);

  // Full Statistical Volatility Engine
  const stats = useMemo(() => {
    let customers = raw.customers.filter(c => {
      const u = (c.customer || '').toUpperCase();
      return !u.includes('MALDIVES AIRPORTS COMPANY') && u !== 'MACL';
    });
    let flights = raw.flights.filter(f => {
      const u = (f.customer || '').toUpperCase();
      return !u.includes('MALDIVES AIRPORTS COMPANY') && u !== 'MACL';
    });

    if (category !== 'All') {
      customers = customers.filter(c => c.category === category);
      flights = flights.filter(f => f.category === category);
    }
    if (customer !== 'All') {
      customers = customers.filter(c => c.customer === customer);
      flights = flights.filter(f => f.customer === customer);
    }

    let daily = [...raw.daily].sort((a, b) => a.txDate.localeCompare(b.txDate));
    if (category !== 'All' || customer !== 'All') {
      const map: Record<string, { txDate: string; dailyVolume: number; refuelingCount: number; flightCount: number; avgUplift: number }> = {};
      customers.forEach(c => {
        if (!map[c.txDate]) {
          map[c.txDate] = { txDate: c.txDate, dailyVolume: 0, refuelingCount: 0, flightCount: 0, avgUplift: 0 };
        }
        map[c.txDate].dailyVolume += c.dailyVolume;
        map[c.txDate].refuelingCount += c.refuelingCount;
      });
      daily = Object.values(map).sort((a, b) => a.txDate.localeCompare(b.txDate));
    }

    const volumes = daily.map(d => d.dailyVolume);
    const overallMean = calcMean(volumes);
    const overallStd = calcStd(volumes, overallMean);
    const overallCv = overallMean > 0 ? (overallStd / overallMean) * 100 : 0;

    const controlSeries: Array<{
      date: string;
      label: string;
      volume: number;
      mean7: number;
      bandLow: number;
      bandRange: number;
      bandHigh: number;
      cv7: number;
      cv14: number;
      zScore: number;
      swingVol: number;
      swingPct: number;
      anomalySurge: number | null;
      anomalyDrop: number | null;
    }> = [];

    const anomalyDays: Array<{
      txDate: string;
      volume: number;
      rollingMean: number;
      zScore: number;
      swingVol: number;
      swingPct: number;
      topCustomer: string;
      severity: 'CRITICAL' | 'HIGH' | 'MODERATE';
    }> = [];

    let maxSwing = { swingVol: 0, swingPct: 0, date: '-' };

    for (let i = 0; i < daily.length; i++) {
      const slice7 = volumes.slice(Math.max(0, i - 6), i + 1);
      const mean7 = calcMean(slice7);
      const std7 = calcStd(slice7, mean7);
      const cv7 = mean7 > 0 ? (std7 / mean7) * 100 : 0;

      const slice14 = volumes.slice(Math.max(0, i - 13), i + 1);
      const mean14 = calcMean(slice14);
      const std14 = calcStd(slice14, mean14);
      const cv14 = mean14 > 0 ? (std14 / mean14) * 100 : 0;

      const z = std7 > 0 ? (volumes[i] - mean7) / std7 : 0;
      const prevV = i > 0 ? volumes[i - 1] : volumes[i];
      const swingVol = i > 0 ? volumes[i] - prevV : 0;
      const swingPct = i > 0 && prevV > 0 ? (swingVol / prevV) * 100 : 0;

      if (Math.abs(swingVol) > Math.abs(maxSwing.swingVol)) {
        maxSwing = { swingVol, swingPct, date: daily[i].txDate };
      }

      // Dynamic confidence band matching chosen sensitivity (modern fix over legacy hardcoded 2.0σ!)
      const bandLow = Math.max(0, Math.round(mean7 - sensitivity * std7));
      const bandHigh = Math.round(mean7 + sensitivity * std7);
      const isAnom = Math.abs(z) >= sensitivity;

      controlSeries.push({
        date: daily[i].txDate,
        label: formatDateDayMonth(daily[i].txDate),
        volume: Math.round(volumes[i]),
        mean7: Math.round(mean7),
        bandLow,
        bandRange: Math.max(0, bandHigh - bandLow),
        bandHigh,
        cv7: parseFloat(cv7.toFixed(1)),
        cv14: parseFloat(cv14.toFixed(1)),
        zScore: parseFloat(z.toFixed(2)),
        swingVol: Math.round(swingVol),
        swingPct: parseFloat(swingPct.toFixed(1)),
        anomalySurge: isAnom && z > 0 ? Math.round(volumes[i]) : null,
        anomalyDrop: isAnom && z < 0 ? Math.round(volumes[i]) : null,
      });

      if (isAnom) {
        const dayCusts = customers.filter(c => c.txDate === daily[i].txDate).sort((a, b) => b.dailyVolume - a.dailyVolume);
        anomalyDays.push({
          txDate: daily[i].txDate,
          volume: Math.round(volumes[i]),
          rollingMean: Math.round(mean7),
          zScore: z,
          swingVol: Math.round(swingVol),
          swingPct,
          topCustomer: dayCusts[0]?.customer || 'N/A',
          severity: Math.abs(z) >= 2.5 ? 'CRITICAL' : Math.abs(z) >= 2.0 ? 'HIGH' : 'MODERATE',
        });
      }
    }

    anomalyDays.sort((a, b) => Math.abs(b.zScore) - Math.abs(a.zScore));

    // 14-Day CV Volatility Trend (Momentum)
    const cv7Arr = controlSeries.map(c => c.cv7);
    const len = cv7Arr.length;
    const recentCv = calcMean(cv7Arr.slice(Math.max(0, len - 14)));
    const priorCv = calcMean(cv7Arr.slice(Math.max(0, len - 28), Math.max(0, len - 14)));
    const cvDiff = recentCv - priorCv;
    const trend =
      cvDiff > 2.0
        ? { label: 'Increasing ↑', tone: 'text-rose-400' }
        : cvDiff < -2.0
        ? { label: 'Stabilizing ↓', tone: 'text-emerald-400' }
        : { label: 'Steady →', tone: 'text-amber-400' };

    // Day-of-Week Volatility Profile
    const dowBuckets: number[][] = Array.from({ length: 7 }, () => []);
    daily.forEach(d => {
      const dow = parseIsoUtc(d.txDate).getUTCDay();
      dowBuckets[dow].push(d.dailyVolume);
    });
    const dowProfile = WEEKDAYS_SHORT.map((day, idx) => {
      const m = calcMean(dowBuckets[idx]);
      const sd = calcStd(dowBuckets[idx], m);
      return {
        day,
        avgVol: Math.round(m),
        stdDev: Math.round(sd),
        cv: m > 0 ? parseFloat(((sd / m) * 100).toFixed(1)) : 0,
      };
    });

    // Customer Volatility Leaderboard (composite CV + schedule gap score)
    const custGroup: Record<string, { customer: string; category: string; dates: Record<string, number> }> = {};
    customers.forEach(c => {
      const key = `${c.customer}||${c.category}`;
      if (!custGroup[key]) custGroup[key] = { customer: c.customer, category: c.category, dates: {} };
      custGroup[key].dates[c.txDate] = (custGroup[key].dates[c.txDate] || 0) + c.dailyVolume;
    });

    const customerLeaderboard = Object.values(custGroup)
      .map(cg => {
        const dKeys = Object.keys(cg.dates).sort();
        if (dKeys.length < 2) return null;
        const vols = dKeys.map(k => cg.dates[k]);
        const meanV = calcMean(vols);
        const stdV = calcStd(vols, meanV);
        const cvV = meanV > 0 ? (stdV / meanV) * 100 : 0;

        const gaps: number[] = [];
        for (let g = 1; g < dKeys.length; g++) {
          const diff = Math.round((parseIsoUtc(dKeys[g]).getTime() - parseIsoUtc(dKeys[g - 1]).getTime()) / 86400000);
          if (diff > 0) gaps.push(diff);
        }
        const meanGap = gaps.length ? calcMean(gaps) : 1;
        const stdGap = gaps.length ? calcStd(gaps, meanGap) : 0;
        const score = Math.round(0.5 * Math.min(100, cvV) + 0.5 * Math.min(100, (stdGap / 7) * 100));
        const status: 'HIGH FLUCTUATION' | 'MODERATE' | 'STABLE' =
          score >= 65 ? 'HIGH FLUCTUATION' : score >= 40 ? 'MODERATE' : 'STABLE';

        return {
          customer: cg.customer,
          shortName: cg.customer.length > 18 ? `${cg.customer.slice(0, 17)}…` : cg.customer,
          category: cg.category,
          volCv: cvV,
          avgGap: meanGap,
          gapStd: stdGap,
          volStd: Math.round(stdV),
          avgVol: Math.round(meanV),
          totalVol: Math.round(vols.reduce((s, v) => s + v, 0)),
          score,
          status,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => b.score - a.score);

    const topVolatileByLitres = [...customerLeaderboard].sort((a, b) => b.volStd - a.volStd);

    // Flight Consistency Scorecard (A+ to F + REAL Observed Min/Max Uplift!)
    const fltGroup: Record<
      string,
      { customer: string; flight: string; volumes: number[]; refuelings: number; acTypes: Set<string> }
    > = {};
    flights.forEach(f => {
      const key = `${f.customer}::${f.flightNumber}`;
      if (!fltGroup[key]) {
        fltGroup[key] = { customer: f.customer, flight: f.flightNumber, volumes: [], refuelings: 0, acTypes: new Set() };
      }
      fltGroup[key].volumes.push(f.volume);
      fltGroup[key].refuelings += f.refuelings;
      if (f.aircraftType && f.aircraftType !== 'N/A' && f.aircraftType !== 'Unknown') {
        fltGroup[key].acTypes.add(f.aircraftType);
      }
    });

    const flightScorecard = Object.values(fltGroup)
      .filter(fg => fg.volumes.length >= 3)
      .map(fg => {
        const meanF = calcMean(fg.volumes);
        const stdF = calcStd(fg.volumes, meanF);
        const cvF = meanF > 0 ? (stdF / meanF) * 100 : 0;
        const totalVol = fg.volumes.reduce((s, v) => s + v, 0);
        const avgUplift = fg.refuelings > 0 ? totalVol / fg.refuelings : meanF;
        const minUplift = Math.min(...fg.volumes);
        const maxUplift = Math.max(...fg.volumes);
        const acArr = Array.from(fg.acTypes);

        let grade = 'F';
        if (cvF < 10 && fg.refuelings >= 8) grade = 'A+';
        else if (cvF < 15) grade = 'A';
        else if (cvF < 25) grade = 'B';
        else if (cvF < 35) grade = 'C';
        else if (cvF < 50) grade = 'D';

        return {
          customer: fg.customer,
          flight: fg.flight,
          refuelings: fg.refuelings,
          totalVolume: Math.round(totalVol),
          avgUplift: Math.round(avgUplift),
          minUplift: Math.round(minUplift),
          maxUplift: Math.round(maxUplift),
          swingRange: Math.round(maxUplift - minUplift),
          acTypes: acArr.length > 0 ? acArr.join(', ') : 'N/A',
          isSwapped: acArr.length > 1,
          cv: cvF,
          grade,
        };
      })
      .sort((a, b) => b.cv - a.cv);

    const topVolatileFlights = flightScorecard.slice(0, 8);
    const mostErraticCust = customerLeaderboard[0] || { customer: 'N/A', score: 0, avgGap: 0, gapStd: 0 };

    // Executive Diagnostic Narrative
    const volTier = overallCv > 30 ? 'HIGH VOLATILITY' : overallCv > 15 ? 'MODERATE VOLATILITY' : 'LOW VOLATILITY (STABLE)';
    const normLow = Math.max(0, overallMean * (1 - overallCv / 100));
    const normHigh = overallMean * (1 + overallCv / 100);
    const gradeACnt = flightScorecard.filter(f => f.grade === 'A+' || f.grade === 'A').length;
    const gradeFCnt = flightScorecard.filter(f => f.grade === 'F').length;
    const swappedCnt = flightScorecard.filter(f => f.isSwapped).length;
    const peakDow = [...dowProfile].sort((a, b) => b.cv - a.cv)[0];
    const stableDow = [...dowProfile].filter(d => d.avgVol > 0).sort((a, b) => a.cv - b.cv)[0];

    const insights: string[] = [
      `Regime Assessment: ${volTier} — Overall CV is ${overallCv.toFixed(1)}% across ${daily.length} days (expected daily band: ${formatLiters(
        normLow
      )} – ${formatLiters(normHigh)}). Rolling 14-day momentum is ${trend.label}.`,
      `Anomaly Detection (±${sensitivity.toFixed(1)}σ): ${anomalyDays.length} anomaly day${
        anomalyDays.length === 1 ? '' : 's'
      } flagged. Max single-day swing: ${maxSwing.swingVol >= 0 ? '+' : ''}${formatLiters(maxSwing.swingVol)} (${maxSwing.swingPct.toFixed(
        1
      )}%) on ${formatDateShort(maxSwing.date)}.`,
    ];
    if (mostErraticCust.customer !== 'N/A') {
      insights.push(
        `Most Volatile Customer: ${mostErraticCust.customer} (Score ${mostErraticCust.score}/100, avg gap ${mostErraticCust.avgGap.toFixed(
          1
        )}d ± ${mostErraticCust.gapStd.toFixed(1)}d).`
      );
    }
    if (flightScorecard.length > 0) {
      insights.push(
        `Route Consistency: ${gradeACnt}/${flightScorecard.length} routes graded A/A+ (${Math.round(
          (gradeACnt / flightScorecard.length) * 100
        )}%), ${gradeFCnt} graded F, and ${swappedCnt} route${swappedCnt === 1 ? '' : 's'} experienced aircraft type swaps.`
      );
    }
    if (peakDow && stableDow) {
      insights.push(
        `Weekday Stability: Most volatile weekday is ${peakDow.day} (CV ${peakDow.cv}%, σ=${formatLiters(
          peakDow.stdDev
        )}) vs most predictable ${stableDow.day} (CV ${stableDow.cv}%).`
      );
    }

    return {
      dailyCount: daily.length,
      overallCv,
      overallStd,
      controlSeries,
      anomalyDays,
      maxSwing,
      trend,
      dowProfile,
      customerLeaderboard,
      topVolatileByLitres,
      flightScorecard,
      topVolatileFlights,
      mostErraticCust,
      insights,
    };
  }, [raw, category, customer, sensitivity]);

  const handleExportCsv = () => {
    const headers = ['Flight', 'Customer', 'Aircraft Types', 'Aircraft Swap', 'Refuelings', 'Total Vol (L)', 'Min Uplift (L)', 'Avg Uplift (L)', 'Max Uplift (L)', 'CV %', 'Grade'];
    const rows = stats.flightScorecard.map(f => [
      f.flight,
      f.customer,
      f.acTypes,
      f.isSwapped ? 'YES' : 'NO',
      f.refuelings,
      f.totalVolume,
      f.minUplift,
      f.avgUplift,
      f.maxUplift,
      f.cv.toFixed(1),
      f.grade,
    ]);
    downloadCsv(`jet_a1_flight_consistency_scorecard_${lookbackDays}d.csv`, headers, rows);
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* Controls Bar */}
      <div className="card-premium p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-outline/40 pb-3.5">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-xl bg-amber-500/15 text-amber-400 border border-amber-500/25 shrink-0">
              <Zap className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-black text-on-surface uppercase tracking-tight leading-snug">
                Sales Pattern &amp; Volatility Analysis
              </h2>
              <p className="text-xs font-medium text-on-surface-dim mt-0.5 leading-snug">
                Automated statistical anomaly detection, rolling CV% control bands, customer volatility &amp; A–F flight scorecard
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span
              className={`px-2.5 py-1 rounded-full text-[11px] font-black uppercase border ${
                stats.anomalyDays.length > 0
                  ? 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                  : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
              }`}
            >
              {stats.anomalyDays.length} Anomal{stats.anomalyDays.length === 1 ? 'y' : 'ies'} Flagged
            </span>
            <button
              onClick={handleExportCsv}
              className="px-2.5 py-1 rounded-lg bg-surface-dim hover-kinetic-gradient border border-outline/50 text-[11px] font-black uppercase flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Scorecard CSV
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 items-end">
          <div>
            <label className="block text-[11px] font-extrabold uppercase tracking-wider text-on-surface-dim mb-1">
              Lookback Window
            </label>
            <select
              value={lookbackDays}
              onChange={e => setLookbackDays(parseInt(e.target.value, 10))}
              className="w-full px-2.5 py-2 bg-surface-container-lowest border border-outline rounded-lg text-xs font-bold cursor-pointer"
            >
              <option value={15}>15 Days</option>
              <option value={30}>30 Days (Default)</option>
              <option value={60}>60 Days</option>
              <option value={90}>90 Days</option>
              <option value={180}>180 Days</option>
              <option value={365}>365 Days</option>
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
              Customer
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
            <label className="block text-[11px] font-extrabold uppercase tracking-wider text-on-surface-dim mb-1">
              Anomaly Sensitivity
            </label>
            <select
              value={sensitivity}
              onChange={e => setSensitivity(parseFloat(e.target.value))}
              className="w-full px-2.5 py-2 bg-surface-container-lowest border border-outline rounded-lg text-xs font-bold cursor-pointer"
            >
              <option value={1.5}>High (1.5σ)</option>
              <option value={2.0}>Medium (2.0σ Standard)</option>
              <option value={2.5}>Low (2.5σ Extreme)</option>
            </select>
          </div>

          <div>
            <button
              onClick={() => setRefreshNonce(n => n + 1)}
              className="w-full py-2 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 shadow h-[34px] cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} /> Run Analysis
            </button>
          </div>
        </div>
      </div>

      {/* Collapsible Pattern Detection Summary */}
      <div className="card-premium p-4 border-l-4 border-l-amber-500 bg-gradient-to-r from-amber-500/[0.08] via-surface-dim/40 to-transparent border border-amber-500/20">
        <button
          type="button"
          onClick={() => setInsightsOpen(o => !o)}
          className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
        >
          <span className="text-xs sm:text-sm font-black uppercase tracking-wider flex items-center gap-2.5">
            <span className="p-1.5 rounded-lg bg-amber-500/15 text-amber-400 border border-amber-500/25 shrink-0">
              <Lightbulb className="w-4 h-4" />
            </span>
            Pattern Detection Summary &amp; Statistical Brief
          </span>
          <ChevronDown className={`w-4 h-4 text-amber-400 shrink-0 transition-transform ${insightsOpen ? '' : '-rotate-90'}`} />
        </button>
        {insightsOpen && (
          <div className="mt-3 pt-3 border-t border-outline/40 space-y-2 text-xs sm:text-[13px]">
            {stats.insights.map((line, i) => (
              <div key={i} className="flex items-start gap-2">
                <span className="text-amber-400 font-black">•</span>
                <span className="font-medium leading-relaxed">{line}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 5 Volatility KPI Cards (Vibrant Color-Coded Cards) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3.5">
        <div className="card-premium p-4 sm:p-5 bg-gradient-to-br from-amber-500/[0.12] via-surface-dim/50 to-transparent border border-amber-500/25 border-l-4 border-l-amber-500 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-amber-400">Overall Volatility (CV)</span>
            <div className="p-1.5 rounded-lg bg-amber-500/15 text-amber-400 border border-amber-500/25 shrink-0">
              <Gauge className="w-3.5 h-3.5" />
            </div>
          </div>
          <p className="text-2xl sm:text-3xl font-black font-mono text-on-surface my-2 tracking-tight">{stats.overallCv.toFixed(1)}%</p>
          <span className="text-xs font-semibold text-on-surface-dim">Normal &lt;15% · High &gt;30%</span>
        </div>

        <div className="card-premium p-4 sm:p-5 bg-gradient-to-br from-rose-500/[0.12] via-surface-dim/50 to-transparent border border-rose-500/25 border-l-4 border-l-rose-500 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-rose-400">Anomaly Days Flagged</span>
            <div className="p-1.5 rounded-lg bg-rose-500/15 text-rose-400 border border-rose-500/25 shrink-0">
              <AlertOctagon className="w-3.5 h-3.5" />
            </div>
          </div>
          <p className="text-2xl sm:text-3xl font-black font-mono text-rose-400 my-2 tracking-tight">{stats.anomalyDays.length}</p>
          <span className="text-xs font-semibold text-on-surface-dim">Breached ±{sensitivity.toFixed(1)}σ threshold</span>
        </div>

        <div className="card-premium p-4 sm:p-5 bg-gradient-to-br from-indigo-500/[0.12] via-surface-dim/50 to-transparent border border-indigo-500/25 border-l-4 border-l-indigo-500 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-indigo-400">Max Daily Swing</span>
            <div className="p-1.5 rounded-lg bg-indigo-500/15 text-indigo-400 border border-indigo-500/25 shrink-0">
              <ArrowUpDown className="w-3.5 h-3.5" />
            </div>
          </div>
          <p className="text-xl sm:text-2xl font-black font-mono text-on-surface my-2 tracking-tight">
            {stats.maxSwing.swingVol >= 0 ? '+' : ''}
            {formatLiters(stats.maxSwing.swingVol)}
          </p>
          <span className="text-xs font-mono font-semibold text-on-surface-dim">
            {formatDateShort(stats.maxSwing.date)} ({stats.maxSwing.swingPct.toFixed(1)}%)
          </span>
        </div>

        <div className="card-premium p-4 sm:p-5 bg-gradient-to-br from-purple-500/[0.12] via-surface-dim/50 to-transparent border border-purple-500/25 border-l-4 border-l-purple-500 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-purple-400">Most Volatile Customer</span>
            <div className="p-1.5 rounded-lg bg-purple-500/15 text-purple-400 border border-purple-500/25 shrink-0">
              <Users className="w-3.5 h-3.5" />
            </div>
          </div>
          <p className="text-sm sm:text-base font-black uppercase text-purple-400 my-2 truncate" title={stats.mostErraticCust.customer}>
            {stats.mostErraticCust.customer}
          </p>
          <span className="text-xs font-mono font-semibold text-on-surface-dim">
            Score: {stats.mostErraticCust.score}/100
          </span>
        </div>

        <div className="card-premium p-4 sm:p-5 bg-gradient-to-br from-emerald-500/[0.12] via-surface-dim/50 to-transparent border border-emerald-500/25 border-l-4 border-l-emerald-500 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-400">Volatility Trend</span>
            <div className="p-1.5 rounded-lg bg-emerald-500/15 text-emerald-400 border border-emerald-500/25 shrink-0">
              <TrendingUp className="w-3.5 h-3.5" />
            </div>
          </div>
          <p className={`text-xl sm:text-2xl font-black font-mono my-2 tracking-tight ${stats.trend.tone}`}>{stats.trend.label}</p>
          <span className="text-xs font-semibold text-on-surface-dim">Rolling 14-day CV momentum</span>
        </div>
      </div>

      {/* Full-Width Statistical Control Band Chart */}
      <div className="card-premium p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider">Daily Sales Volatility &amp; Anomaly Control Band</h3>
            <p className="text-xs text-on-surface-dim mt-0.5">
              Daily volume vs 7-day rolling mean with dynamic ±{sensitivity.toFixed(1)}σ expected corridor &amp; anomaly flags
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] font-bold text-on-surface-dim">
            <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-sky-500" /> Daily Vol</span>
            <span className="flex items-center gap-1"><span className="w-3 h-0.5 bg-amber-500" /> 7d Mean</span>
            <span className="flex items-center gap-1"><span className="w-3 h-2.5 rounded bg-amber-500/25" /> ±{sensitivity.toFixed(1)}σ Band</span>
            <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-rose-500" /> Surge Flag</span>
            <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> Drop Flag</span>
          </div>
        </div>
        <div className="h-[340px]">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={stats.controlSeries}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline-variant)" />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
              <YAxis tickFormatter={formatCompactLiters} tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const d = payload[0].payload;
                  return (
                    <div className="bg-surface-container-lowest/95 border border-outline rounded-xl p-3 text-xs shadow-lg">
                      <div className="font-black">{formatDateShort(d.date)}</div>
                      <div className="font-mono text-[10px] mt-1 space-y-0.5">
                        <div>Actual Vol: <strong className="text-sky-400">{formatLiters(d.volume)}</strong></div>
                        <div>7d Rolling Mean: <strong className="text-amber-400">{formatLiters(d.mean7)}</strong></div>
                        <div>Expected Band: {formatLiters(d.bandLow)} – {formatLiters(d.bandHigh)}</div>
                        <div>Z-Score: <strong className={Math.abs(d.zScore) >= sensitivity ? 'text-rose-400' : ''}>{d.zScore > 0 ? '+' : ''}{d.zScore}σ</strong></div>
                      </div>
                    </div>
                  );
                }}
              />
              {/* Shaded confidence corridor using stacked invisible base + visible range */}
              <Area isAnimationActive={false} type="monotone" dataKey="bandLow" stackId="band" stroke="none" fill="transparent" />
              <Area isAnimationActive={false} type="monotone" dataKey="bandRange" stackId="band" stroke="none" fill="#f59e0b" fillOpacity={0.14} />
              <Line isAnimationActive={false} type="monotone" dataKey="mean7" name="7d Mean" stroke="#f59e0b" strokeWidth={1.7} strokeDasharray="5 4" dot={false} />
              <Line isAnimationActive={false} type="monotone" dataKey="volume" name="Daily Volume" stroke="#0ea5e9" strokeWidth={2.2} dot={{ r: 2.5 }} />
              <Scatter isAnimationActive={false} dataKey="anomalySurge" name="Surge Anomaly" fill="#ef4444" />
              <Scatter isAnimationActive={false} dataKey="anomalyDrop" name="Drop Anomaly" fill="#10b981" />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Rolling CV% Trend & Day-over-Day Swings */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="card-premium p-5">
          <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider mb-1">Rolling Volatility (CV%) Trend</h3>
          <p className="text-xs text-on-surface-dim mb-4">7-Day vs 14-Day Coefficient of Variation (%) with 15% stability baseline</p>
          <div className="h-[270px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={stats.controlSeries}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline-variant)" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <YAxis unit="%" tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <ReferenceLine y={15} stroke="#10b981" strokeDasharray="4 4" />
                <Tooltip {...chartTooltipStyle} formatter={(v: any, n: any) => [`${v}%`, n]} />
                <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 900 }} />
                <Line isAnimationActive={false} type="monotone" dataKey="cv7" name="7-Day CV%" stroke="#f59e0b" strokeWidth={2} dot={false} />
                <Line isAnimationActive={false} type="monotone" dataKey="cv14" name="14-Day CV%" stroke="#6366f1" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card-premium p-5">
          <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider mb-1">Day-over-Day Volume Swings</h3>
          <p className="text-xs text-on-surface-dim mb-4">Daily net change (+ / -) highlighting extreme swings (&gt;2σ)</p>
          <div className="h-[270px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats.controlSeries}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline-variant)" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={formatCompactLiters} tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <ReferenceLine y={0} stroke="var(--color-outline)" />
                <Tooltip {...chartTooltipStyle} formatter={(v: any) => [`${Number(v) >= 0 ? '+' : ''}${formatLiters(Number(v))}`, 'Day Δ']} />
                <Bar isAnimationActive={false} dataKey="swingVol" name="Day Δ Vol" radius={[3, 3, 3, 3]}>
                  {stats.controlSeries.map((entry, idx) => {
                    const extreme = Math.abs(entry.swingVol) > stats.overallStd * 1.5;
                    const color =
                      entry.swingVol >= 0
                        ? extreme
                          ? '#10b981'
                          : 'rgba(16, 185, 129, 0.5)'
                        : extreme
                        ? '#ef4444'
                        : 'rgba(239, 68, 68, 0.5)';
                    return <Cell key={idx} fill={color} />;
                  })}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Day-of-Week Volatility Profile */}
      <div className="card-premium p-5">
        <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider mb-1">Day-of-Week Volatility &amp; Peak Profile</h3>
        <p className="text-xs text-on-surface-dim mb-4">Average daily volume vs standard deviation (σ) across Sun–Sat</p>
        <div className="h-[260px]">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={stats.dowProfile}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline-variant)" />
              <XAxis dataKey="day" tick={{ fontSize: 10, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
              <YAxis yAxisId="left" tickFormatter={formatCompactLiters} tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
              <YAxis yAxisId="right" orientation="right" unit="%" tick={{ fontSize: 11, fill: '#f59e0b' }} axisLine={false} tickLine={false} />
              <Tooltip
                {...chartTooltipStyle}
                formatter={(v: any, n: any) => [String(n).includes('CV') ? `${v}%` : formatLiters(Number(v)), n]}
              />
              <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 900 }} />
              <Bar isAnimationActive={false} yAxisId="left" dataKey="avgVol" name="Avg Daily Vol" fill="#0ea5e9" fillOpacity={0.75} radius={[6, 6, 0, 0]} />
              <Bar isAnimationActive={false} yAxisId="left" dataKey="stdDev" name="Std Dev (σ)" fill="#f59e0b" fillOpacity={0.75} radius={[6, 6, 0, 0]} />
              <Line isAnimationActive={false} yAxisId="right" type="monotone" dataKey="cv" name="Weekday CV%" stroke="#ef4444" strokeWidth={2.2} dot={{ r: 3.5 }} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Top Customer Volatility Drivers (Chart + Table) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="card-premium p-5 xl:col-span-7">
          <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider mb-1">Top Customer Volatility Drivers (σ L/day)</h3>
          <p className="text-xs text-on-surface-dim mb-4">Customers ranked by daily Litres standard deviation</p>
          <div className="h-[290px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats.topVolatileByLitres.slice(0, 8)} layout="vertical" margin={{ left: 6, right: 14 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="var(--color-outline-variant)" />
                <XAxis type="number" tickFormatter={formatCompactLiters} tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <YAxis dataKey="shortName" type="category" width={115} tick={{ fontSize: 10, fontWeight: 700, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <Tooltip {...chartTooltipStyle} formatter={(v: any) => [formatLiters(Number(v)), 'Daily Std Dev (σ)']} />
                <Bar isAnimationActive={false} dataKey="volStd" name="Daily Variance σ" fill="#f59e0b" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card-premium overflow-hidden xl:col-span-5 flex flex-col">
          <div className="px-5 py-3.5 border-b border-outline bg-surface-dim/40">
            <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider">Top Customer Volatility Breakdown</h3>
          </div>
          <div className="overflow-auto max-h-[330px]">
            <table className="w-full text-xs text-right">
              <thead className="sticky top-0 bg-surface-dim z-10">
                <tr className="border-b border-outline text-[11px] font-black uppercase text-on-surface-dim">
                  <th className="px-3 py-2.5 text-left">Customer</th>
                  <th className="px-2.5 py-2.5">Avg Daily</th>
                  <th className="px-2.5 py-2.5">Daily σ</th>
                  <th className="px-3 py-2.5">CV %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline/30">
                {stats.topVolatileByLitres.slice(0, 15).map(c => (
                  <tr key={`${c.customer}-${c.category}`} className="hover:bg-primary/[0.03]">
                    <td className="px-3 py-2 text-left font-bold truncate max-w-[160px]" title={c.customer}>
                      {c.customer}
                    </td>
                    <td className="px-2.5 py-2 font-mono">{formatNum(c.avgVol)}</td>
                    <td className="px-2.5 py-2 font-mono font-bold text-amber-400">{formatNum(c.volStd)}</td>
                    <td className="px-3 py-2 font-mono font-black">{c.volCv.toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Top Volatile Flight Routes (REAL Min vs Max Uplift!) + Aircraft Type Variance */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="card-premium p-5 xl:col-span-7">
          <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider mb-1">
            Top Volatile Flight Routes (Observed Min vs Avg vs Max Uplift)
          </h3>
          <p className="text-xs text-on-surface-dim mb-4">
            Real observed minimum &amp; maximum uplifts exposing extreme single-route demand swings
          </p>
          <div className="h-[290px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats.topVolatileFlights} layout="vertical" margin={{ left: 6, right: 14 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="var(--color-outline-variant)" />
                <XAxis type="number" tickFormatter={formatCompactLiters} tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <YAxis dataKey="flight" type="category" width={68} tick={{ fontSize: 11, fontWeight: 700, fill: 'var(--color-on-surface-dim)' }} axisLine={false} tickLine={false} />
                <Tooltip {...chartTooltipStyle} formatter={(v: any, n: any) => [formatLiters(Number(v)), n]} />
                <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 900 }} />
                <Bar isAnimationActive={false} dataKey="minUplift" name="Observed Min (L)" fill="#0ea5e9" radius={[0, 3, 3, 0]} />
                <Bar isAnimationActive={false} dataKey="avgUplift" name="Avg Uplift (L)" fill="#f59e0b" radius={[0, 3, 3, 0]} />
                <Bar isAnimationActive={false} dataKey="maxUplift" name="Observed Max (L)" fill="#ef4444" radius={[0, 3, 3, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card-premium overflow-hidden xl:col-span-5 flex flex-col">
          <div className="px-5 py-3.5 border-b border-outline bg-surface-dim/40">
            <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider">Aircraft Model Uplift Variance</h3>
          </div>
          <div className="overflow-auto max-h-[330px]">
            <table className="w-full text-xs text-right">
              <thead className="sticky top-0 bg-surface-dim z-10">
                <tr className="border-b border-outline text-[11px] font-black uppercase text-on-surface-dim">
                  <th className="px-3 py-2.5 text-left">Aircraft</th>
                  <th className="px-2 py-2.5">Refs</th>
                  <th className="px-2.5 py-2.5">Avg (L)</th>
                  <th className="px-2.5 py-2.5">Std σ</th>
                  <th className="px-3 py-2.5">Total Vol</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline/30 font-mono">
                {raw.aircraftTypes.slice(0, 20).map(ac => (
                  <tr key={ac.aircraftType} className="hover:bg-primary/[0.03]">
                    <td className="px-3 py-2 text-left font-black font-sans uppercase">{ac.aircraftType}</td>
                    <td className="px-2 py-2">{ac.refuelingCount}</td>
                    <td className="px-2.5 py-2">{formatNum(Math.round(ac.avgUplift))}</td>
                    <td className="px-2.5 py-2 text-amber-400 font-bold">{formatNum(Math.round(ac.upliftStd))}</td>
                    <td className="px-3 py-2 font-black">{formatCompactLiters(ac.totalVolume)} L</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Flagged Anomaly Days Detail Table */}
      <div className="card-premium overflow-hidden">
        <div className="px-5 py-3.5 border-b border-outline bg-surface-dim/40 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider flex items-center gap-2">
            <AlertOctagon className="w-4 h-4 text-rose-400" /> Flagged Anomaly Days Detail Table
          </h3>
          <span className="text-xs font-mono text-on-surface-dim">Sorted by |Z-Score| severity</span>
        </div>
        <div className="overflow-auto max-h-[340px]">
          <table className="w-full text-xs text-right">
            <thead className="sticky top-0 bg-surface-dim z-10">
              <tr className="border-b border-outline text-[11px] font-black uppercase text-on-surface-dim">
                <th className="px-4 py-2.5 text-left">Date</th>
                <th className="px-3 py-2.5">Actual Vol (L)</th>
                <th className="px-3 py-2.5">7d Mean (L)</th>
                <th className="px-3 py-2.5">Z-Score</th>
                <th className="px-3 py-2.5">Day Δ Vol</th>
                <th className="px-3 py-2.5">Day Δ %</th>
                <th className="px-3 py-2.5 text-left">Primary Customer</th>
                <th className="px-4 py-2.5 text-center">Severity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline/30">
              {stats.anomalyDays.map(a => (
                <tr key={a.txDate} className="hover:bg-primary/[0.03]">
                  <td className="px-4 py-2 text-left font-mono font-bold">{formatDateShort(a.txDate)}</td>
                  <td className="px-3 py-2 font-mono font-black">{formatNum(a.volume)}</td>
                  <td className="px-3 py-2 font-mono text-on-surface-dim">{formatNum(a.rollingMean)}</td>
                  <td className={`px-3 py-2 font-mono font-black ${a.zScore >= 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                    {a.zScore >= 0 ? '+' : ''}
                    {a.zScore.toFixed(2)}σ
                  </td>
                  <td className="px-3 py-2 font-mono">{a.swingVol >= 0 ? '+' : ''}{formatNum(a.swingVol)}</td>
                  <td className="px-3 py-2 font-mono">{a.swingPct >= 0 ? '+' : ''}{a.swingPct.toFixed(1)}%</td>
                  <td className="px-3 py-2 text-left font-bold truncate max-w-[180px]">{a.topCustomer}</td>
                  <td className="px-4 py-2 text-center">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase border ${
                        a.severity === 'CRITICAL'
                          ? 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                          : a.severity === 'HIGH'
                          ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                          : 'bg-sky-500/15 text-sky-400 border-sky-500/30'
                      }`}
                    >
                      {a.severity}
                    </span>
                  </td>
                </tr>
              ))}
              {stats.anomalyDays.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-on-surface-dim">
                    No statistical anomalies breached ±{sensitivity.toFixed(1)}σ during this lookback window.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Customer Volatility Leaderboard & Flight Consistency Scorecard */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="card-premium overflow-hidden xl:col-span-6 flex flex-col">
          <div className="px-5 py-3.5 border-b border-outline bg-surface-dim/40">
            <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider">Customer Volatility Leaderboard</h3>
            <p className="text-xs text-on-surface-dim mt-0.5">Composite score: 50% Volume CV% + 50% Schedule Gap Variance</p>
          </div>
          <div className="overflow-auto max-h-[420px]">
            <table className="w-full text-xs text-right">
              <thead className="sticky top-0 bg-surface-dim z-10">
                <tr className="border-b border-outline text-[11px] font-black uppercase text-on-surface-dim">
                  <th className="px-3 py-2.5 text-left">Customer</th>
                  <th className="px-2 py-2.5">CV %</th>
                  <th className="px-2 py-2.5">Avg Gap</th>
                  <th className="px-2 py-2.5">Std (L)</th>
                  <th className="px-2 py-2.5">Score</th>
                  <th className="px-3 py-2.5 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline/30">
                {stats.customerLeaderboard.slice(0, 35).map((c, idx) => (
                  <tr key={`${c.customer}-${c.category}`} className="hover:bg-primary/[0.03]">
                    <td className="px-3 py-2 text-left font-bold truncate max-w-[175px]" title={c.customer}>
                      <span className="text-on-surface-dim font-mono mr-1.5">#{idx + 1}</span>
                      {c.customer}
                    </td>
                    <td className="px-2 py-2 font-mono">{c.volCv.toFixed(1)}%</td>
                    <td className="px-2 py-2 font-mono text-on-surface-dim">{c.avgGap.toFixed(1)}d</td>
                    <td className="px-2 py-2 font-mono">{formatCompactLiters(c.volStd)}</td>
                    <td className="px-2 py-2 font-mono font-black">{c.score}</td>
                    <td className="px-3 py-2 text-center">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase border ${
                          c.status === 'HIGH FLUCTUATION'
                            ? 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                            : c.status === 'MODERATE'
                            ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                            : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                        }`}
                      >
                        {c.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card-premium overflow-hidden xl:col-span-6 flex flex-col">
          <div className="px-5 py-3.5 border-b border-outline bg-surface-dim/40">
            <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider flex items-center gap-2">
              <Activity className="w-4 h-4 text-primary" /> Flight Consistency Scorecard (A+ – F)
            </h3>
            <p className="text-xs text-on-surface-dim mt-0.5">Regular routes (≥3 ops) graded by uplift predictability &amp; aircraft swaps</p>
          </div>
          <div className="overflow-auto max-h-[420px]">
            <table className="w-full text-xs text-right">
              <thead className="sticky top-0 bg-surface-dim z-10">
                <tr className="border-b border-outline text-[11px] font-black uppercase text-on-surface-dim">
                  <th className="px-3 py-2.5 text-left">Flight</th>
                  <th className="px-2 py-2.5 text-left">Customer</th>
                  <th className="px-2 py-2.5 text-center">Aircraft</th>
                  <th className="px-2 py-2.5">Refs</th>
                  <th className="px-2 py-2.5">Avg (L)</th>
                  <th className="px-2 py-2.5">CV %</th>
                  <th className="px-3 py-2.5 text-center">Grade</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline/30">
                {stats.flightScorecard.slice(0, 50).map(f => (
                  <tr key={`${f.customer}-${f.flight}`} className="hover:bg-primary/[0.03]">
                    <td className="px-3 py-2 text-left font-mono font-black">{f.flight}</td>
                    <td className="px-2 py-2 text-left truncate max-w-[130px] text-on-surface-dim" title={f.customer}>
                      {f.customer}
                    </td>
                    <td className="px-2 py-2 text-center font-mono text-[10px]">
                      <span className="truncate max-w-[90px] inline-block align-middle" title={f.acTypes}>
                        {f.acTypes}
                      </span>
                      {f.isSwapped && (
                        <span className="ml-1 px-1 py-0.2 rounded bg-amber-500/20 text-amber-400 text-[8px] font-black">
                          SWAP
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-2 font-mono">{f.refuelings}</td>
                    <td className="px-2 py-2 font-mono font-bold">{formatNum(f.avgUplift)}</td>
                    <td className="px-2 py-2 font-mono font-bold">{f.cv.toFixed(1)}%</td>
                    <td className="px-3 py-2 text-center">
                      <span className={`px-2 py-0.5 rounded-md text-[10px] font-black font-mono border ${gradeBadgeClass(f.grade)}`}>
                        {f.grade}
                      </span>
                    </td>
                  </tr>
                ))}
                {stats.flightScorecard.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-on-surface-dim">
                      Need at least 3 refuelings per flight route in lookback window to generate scorecard.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
