import React, { useState, useMemo } from 'react';
import {
  ComposedChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  ReferenceLine, Line, BarChart, Bar, Legend
} from 'recharts';
import {
  RefreshCw, Download, Clock, ShieldAlert, AlertTriangle, TrendingUp,
  Sliders, Gauge, ArrowUpRight, Plane, Ship, RotateCcw, Droplets,
  Layers, ChevronDown, ChevronUp, Info, ShieldCheck, Calendar,
  Search, Briefcase, Activity, Flame
} from 'lucide-react';
import { FuelType, User, UserRole, FlightJob } from '../types';
import {
  useRealtimeForecastEngine,
} from '../hooks/useRealtimeForecastEngine';
import { serverTimeService } from '../services/serverTimeService';
import { useSlidingPill } from '../hooks/useSlidingPill';

export interface ForecastingProps {
  user?: User | null;
  setActiveView?: (view: string) => void;
  onStartJob?: (job: FlightJob, vehicleId?: string) => void;
}

type ManagementTab = 'demand' | 'supply' | 'scenarios';
type HeroChartMode = 'runway' | 'intraday';

const fmtCompact = (liters: number): string => {
  const abs = Math.abs(liters);
  if (abs >= 1_000_000) return `${(liters / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${(liters / 1_000).toFixed(1)}k`;
  return `${Math.round(liters)}`;
};

export const Forecasting: React.FC<ForecastingProps> = ({ user, setActiveView, onStartJob }) => {
  const engine = useRealtimeForecastEngine();
  const isAdmin = user?.role === UserRole.ADMIN;

  const [activeTab, setActiveTab] = useState<ManagementTab>('demand');
  const [activeTabTooltip, setActiveTabTooltip] = useState<ManagementTab | null>(null);
  const [heroChartMode, setHeroChartMode] = useState<HeroChartMode>('runway');
  const [showConfidenceBand, setShowConfidenceBand] = useState<boolean>(true);
  const [showAllAlerts, setShowAllAlerts] = useState<boolean>(false);
  const [showLiveFlightQueue, setShowLiveFlightQueue] = useState<boolean>(false);
  const [flightFeedFilter, setFlightFeedFilter] = useState<'ALL' | 'INT' | 'DOM' | 'ADHOC'>('ALL');
  const [flightSearch, setFlightSearch] = useState<string>('');
  const [targetDate, setTargetDate] = useState<string>(() => serverTimeService.getRelativeDate(22));

  const heroPill = useSlidingPill(heroChartMode, [engine.horizonDays]);
  const horizonPill = useSlidingPill(engine.horizonDays, [heroChartMode]);
  const tabPill = useSlidingPill(activeTab);
  const categoryPill = useSlidingPill(engine.forecastCategoryFilter, [activeTab, engine.selectedFuelType]);
  const feedPill = useSlidingPill(flightFeedFilter, [activeTab, showLiveFlightQueue]);

  // Read-only Replenishment Planning Worksheet (Strictly operational — NO Finance link)
  const parsedBurnRate = parseFloat(engine.burnRateInput.replace(/,/g, '')) || engine.projectedSales.dailyAvgLiters;
  const parsedReserve = parseFloat(engine.customReserveInput.replace(/,/g, '')) || engine.safeReserveThreshold;
  const todayMs = new Date(`${engine.serverClock.mvtDate}T00:00:00+05:00`).getTime();
  const targetMs = new Date(`${targetDate}T00:00:00+05:00`).getTime();
  const diffDays = Math.max(0, Math.ceil((targetMs - todayMs) / 86400000));

  const incomingBeforeTarget = useMemo(() => {
    return engine.upcomingShipments
      .filter(s => s.status !== 'RECOMMENDED' && s.etaDays <= diffDays)
      .reduce((sum, s) => sum + s.quantityLiters, 0);
  }, [engine.upcomingShipments, diffDays]);

  const projectedConsumption = diffDays * Math.round(parsedBurnRate * (1 + engine.demandSurgePercent / 100));
  const projectedStockAtTarget = engine.totalUsableStock + incomingBeforeTarget - projectedConsumption;
  const advisoryOrderLiters = Math.max(0, Math.round((parsedReserve + projectedConsumption) - (engine.totalUsableStock + incomingBeforeTarget)));
  const advisoryOrderMt = Math.round(advisoryOrderLiters / engine.litersPerMt);

  const filteredFlightFeed = useMemo(() => {
    const q = flightSearch.trim().toLowerCase();
    return engine.liveFlightDemandFeed.filter(f => {
      if (flightFeedFilter !== 'ALL' && f.category !== flightFeedFilter) return false;
      if (q) {
        return (
          f.flightNumber.toLowerCase().includes(q) ||
          f.aircraftType.toLowerCase().includes(q) ||
          f.endpointAirport.toLowerCase().includes(q) ||
          f.stand.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [engine.liveFlightDemandFeed, flightFeedFilter, flightSearch]);

  const syncFreshnessLabel = useMemo(() => {
    const syncMs = new Date(engine.lastTelemetrySyncAt).getTime();
    if (isNaN(syncMs)) return 'Live';
    const diffSec = Math.max(0, Math.round((engine.serverClock.epochMs - syncMs) / 1000));
    if (diffSec < 60) return 'Live';
    return `${Math.floor(diffSec / 60)}m ago`;
  }, [engine.lastTelemetrySyncAt, engine.serverClock.epochMs]);

  const modelSourceLabel = useMemo(() => {
    switch (engine.baselineSource) {
      case 'BIGQUERY_LIVE': return 'BigQuery History + Active Schedule';
      case 'SCHEDULE_MODEL': return 'Historical Backlog + Active Schedule';
      case 'LOCAL_LOGS': return 'Live Ops Logs + Active Schedule';
      default: return 'VIA Standard Baseline';
    }
  }, [engine.baselineSource]);

  const runwayPolicy = useMemo(() => {
    if (engine.daysStockWillLast < 14) {
      return {
        label: 'CRITICAL',
        pillClass: 'bg-error/15 text-error border-error/30',
        barClass: 'bg-error',
        textClass: 'text-error',
      };
    }
    if (engine.daysStockWillLast < 22) {
      return {
        label: 'REORDER WINDOW',
        pillClass: 'bg-warning/15 text-warning border-warning/30',
        barClass: 'bg-warning',
        textClass: 'text-warning',
      };
    }
    return {
      label: 'HEALTHY',
      pillClass: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30',
      barClass: 'bg-emerald-500',
      textClass: 'text-emerald-500',
    };
  }, [engine.daysStockWillLast]);

  const nextConfirmedTanker = useMemo(
    () => engine.upcomingShipments.find(s => s.status !== 'RECOMMENDED') || null,
    [engine.upcomingShipments]
  );

  // Channel share proportions for Projected Sales KPI bar
  const channelMix = useMemo(() => {
    const b = engine.dailyDemandBreakdown;
    const total = Math.max(1, b.totalDailyForecast);
    const intPct = Math.round((b.intScheduled / total) * 100);
    const domPct = Math.round((b.domScheduled / total) * 100);
    const seaPct = Math.round((b.seaplane / total) * 100);
    const marAdhocPct = Math.max(0, 100 - intPct - domPct - seaPct);
    return { intPct, domPct, seaPct, marAdhocPct };
  }, [engine.dailyDemandBreakdown]);

  // Whole-day (00:00–23:59 MVT) Into-Plane & FIDS flight count breakdown
  const todayFlightCounts = useMemo(() => {
    let intCount = 0;
    let domCount = 0;
    let adhocCount = 0;
    engine.liveFlightDemandFeed.forEach(f => {
      if (f.category === 'DOM') domCount += 1;
      else if (f.category === 'ADHOC') adhocCount += 1;
      else intCount += 1;
    });
    return {
      int: intCount,
      dom: domCount,
      adhoc: adhocCount,
      total: engine.liveFlightDemandFeed.length,
    };
  }, [engine.liveFlightDemandFeed]);

  const todayScheduledRow = engine.predictiveScheduleData[0] || null;

  const chartAxisTick = { fontSize: 12, fill: 'var(--color-on-surface-dim)', fontWeight: 600 };
  const tooltipContentStyle: React.CSSProperties = {
    backgroundColor: 'var(--color-surface)',
    border: '1px solid var(--color-outline)',
    borderRadius: '14px',
    color: 'var(--color-on-surface)',
    fontSize: '13px',
    boxShadow: '0 12px 32px rgba(0,0,0,0.16)',
  };

  const navTo = (view?: string) => {
    if (view && setActiveView) setActiveView(view);
  };

  const visibleAlerts = showAllAlerts ? engine.proactiveAlerts : engine.proactiveAlerts.slice(0, 2);

  return (
    <div className="p-3 sm:p-6 lg:p-8 space-y-6 pb-32 w-full animate-in fade-in duration-300">

      {/* ── 1. EXECUTIVE HEADER ── */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-outline pb-5 sm:pb-6">
        <div className="flex items-start gap-3 sm:gap-4 min-w-0">
          <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl sm:rounded-2xl kinetic-gradient text-white shadow-premium flex items-center justify-center shrink-0">
            <TrendingUp className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl sm:text-2xl lg:text-3xl font-[900] text-on-surface tracking-tighter uppercase leading-tight">
                Fuel <span className="font-medium italic text-primary">Forecast</span>
              </h1>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-500 border border-emerald-500/25 text-[11px] lg:text-xs font-bold uppercase tracking-wider">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                {syncFreshnessLabel}
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface-dim border border-outline text-[11px] lg:text-xs font-mono font-bold text-on-surface-dim">
                <Clock className="w-3.5 h-3.5 text-primary" />
                {engine.serverClock.mvtDisplayDate} · {engine.serverClock.mvtTime} MVT
              </span>
              {engine.hasActiveWhatIf && (
                <button
                  onClick={engine.resetWhatIf}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-amber-500/15 text-amber-500 border border-amber-500/30 text-[11px] lg:text-xs font-bold uppercase tracking-wider hover:bg-amber-500/25 transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Scenario Active (Reset)
                </button>
              )}
            </div>
            <p className="text-xs lg:text-sm text-on-surface-dim">
              Velana International Airport (MLE) · <span className="font-semibold text-on-surface">{modelSourceLabel}</span>
              {engine.selectedFuelType === FuelType.JET_A1 && engine.activeDepartureLegsCount > 0 && (
                <span>
                  {' '}· {engine.activeIntSchedulesCount} INT &amp; {engine.activeDomSchedulesCount} DOM active departure legs
                  {engine.expiredSchedulesCount > 0 && ` (${engine.expiredSchedulesCount} expired auto-excluded)`}
                </span>
              )}
            </p>
          </div>
        </div>

        {/* Fuel Grade Switcher + Sync + Export */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center bg-surface-dim p-1 rounded-xl border border-outline">
            {[FuelType.JET_A1, FuelType.DIESEL, FuelType.PETROL].map(ft => (
              <button
                key={ft}
                onClick={() => engine.setSelectedFuelType(ft)}
                className={`min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  engine.selectedFuelType === ft
                    ? 'kinetic-gradient text-white shadow-sm'
                    : 'text-on-surface-dim hover:text-on-surface'
                }`}
              >
                {ft}
              </button>
            ))}
          </div>

          <button
            onClick={engine.handleRecalculate}
            disabled={engine.isRecalculating}
            className="min-h-[42px] inline-flex items-center gap-2 px-3.5 py-2 bg-surface-dim border border-outline rounded-2xl text-xs font-bold text-on-surface hover:border-primary/40 active:scale-95 transition-all"
            title="Sync live stock, ullage, tanker pipeline, FIDS, schedules, and QC status"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-primary ${engine.isRecalculating ? 'animate-spin' : ''}`} />
            {engine.isRecalculating ? 'Syncing…' : 'Sync Live'}
          </button>

          <button
            onClick={engine.exportForecastCSV}
            className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 bg-surface-dim border border-outline rounded-2xl text-xs font-bold text-on-surface hover:border-primary/40 active:scale-95 transition-all"
            title="Export forecast projection CSV"
          >
            <Download className="w-3.5 h-3.5 text-primary" />
            Export
          </button>

          {setActiveView && (
            <button
              type="button"
              onClick={() => navTo('executive')}
              aria-label="Open Executive Portal"
              title="Open Executive Portal & Shipment Strategy Board"
              className="w-[42px] h-[42px] inline-flex items-center justify-center kinetic-gradient text-white rounded-2xl shadow-premium active:scale-95 transition-all cursor-pointer shrink-0"
            >
              <Briefcase className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* ── 2. REAL-TIME MULTI-MODULE TELEMETRY FUSION BAR (FULL-WIDTH NON-NAVIGABLE LIVE FEEDS) ── */}
      <div className="rounded-2xl border border-outline/80 bg-surface-dim/40 p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-[11px] font-black uppercase tracking-wider text-on-surface-dim">
              Live Data Feeds Analyzing
            </span>
          </div>
          <span className="text-[11px] font-mono font-semibold text-on-surface-dim/80 hidden sm:inline">
            6 live fuel supply &amp; demand streams synced
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2 w-full">
          {[
            {
              label: 'Tank Farm Dips',
              value: `${engine.activeTanks.length} tanks · ${fmtCompact(engine.totalUsableStock)} L`,
              title: `Live physical dips across ${engine.activeTanks.length} tanks (${fmtCompact(engine.totalUsableStock)} L usable stock)`,
              dot: 'bg-sky-400',
              labelColor: 'text-sky-400',
              tone: 'border-sky-500/25 bg-sky-500/[0.08]',
            },
            {
              label: 'Into-Plane & FIDS (24h)',
              value: `${todayFlightCounts.int} INT / ${todayFlightCounts.dom} DOM${todayFlightCounts.adhoc > 0 ? ` · ${todayFlightCounts.adhoc} AH` : ''}`,
              title: `Full operational day (00:00–23:59 MVT): ${todayFlightCounts.total} total flights (${todayFlightCounts.int} INT, ${todayFlightCounts.dom} DOM${todayFlightCounts.adhoc > 0 ? `, ${todayFlightCounts.adhoc} Ad-Hoc` : ''}) · ${fmtCompact(engine.todayDeliveredLiters)} L fueled so far`,
              dot: 'bg-emerald-400',
              labelColor: 'text-emerald-400',
              tone: 'border-emerald-500/25 bg-emerald-500/[0.08]',
            },
            {
              label: 'Master Schedule',
              value: `${engine.activeIntSchedulesCount} INT / ${engine.activeDomSchedulesCount} DOM rules`,
              title: `Active seasonal timetable rows (non-expired weekly templates): ${engine.activeIntSchedulesCount} INT & ${engine.activeDomSchedulesCount} DOM.${todayScheduledRow ? ` Operating today: ${todayScheduledRow.intFlightCount} INT / ${todayScheduledRow.domFlightCount} DOM.` : ''}`,
              dot: 'bg-indigo-400',
              labelColor: 'text-indigo-400',
              tone: 'border-indigo-500/25 bg-indigo-500/[0.08]',
            },
            {
              label: 'Seaplane Ops',
              value: `~${fmtCompact(engine.effectiveSeaplaneDailyAvg)} L/d`,
              title: `Seaplane base daily average (~${fmtCompact(engine.effectiveSeaplaneDailyAvg)} L/d) adjusted by day-of-week resort transfer wave`,
              dot: 'bg-amber-400',
              labelColor: 'text-amber-400',
              tone: 'border-amber-500/25 bg-amber-500/[0.08]',
            },
            {
              label: 'Marine & Ad-Hoc',
              value: `${fmtCompact(engine.effectiveMarineDailyAvg + engine.effectiveAdhocDailyAvg)} L/d`,
              title: `Non-scheduled Marine Loading (${fmtCompact(engine.effectiveMarineDailyAvg)} L/d) + Ad-Hoc charters (${fmtCompact(engine.effectiveAdhocDailyAvg)} L/d)`,
              dot: 'bg-rose-400',
              labelColor: 'text-rose-400',
              tone: 'border-rose-500/25 bg-rose-500/[0.08]',
            },
            {
              label: 'Tanker Pipeline',
              value: nextConfirmedTanker ? `${nextConfirmedTanker.vessel} (${nextConfirmedTanker.etaDays}d)` : 'No upcoming vessel',
              title: nextConfirmedTanker
                ? `Next vessel: ${nextConfirmedTanker.vessel} (${nextConfirmedTanker.orderQtyMt.toLocaleString()} MT) arriving ${nextConfirmedTanker.adjustedArrivalDate}`
                : 'No upcoming tanker scheduled in Executive Shipment Board',
              dot: nextConfirmedTanker ? 'bg-cyan-400' : 'bg-amber-400',
              labelColor: nextConfirmedTanker ? 'text-cyan-400' : 'text-amber-400',
              tone: nextConfirmedTanker ? 'border-cyan-500/25 bg-cyan-500/[0.08]' : 'border-amber-500/25 bg-amber-500/[0.08]',
            },
          ].map(feed => (
            <div
              key={feed.label}
              title={feed.title}
              className={`flex flex-col justify-center px-3 py-2 rounded-xl border min-w-0 ${feed.tone}`}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${feed.dot}`} />
                <span className={`font-extrabold uppercase tracking-wider text-[10px] truncate ${feed.labelColor}`}>
                  {feed.label}
                </span>
              </div>
              <span className="font-mono font-bold text-xs text-on-surface truncate mt-0.5">
                {feed.value}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* ── 3. EXECUTIVE HERO KPI CARDS (VIBRANT COLOR-ACCENTED) ── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">

        {/* KPI 1: Remaining Jet A-1 Stock & Runway */}
        <div className={`card-premium p-5 bg-gradient-to-br via-surface to-surface border border-t-4 flex flex-col justify-between gap-3 ${
          engine.daysStockWillLast < 14
            ? 'from-rose-500/[0.14] border-rose-500/35 border-t-rose-500'
            : engine.daysStockWillLast < 22
            ? 'from-amber-500/[0.14] border-amber-500/35 border-t-amber-500'
            : 'from-emerald-500/[0.14] border-emerald-500/35 border-t-emerald-500'
        }`}>
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className={`text-xs font-extrabold uppercase tracking-wider ${runwayPolicy.textClass}`}>
                Remaining {engine.selectedFuelType}
              </div>
              <div className="text-xs lg:text-sm text-on-surface-dim/85 mt-0.5">Usable Stock &amp; Runway</div>
            </div>
            <span className={`px-2.5 py-1 rounded-full text-[11px] lg:text-xs font-bold border ${runwayPolicy.pillClass}`}>
              {runwayPolicy.label}
            </span>
          </div>

          <div>
            <div className="flex items-baseline justify-between gap-2">
              <div className="text-3xl sm:text-4xl font-black font-mono tracking-tight text-on-surface">
                {fmtCompact(engine.totalUsableStock)}
                <span className="text-sm lg:text-base font-bold text-on-surface-dim ml-1">L</span>
              </div>
              <div className="text-right">
                <div className={`text-base lg:text-lg font-mono font-black ${runwayPolicy.textClass}`}>
                  {engine.daysStockWillLast >= 120 ? '120+' : engine.daysStockWillLast} days
                </div>
                <div className="text-xs text-on-surface-dim font-mono">P90: {engine.p90DaysStockWillLast}d</div>
              </div>
            </div>

            <div className="mt-3 w-full bg-surface-dim h-2 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-700 ${runwayPolicy.barClass}`}
                style={{ width: `${Math.min(100, (engine.daysStockWillLast / 35) * 100)}%` }}
              />
            </div>

            <div className="mt-2.5 flex items-center justify-between text-xs text-on-surface-dim">
              <span>Reserve hit: <strong className="text-on-surface font-mono">{engine.criticalDateStr}</strong></span>
              <span className="font-mono">Gross: {fmtCompact(engine.bulkGrossStock)} L</span>
            </div>
          </div>
        </div>

        {/* KPI 2: NFF Main Tanks Ullage (TK-101, TK-102, TK-103) */}
        <div className="card-premium p-5 bg-gradient-to-br from-sky-500/[0.14] via-surface to-surface border border-sky-500/35 border-t-4 border-t-sky-500 flex flex-col justify-between gap-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-extrabold uppercase tracking-wider text-sky-400">
                NFF Main Tanks Ullage
              </div>
              <div className="text-xs lg:text-sm text-on-surface-dim/85 mt-0.5">
                {engine.selectedFuelType === FuelType.JET_A1 ? 'TK-101 · TK-102 · TK-103' : 'New Fuel Farm'}
              </div>
            </div>
            <span className={`px-2.5 py-1 rounded-full text-[11px] lg:text-xs font-bold border font-mono ${
              engine.nffSummary.fillPercent > 90
                ? 'bg-warning/15 text-warning border-warning/30'
                : 'bg-sky-500/15 text-sky-400 border-sky-500/30'
            }`}>
              {engine.nffSummary.freePercent}% FREE
            </span>
          </div>

          <div>
            <div className="flex items-baseline justify-between gap-2">
              <div className="text-3xl sm:text-4xl font-black font-mono tracking-tight text-sky-400">
                {fmtCompact(engine.nffSummary.ullageLiters)}
                <span className="text-sm lg:text-base font-bold text-on-surface-dim ml-1">L</span>
              </div>
              <div className="text-right">
                <div className="text-sm lg:text-base font-mono font-bold text-on-surface">
                  {Math.round(engine.nffSummary.ullageLiters / engine.litersPerMt).toLocaleString()} MT
                </div>
                <div className="text-xs text-on-surface-dim font-mono">
                  of {fmtCompact(engine.nffSummary.capacityLiters)} L cap
                </div>
              </div>
            </div>

            {/* Individual NFF main tank fill mini-strips */}
            {engine.nffSummary.tanks.length > 0 ? (
              <div className="mt-3 grid grid-cols-3 gap-1.5">
                {engine.nffSummary.tanks.slice(0, 3).map(t => (
                  <div key={t.id} className="rounded-xl bg-sky-500/[0.08] border border-sky-500/25 px-2.5 py-1.5">
                    <div className="flex items-center justify-between text-[11px] font-mono font-bold text-on-surface-dim">
                      <span>{t.name.replace(/\s*\(NFF\)/i, '')}</span>
                      <span>{t.fillPercent}%</span>
                    </div>
                    <div className="text-xs lg:text-sm font-mono font-black text-sky-400 truncate mt-0.5">
                      {fmtCompact(t.ullageLiters)} L
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="mt-3 text-xs text-on-surface-dim">
                Total Farm Ullage: <strong className="font-mono text-on-surface">{fmtCompact(engine.ullageVolume)} L</strong>
              </div>
            )}
          </div>
        </div>

        {/* KPI 3: Projected Sales in Coming Days */}
        <div className="card-premium p-5 bg-gradient-to-br from-violet-500/[0.14] via-surface to-surface border border-violet-500/35 border-t-4 border-t-violet-500 flex flex-col justify-between gap-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-extrabold uppercase tracking-wider text-violet-400">Projected Sales</div>
              <div className="text-xs lg:text-sm text-on-surface-dim/85 mt-0.5">Coming Days Outflow</div>
            </div>
            <span className="px-2.5 py-1 rounded-full text-[11px] lg:text-xs font-bold bg-violet-500/15 text-violet-400 border border-violet-500/30 font-mono">
              {fmtCompact(engine.projectedSales.dailyAvgLiters)} L/d
            </span>
          </div>

          <div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-xl bg-indigo-500/[0.10] border border-indigo-500/25 px-3 py-2">
                <div className="text-[11px] font-bold uppercase text-indigo-400">Next 7 Days</div>
                <div className="text-xl lg:text-2xl font-black font-mono text-on-surface leading-tight mt-0.5">
                  {fmtCompact(engine.projectedSales.next7DaysLiters)} L
                </div>
                <div className="text-xs font-mono text-on-surface-dim mt-0.5">
                  {engine.projectedSales.next7DaysMt.toLocaleString()} MT
                </div>
              </div>
              <div className="rounded-xl bg-violet-500/[0.10] border border-violet-500/25 px-3 py-2">
                <div className="text-[11px] font-bold uppercase text-violet-400">Next 30 Days</div>
                <div className="text-xl lg:text-2xl font-black font-mono text-violet-400 leading-tight mt-0.5">
                  {fmtCompact(engine.projectedSales.next30DaysLiters)} L
                </div>
                <div className="text-xs font-mono text-on-surface-dim mt-0.5">
                  {engine.projectedSales.next30DaysMt.toLocaleString()} MT
                </div>
              </div>
            </div>

            {engine.selectedFuelType === FuelType.JET_A1 ? (
              <>
                <div className="mt-3 w-full h-2 rounded-full overflow-hidden flex bg-surface-dim">
                  <div className="bg-sky-500 h-full" style={{ width: `${channelMix.intPct}%` }} />
                  <div className="bg-emerald-500 h-full" style={{ width: `${channelMix.domPct}%` }} />
                  <div className="bg-amber-500 h-full" style={{ width: `${channelMix.seaPct}%` }} />
                  <div className="bg-rose-500 h-full" style={{ width: `${channelMix.marAdhocPct}%` }} />
                </div>
                <div className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-xs font-mono font-extrabold">
                  <span className="inline-flex items-center gap-1 text-sky-400">
                    <span className="w-2 h-2 rounded-full bg-sky-500 shrink-0" />
                    INT {channelMix.intPct}%
                  </span>
                  <span className="inline-flex items-center gap-1 text-emerald-400">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                    DOM {channelMix.domPct}%
                  </span>
                  <span className="inline-flex items-center gap-1 text-amber-400">
                    <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                    SEA {channelMix.seaPct}%
                  </span>
                  <span className="inline-flex items-center gap-1 text-rose-400">
                    <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" />
                    M/AH {channelMix.marAdhocPct}%
                  </span>
                </div>
              </>
            ) : (
              <div className="mt-2.5 text-xs text-on-surface-dim font-mono">
                LFS / AFS Daily Avg: {fmtCompact(engine.projectedSales.dailyAvgLiters)} L/day
              </div>
            )}
          </div>
        </div>

        {/* KPI 4: Next Tanker & Supply Gap (Executive Replenishment Window) */}
        {(() => {
          const safetyGap = nextConfirmedTanker
            ? parseFloat((engine.daysStockWillLast - nextConfirmedTanker.etaDays).toFixed(1))
            : null;
          const isShortfall = safetyGap !== null && safetyGap < 0;
          const isTight = safetyGap !== null && safetyGap >= 0 && safetyGap < 5;
          return (
            <div className={`card-premium p-5 bg-gradient-to-br via-surface to-surface border border-t-4 flex flex-col justify-between gap-3 ${
              isShortfall
                ? 'from-rose-500/[0.14] border-rose-500/35 border-t-rose-500'
                : isTight || !nextConfirmedTanker
                ? 'from-amber-500/[0.13] border-amber-500/30 border-t-amber-500'
                : 'from-emerald-500/[0.14] border-emerald-500/35 border-t-emerald-500'
            }`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className={`text-xs font-extrabold uppercase tracking-wider ${
                    isShortfall ? 'text-rose-400' : isTight || !nextConfirmedTanker ? 'text-amber-400' : 'text-emerald-400'
                  }`}>
                    Next Tanker &amp; Supply Window
                  </div>
                  <div className="text-xs lg:text-sm text-on-surface-dim/85 mt-0.5 truncate">
                    {nextConfirmedTanker
                      ? `${nextConfirmedTanker.vessel} · ${nextConfirmedTanker.adjustedArrivalDate}`
                      : 'No upcoming tanker scheduled'}
                  </div>
                </div>
                <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold border shrink-0 font-mono ${
                  isShortfall
                    ? 'bg-error/15 text-error border-error/30'
                    : isTight || !nextConfirmedTanker
                    ? 'bg-warning/15 text-warning border-warning/30'
                    : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                }`}>
                  {safetyGap === null
                    ? 'UNSCHEDULED'
                    : isShortfall
                    ? `${safetyGap}d GAP`
                    : `+${safetyGap}d BUFFER`}
                </span>
              </div>

              <div>
                <div className="flex items-baseline justify-between gap-2">
                  <div className={`text-3xl sm:text-4xl font-black font-mono tracking-tight ${
                    isShortfall ? 'text-rose-400' : !nextConfirmedTanker ? 'text-amber-400' : 'text-emerald-400'
                  }`}>
                    {nextConfirmedTanker ? `ETA ${nextConfirmedTanker.etaDays}d` : '—'}
                  </div>
                  <div className="text-right">
                    <div className="text-sm lg:text-base font-mono font-bold text-on-surface">
                      {nextConfirmedTanker ? `${fmtCompact(nextConfirmedTanker.quantityLiters)} L` : `Need ~${engine.recommendedOrderMt.toLocaleString()} MT`}
                    </div>
                    <div className="text-xs text-on-surface-dim font-mono">
                      {nextConfirmedTanker
                        ? `${nextConfirmedTanker.orderQtyMt.toLocaleString()} MT parcel`
                        : `${fmtCompact(engine.recommendedOrderVolume)} L (${engine.horizonDays}d)`}
                    </div>
                  </div>
                </div>

                <div className="mt-3 pt-2.5 border-t border-outline/40 flex items-center justify-between gap-2 text-[11px] font-mono text-on-surface-dim">
                  <span>Today: <strong className="text-on-surface">{fmtCompact(engine.todayDeliveredLiters)} L</strong> / {fmtCompact(engine.todayProjectedTotal)} L</span>
                  {engine.activeServiceTank && (
                    <span
                      title={`Estimated remaining operating hours before active service tank ${engine.activeServiceTank.name} reaches dead-stock minimum and requires switchover to a standby tank${engine.projectedSwitchHour ? ` (~${engine.projectedSwitchHour} MVT)` : ''}`}
                      className={`cursor-help ${engine.serviceTankStatus === 'CRITICAL_SWITCH_DUE' ? 'text-rose-400 font-bold' : 'text-emerald-400 font-bold'}`}
                    >
                      {engine.activeServiceTank.name.split(' ')[0]} switch: ~{engine.serviceTankHoursRemaining}h
                    </span>
                  )}
                </div>
              </div>
            </div>
          );
        })()}
      </div>

      {/* ── 4. OPERATIONAL ADVISORY ALERTS ── */}
      {engine.proactiveAlerts.length > 0 && (
        <div className="space-y-2.5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {visibleAlerts.map(alert => (
              <div
                key={alert.id}
                className={`px-4 py-3.5 rounded-2xl border flex items-center justify-between gap-3 ${
                  alert.severity === 'critical'
                    ? 'bg-error/[0.07] border-error/35'
                    : alert.severity === 'warning'
                    ? 'bg-warning/[0.07] border-warning/35'
                    : 'bg-primary/[0.05] border-primary/25'
                }`}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className={`p-2 rounded-xl shrink-0 mt-0.5 ${
                    alert.severity === 'critical' ? 'bg-error/15 text-error'
                    : alert.severity === 'warning' ? 'bg-warning/15 text-warning'
                    : 'bg-primary/15 text-primary'
                  }`}>
                    {alert.severity === 'critical' ? <ShieldAlert className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs lg:text-sm font-bold text-on-surface">{alert.title}</div>
                    <p className="text-xs lg:text-[13px] text-on-surface-dim mt-0.5 leading-relaxed">{alert.message}</p>
                  </div>
                </div>
                {alert.targetView && setActiveView && (
                  <button
                    onClick={() => navTo(alert.targetView)}
                    className="shrink-0 min-h-[36px] px-3 py-1.5 rounded-xl bg-surface border border-outline text-xs font-bold text-primary hover:bg-primary/10 transition-colors whitespace-nowrap"
                  >
                    {alert.actionLabel}
                  </button>
                )}
              </div>
            ))}
          </div>
          {engine.proactiveAlerts.length > 2 && (
            <button
              onClick={() => setShowAllAlerts(v => !v)}
              className="text-[11px] font-bold text-primary hover:underline inline-flex items-center gap-1"
            >
              {showAllAlerts ? (
                <>Hide extra advisories <ChevronUp className="w-3.5 h-3.5" /></>
              ) : (
                <>Show {engine.proactiveAlerts.length - 2} more advisory notice(s) <ChevronDown className="w-3.5 h-3.5" /></>
              )}
            </button>
          )}
        </div>
      )}

      {/* ── 5. PRIMARY EXECUTIVE CHART (STOCK RUNWAY WITH P10–P90 BAND ↔ 24H INTRADAY) ── */}
      <div className="card-premium p-5 sm:p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div ref={heroPill.containerRef} className="relative flex bg-surface-dim p-1 rounded-xl border border-outline shadow-inner">
              <div
                className="absolute top-1 bottom-1 rounded-lg kinetic-gradient-no-glow transition-all duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)] shadow-premium pointer-events-none"
                style={{ left: heroPill.style.left, width: heroPill.style.width, opacity: heroPill.style.opacity }}
              />
              <button
                ref={heroPill.setItemRef('runway')}
                onClick={() => setHeroChartMode('runway')}
                className={`relative z-10 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  heroChartMode === 'runway' ? 'text-white' : 'text-on-surface-dim hover:text-on-surface'
                }`}
              >
                {engine.horizonDays}-Day Stock Runway
              </button>
              <button
                ref={heroPill.setItemRef('intraday')}
                onClick={() => setHeroChartMode('intraday')}
                className={`relative z-10 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  heroChartMode === 'intraday' ? 'text-white' : 'text-on-surface-dim hover:text-on-surface'
                }`}
              >
                Today 24h Intraday
              </button>
            </div>

            {heroChartMode === 'runway' && nextConfirmedTanker && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-500 border border-emerald-500/20 text-[11px] font-semibold">
                <Ship className="w-3.5 h-3.5" />
                Next Tanker: {nextConfirmedTanker.vessel} in {nextConfirmedTanker.etaDays}d ({fmtCompact(nextConfirmedTanker.quantityLiters)} L)
              </span>
            )}
          </div>

          {heroChartMode === 'runway' ? (
            <div className="flex flex-wrap items-center gap-2">
              <div ref={horizonPill.containerRef} className="relative flex bg-surface-dim p-0.5 rounded-xl border border-outline shadow-inner">
                <div
                  className="absolute top-0.5 bottom-0.5 rounded-lg kinetic-gradient-no-glow transition-all duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)] shadow-premium pointer-events-none"
                  style={{ left: horizonPill.style.left, width: horizonPill.style.width, opacity: horizonPill.style.opacity }}
                />
                {([14, 30, 60, 90] as const).map(d => (
                  <button
                    key={d}
                    ref={horizonPill.setItemRef(d)}
                    onClick={() => engine.setHorizonDays(d)}
                    className={`relative z-10 min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold transition-colors cursor-pointer ${
                      engine.horizonDays === d ? 'text-white' : 'text-on-surface-dim hover:text-on-surface'
                    }`}
                  >
                    {d}D
                  </button>
                ))}
              </div>

              <select
                value={engine.predictionModelMode}
                onChange={e => engine.setPredictionModelMode(e.target.value as any)}
                className="min-h-[34px] px-3 py-1 rounded-xl bg-surface-dim border border-outline text-xs font-semibold text-on-surface outline-none focus:border-primary"
              >
                <option value="hybrid">Hybrid (Schedule + History)</option>
                <option value="schedule">Schedule Only</option>
                <option value="historical">Historical 30d Only</option>
              </select>

              <button
                onClick={() => setShowConfidenceBand(v => !v)}
                className={`min-h-[34px] px-3 py-1 rounded-xl border text-xs font-semibold transition-colors ${
                  showConfidenceBand
                    ? 'bg-primary/10 text-primary border-primary/30'
                    : 'bg-surface-dim text-on-surface-dim border-outline'
                }`}
              >
                P10–P90 Band
              </button>
            </div>
          ) : (
            <span className="text-xs font-mono font-bold px-3 py-1 rounded-xl bg-primary/10 text-primary self-start md:self-auto">
              Current Hour: {String(engine.serverClock.mvtParts.hour).padStart(2, '0')}:00 MVT
            </span>
          )}
        </div>

        <div className="w-full h-[320px] sm:h-[360px]">
          <ResponsiveContainer width="100%" height="100%">
            {heroChartMode === 'runway' ? (
              <ComposedChart data={engine.simulationData} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="p50StockFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0284c7" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#0284c7" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--color-outline)" opacity={0.4} />
                <XAxis dataKey="dateShort" tick={chartAxisTick} interval="preserveStartEnd" minTickGap={26} />
                <YAxis tick={chartAxisTick} tickFormatter={v => fmtCompact(v)} width={56} />
                <Tooltip
                  contentStyle={tooltipContentStyle}
                  labelFormatter={(_, payload) => {
                    const row = payload?.[0]?.payload;
                    if (!row) return '';
                    return `${row.day} · ${row.date}${row.shipmentLabel ? ` · Tanker: ${row.shipmentLabel}` : ''}`;
                  }}
                  formatter={(value: any, name: any) => {
                    if (Array.isArray(value)) {
                      return [`${fmtCompact(value[0])} L – ${fmtCompact(value[1])} L`, name];
                    }
                    return [`${Number(value || 0).toLocaleString()} L`, name];
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 600 }} />
                <ReferenceLine
                  y={engine.safeReserveThreshold}
                  stroke="#ef4444"
                  strokeDasharray="6 4"
                  strokeWidth={1.5}
                  label={{
                    value: `Safe Reserve (${fmtCompact(engine.safeReserveThreshold)} L · ${engine.safeReserveDays}d)`,
                    position: 'insideTopRight',
                    fill: '#ef4444',
                    fontSize: 11,
                    fontWeight: 700,
                  }}
                />
                {showConfidenceBand && (
                  <Area
                    type="monotone"
                    dataKey="confidenceBand"
                    name="P10–P90 Risk Envelope"
                    stroke="none"
                    fill="#38bdf8"
                    fillOpacity={0.16}
                  />
                )}
                <Area
                  type="monotone"
                  dataKey="stockLevel"
                  name={engine.hasActiveWhatIf ? 'Simulated Usable Stock (P50)' : 'Expected Usable Stock (P50)'}
                  stroke="#0284c7"
                  strokeWidth={2.75}
                  fill="url(#p50StockFill)"
                />
                {showConfidenceBand && (
                  <Line
                    type="monotone"
                    dataKey="stockP90"
                    name="High-Demand Stress (P90)"
                    stroke="#f59e0b"
                    strokeWidth={1.5}
                    strokeDasharray="4 4"
                    dot={false}
                  />
                )}
                {engine.hasActiveWhatIf && (
                  <Line
                    type="monotone"
                    dataKey="baselineStockLevel"
                    name="Baseline (No What-If)"
                    stroke="#10b981"
                    strokeWidth={2}
                    strokeDasharray="5 5"
                    dot={false}
                  />
                )}
                <Bar dataKey="shipmentInflow" name="Confirmed Tanker Arrival" fill="#10b981" barSize={16} radius={[5, 5, 0, 0]} />
              </ComposedChart>
            ) : (
              <ComposedChart data={engine.intradayHourlyCurve} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--color-outline)" opacity={0.4} />
                <XAxis dataKey="hour" tick={chartAxisTick} interval="preserveStartEnd" minTickGap={20} />
                <YAxis yAxisId="left" tick={chartAxisTick} tickFormatter={v => fmtCompact(v)} width={56} />
                {engine.activeServiceTank && (
                  <YAxis yAxisId="right" orientation="right" tick={chartAxisTick} tickFormatter={v => fmtCompact(v)} width={56} />
                )}
                <Tooltip
                  contentStyle={tooltipContentStyle}
                  formatter={(value: any, name: any) => [`${Number(value || 0).toLocaleString()} L`, name]}
                />
                <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 600 }} />
                <ReferenceLine
                  yAxisId="left"
                  x={`${String(engine.serverClock.mvtParts.hour).padStart(2, '0')}:00`}
                  stroke="#ef4444"
                  strokeDasharray="4 4"
                  label={{ value: 'NOW', position: 'top', fill: '#ef4444', fontSize: 11, fontWeight: 800 }}
                />
                <Bar yAxisId="left" dataKey="actualLiters" name="Actual Delivered" stackId="a" fill="#10b981" radius={[3, 3, 0, 0]} />
                <Bar yAxisId="left" dataKey="remainingScheduledLiters" name="Scheduled Queue" stackId="a" fill="#0ea5e9" opacity={0.78} radius={[3, 3, 0, 0]} />
                <Line yAxisId="left" type="monotone" dataKey="historicalAvgLiters" name="30d Hourly Profile" stroke="#94a3b8" strokeWidth={1.75} strokeDasharray="4 4" dot={false} />
                {engine.activeServiceTank && (
                  <Line yAxisId="right" type="monotone" dataKey="projectedServiceTankLiters" name={`${engine.activeServiceTank.name} Usable`} stroke="#f59e0b" strokeWidth={2.5} dot={false} />
                )}
              </ComposedChart>
            )}
          </ResponsiveContainer>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-outline/60 text-xs lg:text-[13px] text-on-surface-dim">
          <span>
            {heroChartMode === 'runway'
              ? 'Usable Jet A-1 runway excludes tank bottoms & TK-106 recovery. Confirmed future tanker arrivals are shown in green.'
              : 'Real-time MVT hourly demand combining completed fueling tickets with remaining scheduled flights.'}
          </span>
          <span className="font-mono font-semibold text-on-surface">
            NFF Main Ullage: {fmtCompact(engine.nffSummary.ullageLiters)} L ({engine.nffSummary.freePercent}% free)
          </span>
        </div>
      </div>

      {/* ── 6. STREAMLINED 3-TAB MANAGEMENT WORKSPACE ── */}
      <div className="space-y-5">
        <div className="pb-1">
          <div ref={tabPill.containerRef} className="relative grid grid-cols-3 md:inline-flex gap-1 bg-surface-dim p-1 rounded-xl border border-outline shadow-inner w-full md:w-auto">
            <div
              className="absolute top-1 bottom-1 rounded-lg kinetic-gradient-no-glow transition-all duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)] shadow-premium pointer-events-none"
              style={{ left: tabPill.style.left, width: tabPill.style.width, opacity: tabPill.style.opacity }}
            />
            {[
              { id: 'demand' as ManagementTab, label: 'Sales Outlook & Carriers', icon: TrendingUp },
              { id: 'supply' as ManagementTab, label: 'NFF Ullage & Tanker Planning', icon: Ship },
              { id: 'scenarios' as ManagementTab, label: 'Scenario Lab & Ramp Ops', icon: Sliders },
            ].map((tab, idx, arr) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              const isFirst = idx === 0;
              const isLast = idx === arr.length - 1;
              const bubblePos = isFirst ? 'left-0' : isLast ? 'right-0' : 'left-1/2 -translate-x-1/2';
              const arrowPos = isFirst ? 'left-5' : isLast ? 'right-5' : 'left-1/2 -translate-x-1/2';
              return (
                <button
                  key={tab.id}
                  ref={tabPill.setItemRef(tab.id)}
                  type="button"
                  title={tab.label}
                  aria-label={tab.label}
                  onClick={() => {
                    setActiveTab(tab.id);
                    setActiveTabTooltip(tab.id);
                    setTimeout(() => setActiveTabTooltip(prev => (prev === tab.id ? null : prev)), 1800);
                  }}
                  className={`relative z-10 min-h-[42px] flex md:inline-flex items-center justify-center gap-2 px-2 md:px-4 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer group ${
                    active ? 'text-white' : 'text-on-surface-dim hover:text-on-surface'
                  }`}
                >
                  <div
                    className={`absolute bottom-full mb-2.5 ${bubblePos} bg-surface-container border border-outline px-2.5 py-1.5 rounded-xl text-[10px] font-black text-on-surface uppercase tracking-wider shadow-premium z-50 whitespace-nowrap pointer-events-none transition-opacity duration-200 md:hidden ${
                      activeTabTooltip === tab.id ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100'
                    }`}
                  >
                    {tab.label}
                    <div className={`absolute top-full ${arrowPos} w-0 h-0 border-x-4 border-x-transparent border-t-4 border-t-outline`} />
                  </div>
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="hidden md:inline whitespace-nowrap">{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* ══════════════════════════════════════════════════════════════════════ */}
        {/* TAB 1: SALES OUTLOOK & OPERATING CARRIERS                             */}
        {/* ══════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'demand' && (
          <div className="space-y-5">

            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
              {/* Daily Projected Sales Stacked Bar Chart */}
              <div className="xl:col-span-7 card-premium p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm lg:text-base font-black text-on-surface">
                      Projected Daily Sales ({engine.forecastDaysCount} Days)
                    </h3>
                    <p className="text-xs lg:text-sm text-on-surface-dim mt-0.5">
                      Scheduled flights (historical backlog calibrated) + Seaplane + Marine Loading + Ad-Hoc
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {engine.selectedFuelType === FuelType.JET_A1 && (
                      <div ref={categoryPill.containerRef} className="relative flex bg-surface-dim p-0.5 rounded-xl border border-outline shadow-inner">
                        <div
                          className="absolute top-0.5 bottom-0.5 rounded-lg kinetic-gradient-no-glow transition-all duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)] shadow-premium pointer-events-none"
                          style={{ left: categoryPill.style.left, width: categoryPill.style.width, opacity: categoryPill.style.opacity }}
                        />
                        {(['ALL', 'INT', 'DOM'] as const).map(cat => (
                          <button
                            key={cat}
                            ref={categoryPill.setItemRef(cat)}
                            onClick={() => engine.setForecastCategoryFilter(cat)}
                            className={`relative z-10 min-h-[30px] px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                              engine.forecastCategoryFilter === cat ? 'text-white' : 'text-on-surface-dim hover:text-on-surface'
                            }`}
                          >
                            {cat}
                          </button>
                        ))}
                      </div>
                    )}
                    <select
                      value={engine.forecastDaysCount}
                      onChange={e => engine.setForecastDaysCount(Number(e.target.value))}
                      className="min-h-[32px] px-2.5 py-1 rounded-xl bg-surface-dim border border-outline text-xs font-bold text-on-surface"
                    >
                      <option value={7}>7 Days</option>
                      <option value={14}>14 Days</option>
                      <option value={30}>30 Days</option>
                    </select>
                  </div>
                </div>

                {engine.selectedFuelType !== FuelType.JET_A1 ? (
                  <div className="w-full h-[290px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={engine.simulationData.slice(0, engine.forecastDaysCount)} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--color-outline)" opacity={0.35} />
                        <XAxis dataKey="dateShort" tick={chartAxisTick} interval="preserveStartEnd" />
                        <YAxis tick={chartAxisTick} tickFormatter={v => fmtCompact(v)} width={52} />
                        <Tooltip contentStyle={tooltipContentStyle} formatter={(v: any, name: any) => [`${Number(v || 0).toLocaleString()} L`, name]} />
                        <Bar dataKey="dailyDemand" name={`Projected ${engine.selectedFuelType} Sales`} fill="#0284c7" radius={[5, 5, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ) : engine.predictiveScheduleData.length === 0 ? (
                  <div className="py-12 px-4 text-center rounded-2xl border border-dashed border-outline space-y-2">
                    <Calendar className="w-7 h-7 text-on-surface-dim/50 mx-auto" />
                    <p className="text-xs font-bold text-on-surface">No Active Master Schedules Loaded</p>
                    <p className="text-xs text-on-surface-dim max-w-md mx-auto">
                      Seasonal flight schedules are managed by System Administrators to drive flight-level demand projections.
                    </p>
                    {isAdmin && setActiveView && (
                      <button
                        onClick={() => navTo('admin')}
                        className="mt-2 px-3.5 py-1.5 rounded-xl bg-primary/10 text-primary text-xs font-bold hover:bg-primary/20"
                      >
                        Open System Settings
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="w-full h-[290px]">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={engine.predictiveScheduleData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap="22%">
                          <CartesianGrid strokeDasharray="3 3" stroke="var(--color-outline)" opacity={0.3} vertical={false} />
                          <XAxis dataKey="dateShort" tick={chartAxisTick} interval="preserveStartEnd" />
                          <YAxis tick={chartAxisTick} tickFormatter={v => fmtCompact(v)} width={52} />
                          <Tooltip
                            cursor={{ fill: 'rgba(148, 163, 184, 0.10)', radius: 6 }}
                            contentStyle={tooltipContentStyle}
                            labelFormatter={(_, payload) => {
                              const r = payload?.[0]?.payload;
                              if (!r) return '';
                              const extra = r.singleDayNotes && r.singleDayNotes.length > 0
                                ? ` · Single-Day: ${r.singleDayNotes.join(', ')}`
                                : '';
                              return `${r.dayName}, ${r.date} · Total ${Number(r.totalAirportUplift || 0).toLocaleString()} L (${r.scheduledFlightCount} dep. flights)${extra}`;
                            }}
                            formatter={(v: any, name: any) => [`${Number(v || 0).toLocaleString()} L`, name]}
                          />
                          <Legend wrapperStyle={{ fontSize: '11.5px', fontWeight: 700, paddingTop: '6px' }} />
                          {engine.forecastCategoryFilter !== 'DOM' && (
                            <Bar dataKey="intBlendedUplift" name="Scheduled INT" stackId="demand" fill="#0ea5e9" />
                          )}
                          {engine.forecastCategoryFilter !== 'INT' && (
                            <Bar dataKey="domBlendedUplift" name="Scheduled DOM" stackId="demand" fill="#10b981" />
                          )}
                          {engine.forecastCategoryFilter === 'ALL' && engine.predictiveScheduleData.some(d => d.seaplaneUplift > 0) && (
                            <Bar dataKey="seaplaneUplift" name="Seaplane" stackId="demand" fill="#f59e0b" />
                          )}
                          {engine.forecastCategoryFilter === 'ALL' && engine.predictiveScheduleData.some(d => d.marineUplift > 0) && (
                            <Bar dataKey="marineUplift" name="Marine Loading" stackId="demand" fill="#06b6d4" />
                          )}
                          {engine.forecastCategoryFilter === 'ALL' && engine.predictiveScheduleData.some(d => d.adhocUplift > 0) && (
                            <Bar dataKey="adhocUplift" name="Ad-Hoc Movements" stackId="demand" fill="#f43f5e" radius={[5, 5, 0, 0]} />
                          )}
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-outline/50 text-xs font-mono text-on-surface-dim">
                      <span>
                        Daily averages: Seaplane ~{fmtCompact(engine.effectiveSeaplaneDailyAvg)}/d (DOW-adjusted) · Ad-Hoc {fmtCompact(engine.effectiveAdhocDailyAvg)}/d · Marine {fmtCompact(engine.effectiveMarineDailyAvg)}/d
                      </span>
                      {engine.upcomingSingleDayProjections.length > 0 && (
                        <span className="text-primary font-bold">
                          +{engine.upcomingSingleDayProjections.length} single-day projection(s) active
                        </span>
                      )}
                    </div>
                  </>
                )}
              </div>

              {/* Top Operating Carriers (Historical-Calibrated & Frequency-Transparent) */}
              <div className="xl:col-span-5 card-premium p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm lg:text-base font-black text-on-surface flex items-center gap-1.5">
                      Top Carriers by Projected Uplift
                    </h3>
                    <p className="text-xs lg:text-sm text-on-surface-dim mt-0.5">
                      Next {engine.forecastDaysCount}d · Historical avg/flt × active schedule frequency
                    </p>
                  </div>
                </div>

                {engine.topAirlinesSummary.length === 0 ? (
                  <div className="py-10 text-center text-xs lg:text-sm text-on-surface-dim">
                    {engine.selectedFuelType === FuelType.JET_A1
                      ? 'No scheduled Jet A-1 carriers found in the selected window.'
                      : 'Carrier breakdown applies to Jet A-1 aviation schedules.'}
                  </div>
                ) : (
                  <div className="space-y-2.5 max-h-[320px] overflow-y-auto custom-scrollbar pr-1">
                    {engine.topAirlinesSummary.slice(0, 12).map(row => (
                      <div key={`${row.airline}-${row.scope}`} className="p-3 rounded-xl bg-surface-dim/60 border border-outline/60 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs lg:text-sm">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-bold text-on-surface truncate">{row.airline}</span>
                            <span className={`px-1.5 py-0.5 rounded text-[10px] lg:text-[11px] font-black uppercase shrink-0 ${
                              row.scope === 'DOM'
                                ? 'bg-cyan-500/15 text-cyan-500'
                                : 'bg-primary/15 text-primary'
                            }`}>
                              {row.scope}
                            </span>
                          </div>
                          <div className="font-mono font-bold text-on-surface shrink-0">
                            {fmtCompact(row.avgDailyUpliftLiters)} L/d
                            <span className="text-xs text-on-surface-dim font-normal ml-1.5">({row.sharePercent}%)</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-1.5 rounded-full bg-surface overflow-hidden">
                            <div
                              className={`h-full rounded-full ${row.scope === 'DOM' ? 'bg-cyan-500' : 'bg-primary'}`}
                              style={{ width: `${Math.min(100, row.sharePercent * 2.5)}%` }}
                            />
                          </div>
                          <span className="text-[11px] lg:text-xs font-mono text-on-surface-dim shrink-0">
                            ~{fmtCompact(row.avgPerFlightLiters)} L/flt · {row.avgDailyFlights}/d ({row.totalFlights} flts)
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Executive Daily Sales & Projected Stock Schedule Table */}
            {engine.selectedFuelType === FuelType.JET_A1 && engine.predictiveScheduleData.length > 0 && (
              <div className="card-premium p-5 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm lg:text-base font-black text-on-surface">
                      Daily Aviation Demand &amp; Ending Stock Schedule ({engine.forecastDaysCount} Days)
                    </h3>
                    <p className="text-xs text-on-surface-dim mt-0.5">
                      Combined INT, DOM, Seaplane, Marine Loading &amp; Ad-Hoc daily outflow with projected usable closing stock
                    </p>
                  </div>
                  <span className="px-3 py-1 rounded-xl bg-primary/10 border border-primary/25 text-primary font-mono text-xs font-black">
                    Window Total: {fmtCompact(engine.predictiveScheduleData.reduce((s, d) => s + d.totalAirportUplift, 0))} L ({Math.round(engine.predictiveScheduleData.reduce((s, d) => s + d.totalAirportUplift, 0) / engine.litersPerMt).toLocaleString()} MT)
                  </span>
                </div>

                <div className="overflow-x-auto -mx-5 sm:mx-0">
                  <table className="w-full text-left border-collapse min-w-[760px]">
                    <thead>
                      <tr className="border-b border-outline text-[11px] font-extrabold uppercase tracking-wider text-on-surface-dim bg-surface-dim/50">
                        <th className="py-2.5 px-3.5">Date (MVT)</th>
                        <th className="py-2.5 px-3 text-right">Dep. Flts</th>
                        <th className="py-2.5 px-3 text-right">INT Sched</th>
                        <th className="py-2.5 px-3 text-right">DOM Sched</th>
                        <th className="py-2.5 px-3 text-right">Sea · Mar · AH</th>
                        <th className="py-2.5 px-3 text-right">Total Sales (L)</th>
                        <th className="py-2.5 px-3 text-right">Total (MT)</th>
                        <th className="py-2.5 px-3.5 text-right">Proj. Usable Stock</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-outline/40 text-xs lg:text-sm font-mono">
                      {engine.predictiveScheduleData.map((row) => {
                        const simMatch = engine.simulationData.find(p => p.date === row.date);
                        const nonSched = row.seaplaneUplift + row.marineUplift + row.adhocUplift;
                        const projStock = simMatch ? simMatch.stockLevel : null;
                        const isBelowReserve = projStock !== null && projStock < engine.safeReserveThreshold;
                        const isDepleted = projStock !== null && projStock <= 0;
                        return (
                          <tr key={row.date} className="hover:bg-surface-dim/40 transition-colors">
                            <td className="py-2.5 px-3.5 font-sans">
                              <span className="font-bold text-on-surface">{row.dateShort}</span>
                              <span className="text-on-surface-dim ml-1.5 text-xs">{row.dayName}</span>
                              {row.hasSingleDayProjection && (
                                <span className="ml-2 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400 text-[10px] font-bold">
                                  +1D
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right text-on-surface-dim">{row.scheduledFlightCount}</td>
                            <td className="py-2.5 px-3 text-right text-sky-400 font-semibold">{fmtCompact(row.intBlendedUplift)}</td>
                            <td className="py-2.5 px-3 text-right text-emerald-400">{fmtCompact(row.domBlendedUplift)}</td>
                            <td className="py-2.5 px-3 text-right text-amber-400">{fmtCompact(nonSched)}</td>
                            <td className="py-2.5 px-3 text-right font-black text-on-surface">{row.totalAirportUplift.toLocaleString()}</td>
                            <td className="py-2.5 px-3 text-right text-on-surface-dim">{Math.round(row.totalAirportUplift / engine.litersPerMt).toLocaleString()}</td>
                            <td className={`py-2.5 px-3.5 text-right font-black ${
                              isDepleted ? 'text-rose-400' : isBelowReserve ? 'text-amber-400' : 'text-emerald-400'
                            }`}>
                              {projStock !== null ? `${fmtCompact(projStock)} L` : 'Today'}
                              {simMatch && simMatch.shipmentInflow > 0 && (
                                <span className="ml-1.5 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 text-[10px] font-sans font-bold">
                                  +{fmtCompact(simMatch.shipmentInflow)}
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Expandable Today's Live Flight Fuel Queue */}
            <div className="card-premium p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setShowLiveFlightQueue(v => !v)}
                  className="flex items-center gap-2.5 text-left"
                >
                  <div className="p-2 rounded-xl bg-primary/10 text-primary">
                    <Plane className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm lg:text-base font-black text-on-surface flex flex-wrap items-center gap-2">
                      Today&apos;s Live Flight Fuel Queue ({todayFlightCounts.total} Flights · {todayFlightCounts.int} INT / {todayFlightCounts.dom} DOM{todayFlightCounts.adhoc > 0 ? ` / ${todayFlightCounts.adhoc} AH` : ''})
                      {showLiveFlightQueue ? <ChevronUp className="w-4 h-4 text-on-surface-dim" /> : <ChevronDown className="w-4 h-4 text-on-surface-dim" />}
                    </h3>
                    <p className="text-xs lg:text-sm text-on-surface-dim">
                      Live FIDS, Into-Plane, Domestic &amp; Ad-Hoc planned vs actual uplift variance
                    </p>
                  </div>
                </button>

                {showLiveFlightQueue && (
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-on-surface-dim absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={flightSearch}
                        onChange={e => setFlightSearch(e.target.value)}
                        placeholder="Flight, dest, A/C…"
                        className="pl-8 pr-3 py-1.5 rounded-xl bg-surface-dim border border-outline text-xs text-on-surface outline-none focus:border-primary w-40"
                      />
                    </div>
                    <div ref={feedPill.containerRef} className="relative flex items-center gap-0.5 bg-surface-dim p-0.5 rounded-xl border border-outline shadow-inner">
                      <div
                        className="absolute top-0.5 bottom-0.5 rounded-lg kinetic-gradient-no-glow transition-all duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)] shadow-premium pointer-events-none"
                        style={{ left: feedPill.style.left, width: feedPill.style.width, opacity: feedPill.style.opacity }}
                      />
                      {(['ALL', 'INT', 'DOM', 'ADHOC'] as const).map(cat => (
                        <button
                          key={cat}
                          ref={feedPill.setItemRef(cat)}
                          onClick={() => setFlightFeedFilter(cat)}
                          className={`relative z-10 px-2.5 py-1 rounded-lg text-[10px] font-bold transition-colors cursor-pointer ${
                            flightFeedFilter === cat ? 'text-white' : 'text-on-surface-dim hover:text-on-surface'
                          }`}
                        >
                          {cat}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {showLiveFlightQueue && (
                <div className="overflow-x-auto -mx-5 sm:mx-0">
                  <table className="w-full text-left border-collapse min-w-[740px]">
                    <thead>
                      <tr className="border-b border-outline text-[11px] lg:text-xs font-bold uppercase tracking-wider text-on-surface-dim bg-surface-dim/40">
                        <th className="py-3 px-3.5">Flight / Scope</th>
                        <th className="py-3 px-3.5">Destination</th>
                        <th className="py-3 px-3.5">Aircraft</th>
                        <th className="py-3 px-3.5">STD / Stand</th>
                        <th className="py-3 px-3.5 text-right">Planned (L)</th>
                        <th className="py-3 px-3.5 text-right">Actual (L)</th>
                        <th className="py-3 px-3.5 text-right">Variance</th>
                        <th className="py-3 px-3.5 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-outline/50 text-xs lg:text-sm">
                      {filteredFlightFeed.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-8 text-center text-on-surface-dim">
                            No flights matched for today ({engine.serverClock.mvtDate} MVT).
                          </td>
                        </tr>
                      ) : (
                        filteredFlightFeed.slice(0, 60).map(f => (
                          <tr key={f.id} className="hover:bg-surface-dim/40 transition-colors">
                            <td className="py-2.5 px-3">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono font-bold text-on-surface">{f.flightNumber}</span>
                                <span className={`text-[9px] px-1.5 py-0.5 rounded font-black uppercase ${
                                  f.category === 'ADHOC' ? 'bg-purple-500/15 text-purple-500'
                                  : f.category === 'DOM' ? 'bg-cyan-500/15 text-cyan-500'
                                  : 'bg-primary/15 text-primary'
                                }`}>
                                  {f.category}
                                </span>
                                {f.isSwapOrAddition && (
                                  <span className="text-[9px] px-1.5 py-0.5 rounded bg-warning/15 text-warning font-bold" title={f.swapNote}>
                                    SWAP
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 font-mono font-bold text-on-surface">{f.endpointAirport}</td>
                            <td className="py-2.5 px-3 text-on-surface-dim">
                              <span className="font-semibold text-on-surface">{f.aircraftType}</span>
                              {f.aircraftReg && f.aircraftReg !== 'TBA' && <span className="ml-1 opacity-70">· {f.aircraftReg}</span>}
                            </td>
                            <td className="py-2.5 px-3 font-mono">
                              <span className="font-bold text-on-surface">{f.scheduledTime}</span>
                              <span className="text-on-surface-dim ml-1.5">{f.stand}</span>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-semibold text-on-surface">
                              {f.plannedLiters.toLocaleString()}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-bold text-emerald-500">
                              {f.actualLiters > 0 ? f.actualLiters.toLocaleString() : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-semibold">
                              {f.actualLiters > 0 ? (
                                <span className={Math.abs(f.variancePercent) > 15 ? 'text-amber-500' : 'text-emerald-500'}>
                                  {f.varianceLiters > 0 ? '+' : ''}{f.variancePercent}%
                                </span>
                              ) : (
                                <span className="text-on-surface-dim opacity-50">—</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase ${
                                  f.status === 'COMPLETED'
                                    ? 'bg-emerald-500/15 text-emerald-500'
                                    : f.status === 'IN_PROGRESS'
                                    ? 'bg-primary/15 text-primary'
                                    : 'bg-surface-dim text-on-surface-dim border border-outline'
                                }`}>
                                  {f.status}
                                </span>
                                {onStartJob && f.rawJob && f.status !== 'COMPLETED' && (
                                  <button
                                    onClick={() => onStartJob(f.rawJob!)}
                                    className="px-2 py-0.5 rounded-lg bg-primary/10 text-primary hover:bg-primary/20 text-[10px] font-bold"
                                  >
                                    Fuel
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════════ */}
        {/* TAB 2: NFF ULLAGE, TANK FARM & TANKER PLANNING (ZERO FINANCE!)        */}
        {/* ══════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'supply' && (
          <div className="space-y-5">
            {/* NFF MAIN TANKS ULLAGE BREAKDOWN CARD */}
            {engine.nffSummary.tanks.length > 0 && (
              <div className="card-premium p-5 lg:p-6 bg-gradient-to-br from-sky-500/[0.08] via-surface to-surface border border-sky-500/25 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="p-2.5 rounded-2xl bg-sky-500/15 border border-sky-500/30 text-sky-400 shrink-0">
                      <Droplets className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-base lg:text-lg font-black text-on-surface tracking-tight">
                        New Fuel Farm (NFF) Main Tanks — Stock &amp; Receiving Ullage
                      </h3>
                      <p className="text-xs lg:text-sm text-on-surface-dim mt-0.5">
                        Primary tanker receiving capacity across {engine.nffSummary.tankCount} NFF main tanks · ASTM {engine.litersPerMt} L/MT
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 font-mono">
                    <span className="px-3 py-1.5 rounded-xl bg-sky-500/15 text-sky-400 border border-sky-500/30 text-xs lg:text-sm font-black">
                      {fmtCompact(engine.nffSummary.ullageLiters)} L Free ({engine.nffSummary.freePercent}%)
                    </span>
                    <span className="px-3 py-1.5 rounded-xl bg-surface-dim border border-outline text-xs font-bold text-on-surface">
                      ≈ {Math.round(engine.nffSummary.ullageLiters / engine.litersPerMt).toLocaleString()} MT Headroom
                    </span>
                  </div>
                </div>

                {/* Executive NFF Receiving Summary Strip */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="rounded-2xl bg-surface-dim/70 border border-outline/80 px-4 py-3">
                    <div className="text-[11px] font-extrabold uppercase tracking-wider text-on-surface-dim">Total NFF Capacity</div>
                    <div className="text-xl lg:text-2xl font-black font-mono text-on-surface mt-0.5">
                      {fmtCompact(engine.nffSummary.capacityLiters)} L
                    </div>
                    <div className="text-xs font-mono text-on-surface-dim">
                      {Math.round(engine.nffSummary.capacityLiters / engine.litersPerMt).toLocaleString()} MT across {engine.nffSummary.tankCount} tanks
                    </div>
                  </div>
                  <div className="rounded-2xl bg-emerald-500/[0.08] border border-emerald-500/25 px-4 py-3">
                    <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-400">NFF Usable Stock</div>
                    <div className="text-xl lg:text-2xl font-black font-mono text-emerald-400 mt-0.5">
                      {fmtCompact(engine.nffSummary.usableLiters)} L
                    </div>
                    <div className="text-xs font-mono text-on-surface-dim">
                      {Math.round(engine.nffSummary.usableLiters / engine.litersPerMt).toLocaleString()} MT usable
                    </div>
                  </div>
                  <div className="rounded-2xl bg-sky-500/[0.10] border border-sky-500/30 px-4 py-3">
                    <div className="text-[11px] font-extrabold uppercase tracking-wider text-sky-400">Available Ullage</div>
                    <div className="text-xl lg:text-2xl font-black font-mono text-sky-400 mt-0.5">
                      {fmtCompact(engine.nffSummary.ullageLiters)} L
                    </div>
                    <div className="text-xs font-mono text-on-surface-dim">
                      {Math.round(engine.nffSummary.ullageLiters / engine.litersPerMt).toLocaleString()} MT · {engine.nffSummary.freePercent}% open
                    </div>
                  </div>
                  <div className="rounded-2xl bg-surface-dim/70 border border-outline/80 px-4 py-3">
                    <div className="text-[11px] font-extrabold uppercase tracking-wider text-on-surface-dim">Dead Stock / Fill</div>
                    <div className="text-xl lg:text-2xl font-black font-mono text-on-surface mt-0.5">
                      {engine.nffSummary.fillPercent}%
                      <span className="text-xs font-bold text-on-surface-dim ml-1.5">filled</span>
                    </div>
                    <div className="text-xs font-mono text-on-surface-dim">
                      Tank bottoms: {fmtCompact(engine.nffSummary.deadStockLiters)} L
                    </div>
                  </div>
                </div>

                {/* Individual NFF Tank Cards */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {engine.nffSummary.tanks.map(tank => {
                    const deadPct = tank.capacityLiters > 0 ? Math.min(100, (tank.deadStockLiters / tank.capacityLiters) * 100) : 0;
                    const usablePct = tank.capacityLiters > 0 ? Math.min(100 - deadPct, (tank.usableLiters / tank.capacityLiters) * 100) : 0;
                    const ullageMt = Math.round(tank.ullageLiters / engine.litersPerMt);
                    const usableMt = Math.round(tank.usableLiters / engine.litersPerMt);
                    return (
                      <div
                        key={tank.id}
                        className={`p-5 rounded-2xl border border-t-4 space-y-4 transition-all ${
                          tank.isIsolated
                            ? 'bg-rose-500/[0.06] border-rose-500/35 border-t-rose-500 opacity-85'
                            : tank.isServiceTank
                            ? 'bg-gradient-to-br from-sky-500/[0.12] via-surface to-surface border-sky-500/35 border-t-sky-500'
                            : 'bg-gradient-to-br from-surface-dim/80 via-surface to-surface border-outline/80 border-t-indigo-400/70'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <span className="text-base lg:text-lg font-black text-on-surface tracking-tight">{tank.name}</span>
                            <div className="text-xs font-mono text-on-surface-dim">
                              Cap: {fmtCompact(tank.capacityLiters)} L ({Math.round(tank.capacityLiters / engine.litersPerMt).toLocaleString()} MT)
                            </div>
                          </div>
                          {tank.isIsolated ? (
                            <span className="text-[11px] font-black uppercase px-2.5 py-1 rounded-full bg-rose-500/15 text-rose-400 border border-rose-500/30">
                              ISOLATED
                            </span>
                          ) : tank.isServiceTank ? (
                            <span className="text-[11px] font-black uppercase px-2.5 py-1 rounded-full bg-sky-500/15 text-sky-400 border border-sky-500/30 inline-flex items-center gap-1.5">
                              <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-pulse" />
                              SERVICE · {engine.serviceTankHoursRemaining}h
                            </span>
                          ) : (
                            <span className="text-[11px] font-bold uppercase px-2.5 py-1 rounded-full bg-surface-dim text-on-surface-dim border border-outline">
                              STANDBY
                            </span>
                          )}
                        </div>

                        <div className="grid grid-cols-2 gap-3 font-mono">
                          <div className="rounded-xl bg-surface-dim/70 border border-outline/60 p-3">
                            <div className="text-[11px] uppercase font-bold text-on-surface-dim">Usable Stock</div>
                            <div className="text-xl lg:text-2xl font-black text-on-surface mt-0.5 leading-tight">
                              {fmtCompact(tank.usableLiters)} L
                            </div>
                            <div className="text-xs text-on-surface-dim mt-0.5">{usableMt.toLocaleString()} MT</div>
                          </div>
                          <div className="rounded-xl bg-sky-500/[0.08] border border-sky-500/25 p-3 text-right">
                            <div className="text-[11px] uppercase font-bold text-sky-400">Available Ullage</div>
                            <div className="text-xl lg:text-2xl font-black text-sky-400 mt-0.5 leading-tight">
                              {fmtCompact(tank.ullageLiters)} L
                            </div>
                            <div className="text-xs text-sky-400/80 mt-0.5">{ullageMt.toLocaleString()} MT</div>
                          </div>
                        </div>

                        {/* Multi-segment Tank Fill Gauge (Dead + Usable + Open Ullage) */}
                        <div className="space-y-1.5">
                          <div className="w-full h-3 rounded-full bg-surface-dim overflow-hidden border border-outline/60 flex">
                            <div
                              className="h-full bg-slate-500/60 transition-all duration-500"
                              style={{ width: `${deadPct}%` }}
                              title={`Dead stock: ${fmtCompact(tank.deadStockLiters)} L`}
                            />
                            <div
                              className={`h-full transition-all duration-500 ${
                                tank.isIsolated
                                  ? 'bg-rose-500/70'
                                  : tank.isServiceTank
                                  ? 'bg-gradient-to-r from-sky-500 to-cyan-400'
                                  : 'bg-gradient-to-r from-indigo-500 to-sky-400'
                              }`}
                              style={{ width: `${usablePct}%` }}
                              title={`Usable stock: ${fmtCompact(tank.usableLiters)} L`}
                            />
                          </div>
                          <div className="flex justify-between items-center text-xs font-mono text-on-surface-dim">
                            <span>Gross: <strong className="text-on-surface">{fmtCompact(tank.grossLiters)} L</strong> ({tank.fillPercent}%)</span>
                            <span className="text-sky-400 font-bold">{100 - tank.fillPercent}% open</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
              {/* All Tank Farm Zones Breakdown */}
              <div className="xl:col-span-5 card-premium p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm lg:text-base font-black text-on-surface flex items-center gap-2">
                      <Layers className="w-4 h-4 text-primary" />
                      Full Depot Inventory ({engine.selectedFuelType})
                    </h3>
                    <p className="text-xs text-on-surface-dim mt-0.5">
                      Excludes tank bottoms ({fmtCompact(engine.deadStockVolume)} L) &amp; recovery ({fmtCompact(engine.recoveryTankVolume)} L)
                    </p>
                  </div>
                </div>

                <div className="space-y-3">
                  {engine.tankFarmBreakdown.map(zone => {
                    const isNff = zone.zone.toLowerCase().includes('new fuel farm');
                    const isOff = zone.zone.toLowerCase().includes('old fuel farm');
                    const isSpf = zone.zone.toLowerCase().includes('seaplane');
                    const accentBar = isNff
                      ? 'from-sky-500 to-cyan-400'
                      : isOff
                      ? 'from-amber-500 to-orange-400'
                      : isSpf
                      ? 'from-violet-500 to-indigo-400'
                      : 'from-emerald-500 to-teal-400';
                    const accentText = isNff
                      ? 'text-sky-400'
                      : isOff
                      ? 'text-amber-400'
                      : isSpf
                      ? 'text-violet-400'
                      : 'text-emerald-400';
                    const accentBadge = isNff
                      ? 'bg-sky-500/15 text-sky-400 border-sky-500/30'
                      : isOff
                      ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                      : isSpf
                      ? 'bg-violet-500/15 text-violet-400 border-violet-500/30'
                      : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30';
                    return (
                      <div key={zone.zone} className="p-4 rounded-2xl bg-surface-dim/55 border border-outline/75 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-sm font-black text-on-surface truncate">{zone.zone}</span>
                            <span className="text-[11px] font-mono text-on-surface-dim shrink-0">({zone.tankCount} units)</span>
                          </div>
                          <span className={`px-2 py-0.5 rounded-full text-[11px] font-mono font-black border shrink-0 ${accentBadge}`}>
                            {zone.fillPercent}% FULL
                          </span>
                        </div>
                        <div className="flex items-baseline justify-between gap-2 font-mono">
                          <div>
                            <span className={`text-lg font-black ${accentText}`}>{fmtCompact(zone.usableLiters)} L</span>
                            <span className="text-xs text-on-surface-dim ml-1.5">usable</span>
                          </div>
                          <span className="text-xs text-on-surface-dim">
                            Cap: <strong className="text-on-surface">{fmtCompact(zone.capacityLiters)} L</strong>
                          </span>
                        </div>
                        <div className="w-full h-2 rounded-full bg-surface overflow-hidden border border-outline/40">
                          <div
                            className={`h-full rounded-full bg-gradient-to-r transition-all duration-500 ${accentBar}`}
                            style={{ width: `${zone.fillPercent}%` }}
                          />
                        </div>
                        <div className="flex justify-between text-xs font-mono text-on-surface-dim">
                          <span>Gross: {fmtCompact(zone.grossLiters)} L</span>
                          <span>Ullage: <strong className="text-on-surface">{fmtCompact(zone.ullageLiters)} L</strong></span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Upcoming Tanker Pipeline (Strictly Future/Active Arrivals!) */}
              <div className="xl:col-span-7 card-premium p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm lg:text-base font-black text-on-surface flex items-center gap-2">
                      <Ship className="w-4 h-4 text-emerald-400" />
                      Upcoming Tanker Arrivals &amp; NFF Ullage Fit
                    </h3>
                    <p className="text-xs text-on-surface-dim mt-0.5">
                      Confirmed &amp; planned vessels validated against projected NFF receiving ullage (ASTM {engine.litersPerMt} L/MT)
                    </p>
                  </div>
                  {setActiveView && (
                    <button
                      type="button"
                      onClick={() => navTo('executive')}
                      aria-label="Open Shipment Strategy Board in Executive Portal"
                      title="Open Shipment Strategy Board in Executive Portal"
                      className="w-9 h-9 rounded-xl bg-primary/15 border border-primary/30 text-primary hover:bg-primary/25 inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
                    >
                      <Briefcase className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {engine.upcomingShipments.length === 0 ? (
                  <div className="py-12 px-4 text-center rounded-2xl border border-dashed border-outline space-y-1.5">
                    <Ship className="w-8 h-8 text-on-surface-dim/50 mx-auto" />
                    <p className="text-sm font-bold text-on-surface">No Upcoming {engine.selectedFuelType} Tankers Scheduled</p>
                    <p className="text-xs text-on-surface-dim max-w-md mx-auto">
                      Add future vessel deliveries in the Executive Portal Shipment Strategy Board to automatically factor inflows into runway &amp; ullage checks.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto -mx-5 sm:mx-0">
                    <table className="w-full text-left border-collapse min-w-[540px]">
                      <thead>
                        <tr className="border-b border-outline text-[11px] font-extrabold uppercase tracking-wider text-on-surface-dim bg-surface-dim/50">
                          <th className="py-3 px-3.5">Vessel / Delivery</th>
                          <th className="py-3 px-3">ETA (MVT)</th>
                          <th className="py-3 px-3 text-right">Parcel Size</th>
                          <th className="py-3 px-3 text-right">NFF Ullage on ETA</th>
                          <th className="py-3 px-3.5 text-right">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-outline/50 text-xs lg:text-sm">
                        {engine.upcomingShipments.map(ship => {
                          const ullageUsePct = ship.projectedUllageOnArrival > 0
                            ? Math.min(100, Math.round((ship.quantityLiters / ship.projectedUllageOnArrival) * 100))
                            : 100;
                          return (
                            <tr key={ship.id} className="hover:bg-surface-dim/40 transition-colors">
                              <td className="py-3.5 px-3.5">
                                <div className="text-sm font-black text-on-surface">{ship.vessel}</div>
                                <div className="text-xs font-mono text-on-surface-dim">{ship.shipmentNo}</div>
                              </td>
                              <td className="py-3.5 px-3 font-mono">
                                <div className="font-bold text-on-surface">{ship.adjustedArrivalDate}</div>
                                <span className={`inline-block mt-0.5 px-2 py-0.5 rounded-md text-[11px] font-black ${
                                  ship.etaDays <= 10
                                    ? 'bg-emerald-500/15 text-emerald-400'
                                    : 'bg-sky-500/15 text-sky-400'
                                }`}>
                                  in {ship.etaDays}d
                                </span>
                              </td>
                              <td className="py-3.5 px-3 text-right font-mono">
                                <div className="text-sm lg:text-base font-black text-on-surface">{fmtCompact(ship.quantityLiters)} L</div>
                                <div className="text-xs text-on-surface-dim">{ship.orderQtyMt.toLocaleString()} MT</div>
                              </td>
                              <td className="py-3.5 px-3 text-right font-mono">
                                <div className={`text-sm lg:text-base font-black ${ship.ullageRisk ? 'text-rose-400' : 'text-emerald-400'}`}>
                                  {fmtCompact(ship.projectedUllageOnArrival)} L
                                </div>
                                <div className="flex items-center justify-end gap-1.5 mt-1">
                                  <div className="w-16 h-1.5 rounded-full bg-surface-dim overflow-hidden">
                                    <div
                                      className={`h-full rounded-full ${ship.ullageRisk ? 'bg-rose-500' : 'bg-emerald-500'}`}
                                      style={{ width: `${ullageUsePct}%` }}
                                    />
                                  </div>
                                  <span className={`text-[11px] font-bold ${ship.ullageRisk ? 'text-rose-400' : 'text-emerald-400/90'}`}>
                                    {ship.ullageRisk ? 'Tight' : `${ullageUsePct}% fit`}
                                  </span>
                                </div>
                              </td>
                              <td className="py-3.5 px-3.5 text-right">
                                <span className={`text-[11px] px-2.5 py-1 rounded-full font-black uppercase border ${
                                  ship.status === 'CONFIRMED' || ship.status === 'DISCHARGING'
                                    ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                                    : ship.status === 'DELAYED'
                                    ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                                    : 'bg-sky-500/15 text-sky-400 border-sky-500/30'
                                }`}>
                                  {ship.status}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                  {engine.pastShipmentsHiddenCount > 0 && (
                    <div className="p-3 rounded-xl bg-surface-dim/55 border border-outline/60 text-xs text-on-surface-dim flex items-start gap-2">
                      <Info className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                      <span>
                        <strong className="text-on-surface">{engine.pastShipmentsHiddenCount} completed arrival(s)</strong> excluded from future inflows.
                      </span>
                    </div>
                  )}
                  <div className={`p-3 rounded-xl bg-sky-500/[0.07] border border-sky-500/25 text-xs text-on-surface-dim flex items-start gap-2 ${engine.pastShipmentsHiddenCount === 0 ? 'sm:col-span-2' : ''}`}>
                    <ShieldCheck className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                    <span>
                      <strong className="text-on-surface">JIG 2 / EI-JIG 1530 Settling:</strong> Reserve 1 hr/ft settling &amp; lab recertification before hydrant release.
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Standalone Operational Replenishment Planning Worksheet (NO Finance Coupling!) */}
            <div className="card-premium p-5 lg:p-6 bg-gradient-to-br from-surface-dim/40 via-surface to-surface border border-outline space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm lg:text-base font-black text-on-surface">Replenishment Planning Worksheet</h3>
                  <p className="text-xs lg:text-sm text-on-surface-dim mt-0.5">
                    Calculate required cargo volume in Liters &amp; Metric Tons for any target cover date
                  </p>
                </div>
                <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs font-black uppercase ${
                  advisoryOrderLiters > 0
                    ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                    : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                }`}>
                  {advisoryOrderLiters > 0 ? 'Replenishment Recommended' : 'Cover Sufficient'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div className="rounded-2xl bg-surface-dim/55 border border-outline/70 p-3">
                  <label className="block text-[11px] font-extrabold uppercase tracking-wider text-on-surface-dim mb-1.5">
                    Target Cover Date ({diffDays}d ahead)
                  </label>
                  <input
                    type="date"
                    value={targetDate}
                    onChange={e => setTargetDate(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl bg-surface border border-outline font-mono font-bold text-xs lg:text-sm text-on-surface"
                  />
                </div>
                <div className="rounded-2xl bg-surface-dim/55 border border-outline/70 p-3">
                  <label className="block text-[11px] font-extrabold uppercase tracking-wider text-on-surface-dim mb-1.5">
                    Daily Sales Rate (L/day)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={engine.burnRateInput}
                    onChange={e => engine.setBurnRateInput(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl bg-surface border border-outline font-mono font-bold text-xs lg:text-sm text-on-surface"
                  />
                </div>
                <div className="rounded-2xl bg-surface-dim/55 border border-outline/70 p-3">
                  <label className="block text-[11px] font-extrabold uppercase tracking-wider text-on-surface-dim mb-1.5">
                    Safe Reserve Buffer (L)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={engine.customReserveInput}
                    onChange={e => engine.setCustomReserveInput(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl bg-surface border border-outline font-mono font-bold text-xs lg:text-sm text-on-surface"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
                <div className="p-4 rounded-2xl bg-surface-dim/70 border border-outline border-t-2 border-t-violet-500">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-violet-400">Projected Sales ({diffDays}d)</div>
                  <div className="text-xl lg:text-2xl font-mono font-black text-on-surface mt-1">
                    {fmtCompact(projectedConsumption)} L
                  </div>
                  <div className="text-xs font-mono text-on-surface-dim mt-0.5">
                    {Math.round(projectedConsumption / engine.litersPerMt).toLocaleString()} MT
                  </div>
                </div>
                <div className="p-4 rounded-2xl bg-emerald-500/[0.07] border border-emerald-500/25 border-t-2 border-t-emerald-500">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-400">Upcoming Tankers ({diffDays}d)</div>
                  <div className="text-xl lg:text-2xl font-mono font-black text-emerald-400 mt-1">
                    +{fmtCompact(incomingBeforeTarget)} L
                  </div>
                  <div className="text-xs font-mono text-on-surface-dim mt-0.5">
                    +{Math.round(incomingBeforeTarget / engine.litersPerMt).toLocaleString()} MT arriving
                  </div>
                </div>
                <div className={`p-4 rounded-2xl border border-t-2 ${
                  projectedStockAtTarget < parsedReserve
                    ? 'bg-rose-500/[0.08] border-rose-500/30 border-t-rose-500'
                    : 'bg-surface-dim/70 border-outline border-t-sky-500'
                }`}>
                  <div className={`text-[11px] font-extrabold uppercase tracking-wider ${projectedStockAtTarget < parsedReserve ? 'text-rose-400' : 'text-sky-400'}`}>
                    Proj. Stock on {targetDate}
                  </div>
                  <div className={`text-xl lg:text-2xl font-mono font-black mt-1 ${projectedStockAtTarget < parsedReserve ? 'text-rose-400' : 'text-on-surface'}`}>
                    {fmtCompact(projectedStockAtTarget)} L
                  </div>
                  <div className="text-xs font-mono text-on-surface-dim mt-0.5">
                    {projectedStockAtTarget < parsedReserve ? 'Below safe reserve' : 'Above safe reserve'}
                  </div>
                </div>
                <div className="p-4 rounded-2xl bg-sky-500/[0.12] border border-sky-500/35 border-t-2 border-t-sky-400">
                  <div className="text-[11px] font-extrabold uppercase tracking-wider text-sky-400">Suggested Replenishment</div>
                  <div className="text-xl lg:text-2xl font-mono font-black text-sky-400 mt-1">
                    {advisoryOrderLiters > 0 ? `${fmtCompact(advisoryOrderLiters)} L` : 'Sufficient'}
                  </div>
                  <div className="text-xs font-mono text-on-surface-dim mt-0.5">
                    {advisoryOrderLiters > 0 ? `≈ ${advisoryOrderMt.toLocaleString()} MT parcel` : 'No order needed for window'}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════════ */}
        {/* TAB 3: SCENARIO LAB & RAMP OPERATIONS                                 */}
        {/* ══════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'scenarios' && (() => {
          const simulatableTanks = engine.activeTanks.filter(t => {
            const idL = (t.id || '').toLowerCase();
            const nameL = (t.name || '').toLowerCase();
            return (
              idL !== 'tk106' &&
              !idL.startsWith('spf') &&
              !nameL.includes('spf') &&
              !nameL.includes('seaplane') &&
              !nameL.includes('recovery')
            );
          });
          const nffOutageTanks = simulatableTanks.filter(t =>
            ['tk101', 'tk102', 'tk103'].includes(t.id.toLowerCase()) || t.name.toUpperCase().includes('NFF')
          );
          const offOutageTanks = simulatableTanks.filter(t => !nffOutageTanks.some(n => n.id === t.id));
          const isolatedVolumeLiters = simulatableTanks
            .filter(t => engine.isolatedTankIds.includes(t.id))
            .reduce((sum, t) => sum + (t.currentLevel || 0), 0);
          const runwayDelta = Number((engine.daysStockWillLast - engine.baselineDaysStockWillLast).toFixed(1));
          const simulatedDailyBurn = engine.projectedSales.dailyAvgLiters;
          const totalHourlyCap = Math.max(
            1,
            Math.round(engine.operationalDispensersCount * 2.2) + Math.round(engine.operationalRefuellersCount * 1.6)
          );
          const peakSlot = engine.hourlyBottleneckMatrix.reduce(
            (best, cur) => ((cur.hydrantFlights + cur.refuellerFlights) > (best.hydrantFlights + best.refuellerFlights) ? cur : best),
            engine.hourlyBottleneckMatrix[0] || {
              hourLabel: '--:--',
              hydrantFlights: 0,
              refuellerFlights: 0,
              hydrantDemandLiters: 0,
              refuellerDemandLiters: 0,
              severity: 'NORMAL' as const,
            }
          );
          const peakTotalFlights = (peakSlot?.hydrantFlights || 0) + (peakSlot?.refuellerFlights || 0);
          const peakUtilPct = Math.min(150, Math.round((peakTotalFlights / totalHourlyCap) * 100));

          const activePreset = !engine.hasActiveWhatIf
            ? 'Baseline'
            : engine.demandSurgePercent === 20 && engine.extraChartersPerDay === 3 && engine.vesselDelayDays === 5
            ? 'Severe Stress'
            : engine.demandSurgePercent === 20 && engine.extraChartersPerDay === 3 && engine.vesselDelayDays === 0
            ? 'Peak +20%'
            : engine.demandSurgePercent === -15 && engine.extraChartersPerDay === 0 && engine.vesselDelayDays === 0
            ? 'Monsoon -15%'
            : engine.vesselDelayDays === 5 && engine.demandSurgePercent === 0 && engine.extraChartersPerDay === 0
            ? 'Tanker +5d Delay'
            : engine.isolatedTankIds.length > 0 && engine.demandSurgePercent === 0 && engine.vesselDelayDays === 0 && engine.extraChartersPerDay === 0
            ? 'NFF Tank Outage'
            : 'Custom';

          return (
            <div className="space-y-5">
              {/* WHAT-IF STRESS TESTING CONSOLE */}
              <div className="card-premium p-5 lg:p-6 bg-gradient-to-br from-indigo-500/[0.08] via-surface to-surface border border-indigo-500/25 space-y-5">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="p-2.5 rounded-2xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-400 shrink-0">
                      <Sliders className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base lg:text-lg font-black text-on-surface tracking-tight">
                          What-If Stress Testing Lab
                        </h3>
                        <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-black uppercase border ${
                          engine.hasActiveWhatIf
                            ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                            : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                        }`}>
                          {engine.hasActiveWhatIf ? `${activePreset} Active` : 'Live Baseline'}
                        </span>
                      </div>
                      <p className="text-xs lg:text-sm text-on-surface-dim mt-0.5">
                        Stress-test seasonal surges, tanker delays, extra charters, or NFF/OFF tank isolation without altering live records
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {[
                      { label: 'Baseline', fn: () => engine.resetWhatIf() },
                      {
                        label: 'Peak +20%',
                        fn: () => {
                          engine.resetWhatIf();
                          engine.setDemandSurgePercent(20);
                          engine.setExtraChartersPerDay(3);
                        },
                      },
                      {
                        label: 'Monsoon -15%',
                        fn: () => {
                          engine.resetWhatIf();
                          engine.setDemandSurgePercent(-15);
                        },
                      },
                      {
                        label: 'Tanker +5d Delay',
                        fn: () => {
                          engine.resetWhatIf();
                          engine.setVesselDelayDays(5);
                        },
                      },
                      {
                        label: 'NFF Tank Outage',
                        fn: () => {
                          engine.resetWhatIf();
                          const candidate = nffOutageTanks.find(t => t.id === 'tk102') || nffOutageTanks[0];
                          if (candidate) engine.toggleIsolatedTank(candidate.id);
                        },
                      },
                      {
                        label: 'Severe Stress',
                        fn: () => {
                          engine.resetWhatIf();
                          engine.setDemandSurgePercent(20);
                          engine.setExtraChartersPerDay(3);
                          engine.setVesselDelayDays(5);
                        },
                      },
                    ].map(preset => {
                      const isActive = activePreset === preset.label;
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={preset.fn}
                          className={`min-h-[34px] px-3 py-1 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                            isActive
                              ? 'kinetic-gradient text-white border-transparent shadow-sm'
                              : 'bg-surface-dim border-outline text-on-surface-dim hover:text-on-surface hover:border-primary/40'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                    {engine.hasActiveWhatIf && (
                      <button
                        type="button"
                        onClick={engine.resetWhatIf}
                        className="min-h-[34px] px-3 py-1 rounded-xl bg-rose-500/15 border border-rose-500/35 text-rose-400 hover:bg-rose-500/25 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Reset
                      </button>
                    )}
                  </div>
                </div>

                {/* Live 4-KPI Scenario Impact Scorecard */}
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                  <div className={`p-4 rounded-2xl border border-t-2 ${
                    runwayDelta < 0
                      ? 'bg-rose-500/[0.08] border-rose-500/30 border-t-rose-500'
                      : runwayDelta > 0
                      ? 'bg-emerald-500/[0.08] border-emerald-500/30 border-t-emerald-500'
                      : 'bg-surface-dim/65 border-outline border-t-sky-500'
                  }`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-extrabold uppercase tracking-wider text-on-surface-dim">Simulated Runway</span>
                      {engine.hasActiveWhatIf && (
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-black ${
                          runwayDelta < 0 ? 'bg-rose-500/15 text-rose-400' : runwayDelta > 0 ? 'bg-emerald-500/15 text-emerald-400' : 'bg-surface text-on-surface-dim'
                        }`}>
                          {runwayDelta >= 0 ? '+' : ''}{runwayDelta}d
                        </span>
                      )}
                    </div>
                    <div className="text-2xl font-black font-mono text-on-surface mt-1">
                      {engine.daysStockWillLast >= 120 ? '120+' : engine.daysStockWillLast} days
                    </div>
                    <div className="text-xs font-mono text-on-surface-dim mt-0.5">
                      Baseline: {engine.baselineDaysStockWillLast}d · P90: {engine.p90DaysStockWillLast}d
                    </div>
                  </div>

                  <div className="p-4 rounded-2xl bg-surface-dim/65 border border-outline border-t-2 border-t-violet-500">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-extrabold uppercase tracking-wider text-violet-400">Simulated Daily Burn</span>
                      {engine.demandSurgePercent !== 0 && (
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-black ${
                          engine.demandSurgePercent > 0 ? 'bg-rose-500/15 text-rose-400' : 'bg-emerald-500/15 text-emerald-400'
                        }`}>
                          {engine.demandSurgePercent > 0 ? '+' : ''}{engine.demandSurgePercent}%
                        </span>
                      )}
                    </div>
                    <div className="text-2xl font-black font-mono text-on-surface mt-1">
                      {fmtCompact(simulatedDailyBurn)} L/d
                    </div>
                    <div className="text-xs font-mono text-on-surface-dim mt-0.5">
                      ≈ {Math.round(simulatedDailyBurn / engine.litersPerMt).toLocaleString()} MT/day
                    </div>
                  </div>

                  <div className={`p-4 rounded-2xl border border-t-2 ${
                    isolatedVolumeLiters > 0
                      ? 'bg-amber-500/[0.08] border-amber-500/30 border-t-amber-500'
                      : 'bg-surface-dim/65 border-outline border-t-emerald-500'
                  }`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-extrabold uppercase tracking-wider text-on-surface-dim">Active Usable Stock</span>
                      {isolatedVolumeLiters > 0 && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-black bg-rose-500/15 text-rose-400">
                          -{fmtCompact(isolatedVolumeLiters)} L
                        </span>
                      )}
                    </div>
                    <div className="text-2xl font-black font-mono text-on-surface mt-1">
                      {fmtCompact(engine.totalUsableStock)} L
                    </div>
                    <div className="text-xs font-mono text-on-surface-dim mt-0.5">
                      {engine.isolatedTankIds.length > 0
                        ? `${engine.isolatedTankIds.length} tank(s) isolated`
                        : 'All NFF & OFF tanks online'}
                    </div>
                  </div>

                  <div className="p-4 rounded-2xl bg-surface-dim/65 border border-outline border-t-2 border-t-amber-500">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-extrabold uppercase tracking-wider text-amber-400">Reserve Hit &amp; ETA</span>
                      {engine.vesselDelayDays > 0 && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-black bg-amber-500/15 text-amber-400">
                          +{engine.vesselDelayDays}d delay
                        </span>
                      )}
                    </div>
                    <div className="text-2xl font-black font-mono text-on-surface mt-1">
                      {engine.criticalDateStr}
                    </div>
                    <div className="text-xs font-mono text-on-surface-dim mt-0.5">
                      {nextConfirmedTanker
                        ? `Next: ${nextConfirmedTanker.vessel} (ETA ${nextConfirmedTanker.etaDays}d)`
                        : 'No upcoming tanker scheduled'}
                    </div>
                  </div>
                </div>

                {/* Stress Control Sliders */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="bg-surface-dim/65 p-4 rounded-2xl border border-outline/80 space-y-2.5">
                    <div className="flex justify-between items-center text-xs font-bold">
                      <span className="text-on-surface uppercase tracking-wider text-[11px]">Demand Surge / Drop</span>
                      <span className={`font-mono text-sm font-black ${engine.demandSurgePercent > 0 ? 'text-rose-400' : engine.demandSurgePercent < 0 ? 'text-emerald-400' : 'text-sky-400'}`}>
                        {engine.demandSurgePercent > 0 ? `+${engine.demandSurgePercent}%` : `${engine.demandSurgePercent}%`}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-30}
                      max={60}
                      step={5}
                      value={engine.demandSurgePercent}
                      onChange={e => engine.setDemandSurgePercent(Number(e.target.value))}
                      className="w-full accent-primary cursor-pointer"
                    />
                    <div className="flex justify-between text-[10px] font-mono text-on-surface-dim">
                      <span>-30%</span>
                      <span>0% Baseline</span>
                      <span>+60%</span>
                    </div>
                  </div>

                  <div className="bg-surface-dim/65 p-4 rounded-2xl border border-outline/80 space-y-2.5">
                    <div className="flex justify-between items-center text-xs font-bold">
                      <span className="text-on-surface uppercase tracking-wider text-[11px]">Tanker Arrival Delay</span>
                      <span className={`font-mono text-sm font-black ${engine.vesselDelayDays > 0 ? 'text-amber-400' : 'text-sky-400'}`}>
                        +{engine.vesselDelayDays} Days
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={14}
                      step={1}
                      value={engine.vesselDelayDays}
                      onChange={e => engine.setVesselDelayDays(Number(e.target.value))}
                      className="w-full accent-primary cursor-pointer"
                    />
                    <div className="flex justify-between text-[10px] font-mono text-on-surface-dim">
                      <span>On Time</span>
                      <span>+7d</span>
                      <span>+14d Delay</span>
                    </div>
                  </div>

                  <div className="bg-surface-dim/65 p-4 rounded-2xl border border-outline/80 space-y-2.5">
                    <div className="flex justify-between items-center text-xs font-bold">
                      <span className="text-on-surface uppercase tracking-wider text-[11px]">Extra Charters / Day</span>
                      <span className={`font-mono text-sm font-black ${engine.extraChartersPerDay > 0 ? 'text-amber-400' : 'text-sky-400'}`}>
                        +{engine.extraChartersPerDay} ({fmtCompact(engine.extraChartersPerDay * 32000)} L)
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={15}
                      step={1}
                      value={engine.extraChartersPerDay}
                      onChange={e => engine.setExtraChartersPerDay(Number(e.target.value))}
                      disabled={engine.selectedFuelType !== FuelType.JET_A1}
                      className="w-full accent-primary cursor-pointer disabled:opacity-40"
                    />
                    <div className="flex justify-between text-[10px] font-mono text-on-surface-dim">
                      <span>0 Extra</span>
                      <span>+7 flts/d</span>
                      <span>+15 flts/d</span>
                    </div>
                  </div>
                </div>

                {/* Simulate Tank Outage — Grouped NFF Main Tanks & OFF Storage Tanks (SPF Excluded) */}
                {simulatableTanks.length > 0 && (
                  <div className="rounded-2xl bg-surface-dim/55 border border-outline/80 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Flame className="w-4 h-4 text-amber-400" />
                        <span className="text-xs font-black uppercase tracking-wider text-on-surface">
                          Simulate Tank Outage / Isolation
                        </span>
                        <span className="text-[11px] text-on-surface-dim">(NFF Main &amp; OFF Storage Tanks · Click to isolate)</span>
                      </div>
                      {engine.isolatedTankIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => engine.isolatedTankIds.forEach(id => engine.toggleIsolatedTank(id))}
                          className="text-xs font-bold text-rose-400 hover:underline cursor-pointer"
                        >
                          Restore all ({engine.isolatedTankIds.length} isolated)
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                      {nffOutageTanks.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[10px] font-extrabold uppercase tracking-wider text-sky-400">
                            NFF Main Tanks (Hydrant)
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {nffOutageTanks.map(tank => {
                              const isIso = engine.isolatedTankIds.includes(tank.id);
                              return (
                                <button
                                  key={tank.id}
                                  type="button"
                                  onClick={() => engine.toggleIsolatedTank(tank.id)}
                                  className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-mono font-bold border transition-all cursor-pointer inline-flex items-center gap-2 ${
                                    isIso
                                      ? 'bg-rose-500/15 text-rose-400 border-rose-500/45 line-through'
                                      : 'bg-sky-500/[0.08] text-on-surface border-sky-500/30 hover:border-sky-400'
                                  }`}
                                >
                                  <span>{tank.name.replace(/\s*\(NFF\)/i, '')}</span>
                                  <span className={isIso ? 'text-rose-400/80' : 'text-sky-400'}>{fmtCompact(tank.currentLevel)} L</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {offOutageTanks.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[10px] font-extrabold uppercase tracking-wider text-amber-400">
                            OFF Storage Tanks
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {offOutageTanks.map(tank => {
                              const isIso = engine.isolatedTankIds.includes(tank.id);
                              return (
                                <button
                                  key={tank.id}
                                  type="button"
                                  onClick={() => engine.toggleIsolatedTank(tank.id)}
                                  className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-mono font-bold border transition-all cursor-pointer inline-flex items-center gap-2 ${
                                    isIso
                                      ? 'bg-rose-500/15 text-rose-400 border-rose-500/45 line-through'
                                      : 'bg-amber-500/[0.07] text-on-surface border-amber-500/25 hover:border-amber-400'
                                  }`}
                                >
                                  <span>{tank.name.replace(/\s*\(OFF\)/i, '')}</span>
                                  <span className={isIso ? 'text-rose-400/80' : 'text-amber-400'}>{fmtCompact(tank.currentLevel)} L</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* NEXT 12-HOUR RAMP TURNAROUND LOAD + BOWSER & QC READINESS */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
                <div className="xl:col-span-7 card-premium p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm lg:text-base font-black text-on-surface flex items-center gap-2">
                        <Gauge className="w-4 h-4 text-sky-400" />
                        Next 12-Hour Ramp Turnaround Load
                      </h3>
                      <p className="text-xs text-on-surface-dim mt-0.5">
                        QC-verified throughput: {engine.operationalDispensersCount} HD (~{Math.round(engine.operationalDispensersCount * 2.2)} flt/h) · {engine.operationalRefuellersCount} RF (~{Math.round(engine.operationalRefuellersCount * 1.6)} flt/h)
                      </p>
                    </div>
                    <span className={`px-3 py-1 rounded-xl text-xs font-mono font-black border ${
                      peakUtilPct >= 90
                        ? 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                        : peakUtilPct >= 70
                        ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                        : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                    }`}>
                      Peak {peakSlot?.hourLabel}: {peakTotalFlights} flts ({peakUtilPct}% cap)
                    </span>
                  </div>

                  <div className="w-full h-[265px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={engine.hourlyBottleneckMatrix} margin={{ top: 10, right: 12, left: -12, bottom: 0 }} barCategoryGap="24%">
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--color-outline)" opacity={0.3} vertical={false} />
                        <XAxis dataKey="hourLabel" tick={chartAxisTick} interval="preserveStartEnd" />
                        <YAxis tick={chartAxisTick} allowDecimals={false} />
                        <Tooltip
                          cursor={{ fill: 'rgba(148, 163, 184, 0.10)', radius: 6 }}
                          contentStyle={tooltipContentStyle}
                          labelFormatter={(_, payload) => {
                            const s = payload?.[0]?.payload;
                            if (!s) return '';
                            const totFlts = (s.hydrantFlights || 0) + (s.refuellerFlights || 0);
                            const totVol = (s.hydrantDemandLiters || 0) + (s.refuellerDemandLiters || 0);
                            return `${s.hourLabel} MVT · ${totFlts} flights (${fmtCompact(totVol)} L est.)`;
                          }}
                          formatter={(val: any, name: any) => [`${val} flights`, name]}
                        />
                        <Legend wrapperStyle={{ fontSize: '11.5px', fontWeight: 700, paddingTop: '6px' }} />
                        <ReferenceLine
                          y={totalHourlyCap}
                          stroke="#f43f5e"
                          strokeDasharray="5 4"
                          strokeWidth={1.5}
                          label={{
                            value: `Fleet Cap (${totalHourlyCap} flt/h)`,
                            position: 'insideTopRight',
                            fill: '#f43f5e',
                            fontSize: 11,
                            fontWeight: 700,
                          }}
                        />
                        <Bar dataKey="hydrantFlights" name="Hydrant Flights" stackId="flt" fill="#0ea5e9" />
                        <Bar dataKey="refuellerFlights" name="Bowser Flights" stackId="flt" fill="#f59e0b" radius={[5, 5, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="xl:col-span-5 card-premium p-5 flex flex-col justify-between gap-4">
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm lg:text-base font-black text-on-surface flex items-center gap-2">
                        <Activity className="w-4 h-4 text-cyan-400" />
                        Bowser Bridging, QC &amp; Shift Readiness
                      </h3>
                      <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-black uppercase border ${
                        engine.qcHeldUnitIds.length > 0
                          ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                          : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                      }`}>
                        {engine.qcHeldUnitIds.length > 0 ? `${engine.qcHeldUnitIds.length} QC Hold` : 'QC Clear'}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="p-4 rounded-2xl bg-sky-500/[0.08] border border-sky-500/25 border-t-2 border-t-sky-500">
                        <div className="text-[11px] font-extrabold uppercase tracking-wider text-sky-400">Bowser Onboard</div>
                        <div className="text-xl lg:text-2xl font-mono font-black text-on-surface mt-1">
                          {fmtCompact(engine.mobileUsableStock)} L
                        </div>
                        <div className="text-xs text-on-surface-dim mt-0.5">{engine.operationalRefuellersCount} active RF units</div>
                      </div>
                      <div className="p-4 rounded-2xl bg-amber-500/[0.08] border border-amber-500/25 border-t-2 border-t-amber-500">
                        <div className="text-[11px] font-extrabold uppercase tracking-wider text-amber-400">Next 6h RF Demand</div>
                        <div className="text-xl lg:text-2xl font-mono font-black text-amber-400 mt-1">
                          {fmtCompact(engine.upcomingRefuellerDemandNext6h)} L
                        </div>
                        <div className="text-xs text-on-surface-dim mt-0.5">{engine.upcomingRefuellerFlightsNext6h} bowser flights</div>
                      </div>
                      <div className="p-4 rounded-2xl bg-surface-dim/70 border border-outline border-t-2 border-t-indigo-400">
                        <div className="text-[11px] font-extrabold uppercase tracking-wider text-indigo-400">Shift Crew / Delays</div>
                        <div className="text-xl lg:text-2xl font-mono font-black text-on-surface mt-1">
                          {engine.activeShiftCrewCount}
                          <span className="text-sm font-normal text-on-surface-dim mx-1">/</span>
                          <span className={engine.todayFuelDelaysCount > 0 ? 'text-rose-400' : 'text-emerald-400'}>
                            {engine.todayFuelDelaysCount} C31
                          </span>
                        </div>
                        <div className="text-xs text-on-surface-dim mt-0.5">Today bridging: {fmtCompact(engine.todayBridgingInternal)} L</div>
                      </div>
                      <div className={`p-4 rounded-2xl border border-t-2 ${
                        engine.bowserBridgingDeficitNext6h > 0
                          ? 'bg-rose-500/[0.10] border-rose-500/35 border-t-rose-500'
                          : 'bg-emerald-500/[0.10] border-emerald-500/30 border-t-emerald-500'
                      }`}>
                        <div className={`text-[11px] font-extrabold uppercase tracking-wider ${engine.bowserBridgingDeficitNext6h > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                          6h Bridging Status
                        </div>
                        <div className={`text-xl lg:text-2xl font-mono font-black mt-1 ${engine.bowserBridgingDeficitNext6h > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                          {engine.bowserBridgingDeficitNext6h > 0 ? `${fmtCompact(engine.bowserBridgingDeficitNext6h)} L` : 'COVERED'}
                        </div>
                        <div className="text-xs text-on-surface-dim mt-0.5">
                          {engine.qcHeldUnitIds.length > 0 ? `QC Hold: ${engine.qcHeldUnitIds.join(', ')}` : 'All QC checks clear'}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Live Ramp Throughput Health Telemetry Summary (No Nav Clutter) */}
                  <div className="rounded-2xl bg-surface-dim/60 border border-outline/80 p-3.5 space-y-2">
                    <div className="flex items-center justify-between text-xs font-bold">
                      <span className="text-on-surface-dim uppercase tracking-wider text-[11px]">Peak Ramp Load Utilization</span>
                      <span className={`font-mono font-black ${
                        peakUtilPct >= 90 ? 'text-rose-400' : peakUtilPct >= 70 ? 'text-amber-400' : 'text-emerald-400'
                      }`}>
                        {peakUtilPct}% of {totalHourlyCap} flt/h cap
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-surface overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          peakUtilPct >= 90 ? 'bg-rose-500' : peakUtilPct >= 70 ? 'bg-amber-500' : 'bg-emerald-500'
                        }`}
                        style={{ width: `${Math.min(100, peakUtilPct)}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] font-mono text-on-surface-dim">
                      <span>Peak slot: <strong className="text-on-surface">{peakSlot?.hourLabel} MVT</strong> ({peakSlot?.hydrantFlights || 0} HD · {peakSlot?.refuellerFlights || 0} RF)</span>
                      <span>Active fleet: {engine.operationalDispensersCount} HD / {engine.operationalRefuellersCount} RF</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}
      </div>
    </div>
  );
};
