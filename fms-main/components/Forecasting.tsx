import React, { useState, useMemo } from 'react';
import {
  ComposedChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  ReferenceLine, Line, BarChart, Bar, Legend
} from 'recharts';
import {
  RefreshCw, Download, Clock, ShieldAlert, AlertTriangle, TrendingUp,
  Sliders, Gauge, ArrowUpRight, Plane, Ship, RotateCcw, Droplets,
  Layers, ChevronDown, ChevronUp, Info, ShieldCheck, Calendar,
  Search, Sparkles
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
    <div className="p-3 sm:p-5 lg:p-8 space-y-6 pb-32 max-w-[1680px] mx-auto animate-in fade-in duration-300">

      {/* ── 1. EXECUTIVE HEADER ── */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-outline">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl sm:text-3xl lg:text-4xl font-black tracking-tight text-on-surface">
              Fuel <span className="text-primary">Forecast</span>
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
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-500 border border-amber-500/30 text-[11px] lg:text-xs font-bold uppercase tracking-wider hover:bg-amber-500/25 transition-colors"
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

        {/* Fuel Grade Switcher + Sync + Export */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center bg-surface-dim p-1 rounded-2xl border border-outline">
            {[FuelType.JET_A1, FuelType.DIESEL, FuelType.PETROL].map(ft => (
              <button
                key={ft}
                onClick={() => engine.setSelectedFuelType(ft)}
                className={`min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all ${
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
        </div>
      </div>

      {/* ── 2. SLIM LIVE OPERATIONAL STATUS STRIP (VIBRANT COLOR-CODED) ── */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2.5">
        {engine.modulePulse.map((item, idx) => {
          const canClick = Boolean(setActiveView && item.targetView && (item.targetView !== 'admin' || isAdmin));
          const okPalettes = [
            { card: 'border-emerald-500/30 bg-gradient-to-br from-emerald-500/[0.11] via-surface to-surface border-l-2 border-l-emerald-500', label: 'text-emerald-400' },
            { card: 'border-sky-500/30 bg-gradient-to-br from-sky-500/[0.11] via-surface to-surface border-l-2 border-l-sky-500', label: 'text-sky-400' },
            { card: 'border-violet-500/30 bg-gradient-to-br from-violet-500/[0.11] via-surface to-surface border-l-2 border-l-violet-500', label: 'text-violet-400' },
            { card: 'border-cyan-500/30 bg-gradient-to-br from-cyan-500/[0.11] via-surface to-surface border-l-2 border-l-cyan-500', label: 'text-cyan-400' },
            { card: 'border-indigo-500/30 bg-gradient-to-br from-indigo-500/[0.11] via-surface to-surface border-l-2 border-l-indigo-500', label: 'text-indigo-400' },
            { card: 'border-teal-500/30 bg-gradient-to-br from-teal-500/[0.11] via-surface to-surface border-l-2 border-l-teal-500', label: 'text-teal-400' },
          ];
          const okTheme = okPalettes[idx % okPalettes.length];
          const statusStyle =
            item.status === 'CRIT'
              ? { card: 'border-rose-500/45 bg-gradient-to-br from-rose-500/[0.14] via-surface to-surface border-l-2 border-l-rose-500', label: 'text-rose-400' }
              : item.status === 'WARN'
              ? { card: 'border-amber-500/45 bg-gradient-to-br from-amber-500/[0.14] via-surface to-surface border-l-2 border-l-amber-500', label: 'text-amber-400' }
              : okTheme;

          const cardClasses = `group text-left px-3.5 py-2.5 rounded-2xl border transition-all ${
            canClick ? 'hover:brightness-110 active:scale-[0.99] cursor-pointer' : 'cursor-default'
          } ${statusStyle.card}`;

          const inner = (
            <>
              <div className="flex items-center justify-between gap-1.5">
                <span className={`text-[11px] lg:text-xs font-extrabold uppercase tracking-wider truncate ${statusStyle.label}`}>
                  {item.label}
                </span>
                <span className="flex items-center gap-1 shrink-0">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      item.status === 'CRIT'
                        ? 'bg-error animate-ping'
                        : item.status === 'WARN'
                        ? 'bg-warning'
                        : 'bg-emerald-500'
                    }`}
                  />
                  {canClick && <ArrowUpRight className="w-3.5 h-3.5 text-on-surface-dim opacity-55 group-hover:opacity-100 transition-opacity" />}
                </span>
              </div>
              <div className="text-sm lg:text-base font-black font-mono text-on-surface mt-1 truncate">
                {item.metric}
              </div>
              <div className="text-[11px] lg:text-xs text-on-surface-dim truncate mt-0.5">
                {item.subtext}
              </div>
            </>
          );

          return canClick ? (
            <button key={item.id} onClick={() => navTo(item.targetView)} className={cardClasses}>
              {inner}
            </button>
          ) : (
            <div key={item.id} className={cardClasses}>
              {inner}
            </div>
          );
        })}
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
                <div className="mt-2.5 w-full h-1.5 rounded-full overflow-hidden flex bg-surface-dim">
                  <div className="bg-sky-500 h-full" style={{ width: `${channelMix.intPct}%` }} />
                  <div className="bg-cyan-400 h-full" style={{ width: `${channelMix.domPct}%` }} />
                  <div className="bg-indigo-400 h-full" style={{ width: `${channelMix.seaPct}%` }} />
                  <div className="bg-amber-400 h-full" style={{ width: `${channelMix.marAdhocPct}%` }} />
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-on-surface-dim font-mono font-semibold">
                  <span className="text-sky-400">INT {channelMix.intPct}%</span>
                  <span className="text-cyan-400">DOM {channelMix.domPct}%</span>
                  <span className="text-indigo-400">SEA {channelMix.seaPct}%</span>
                  <span className="text-amber-400">MAR/AH {channelMix.marAdhocPct}%</span>
                </div>
              </>
            ) : (
              <div className="mt-2.5 text-xs text-on-surface-dim font-mono">
                LFS / AFS Daily Avg: {fmtCompact(engine.projectedSales.dailyAvgLiters)} L/day
              </div>
            )}
          </div>
        </div>

        {/* KPI 4: Today's Uplift & Hydrant Service Tank */}
        <div className={`card-premium p-5 bg-gradient-to-br via-surface to-surface border border-t-4 flex flex-col justify-between gap-3 ${
          engine.serviceTankStatus === 'CRITICAL_SWITCH_DUE'
            ? 'from-rose-500/[0.14] border-rose-500/35 border-t-rose-500'
            : 'from-emerald-500/[0.14] border-emerald-500/35 border-t-emerald-500'
        }`}>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className={`text-xs font-extrabold uppercase tracking-wider ${
                engine.serviceTankStatus === 'CRITICAL_SWITCH_DUE' ? 'text-rose-400' : 'text-emerald-400'
              }`}>
                {engine.activeServiceTank ? 'Service Tank & Today' : "Today's Uplift"}
              </div>
              <div className="text-xs lg:text-sm text-on-surface-dim/85 mt-0.5 truncate">
                {engine.activeServiceTank ? engine.activeServiceTank.name : `${engine.selectedFuelType} Outflow`}
              </div>
            </div>
            <span className={`px-2.5 py-1 rounded-full text-[11px] lg:text-xs font-bold border shrink-0 font-mono ${
              engine.serviceTankStatus === 'CRITICAL_SWITCH_DUE'
                ? 'bg-error/15 text-error border-error/30'
                : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
            }`}>
              {engine.activeServiceTank
                ? (engine.serviceTankStatus === 'CRITICAL_SWITCH_DUE' ? 'SWITCH DUE' : `${engine.serviceTankHoursRemaining}h LEFT`)
                : `${engine.todayProgressPercent}% DONE`}
            </span>
          </div>

          <div>
            <div className="flex items-baseline justify-between gap-2">
              <div className="text-3xl sm:text-4xl font-black font-mono tracking-tight text-emerald-400">
                {fmtCompact(engine.todayDeliveredLiters)}
                <span className="text-sm lg:text-base font-bold text-on-surface-dim ml-1">L</span>
              </div>
              <div className="text-right">
                <div className="text-sm lg:text-base font-mono font-bold text-on-surface">
                  Rem: {fmtCompact(engine.todayRemainingScheduledLiters)} L
                </div>
                <div className="text-xs text-on-surface-dim">
                  {engine.projectedSwitchHour ? `Switch ~${engine.projectedSwitchHour}` : `${engine.todayProgressPercent}% delivered`}
                </div>
              </div>
            </div>

            <div className="mt-3 w-full bg-surface-dim h-2 rounded-full overflow-hidden">
              <div
                className="h-full bg-emerald-500 rounded-full transition-all duration-700"
                style={{ width: `${Math.min(100, engine.todayProgressPercent)}%` }}
              />
            </div>

            <div className="mt-2.5 flex items-center justify-between text-[11px] lg:text-xs font-mono text-on-surface-dim">
              {engine.selectedFuelType === FuelType.JET_A1 ? (
                <>
                  <span className="text-sky-400">ITP {fmtCompact(engine.todayIntoPlane)}</span>
                  <span className="text-cyan-400">SEA {fmtCompact(engine.todaySeaplane)}</span>
                  <span className="text-amber-400">MAR {fmtCompact(engine.todayMarineLoading)}</span>
                  <span className="text-emerald-400">{engine.operationalDispensersCount}HD/{engine.operationalRefuellersCount}RF</span>
                </>
              ) : (
                <>
                  <span>LFS/AFS {fmtCompact(engine.todayFillingStation)} L</span>
                  <span>{engine.activeTanks.length} Tanks</span>
                </>
              )}
            </div>
          </div>
        </div>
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
          <div ref={tabPill.containerRef} className="relative grid grid-cols-3 md:inline-flex gap-1 bg-surface-dim p-1.5 rounded-2xl border border-outline shadow-inner w-full md:w-auto">
            <div
              className="absolute top-1.5 bottom-1.5 rounded-xl kinetic-gradient-no-glow transition-all duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)] shadow-premium pointer-events-none"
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
                  className={`relative z-10 min-h-[42px] flex md:inline-flex items-center justify-center gap-2 px-2 md:px-4 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer group ${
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
                        <BarChart data={engine.predictiveScheduleData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="var(--color-outline)" opacity={0.35} />
                          <XAxis dataKey="dateShort" tick={chartAxisTick} interval="preserveStartEnd" />
                          <YAxis tick={chartAxisTick} tickFormatter={v => fmtCompact(v)} width={52} />
                          <Tooltip
                            contentStyle={tooltipContentStyle}
                            labelFormatter={(_, payload) => {
                              const r = payload?.[0]?.payload;
                              if (!r) return '';
                              const extra = r.singleDayNotes && r.singleDayNotes.length > 0
                                ? ` · Single-Day: ${r.singleDayNotes.join(', ')}`
                                : '';
                              return `${r.dayName}, ${r.date} (${r.scheduledFlightCount} dep. flights)${extra}`;
                            }}
                            formatter={(v: any, name: any) => [`${Number(v || 0).toLocaleString()} L`, name]}
                          />
                          <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 600 }} />
                          {engine.forecastCategoryFilter !== 'DOM' && (
                            <Bar dataKey="intBlendedUplift" name="Scheduled INT" stackId="demand" fill="#0284c7" />
                          )}
                          {engine.forecastCategoryFilter !== 'INT' && (
                            <Bar dataKey="domBlendedUplift" name="Scheduled DOM" stackId="demand" fill="#06b6d4" />
                          )}
                          {engine.forecastCategoryFilter === 'ALL' && engine.predictiveScheduleData.some(d => d.seaplaneUplift > 0) && (
                            <Bar dataKey="seaplaneUplift" name="Seaplane" stackId="demand" fill="#6366f1" />
                          )}
                          {engine.forecastCategoryFilter === 'ALL' && engine.predictiveScheduleData.some(d => d.marineUplift > 0) && (
                            <Bar dataKey="marineUplift" name="Marine Loading" stackId="demand" fill="#f59e0b" />
                          )}
                          {engine.forecastCategoryFilter === 'ALL' && engine.predictiveScheduleData.some(d => d.adhocUplift > 0) && (
                            <Bar dataKey="adhocUplift" name="Ad-Hoc Movements" stackId="demand" fill="#a855f7" radius={[4, 4, 0, 0]} />
                          )}
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-outline/50 text-xs font-mono text-on-surface-dim">
                      <span>
                        Non-scheduled baseline: Seaplane {fmtCompact(engine.effectiveSeaplaneDailyAvg)}/d · Ad-Hoc {fmtCompact(engine.effectiveAdhocDailyAvg)}/d · Marine {fmtCompact(engine.effectiveMarineDailyAvg)}/d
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

                <div className="text-xs text-on-surface-dim flex items-center gap-1.5 pt-1 border-t border-outline/50">
                  <Sparkles className="w-3.5 h-3.5 text-primary shrink-0" />
                  <span>Calibrated from MACL historical refueling backlog (reflects actual airline tankering).</span>
                </div>
              </div>
            </div>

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
                    <h3 className="text-sm lg:text-base font-black text-on-surface flex items-center gap-2">
                      Today&apos;s Live Flight Fuel Queue ({engine.liveFlightDemandFeed.length} Flights)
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
              <div className="card-premium p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm lg:text-base font-black text-on-surface flex items-center gap-2">
                      <Droplets className="w-4 h-4 text-sky-500" />
                      New Fuel Farm (NFF) Main Tanks — Stock &amp; Available Ullage
                    </h3>
                    <p className="text-xs lg:text-sm text-on-surface-dim mt-0.5">
                      Primary tanker receiving capacity across {engine.nffSummary.tankCount} NFF main tanks ({fmtCompact(engine.nffSummary.capacityLiters)} L total capacity)
                    </p>
                  </div>
                  <div className="flex items-center gap-3 text-xs lg:text-sm font-mono">
                    <span className="px-3 py-1 rounded-xl bg-sky-500/10 text-sky-500 border border-sky-500/25 font-bold">
                      Available Ullage: {fmtCompact(engine.nffSummary.ullageLiters)} L ({engine.nffSummary.freePercent}%)
                    </span>
                    {setActiveView && (
                      <button
                        onClick={() => navTo('stock')}
                        className="px-3 py-1.5 rounded-xl bg-primary/10 text-primary text-xs font-bold hover:bg-primary/20"
                      >
                        Open Stock
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {engine.nffSummary.tanks.map(tank => (
                    <div
                      key={tank.id}
                      className={`p-4 lg:p-5 rounded-2xl border space-y-3 ${
                        tank.isIsolated
                          ? 'bg-error/[0.05] border-error/30 opacity-75'
                          : tank.isServiceTank
                          ? 'bg-primary/[0.05] border-primary/35'
                          : 'bg-surface-dim/60 border-outline/80'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm lg:text-base font-black text-on-surface">{tank.name}</span>
                        {tank.isIsolated ? (
                          <span className="text-[11px] font-black uppercase px-2.5 py-0.5 rounded-full bg-error/15 text-error">ISOLATED</span>
                        ) : tank.isServiceTank ? (
                          <span className="text-[11px] font-black uppercase px-2.5 py-0.5 rounded-full bg-primary/15 text-primary">SERVICE TANK</span>
                        ) : (
                          <span className="text-[11px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-surface text-on-surface-dim border border-outline">STANDBY</span>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-2 font-mono">
                        <div>
                          <div className="text-[11px] lg:text-xs uppercase font-bold text-on-surface-dim">Usable Stock</div>
                          <div className="text-lg lg:text-xl font-black text-on-surface mt-0.5">{fmtCompact(tank.usableLiters)} L</div>
                        </div>
                        <div className="text-right">
                          <div className="text-[11px] lg:text-xs uppercase font-bold text-sky-500">Available Ullage</div>
                          <div className="text-lg lg:text-xl font-black text-sky-500 mt-0.5">{fmtCompact(tank.ullageLiters)} L</div>
                        </div>
                      </div>

                      <div className="w-full h-2.5 rounded-full bg-surface overflow-hidden border border-outline/40">
                        <div
                          className="h-full rounded-full bg-primary transition-all duration-500"
                          style={{ width: `${tank.fillPercent}%` }}
                        />
                      </div>

                      <div className="flex justify-between text-xs font-mono text-on-surface-dim">
                        <span>Gross: {fmtCompact(tank.grossLiters)} L ({tank.fillPercent}%)</span>
                        <span>Cap: {fmtCompact(tank.capacityLiters)} L</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
              {/* All Tank Farm Zones Breakdown */}
              <div className="xl:col-span-6 card-premium p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm lg:text-base font-black text-on-surface">
                      Full Depot Inventory ({engine.selectedFuelType})
                    </h3>
                    <p className="text-xs lg:text-sm text-on-surface-dim mt-0.5">
                      Excludes tank bottoms ({fmtCompact(engine.deadStockVolume)} L) &amp; recovery ({fmtCompact(engine.recoveryTankVolume)} L)
                    </p>
                  </div>
                </div>

                <div className="space-y-2.5">
                  {engine.tankFarmBreakdown.map(zone => (
                    <div key={zone.zone} className="p-3.5 lg:p-4 rounded-2xl bg-surface-dim/60 border border-outline/70 space-y-2">
                      <div className="flex items-center justify-between gap-2 text-xs lg:text-sm">
                        <div>
                          <span className="font-bold text-on-surface">{zone.zone}</span>
                          <span className="text-xs text-on-surface-dim ml-2">({zone.tankCount} units)</span>
                        </div>
                        <div className="font-mono font-bold text-on-surface">
                          {fmtCompact(zone.usableLiters)} L usable
                          <span className="text-on-surface-dim font-normal ml-1.5">/ {fmtCompact(zone.capacityLiters)} L</span>
                        </div>
                      </div>
                      <div className="w-full h-2 rounded-full bg-surface overflow-hidden">
                        <div
                          className="h-full rounded-full bg-primary transition-all duration-500"
                          style={{ width: `${zone.fillPercent}%` }}
                        />
                      </div>
                      <div className="flex justify-between text-xs font-mono text-on-surface-dim">
                        <span>Gross: {fmtCompact(zone.grossLiters)} L ({zone.fillPercent}%)</span>
                        <span>Ullage: {fmtCompact(zone.ullageLiters)} L</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Upcoming Tanker Pipeline (Strictly Future/Active Arrivals!) */}
              <div className="xl:col-span-6 card-premium p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm lg:text-base font-black text-on-surface flex items-center gap-2">
                      <Ship className="w-4 h-4 text-emerald-500" />
                      Upcoming Tanker Arrivals
                    </h3>
                    <p className="text-xs lg:text-sm text-on-surface-dim mt-0.5">
                      Active &amp; future vessels checked against NFF receiving ullage (ASTM {engine.litersPerMt} L/MT)
                    </p>
                  </div>
                  {setActiveView && (
                    <button
                      onClick={() => navTo('marine')}
                      className="px-3 py-1.5 rounded-xl bg-primary/10 text-primary text-xs font-bold hover:bg-primary/20"
                    >
                      Tanker Ops
                    </button>
                  )}
                </div>

                {engine.upcomingShipments.length === 0 ? (
                  <div className="py-10 px-4 text-center rounded-2xl border border-dashed border-outline space-y-1.5">
                    <Ship className="w-7 h-7 text-on-surface-dim/50 mx-auto" />
                    <p className="text-xs font-bold text-on-surface">No Upcoming {engine.selectedFuelType} Tankers Scheduled</p>
                    <p className="text-xs text-on-surface-dim">
                      Add future confirmed arrivals in Executive or Tanker Discharge to automatically include inflows.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto -mx-5 sm:mx-0">
                    <table className="w-full text-left border-collapse min-w-[500px]">
                      <thead>
                        <tr className="border-b border-outline text-[11px] lg:text-xs font-bold uppercase tracking-wider text-on-surface-dim bg-surface-dim/40">
                          <th className="py-3 px-3.5">Vessel</th>
                          <th className="py-3 px-3.5">ETA (MVT)</th>
                          <th className="py-3 px-3.5 text-right">Parcel</th>
                          <th className="py-3 px-3.5 text-right">NFF Ullage on ETA</th>
                          <th className="py-3 px-3.5 text-right">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-outline/50 text-xs lg:text-sm">
                        {engine.upcomingShipments.map(ship => (
                          <tr key={ship.id} className="hover:bg-surface-dim/40">
                            <td className="py-3 px-3.5">
                              <div className="font-bold text-on-surface">{ship.vessel}</div>
                              <div className="text-xs font-mono text-on-surface-dim">{ship.shipmentNo}</div>
                            </td>
                            <td className="py-3 px-3.5 font-mono">
                              <div className="font-semibold text-on-surface">{ship.adjustedArrivalDate}</div>
                              <div className="text-xs text-primary font-bold">in {ship.etaDays} days</div>
                            </td>
                            <td className="py-3 px-3.5 text-right font-mono">
                              <div className="font-bold text-on-surface">{fmtCompact(ship.quantityLiters)} L</div>
                              <div className="text-xs text-on-surface-dim">{ship.orderQtyMt.toLocaleString()} MT</div>
                            </td>
                            <td className="py-3 px-3.5 text-right font-mono">
                              <span className={ship.ullageRisk ? 'text-error font-bold' : 'text-emerald-500 font-semibold'}>
                                {fmtCompact(ship.projectedUllageOnArrival)} L
                              </span>
                              <div className={`text-xs font-bold ${ship.ullageRisk ? 'text-error' : 'text-emerald-500/80'}`}>
                                {ship.ullageRisk ? 'Ullage Tight' : 'Fits Safely'}
                              </div>
                            </td>
                            <td className="py-3 px-3.5 text-right">
                              <span className={`text-[11px] px-2.5 py-0.5 rounded-full font-bold uppercase ${
                                ship.status === 'CONFIRMED' || ship.status === 'DISCHARGING'
                                  ? 'bg-emerald-500/15 text-emerald-500'
                                  : ship.status === 'DELAYED'
                                  ? 'bg-warning/15 text-warning'
                                  : 'bg-primary/15 text-primary'
                              }`}>
                                {ship.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {engine.pastShipmentsHiddenCount > 0 && (
                  <div className="text-[11px] text-on-surface-dim flex items-center gap-1.5">
                    <Info className="w-3.5 h-3.5 text-primary shrink-0" />
                    <span>{engine.pastShipmentsHiddenCount} past/completed vessel arrival(s) automatically excluded from upcoming inflows.</span>
                  </div>
                )}

                <div className="p-3 rounded-xl bg-surface-dim/60 border border-outline/60 text-[11px] text-on-surface-dim flex items-start gap-2">
                  <ShieldCheck className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                  <span>
                    <strong className="text-on-surface">JIG 2 / EI-JIG 1530 Settling Reminder:</strong> Plan receiving NFF tanks for minimum 1 hr/ft settling and lab recertification before hydrant release.
                  </span>
                </div>
              </div>
            </div>

            {/* Standalone Operational Replenishment Planning Worksheet (NO Finance Coupling!) */}
            <div className="card-premium p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm lg:text-base font-black text-on-surface">Replenishment Planning Worksheet</h3>
                  <p className="text-xs lg:text-sm text-on-surface-dim mt-0.5">
                    Estimate required replenishment volume in Liters &amp; Metric Tons based on remaining usable stock, upcoming tankers, and target cover date
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-surface-dim border border-outline text-xs font-bold text-on-surface-dim">
                  <Info className="w-3.5 h-3.5 text-primary" /> Operational Advisory Only
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-on-surface-dim mb-1.5">
                    Target Cover Date
                  </label>
                  <input
                    type="date"
                    value={targetDate}
                    onChange={e => setTargetDate(e.target.value)}
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-surface-dim border border-outline font-mono font-semibold text-xs lg:text-sm text-on-surface"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-on-surface-dim mb-1.5">
                    Daily Sales Rate (L/day)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={engine.burnRateInput}
                    onChange={e => engine.setBurnRateInput(e.target.value)}
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-surface-dim border border-outline font-mono font-semibold text-xs lg:text-sm text-on-surface"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-on-surface-dim mb-1.5">
                    Safe Reserve Buffer (L)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={engine.customReserveInput}
                    onChange={e => engine.setCustomReserveInput(e.target.value)}
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-surface-dim border border-outline font-mono font-semibold text-xs lg:text-sm text-on-surface"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-1">
                <div className="p-4 rounded-2xl bg-surface-dim border border-outline">
                  <div className="text-xs font-bold uppercase text-on-surface-dim">Projected Sales ({diffDays}d)</div>
                  <div className="text-xl lg:text-2xl font-mono font-black text-on-surface mt-1.5">
                    {fmtCompact(projectedConsumption)} L
                  </div>
                </div>
                <div className="p-4 rounded-2xl bg-surface-dim border border-outline">
                  <div className="text-xs font-bold uppercase text-on-surface-dim">Upcoming Tankers ({diffDays}d)</div>
                  <div className="text-xl lg:text-2xl font-mono font-black text-emerald-500 mt-1.5">
                    +{fmtCompact(incomingBeforeTarget)} L
                  </div>
                </div>
                <div className="p-4 rounded-2xl bg-surface-dim border border-outline">
                  <div className="text-xs font-bold uppercase text-on-surface-dim">Proj. Stock on {targetDate}</div>
                  <div className={`text-xl lg:text-2xl font-mono font-black mt-1.5 ${projectedStockAtTarget < parsedReserve ? 'text-error' : 'text-on-surface'}`}>
                    {fmtCompact(projectedStockAtTarget)} L
                  </div>
                </div>
                <div className="p-4 rounded-2xl bg-primary/[0.08] border border-primary/25">
                  <div className="text-xs font-bold uppercase text-primary">Suggested Replenishment</div>
                  <div className="text-xl lg:text-2xl font-mono font-black text-primary mt-1.5">
                    {advisoryOrderLiters > 0 ? `${fmtCompact(advisoryOrderLiters)} L` : 'Sufficient'}
                  </div>
                  {advisoryOrderLiters > 0 && (
                    <div className="text-xs font-mono text-on-surface-dim mt-0.5">≈ {advisoryOrderMt.toLocaleString()} MT</div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════════ */}
        {/* TAB 3: SCENARIO LAB & RAMP OPERATIONS                                 */}
        {/* ══════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'scenarios' && (
          <div className="space-y-5">
            <div className="card-premium p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-black text-on-surface flex items-center gap-2">
                    <Sliders className="w-4 h-4 text-primary" />
                    What-If Stress Testing Lab
                  </h3>
                  <p className="text-xs text-on-surface-dim mt-0.5">
                    Simulate demand surges, tanker delays, extra charters, or NFF tank isolation safely without altering live data
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { label: 'Baseline', fn: () => engine.resetWhatIf() },
                    { label: 'Peak +20%', fn: () => { engine.setDemandSurgePercent(20); engine.setExtraChartersPerDay(3); } },
                    { label: 'Monsoon -15%', fn: () => { engine.setDemandSurgePercent(-15); engine.setExtraChartersPerDay(0); } },
                    { label: 'Tanker +5d Delay', fn: () => engine.setVesselDelayDays(5) },
                  ].map(preset => (
                    <button
                      key={preset.label}
                      onClick={preset.fn}
                      className="min-h-[34px] px-3 py-1 rounded-xl bg-surface-dim border border-outline text-xs font-semibold text-on-surface-dim hover:text-primary hover:border-primary/40 transition-colors"
                    >
                      {preset.label}
                    </button>
                  ))}
                  {engine.hasActiveWhatIf && (
                    <button
                      onClick={engine.resetWhatIf}
                      className="min-h-[34px] px-3 py-1 rounded-xl bg-error/10 border border-error/30 text-error text-xs font-bold inline-flex items-center gap-1"
                    >
                      <RotateCcw className="w-3 h-3" /> Reset
                    </button>
                  )}
                </div>
              </div>

              {engine.hasActiveWhatIf && (
                <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="font-bold text-amber-500">Scenario Impact vs Baseline</div>
                  <div className="flex flex-wrap items-center gap-4 font-mono">
                    <span className="text-on-surface-dim">
                      Baseline: <strong className="text-on-surface">{engine.baselineDaysStockWillLast}d</strong>
                    </span>
                    <span className="text-on-surface-dim">
                      Simulated: <strong className="text-amber-500">{engine.daysStockWillLast}d</strong>
                      <span className="ml-1">
                        ({(engine.daysStockWillLast - engine.baselineDaysStockWillLast) >= 0 ? '+' : ''}
                        {(engine.daysStockWillLast - engine.baselineDaysStockWillLast).toFixed(1)}d)
                      </span>
                    </span>
                    <span className="text-on-surface-dim">
                      Reserve Hit: <strong className="text-on-surface">{engine.criticalDateStr}</strong>
                    </span>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="bg-surface-dim/60 p-4 rounded-2xl border border-outline/70">
                  <div className="flex justify-between text-xs font-bold mb-2">
                    <span className="text-on-surface-dim">Demand Change</span>
                    <span className={`font-mono ${engine.demandSurgePercent > 0 ? 'text-error' : engine.demandSurgePercent < 0 ? 'text-emerald-500' : 'text-primary'}`}>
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
                </div>

                <div className="bg-surface-dim/60 p-4 rounded-2xl border border-outline/70">
                  <div className="flex justify-between text-xs font-bold mb-2">
                    <span className="text-on-surface-dim">Tanker Arrival Delay</span>
                    <span className={`font-mono ${engine.vesselDelayDays > 0 ? 'text-warning' : 'text-primary'}`}>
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
                </div>

                <div className="bg-surface-dim/60 p-4 rounded-2xl border border-outline/70">
                  <div className="flex justify-between text-xs font-bold mb-2">
                    <span className="text-on-surface-dim">Extra Ad-Hoc Charters / Day</span>
                    <span className={`font-mono ${engine.extraChartersPerDay > 0 ? 'text-amber-500' : 'text-primary'}`}>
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
                </div>
              </div>

              {engine.activeTanks.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[11px] font-bold text-on-surface-dim mr-1">
                    Simulate Tank Outage:
                  </span>
                  {engine.activeTanks
                    .filter(t => t.id !== 'tk106' && !t.name.toLowerCase().includes('recovery'))
                    .map(tank => {
                      const isIso = engine.isolatedTankIds.includes(tank.id);
                      return (
                        <button
                          key={tank.id}
                          onClick={() => engine.toggleIsolatedTank(tank.id)}
                          className={`min-h-[32px] px-2.5 py-1 rounded-xl text-[11px] font-mono font-semibold border transition-all ${
                            isIso
                              ? 'bg-error/15 text-error border-error/40 line-through'
                              : 'bg-surface-dim text-on-surface-dim border-outline hover:border-primary/40 hover:text-on-surface'
                          }`}
                        >
                          {tank.name} ({fmtCompact(tank.currentLevel)})
                        </button>
                      );
                    })}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
              <div className="xl:col-span-7 card-premium p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-black text-on-surface flex items-center gap-2">
                      <Gauge className="w-4 h-4 text-primary" />
                      Next 12-Hour Ramp Turnaround Load
                    </h3>
                    <p className="text-xs text-on-surface-dim mt-0.5">
                      QC-verified fleet: {engine.operationalDispensersCount} HD (~{Math.round(engine.operationalDispensersCount * 2.2)} flt/h) · {engine.operationalRefuellersCount} RF (~{Math.round(engine.operationalRefuellersCount * 1.6)} flt/h)
                    </p>
                  </div>
                  {setActiveView && (
                    <button
                      onClick={() => navTo('equipment')}
                      className="px-3 py-1.5 rounded-xl bg-primary/10 text-primary text-xs font-bold hover:bg-primary/20"
                    >
                      Open Fleet
                    </button>
                  )}
                </div>

                <div className="w-full h-[250px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={engine.hourlyBottleneckMatrix} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--color-outline)" opacity={0.35} />
                      <XAxis dataKey="hourLabel" tick={chartAxisTick} interval="preserveStartEnd" />
                      <YAxis tick={chartAxisTick} allowDecimals={false} />
                      <Tooltip contentStyle={tooltipContentStyle} />
                      <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 600 }} />
                      <Bar dataKey="hydrantFlights" name="Hydrant Flights" stackId="flt" fill="#0ea5e9" />
                      <Bar dataKey="refuellerFlights" name="Bowser Flights" stackId="flt" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="xl:col-span-5 card-premium p-5 space-y-4">
                <h3 className="text-sm lg:text-base font-black text-on-surface flex items-center gap-2">
                  <Layers className="w-4 h-4 text-cyan-500" />
                  Bowser Bridging, QC &amp; Shift Readiness
                </h3>

                <div className="grid grid-cols-2 gap-3">
                  <div className="p-4 rounded-2xl bg-surface-dim border border-outline">
                    <div className="text-xs font-bold uppercase text-on-surface-dim">Bowser Onboard</div>
                    <div className="text-xl lg:text-2xl font-mono font-black text-primary mt-1">
                      {fmtCompact(engine.mobileUsableStock)} L
                    </div>
                    <div className="text-xs text-on-surface-dim mt-0.5">{engine.operationalRefuellersCount} active RF</div>
                  </div>
                  <div className="p-4 rounded-2xl bg-surface-dim border border-outline">
                    <div className="text-xs font-bold uppercase text-on-surface-dim">Next 6h RF Demand</div>
                    <div className="text-xl lg:text-2xl font-mono font-black text-amber-500 mt-1">
                      {fmtCompact(engine.upcomingRefuellerDemandNext6h)} L
                    </div>
                    <div className="text-xs text-on-surface-dim mt-0.5">{engine.upcomingRefuellerFlightsNext6h} bowser flts</div>
                  </div>
                  <div className="p-4 rounded-2xl bg-surface-dim border border-outline">
                    <div className="text-xs font-bold uppercase text-on-surface-dim">Shift Crew / Delays</div>
                    <div className="text-xl lg:text-2xl font-mono font-black text-on-surface mt-1">
                      {engine.activeShiftCrewCount}
                      <span className="text-sm font-normal text-on-surface-dim mx-1">/</span>
                      <span className={engine.todayFuelDelaysCount > 0 ? 'text-error' : 'text-emerald-500'}>
                        {engine.todayFuelDelaysCount} C31
                      </span>
                    </div>
                    <div className="text-xs text-on-surface-dim mt-0.5">Today bridging: {fmtCompact(engine.todayBridgingInternal)} L</div>
                  </div>
                  <div className={`p-4 rounded-2xl border ${
                    engine.bowserBridgingDeficitNext6h > 0 ? 'bg-error/10 border-error/35' : 'bg-emerald-500/10 border-emerald-500/25'
                  }`}>
                    <div className="text-xs font-bold uppercase text-on-surface-dim">6h Bridging Status</div>
                    <div className={`text-xl lg:text-2xl font-mono font-black mt-1 ${engine.bowserBridgingDeficitNext6h > 0 ? 'text-error' : 'text-emerald-500'}`}>
                      {engine.bowserBridgingDeficitNext6h > 0 ? `${fmtCompact(engine.bowserBridgingDeficitNext6h)} L` : 'COVERED'}
                    </div>
                    <div className="text-xs text-on-surface-dim mt-0.5">
                      {engine.qcHeldUnitIds.length > 0 ? `QC Hold: ${engine.qcHeldUnitIds.join(', ')}` : 'All QC checks clear'}
                    </div>
                  </div>
                </div>

                {setActiveView && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button onClick={() => navTo('bridging')} className="min-h-[38px] flex-1 px-3 py-1.5 rounded-xl bg-surface-dim border border-outline text-xs font-bold text-on-surface hover:border-primary/40">
                      Bridging
                    </button>
                    <button onClick={() => navTo('qc')} className="min-h-[38px] flex-1 px-3 py-1.5 rounded-xl bg-surface-dim border border-outline text-xs font-bold text-on-surface hover:border-primary/40">
                      Quality Control
                    </button>
                    <button onClick={() => navTo('briefing')} className="min-h-[38px] flex-1 px-3 py-1.5 rounded-xl bg-surface-dim border border-outline text-xs font-bold text-on-surface hover:border-primary/40">
                      Shift Briefing
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
