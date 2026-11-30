import React, { useState, useMemo } from 'react';
import {
  ComposedChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine, Line, BarChart, Bar, Legend
} from 'recharts';
import {
  RefreshCw, Download, Layers, Calendar, Fuel, AlertTriangle,
  CheckCircle, TrendingUp, Clock, ShieldAlert, Zap, BarChart2, Globe,
  Sliders, Gauge, Truck, ArrowUpRight, Database, FileSpreadsheet,
  Radio, Send, DollarSign, Plane, Ship, RotateCcw, PlusCircle, Users, Activity
} from 'lucide-react';
import { FuelType, User, UserRole, FlightJob } from '../types';
import { useRealtimeForecastEngine } from '../hooks/useRealtimeForecastEngine';
import { useNotification } from '../context/NotificationContext';
import { serverTimeService } from '../services/serverTimeService';

export interface ForecastingProps {
  user?: User | null;
  setActiveView?: (view: string) => void;
  onStartJob?: (job: FlightJob, vehicleId?: string) => void;
}

type DeckTab = 'flights' | 'bottleneck' | 'supply' | 'schedule_commercial';

const fmtCompact = (liters: number): string => {
  const abs = Math.abs(liters);
  if (abs >= 1_000_000) return `${(liters / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${(liters / 1_000).toFixed(1)}k`;
  return `${Math.round(liters)}`;
};

export const Forecasting: React.FC<ForecastingProps> = ({ user, setActiveView, onStartJob }) => {
  const engine = useRealtimeForecastEngine();
  const { notify } = useNotification();

  const [activeDeckTab, setActiveDeckTab] = useState<DeckTab>('flights');
  const [showHistoricalOverlay, setShowHistoricalOverlay] = useState<boolean>(true);
  const [flightFeedFilter, setFlightFeedFilter] = useState<'ALL' | 'INT' | 'DOM' | 'ADHOC'>('ALL');
  const [targetDate, setTargetDate] = useState<string>(() => serverTimeService.getRelativeDate(14));
  const [plattsInput, setPlattsInput] = useState<string>('88.50');
  const [broadcastingId, setBroadcastingId] = useState<string | null>(null);

  const canModifyOps = Boolean(
    user && [
      UserRole.ADMIN,
      UserRole.ITP_MANAGER,
      UserRole.DEPOT_MANAGER,
      UserRole.FUEL_MANAGEMENT,
      UserRole.COMMERCIAL,
      UserRole.FINANCE,
    ].includes(user.role)
  );

  // Shipments-Aware Stock Order Estimator calculation
  const parsedBurnRate = parseFloat(engine.burnRateInput.replace(/,/g, '')) || engine.nominalDailyBurnRate;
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
  const recommendedOrderAtTarget = Math.max(0, (parsedReserve + projectedConsumption) - (engine.totalUsableStock + incomingBeforeTarget));

  const filteredFlightFeed = useMemo(() => {
    if (flightFeedFilter === 'ALL') return engine.liveFlightDemandFeed;
    return engine.liveFlightDemandFeed.filter(f => f.category === flightFeedFilter);
  }, [engine.liveFlightDemandFeed, flightFeedFilter]);

  const handleRaisePR = (qtyLiters: number) => {
    const platts = parseFloat(plattsInput) || 88.5;
    const res = engine.raiseProcurementPR(qtyLiters, platts);
    notify(res.message, res.success ? 'success' : 'error');
  };

  const handleBroadcastAlert = async (alertId: string, title: string, message: string, severity: 'critical' | 'warning' | 'info') => {
    setBroadcastingId(alertId);
    try {
      const mappedSev = severity === 'critical' ? 'critical' : severity === 'warning' ? 'warning' : 'medium';
      const ok = await engine.broadcastForecastAlert(title, message, mappedSev);
      notify(ok ? `Alert broadcasted across operations: ${title}` : 'Alert already active or could not be dispatched.', ok ? 'success' : 'warning');
    } finally {
      setBroadcastingId(null);
    }
  };

  const syncFreshnessLabel = useMemo(() => {
    const syncMs = new Date(engine.lastTelemetrySyncAt).getTime();
    if (isNaN(syncMs)) return 'Synced';
    const diffSec = Math.max(0, Math.round((engine.serverClock.epochMs - syncMs) / 1000));
    if (diffSec < 60) return 'Live (<1m)';
    return `Synced ${Math.floor(diffSec / 60)}m ago`;
  }, [engine.lastTelemetrySyncAt, engine.serverClock.epochMs]);

  const chartAxisTick = { fontSize: 10, fill: 'var(--color-on-surface-dim)', fontWeight: 700 };
  const tooltipContentStyle: React.CSSProperties = {
    backgroundColor: 'var(--color-surface)',
    border: '1px solid var(--color-outline)',
    borderRadius: '14px',
    color: 'var(--color-on-surface)',
    fontSize: '11px',
    boxShadow: '0 12px 30px rgba(0,0,0,0.18)',
  };

  const navTo = (view?: string) => {
    if (view && setActiveView) setActiveView(view);
  };

  return (
    <div className="p-3 sm:p-5 lg:p-8 space-y-5 lg:space-y-7 pb-32 max-w-[1920px] mx-auto animate-in fade-in duration-300">
      {/* ── 1. REAL-TIME COMMAND HEADER ── */}
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4 border-b border-outline pb-5">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl sm:text-3xl font-[900] tracking-tighter uppercase text-on-surface flex items-center gap-2">
              REAL-TIME <span className="text-primary italic font-semibold">FORECAST</span>
            </h1>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-500 border border-emerald-500/30 text-[9px] font-black tracking-widest uppercase">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
              {syncFreshnessLabel}
            </span>
            <span
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-primary/10 text-primary border border-primary/20 text-[9px] font-mono font-black uppercase"
              title={`Main Server Time (${engine.serverClock.syncStatus.source.toUpperCase()} • Offset ${engine.serverClock.syncStatus.offsetMs}ms)`}
            >
              <Clock className="w-3 h-3" />
              {engine.serverClock.mvtDisplayDate} • {engine.serverClock.mvtTime} MVT
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-on-surface-dim">
            <span>Velana International Airport (VIA)</span>
            <span className="opacity-30">•</span>
            <span className="text-primary font-black">
              Model Source: {engine.baselineSource === 'BIGQUERY_LIVE' ? 'BigQuery 30d Live Baseline' : engine.baselineSource === 'LOCAL_LOGS' ? 'Live Operational Logs' : 'VIA Standard Baseline'}
            </span>
            {engine.hasActiveWhatIf && (
              <>
                <span className="opacity-30">•</span>
                <span className="text-amber-500 font-black">WHAT-IF SIMULATION ACTIVE</span>
              </>
            )}
          </div>
        </div>

        {/* Fuel Switcher + Action Buttons */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Fuel Grade Pill Switcher */}
          <div className="flex items-center bg-surface-dim p-1 rounded-2xl border border-outline">
            {[FuelType.JET_A1, FuelType.DIESEL, FuelType.PETROL].map(ft => (
              <button
                key={ft}
                onClick={() => engine.setSelectedFuelType(ft)}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all ${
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
            className="min-h-[44px] flex items-center px-4 py-2 bg-surface-dim border border-outline rounded-2xl text-[10px] font-black uppercase tracking-widest hover:bg-primary/5 active:scale-95 transition-all text-on-surface"
          >
            <RefreshCw className={`w-4 h-4 mr-2 text-primary ${engine.isRecalculating ? 'animate-spin' : ''}`} />
            {engine.isRecalculating ? 'SYNCING...' : 'SYNC ALL'}
          </button>

          {canModifyOps && (
            <button
              onClick={() => handleRaisePR(engine.recommendedOrderVolume || Math.round(engine.effectiveDailyBurnRate * 10))}
              className="min-h-[44px] flex items-center px-4 py-2 bg-emerald-500/15 text-emerald-500 border border-emerald-500/30 rounded-2xl text-[10px] font-black uppercase tracking-widest hover:bg-emerald-500/25 active:scale-95 transition-all"
            >
              <PlusCircle className="w-4 h-4 mr-1.5" />
              RAISE PR
            </button>
          )}

          <button
            onClick={engine.exportForecastCSV}
            className="min-h-[44px] flex items-center px-4 py-2 kinetic-gradient text-white rounded-2xl text-[10px] font-black uppercase tracking-widest shadow-premium active:scale-95 transition-all"
          >
            <Download className="w-4 h-4 mr-1.5" />
            CSV
          </button>

          <button
            onClick={engine.exportForecastJSON}
            className="min-h-[44px] flex items-center px-3.5 py-2 bg-surface-dim border border-outline rounded-2xl text-[10px] font-black uppercase tracking-widest hover:bg-surface-container-high text-on-surface-dim"
            title="Export JSON telemetry payload"
          >
            <Database className="w-4 h-4 mr-1.5 text-primary" />
            JSON
          </button>
        </div>
      </div>

      {/* ── 2. LIVE CROSS-MODULE TELEMETRY PULSE STRIP ── */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <span className="text-[10px] font-black uppercase tracking-[0.2em] text-on-surface-dim flex items-center gap-1.5">
            <Radio className="w-3.5 h-3.5 text-emerald-500 animate-pulse" />
            Connected Modules Live Telemetry Feed (Tap any module to inspect)
          </span>
        </div>
        <div className="flex gap-2.5 overflow-x-auto pb-2 snap-x snap-mandatory custom-scrollbar">
          {engine.modulePulse.map(item => (
            <button
              key={item.id}
              onClick={() => navTo(item.targetView)}
              className={`snap-start shrink-0 min-w-[168px] sm:min-w-[185px] flex-1 text-left p-3 rounded-2xl border transition-all active:scale-[0.98] bg-surface hover:border-primary/50 ${
                item.status === 'CRIT'
                  ? 'border-error/50 bg-error/5'
                  : item.status === 'WARN'
                  ? 'border-warning/40 bg-warning/5'
                  : 'border-outline'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="text-[9px] font-black uppercase tracking-widest text-on-surface-dim truncate">
                  {item.label}
                </span>
                <span className="flex items-center gap-1 shrink-0">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      item.status === 'CRIT'
                        ? 'bg-error animate-ping'
                        : item.status === 'WARN'
                        ? 'bg-warning animate-pulse'
                        : 'bg-emerald-500'
                    }`}
                  />
                  {setActiveView && <ArrowUpRight className="w-3 h-3 text-on-surface-dim opacity-60" />}
                </span>
              </div>
              <div className="text-sm sm:text-base font-[900] font-mono text-on-surface leading-tight">
                {item.metric}
              </div>
              <div className="text-[10px] font-semibold text-on-surface-dim truncate mt-0.5">
                {item.subtext}
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* ── 3. PROACTIVE THRESHOLD ALERT BANNER ── */}
      {engine.proactiveAlerts.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {engine.proactiveAlerts.map(alert => (
            <div
              key={alert.id}
              className={`p-3.5 sm:p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                alert.severity === 'critical'
                  ? 'bg-error/10 border-error/40'
                  : alert.severity === 'warning'
                  ? 'bg-warning/10 border-warning/40'
                  : 'bg-primary/5 border-primary/25'
              }`}
            >
              <div className="flex items-start gap-3 min-w-0">
                <div
                  className={`p-2 rounded-xl shrink-0 ${
                    alert.severity === 'critical'
                      ? 'bg-error/20 text-error'
                      : alert.severity === 'warning'
                      ? 'bg-warning/20 text-warning'
                      : 'bg-primary/15 text-primary'
                  }`}
                >
                  {alert.severity === 'critical' ? <ShieldAlert className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-black uppercase tracking-wide text-on-surface leading-snug">
                    {alert.title}
                  </div>
                  <p className="text-[11px] text-on-surface-dim mt-0.5 leading-relaxed">
                    {alert.message}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                {alert.canBroadcast && canModifyOps && (
                  <button
                    onClick={() => handleBroadcastAlert(alert.id, alert.title, alert.message, alert.severity)}
                    disabled={broadcastingId === alert.id}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl bg-surface border border-outline text-[10px] font-black uppercase tracking-wider text-on-surface hover:border-primary/50 flex items-center gap-1.5"
                    title="Broadcast operational alert to shift supervisors"
                  >
                    <Send className="w-3.5 h-3.5 text-primary" />
                    Alert
                  </button>
                )}
                {alert.canRaisePR && canModifyOps ? (
                  <button
                    onClick={() => handleRaisePR(alert.recommendedQty || engine.recommendedOrderVolume)}
                    className="min-h-[40px] px-3.5 py-1.5 rounded-xl kinetic-gradient text-white text-[10px] font-black uppercase tracking-wider shadow-sm whitespace-nowrap"
                  >
                    {alert.actionLabel}
                  </button>
                ) : alert.targetView && setActiveView ? (
                  <button
                    onClick={() => navTo(alert.targetView)}
                    className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-surface border border-outline text-[10px] font-black uppercase tracking-wider text-primary hover:bg-primary/10 whitespace-nowrap"
                  >
                    {alert.actionLabel}
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ── 4. EXECUTIVE LIVE TELEMETRY KPI CARDS (4-up on xl, 2-up on sm/tablet) ── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* Card 1: Autonomy Runway */}
        <div className="card-premium p-5 flex flex-col justify-between border-l-4 border-l-primary">
          <div className="flex justify-between items-start gap-2 mb-3">
            <div>
              <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-65">Autonomy Runway</span>
              <h3 className="text-xs font-black uppercase tracking-wider text-on-surface mt-0.5">Days Stock Will Last</h3>
            </div>
            <span className={`text-[8px] font-black px-2 py-1 rounded-md uppercase tracking-wider ${
              engine.daysStockWillLast < 14
                ? 'bg-error/15 text-error border border-error/30 animate-pulse'
                : engine.daysStockWillLast < 22
                ? 'bg-warning/15 text-warning border border-warning/30'
                : 'bg-success/15 text-success border border-success/30'
            }`}>
              {engine.daysStockWillLast < 14 ? 'CRITICAL' : engine.daysStockWillLast < 22 ? 'REORDER' : 'SECURE'}
            </span>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-3xl font-[900] text-primary font-mono tracking-tighter">
                {engine.daysStockWillLast >= 120 ? '120+' : engine.daysStockWillLast}
                <span className="text-xs font-black uppercase opacity-50 ml-1">Days</span>
              </span>
              <span className="text-[10px] font-mono font-black text-on-surface-dim">
                {fmtCompact(engine.totalUsableStock)} L Usable
              </span>
            </div>

            {engine.hasActiveWhatIf && engine.daysStockWillLast !== engine.baselineDaysStockWillLast && (
              <div className="text-[10px] font-mono font-bold text-amber-500">
                Baseline: {engine.baselineDaysStockWillLast}d ({(engine.daysStockWillLast - engine.baselineDaysStockWillLast).toFixed(1)}d delta)
              </div>
            )}

            <div className="w-full bg-surface-lowest h-2 rounded-full overflow-hidden border border-outline/30">
              <div
                className={`h-full transition-all duration-700 ${
                  engine.daysStockWillLast < 14 ? 'bg-error' : engine.daysStockWillLast < 22 ? 'bg-warning' : 'bg-primary'
                }`}
                style={{ width: `${Math.min(100, (engine.daysStockWillLast / 45) * 100)}%` }}
              />
            </div>

            <div className="flex justify-between text-[9px] font-bold text-on-surface-dim font-mono">
              <span>Crit: {engine.criticalDateStr}</span>
              <span>Burn: {fmtCompact(engine.effectiveDailyBurnRate)} L/d</span>
            </div>
          </div>
        </div>

        {/* Card 2: Active Hydrant Service Tank */}
        <div className="card-premium p-5 flex flex-col justify-between border-l-4 border-l-cyan-500">
          <div className="flex justify-between items-start gap-2 mb-3">
            <div className="min-w-0">
              <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-65">Active Hydrant Supply</span>
              <h3 className="text-xs font-black uppercase tracking-wider text-on-surface mt-0.5 truncate">
                {engine.activeServiceTank ? engine.activeServiceTank.name : `${engine.selectedFuelType} Bulk Farm`}
              </h3>
            </div>
            <span className={`text-[8px] font-black px-2 py-1 rounded-md uppercase tracking-wider shrink-0 ${
              engine.serviceTankStatus === 'CRITICAL_SWITCH_DUE'
                ? 'bg-error/15 text-error border border-error/30 animate-pulse'
                : engine.serviceTankStatus === 'MODERATE'
                ? 'bg-warning/15 text-warning border border-warning/30'
                : 'bg-cyan-500/15 text-cyan-500 border border-cyan-500/30'
            }`}>
              {engine.activeServiceTank ? (engine.serviceTankStatus === 'CRITICAL_SWITCH_DUE' ? 'SWITCH DUE' : engine.serviceTankStatus) : 'BULK'}
            </span>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-3xl font-[900] text-cyan-500 font-mono tracking-tighter">
                {engine.activeServiceTank ? engine.serviceTankHoursRemaining : engine.daysStockWillLast}
                <span className="text-xs font-black uppercase opacity-50 ml-1">{engine.activeServiceTank ? 'Hrs' : 'Days'}</span>
              </span>
              <span className="text-[10px] font-mono font-black text-on-surface-dim">
                {engine.activeServiceTank ? `${engine.serviceTankPercent}% Full` : `${fmtCompact(engine.ullageVolume)} L Ullage`}
              </span>
            </div>

            <div className="w-full bg-surface-lowest h-2 rounded-full overflow-hidden border border-outline/30">
              <div
                className={`h-full transition-all duration-700 ${engine.serviceTankStatus === 'CRITICAL_SWITCH_DUE' ? 'bg-error' : 'bg-cyan-500'}`}
                style={{ width: `${Math.min(100, engine.activeServiceTank ? engine.serviceTankPercent : (engine.totalCapacity > 0 ? (engine.bulkGrossStock / engine.totalCapacity) * 100 : 0))}%` }}
              />
            </div>

            <div className="flex justify-between text-[9px] font-bold text-on-surface-dim font-mono">
              <span>{engine.activeServiceTank ? `${fmtCompact(engine.serviceTankUsable)} L usable` : `${engine.activeTanks.length} Tanks`}</span>
              <span className="text-cyan-500 font-black">
                {engine.projectedSwitchHour ? `Switch ~${engine.projectedSwitchHour} MVT` : 'No switch today'}
              </span>
            </div>
          </div>
        </div>

        {/* Card 3: Intraday Multi-Stream Uplift */}
        <div className="card-premium p-5 flex flex-col justify-between border-l-4 border-l-emerald-500">
          <div className="flex justify-between items-start gap-2 mb-3">
            <div>
              <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-65">Live Intraday Outflow</span>
              <h3 className="text-xs font-black uppercase tracking-wider text-on-surface mt-0.5">Today's Uplift Progress</h3>
            </div>
            <span className="text-[8px] font-black px-2 py-1 rounded-md bg-emerald-500/15 text-emerald-500 border border-emerald-500/30 uppercase tracking-wider">
              {engine.todayProgressPercent}% DONE
            </span>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-2xl sm:text-3xl font-[900] text-emerald-500 font-mono tracking-tighter">
                {fmtCompact(engine.todayDeliveredLiters)}
                <span className="text-xs font-black uppercase opacity-50 ml-1">L</span>
              </span>
              <span className="text-[10px] font-mono font-black text-on-surface-dim">
                Rem: {fmtCompact(engine.todayRemainingScheduledLiters)} L
              </span>
            </div>

            <div className="w-full bg-surface-lowest h-2 rounded-full overflow-hidden border border-outline/30">
              <div
                className="h-full bg-emerald-500 transition-all duration-700"
                style={{ width: `${Math.min(100, engine.todayProgressPercent)}%` }}
              />
            </div>

            <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[9px] font-mono font-bold text-on-surface-dim">
              {engine.selectedFuelType === FuelType.JET_A1 ? (
                <>
                  <span>ITP {fmtCompact(engine.todayIntoPlane)}</span>
                  <span>SEA {fmtCompact(engine.todaySeaplane)}</span>
                  <span>MAR {fmtCompact(engine.todayMarineLoading)}</span>
                  <span className="text-primary">BRG {fmtCompact(engine.todayBridgingInternal)}</span>
                </>
              ) : (
                <>
                  <span>LFS/AFS {fmtCompact(engine.todayFillingStation)}</span>
                  <span>MPD {fmtCompact(engine.todayMpdSales)}</span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Card 4: Next 6h Turnaround & Fleet Load */}
        <div className="card-premium p-5 flex flex-col justify-between border-l-4 border-l-amber-500">
          <div className="flex justify-between items-start gap-2 mb-3">
            <div>
              <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-65">Next 6h Turnaround</span>
              <h3 className="text-xs font-black uppercase tracking-wider text-on-surface mt-0.5">Fleet & Crew Readiness</h3>
            </div>
            <span className={`text-[8px] font-black px-2 py-1 rounded-md uppercase tracking-wider ${
              engine.bottleneckSeverity === 'CRITICAL'
                ? 'bg-error/15 text-error border border-error/30 animate-pulse'
                : engine.bottleneckSeverity === 'ELEVATED'
                ? 'bg-warning/15 text-warning border border-warning/30'
                : 'bg-success/15 text-success border border-success/30'
            }`}>
              {engine.bottleneckSeverity}
            </span>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-3xl font-[900] text-amber-500 font-mono tracking-tighter">
                {engine.upcomingFlightsNext6h}
                <span className="text-xs font-black uppercase opacity-50 ml-1">Flights</span>
              </span>
              <span className="text-[10px] font-mono font-black text-on-surface-dim">
                {fmtCompact(engine.upcomingDemandNext6h)} L Est.
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1.5 text-center">
              <div className="bg-surface-dim rounded-lg py-1 px-1.5 border border-outline/60">
                <div className="text-[8px] font-bold text-on-surface-dim uppercase">Hydrant</div>
                <div className="text-[11px] font-mono font-black text-on-surface">{engine.upcomingHydrantFlightsNext6h}/{engine.operationalDispensersCount} HD</div>
              </div>
              <div className="bg-surface-dim rounded-lg py-1 px-1.5 border border-outline/60">
                <div className="text-[8px] font-bold text-on-surface-dim uppercase">Bowser</div>
                <div className="text-[11px] font-mono font-black text-on-surface">{engine.upcomingRefuellerFlightsNext6h}/{engine.operationalRefuellersCount} RF</div>
              </div>
              <div className="bg-surface-dim rounded-lg py-1 px-1.5 border border-outline/60">
                <div className="text-[8px] font-bold text-on-surface-dim uppercase">Crew / C31</div>
                <div className="text-[11px] font-mono font-black text-on-surface">
                  {engine.activeShiftCrewCount} / <span className={engine.todayFuelDelaysCount > 0 ? 'text-error' : 'text-emerald-500'}>{engine.todayFuelDelaysCount}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ── 5. INTERACTIVE WHAT-IF STRESS SIMULATOR ── */}
      <div className="card-premium p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-primary" />
            <h2 className="text-xs font-black uppercase tracking-widest text-on-surface">
              Real-Time What-If Stress Simulator
            </h2>
            {engine.hasActiveWhatIf && (
              <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-500 text-[9px] font-black uppercase">
                Modified
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { label: 'Nominal', fn: () => engine.resetWhatIf() },
              { label: 'Peak +20%', fn: () => { engine.setDemandSurgePercent(20); engine.setExtraChartersPerDay(3); } },
              { label: 'Monsoon -15%', fn: () => { engine.setDemandSurgePercent(-15); engine.setExtraChartersPerDay(0); } },
              { label: 'Tanker +5d Delay', fn: () => engine.setVesselDelayDays(5) },
            ].map(preset => (
              <button
                key={preset.label}
                onClick={preset.fn}
                className="min-h-[36px] px-3 py-1 rounded-xl bg-surface-dim border border-outline text-[10px] font-black uppercase tracking-wider text-on-surface-dim hover:text-primary hover:border-primary/40 transition-all"
              >
                {preset.label}
              </button>
            ))}
            {engine.hasActiveWhatIf && (
              <button
                onClick={engine.resetWhatIf}
                className="min-h-[36px] px-3 py-1 rounded-xl bg-error/10 border border-error/30 text-error text-[10px] font-black uppercase tracking-wider flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" /> Reset
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-surface-dim/60 p-3.5 rounded-2xl border border-outline/70">
            <div className="flex justify-between text-[10px] font-black uppercase mb-2">
              <span className="text-on-surface-dim">Demand Surge / Drop</span>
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

          <div className="bg-surface-dim/60 p-3.5 rounded-2xl border border-outline/70">
            <div className="flex justify-between text-[10px] font-black uppercase mb-2">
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

          <div className="bg-surface-dim/60 p-3.5 rounded-2xl border border-outline/70">
            <div className="flex justify-between text-[10px] font-black uppercase mb-2">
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

        {/* Tank Outage Isolation Pills */}
        {engine.activeTanks.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <span className="text-[9px] font-black uppercase tracking-widest text-on-surface-dim mr-1">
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
                    className={`min-h-[34px] px-2.5 py-1 rounded-xl text-[10px] font-mono font-bold border transition-all ${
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

      {/* ── 6. DUAL LIVE TELEMETRY CHARTS ── */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Chart A: 24-Hour Intraday Demand vs Supply & Service Tank Trajectory */}
        <div className="xl:col-span-5 card-premium p-4 sm:p-5 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <span className="text-[9px] font-black uppercase tracking-widest text-primary">24-Hour MVT Live Curve</span>
              <h3 className="text-sm font-black uppercase tracking-tight text-on-surface">
                Intraday Demand vs Service Tank
              </h3>
            </div>
            <span className="text-[10px] font-mono font-black px-2.5 py-1 rounded-lg bg-primary/10 text-primary">
              NOW {String(engine.serverClock.mvtParts.hour).padStart(2, '0')}:00
            </span>
          </div>

          <div className="w-full h-[270px] sm:h-[300px]">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={engine.intradayHourlyCurve} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--color-outline)" opacity={0.35} />
                <XAxis dataKey="hour" tick={chartAxisTick} interval="preserveStartEnd" minTickGap={22} />
                <YAxis yAxisId="left" tick={chartAxisTick} tickFormatter={v => fmtCompact(v)} />
                {engine.activeServiceTank && (
                  <YAxis yAxisId="right" orientation="right" tick={chartAxisTick} tickFormatter={v => fmtCompact(v)} />
                )}
                <Tooltip
                  contentStyle={tooltipContentStyle}
                  formatter={(value: any, name: any) => [`${Number(value || 0).toLocaleString()} L`, name]}
                />
                <Legend wrapperStyle={{ fontSize: '10px', fontWeight: 700 }} />
                <ReferenceLine
                  yAxisId="left"
                  x={`${String(engine.serverClock.mvtParts.hour).padStart(2, '0')}:00`}
                  stroke="#ef4444"
                  strokeDasharray="4 4"
                  label={{ value: 'NOW', position: 'top', fill: '#ef4444', fontSize: 10, fontWeight: 900 }}
                />
                <Bar yAxisId="left" dataKey="actualLiters" name="Actual Delivered" stackId="a" fill="#10b981" radius={[3, 3, 0, 0]} />
                <Bar yAxisId="left" dataKey="remainingScheduledLiters" name="Scheduled Queue" stackId="a" fill="#0ea5e9" opacity={0.75} radius={[3, 3, 0, 0]} />
                <Line yAxisId="left" type="monotone" dataKey="historicalAvgLiters" name="Hist. Profile" stroke="#94a3b8" strokeWidth={1.5} strokeDasharray="4 4" dot={false} />
                {engine.activeServiceTank && (
                  <Line yAxisId="right" type="monotone" dataKey="projectedServiceTankLiters" name="Service Tank Usable" stroke="#f59e0b" strokeWidth={2.5} dot={false} />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart B: Multi-Day Depletion & Tanker Arrival Runway */}
        <div className="xl:col-span-7 card-premium p-4 sm:p-5 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <span className="text-[9px] font-black uppercase tracking-widest text-primary">Strategic Tank Farm Runway</span>
              <h3 className="text-sm font-black uppercase tracking-tight text-on-surface">
                {engine.horizonDays}-Day Stock Depletion & Tanker Replenishment
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {/* Horizon Selector */}
              <div className="flex bg-surface-dim p-0.5 rounded-xl border border-outline">
                {([14, 30, 60, 90] as const).map(d => (
                  <button
                    key={d}
                    onClick={() => engine.setHorizonDays(d)}
                    className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[10px] font-black font-mono transition-all ${
                      engine.horizonDays === d ? 'bg-primary text-white' : 'text-on-surface-dim hover:text-on-surface'
                    }`}
                  >
                    {d}D
                  </button>
                ))}
              </div>

              {/* Model Mode */}
              <select
                value={engine.predictionModelMode}
                onChange={e => engine.setPredictionModelMode(e.target.value as any)}
                className="input-compact min-h-[34px] px-2.5 py-1 rounded-xl bg-surface-dim border border-outline text-[10px] font-black uppercase text-on-surface"
              >
                <option value="hybrid">Hybrid Model</option>
                <option value="schedule">Schedule Only</option>
                <option value="historical">Historical Only</option>
              </select>

              <button
                onClick={() => setShowHistoricalOverlay(v => !v)}
                className={`min-h-[34px] px-2.5 py-1 rounded-xl border text-[10px] font-black uppercase ${
                  showHistoricalOverlay ? 'bg-primary/10 text-primary border-primary/30' : 'bg-surface-dim text-on-surface-dim border-outline'
                }`}
              >
                Hist. Line
              </button>
            </div>
          </div>

          <div className="w-full h-[270px] sm:h-[300px]">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={engine.simulationData} margin={{ top: 8, right: 12, left: -6, bottom: 0 }}>
                <defs>
                  <linearGradient id="forecastStockGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0284c7" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#0284c7" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--color-outline)" opacity={0.35} />
                <XAxis dataKey="day" tick={chartAxisTick} interval="preserveStartEnd" minTickGap={24} />
                <YAxis tick={chartAxisTick} tickFormatter={v => fmtCompact(v)} />
                <Tooltip
                  contentStyle={tooltipContentStyle}
                  labelFormatter={(label, payload) => {
                    const row = payload?.[0]?.payload;
                    return row ? `${label} (${row.date})` : String(label);
                  }}
                  formatter={(value: any, name: any) => [`${Number(value || 0).toLocaleString()} L`, name]}
                />
                <Legend wrapperStyle={{ fontSize: '10px', fontWeight: 700 }} />
                <ReferenceLine
                  y={engine.safeReserveThreshold}
                  stroke="#ef4444"
                  strokeDasharray="6 4"
                  label={{ value: `Safe Reserve (${fmtCompact(engine.safeReserveThreshold)} L)`, position: 'insideTopRight', fill: '#ef4444', fontSize: 10, fontWeight: 800 }}
                />
                <Area
                  type="monotone"
                  dataKey="stockLevel"
                  name={engine.hasActiveWhatIf ? 'What-If Usable Stock' : 'Projected Usable Stock'}
                  stroke="#0284c7"
                  strokeWidth={2.5}
                  fill="url(#forecastStockGrad)"
                />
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
                {showHistoricalOverlay && (
                  <Line
                    type="monotone"
                    dataKey="historicalLevel"
                    name="30d Historical Burn"
                    stroke="#94a3b8"
                    strokeWidth={1.5}
                    strokeDasharray="3 3"
                    dot={false}
                  />
                )}
                <Bar dataKey="shipmentInflow" name="Tanker Arrival Inflow" fill="#10b981" barSize={14} radius={[4, 4, 0, 0]} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* ── 7. 4-TAB OPERATIONAL INTELLIGENCE DECK ── */}
      <div className="space-y-4">
        <div className="flex gap-2 overflow-x-auto pb-1 custom-scrollbar">
          {[
            { id: 'flights' as DeckTab, label: `Live Flight Demand (${engine.liveFlightDemandFeed.length})`, icon: Plane },
            { id: 'bottleneck' as DeckTab, label: '12h Fleet Bottleneck Matrix', icon: Gauge },
            { id: 'supply' as DeckTab, label: 'Tanks, Tankers & Order Estimator', icon: Ship },
            { id: 'schedule_commercial' as DeckTab, label: 'Schedule Horizon & Commercial', icon: DollarSign },
          ].map(tab => {
            const Icon = tab.icon;
            const active = activeDeckTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveDeckTab(tab.id)}
                className={`min-h-[44px] shrink-0 flex items-center gap-2 px-4 py-2.5 rounded-2xl text-[10px] font-black uppercase tracking-widest border transition-all ${
                  active
                    ? 'kinetic-gradient text-white border-transparent shadow-premium'
                    : 'bg-surface border-outline text-on-surface-dim hover:text-on-surface'
                }`}
              >
                <Icon className="w-4 h-4" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* TAB 1: LIVE FLIGHT UPLIFT DEMAND & VARIANCE FEED */}
        {activeDeckTab === 'flights' && (
          <div className="card-premium p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-black uppercase tracking-tight text-on-surface">
                  Live Intraday Flight Uplift Demand vs Actual Delivered
                </h3>
                <p className="text-[11px] text-on-surface-dim">
                  Unified live stream from FIDS, Into-Plane Jobs, Domestic, Ad-Hoc Charters, and Master Schedules
                </p>
              </div>
              <div className="flex items-center gap-1.5 bg-surface-dim p-1 rounded-xl border border-outline self-start sm:self-auto">
                {(['ALL', 'INT', 'DOM', 'ADHOC'] as const).map(cat => (
                  <button
                    key={cat}
                    onClick={() => setFlightFeedFilter(cat)}
                    className={`min-h-[34px] px-3 py-1 rounded-lg text-[10px] font-black uppercase ${
                      flightFeedFilter === cat ? 'bg-primary text-white' : 'text-on-surface-dim hover:text-on-surface'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto -mx-4 sm:mx-0">
              <table className="w-full text-left border-collapse min-w-[760px]">
                <thead>
                  <tr className="border-b border-outline text-[10px] font-black uppercase tracking-widest text-on-surface-dim bg-surface-dim/40">
                    <th className="py-3 px-3">Flight / Cat</th>
                    <th className="py-3 px-3">Aircraft / Reg</th>
                    <th className="py-3 px-3">STD/ETA</th>
                    <th className="py-3 px-3">Stand / Equip</th>
                    <th className="py-3 px-3 text-right">Planned (L)</th>
                    <th className="py-3 px-3 text-right">Actual (L)</th>
                    <th className="py-3 px-3 text-right">Variance</th>
                    <th className="py-3 px-3 text-right">Status / Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline/50 text-xs">
                  {filteredFlightFeed.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-on-surface-dim font-bold">
                        No flights matched for today ({engine.serverClock.mvtDate} MVT) under filter {flightFeedFilter}.
                      </td>
                    </tr>
                  ) : (
                    filteredFlightFeed.slice(0, 60).map(f => (
                      <tr key={f.id} className="hover:bg-surface-dim/40 transition-colors">
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-black text-on-surface">{f.flightNumber}</span>
                            <span className={`text-[9px] px-1.5 py-0.5 rounded font-black uppercase ${
                              f.category === 'ADHOC'
                                ? 'bg-purple-500/15 text-purple-500'
                                : f.category === 'DOM'
                                ? 'bg-cyan-500/15 text-cyan-500'
                                : 'bg-primary/15 text-primary'
                            }`}>
                              {f.category}
                            </span>
                            {f.isSwapOrAddition && (
                              <span className="text-[9px] px-1.5 py-0.5 rounded bg-warning/15 text-warning font-black uppercase" title={f.swapNote}>
                                SWAP/ADD
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 font-mono text-[11px] text-on-surface-dim">
                          <span className="font-bold text-on-surface">{f.aircraftType}</span> • {f.aircraftReg}
                        </td>
                        <td className="py-3 px-3 font-mono font-bold text-on-surface">{f.scheduledTime}</td>
                        <td className="py-3 px-3">
                          <span className="font-mono font-bold text-on-surface mr-1.5">{f.stand}</span>
                          <span className={`text-[9px] px-1.5 py-0.5 rounded font-black ${
                            f.equipmentUsage === 'HYDRANT' ? 'bg-sky-500/15 text-sky-500' : 'bg-amber-500/15 text-amber-500'
                          }`}>
                            {f.equipmentUsage === 'HYDRANT' ? 'HD' : 'RF'}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-bold text-on-surface">
                          {f.plannedLiters.toLocaleString()}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-black text-emerald-500">
                          {f.actualLiters > 0 ? f.actualLiters.toLocaleString() : '—'}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-bold">
                          {f.actualLiters > 0 ? (
                            <span className={f.varianceLiters > 0 ? 'text-amber-500' : 'text-emerald-500'}>
                              {f.varianceLiters > 0 ? '+' : ''}{f.variancePercent}%
                            </span>
                          ) : (
                            <span className="text-on-surface-dim opacity-50">Pending</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right">
                          <div className="flex items-center justify-end gap-2">
                            <span className={`text-[9px] px-2 py-0.5 rounded-full font-black uppercase ${
                              f.status === 'COMPLETED'
                                ? 'bg-emerald-500/15 text-emerald-500'
                                : f.status === 'IN_PROGRESS'
                                ? 'bg-primary/15 text-primary animate-pulse'
                                : 'bg-surface-dim text-on-surface-dim border border-outline'
                            }`}>
                              {f.status}
                            </span>
                            {onStartJob && f.rawJob && f.status !== 'COMPLETED' && (
                              <button
                                onClick={() => onStartJob(f.rawJob!)}
                                className="min-h-[32px] px-2.5 py-1 rounded-lg bg-primary/10 text-primary hover:bg-primary/20 text-[9px] font-black uppercase"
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
          </div>
        )}

        {/* TAB 2: 12-HOUR PEAK BOTTLENECK & BRIDGING MATRIX */}
        {activeDeckTab === 'bottleneck' && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            <div className="xl:col-span-7 card-premium p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-black uppercase text-on-surface">
                    Next 12-Hour Hydrant (HD) vs Refueller (RF) Turnaround Load
                  </h3>
                  <p className="text-[11px] text-on-surface-dim">
                    Live turnaround capacity: {engine.operationalDispensersCount} HD units (~{Math.round(engine.operationalDispensersCount * 2.2)} flts/hr) • {engine.operationalRefuellersCount} RF units (~{Math.round(engine.operationalRefuellersCount * 1.6)} flts/hr)
                  </p>
                </div>
                {setActiveView && (
                  <button
                    onClick={() => navTo('equipment')}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-primary/10 text-primary text-[10px] font-black uppercase"
                  >
                    Open Fleet
                  </button>
                )}
              </div>

              <div className="w-full h-[260px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={engine.hourlyBottleneckMatrix} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--color-outline)" opacity={0.35} />
                    <XAxis dataKey="hourLabel" tick={chartAxisTick} interval="preserveStartEnd" />
                    <YAxis tick={chartAxisTick} allowDecimals={false} />
                    <Tooltip contentStyle={tooltipContentStyle} />
                    <Legend wrapperStyle={{ fontSize: '10px', fontWeight: 700 }} />
                    <Bar dataKey="hydrantFlights" name="Hydrant Flights" stackId="flt" fill="#0ea5e9" radius={[0, 0, 0, 0]} />
                    <Bar dataKey="refuellerFlights" name="Refueller Flights" stackId="flt" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="xl:col-span-5 card-premium p-4 sm:p-5 space-y-4">
              <h3 className="text-sm font-black uppercase text-on-surface">Bowser Onboard Fuel & Bridging Readiness</h3>

              <div className="grid grid-cols-2 gap-3">
                <div className="p-3.5 rounded-2xl bg-surface-dim border border-outline">
                  <div className="text-[9px] font-black uppercase text-on-surface-dim">Onboard Bowser Stock</div>
                  <div className="text-xl font-mono font-black text-primary mt-1">
                    {fmtCompact(engine.mobileUsableStock)} L
                  </div>
                  <div className="text-[10px] text-on-surface-dim mt-0.5">{engine.operationalRefuellersCount} active refuellers</div>
                </div>
                <div className="p-3.5 rounded-2xl bg-surface-dim border border-outline">
                  <div className="text-[9px] font-black uppercase text-on-surface-dim">6h RF Queued Demand</div>
                  <div className="text-xl font-mono font-black text-amber-500 mt-1">
                    {fmtCompact(engine.upcomingRefuellerDemandNext6h)} L
                  </div>
                  <div className="text-[10px] text-on-surface-dim mt-0.5">{engine.upcomingRefuellerFlightsNext6h} bowser flights</div>
                </div>
                <div className="p-3.5 rounded-2xl bg-surface-dim border border-outline">
                  <div className="text-[9px] font-black uppercase text-on-surface-dim">Today's Bridging Moves</div>
                  <div className="text-xl font-mono font-black text-emerald-500 mt-1">
                    {fmtCompact(engine.todayBridgingInternal)} L
                  </div>
                  <div className="text-[10px] text-on-surface-dim mt-0.5">{engine.todayBridgingTrips} loading trips</div>
                </div>
                <div className={`p-3.5 rounded-2xl border ${
                  engine.bowserBridgingDeficitNext6h > 0 ? 'bg-error/10 border-error/40' : 'bg-emerald-500/10 border-emerald-500/30'
                }`}>
                  <div className="text-[9px] font-black uppercase text-on-surface-dim">6h Bridging Deficit</div>
                  <div className={`text-xl font-mono font-black mt-1 ${engine.bowserBridgingDeficitNext6h > 0 ? 'text-error' : 'text-emerald-500'}`}>
                    {engine.bowserBridgingDeficitNext6h > 0 ? `${fmtCompact(engine.bowserBridgingDeficitNext6h)} L` : 'COVERED'}
                  </div>
                  <div className="text-[10px] text-on-surface-dim mt-0.5">
                    {engine.bowserBridgingDeficitNext6h > 0 ? 'Dispatch bridging load' : 'Sufficient bowser stock'}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                {setActiveView && (
                  <>
                    <button onClick={() => navTo('bridging')} className="min-h-[42px] flex-1 px-3 py-2 rounded-xl bg-primary/10 text-primary text-[10px] font-black uppercase">
                      Open Bridging
                    </button>
                    <button onClick={() => navTo('briefing')} className="min-h-[42px] flex-1 px-3 py-2 rounded-xl bg-surface-dim border border-outline text-on-surface text-[10px] font-black uppercase">
                      Shift Crew ({engine.activeShiftCrewCount})
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: TANK FARM MATRIX, TANKER PIPELINE & ORDER ESTIMATOR */}
        {activeDeckTab === 'supply' && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            {/* Tanker Replenishment Pipeline */}
            <div className="xl:col-span-7 card-premium p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-black uppercase text-on-surface">
                    Live Tanker Replenishment Pipeline ({engine.selectedFuelType})
                  </h3>
                  <p className="text-[11px] text-on-surface-dim">
                    Synced across Executive, Tanker Discharge & Forecast with projected arrival ullage check
                  </p>
                </div>
                {setActiveView && (
                  <button
                    onClick={() => navTo('marine')}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-primary/10 text-primary text-[10px] font-black uppercase"
                  >
                    Tanker Ops
                  </button>
                )}
              </div>

              <div className="overflow-x-auto -mx-4 sm:mx-0">
                <table className="w-full text-left border-collapse min-w-[620px]">
                  <thead>
                    <tr className="border-b border-outline text-[10px] font-black uppercase tracking-widest text-on-surface-dim bg-surface-dim/40">
                      <th className="py-2.5 px-3">Vessel / Parcel</th>
                      <th className="py-2.5 px-3">ETA (MVT)</th>
                      <th className="py-2.5 px-3 text-right">Volume</th>
                      <th className="py-2.5 px-3 text-right">Proj. Ullage</th>
                      <th className="py-2.5 px-3 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-outline/50 text-xs">
                    {engine.upcomingShipments.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-on-surface-dim font-bold">
                          No tankers scheduled for {engine.selectedFuelType}.
                        </td>
                      </tr>
                    ) : (
                      engine.upcomingShipments.map(ship => (
                        <tr key={ship.id} className="hover:bg-surface-dim/40">
                          <td className="py-3 px-3">
                            <div className="font-black text-on-surface">{ship.vessel}</div>
                            <div className="text-[10px] font-mono text-on-surface-dim">{ship.shipmentNo}</div>
                          </td>
                          <td className="py-3 px-3 font-mono">
                            <div className="font-bold text-on-surface">{ship.adjustedArrivalDate}</div>
                            <div className="text-[10px] text-primary font-bold">in {ship.etaDays} days</div>
                          </td>
                          <td className="py-3 px-3 text-right font-mono font-black text-on-surface">
                            {fmtCompact(ship.quantityLiters)} L
                            <div className="text-[10px] text-on-surface-dim font-normal">{ship.orderQtyMt.toLocaleString()} MT</div>
                          </td>
                          <td className="py-3 px-3 text-right font-mono">
                            <span className={ship.ullageRisk ? 'text-error font-black' : 'text-emerald-500 font-bold'}>
                              {fmtCompact(ship.projectedUllageOnArrival || 0)} L
                            </span>
                            {ship.ullageRisk && (
                              <div className="text-[9px] font-black text-error uppercase">Ullage Overflow!</div>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right">
                            <span className={`text-[9px] px-2 py-0.5 rounded-full font-black uppercase ${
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
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Shipments-Aware Order Estimator + 1-Click Raise PR */}
            <div className="xl:col-span-5 card-premium p-4 sm:p-5 space-y-4">
              <h3 className="text-sm font-black uppercase text-on-surface">
                Shipments-Aware Procurement Estimator
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[9px] font-black uppercase tracking-wider text-on-surface-dim mb-1">
                    Daily Burn Rate (L/day)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={engine.burnRateInput}
                    onChange={e => engine.setBurnRateInput(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-surface-dim border border-outline font-mono font-bold text-sm text-on-surface"
                  />
                </div>
                <div>
                  <label className="block text-[9px] font-black uppercase tracking-wider text-on-surface-dim mb-1">
                    Safe Reserve Buffer (L)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={engine.customReserveInput}
                    onChange={e => engine.setCustomReserveInput(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-surface-dim border border-outline font-mono font-bold text-sm text-on-surface"
                  />
                </div>
                <div>
                  <label className="block text-[9px] font-black uppercase tracking-wider text-on-surface-dim mb-1">
                    Target Horizon Date
                  </label>
                  <input
                    type="date"
                    value={targetDate}
                    onChange={e => setTargetDate(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-surface-dim border border-outline font-mono font-bold text-sm text-on-surface"
                  />
                </div>
                <div>
                  <label className="block text-[9px] font-black uppercase tracking-wider text-on-surface-dim mb-1">
                    Platts Reference (USD/bbl)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={plattsInput}
                    onChange={e => setPlattsInput(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-surface-dim border border-outline font-mono font-bold text-sm text-on-surface"
                  />
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-surface-dim border border-outline space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-on-surface-dim">Confirmed Arrivals ({diffDays}d):</span>
                  <span className="font-mono font-bold text-emerald-500">+{incomingBeforeTarget.toLocaleString()} L</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-on-surface-dim">Projected Stock on {targetDate}:</span>
                  <span className={`font-mono font-black ${projectedStockAtTarget < parsedReserve ? 'text-error' : 'text-on-surface'}`}>
                    {Math.round(projectedStockAtTarget).toLocaleString()} L
                  </span>
                </div>
                <div className="flex justify-between pt-2 border-t border-outline">
                  <span className="font-black uppercase text-on-surface">Recommended Order:</span>
                  <span className="font-mono font-black text-base text-primary">
                    {recommendedOrderAtTarget.toLocaleString()} L
                  </span>
                </div>
              </div>

              {canModifyOps && (
                <button
                  onClick={() => handleRaisePR(recommendedOrderAtTarget || Math.round(engine.effectiveDailyBurnRate * 10))}
                  className="w-full min-h-[46px] rounded-2xl kinetic-gradient text-white text-xs font-black uppercase tracking-widest shadow-premium flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
                >
                  <PlusCircle className="w-4 h-4" />
                  Create Finance Procurement PR ({fmtCompact(recommendedOrderAtTarget || Math.round(engine.effectiveDailyBurnRate * 10))} L)
                </button>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: PREDICTIVE SCHEDULE HORIZON & COMMERCIAL PROJECTION */}
        {activeDeckTab === 'schedule_commercial' && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            {/* Predictive Schedule Horizon */}
            <div className="xl:col-span-7 card-premium p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-black uppercase text-on-surface">
                    Predictive Schedule Horizon ({engine.forecastDaysCount} Days)
                  </h3>
                  <p className="text-[11px] text-on-surface-dim">
                    Uploaded Master Schedules blended with historical uplift trends (scoped independently from main tank farm curve)
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="flex bg-surface-dim p-0.5 rounded-xl border border-outline">
                    {(['ALL', 'INT', 'DOM'] as const).map(cat => (
                      <button
                        key={cat}
                        onClick={() => engine.setForecastCategoryFilter(cat)}
                        className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[10px] font-black uppercase ${
                          engine.forecastCategoryFilter === cat ? 'bg-primary text-white' : 'text-on-surface-dim'
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                  <select
                    value={engine.forecastDaysCount}
                    onChange={e => engine.setForecastDaysCount(Number(e.target.value))}
                    className="input-compact min-h-[34px] px-2.5 py-1 rounded-xl bg-surface-dim border border-outline text-[10px] font-black"
                  >
                    <option value={7}>7 Days</option>
                    <option value={14}>14 Days</option>
                    <option value={30}>30 Days</option>
                  </select>
                </div>
              </div>

              {engine.predictiveScheduleData.length === 0 ? (
                <div className="py-12 text-center text-xs text-on-surface-dim border border-dashed border-outline rounded-2xl">
                  No active Jet A-1 master schedules loaded for predictive horizon.
                </div>
              ) : (
                <div className="w-full h-[260px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={engine.predictiveScheduleData} margin={{ top: 8, right: 8, left: -10, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--color-outline)" opacity={0.35} />
                      <XAxis dataKey="dayName" tick={chartAxisTick} interval="preserveStartEnd" />
                      <YAxis tick={chartAxisTick} tickFormatter={v => fmtCompact(v)} />
                      <Tooltip
                        contentStyle={tooltipContentStyle}
                        formatter={(v: any, name: any) => [`${Number(v || 0).toLocaleString()} L`, name]}
                      />
                      <Legend wrapperStyle={{ fontSize: '10px', fontWeight: 700 }} />
                      <Bar dataKey="blendedEstimateUplift" name="Blended Estimate" fill="#0284c7" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="predictedScheduleUplift" name="Schedule Model" fill="#10b981" opacity={0.7} radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {/* Live Commercial & Finance Watch */}
            <div className="xl:col-span-5 card-premium p-4 sm:p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-black uppercase text-on-surface">
                  Live Commercial & Finance Pulse
                </h3>
                {setActiveView && (
                  <button
                    onClick={() => navTo('finance')}
                    className="min-h-[36px] px-3 py-1 rounded-xl bg-primary/10 text-primary text-[10px] font-black uppercase"
                  >
                    Open Finance
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="p-3.5 rounded-2xl bg-surface-dim border border-outline">
                  <div className="text-[9px] font-black uppercase text-on-surface-dim">Today Revenue Est.</div>
                  <div className="text-lg font-mono font-black text-emerald-500 mt-1">
                    ${engine.commercialProjection.todayRevenueUsd.toLocaleString()}
                  </div>
                  <div className="text-[10px] text-on-surface-dim">
                    @ ${engine.commercialProjection.activeRateUsd.toFixed(4)}/L
                  </div>
                </div>
                <div className="p-3.5 rounded-2xl bg-surface-dim border border-outline">
                  <div className="text-[9px] font-black uppercase text-on-surface-dim">30-Day Revenue Proj.</div>
                  <div className="text-lg font-mono font-black text-primary mt-1">
                    ${(engine.commercialProjection.projected30dRevenueUsd / 1_000_000).toFixed(2)}M
                  </div>
                  <div className="text-[10px] text-on-surface-dim">
                    Open PRs: {engine.commercialProjection.openPRsCount} ({fmtCompact(engine.commercialProjection.openPRsLiters)} L)
                  </div>
                </div>
              </div>

              <div>
                <div className="text-[10px] font-black uppercase tracking-wider text-on-surface-dim mb-2">
                  Advance Customer Low-Balance Watch (&lt;5d cover)
                </div>
                {engine.commercialProjection.lowBalanceCustomers.length === 0 ? (
                  <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 text-xs font-bold text-emerald-500 flex items-center gap-2">
                    <CheckCircle className="w-4 h-4 shrink-0" />
                    All advance airline accounts hold ≥5 days of fuel sales coverage.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-[190px] overflow-y-auto custom-scrollbar pr-1">
                    {engine.commercialProjection.lowBalanceCustomers.map(cust => (
                      <div
                        key={cust.id}
                        className="p-3 rounded-xl bg-warning/10 border border-warning/30 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-black text-on-surface truncate">{cust.name}</div>
                          <div className="text-[10px] font-mono text-on-surface-dim">
                            Bal: {cust.currency} {cust.balance.toLocaleString()}
                          </div>
                        </div>
                        <span className="shrink-0 px-2 py-1 rounded-lg bg-warning/20 text-warning font-mono font-black text-[10px]">
                          {cust.coverageDays}d left
                        </span>
                      </div>
                    ))}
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
