import React, { useState } from 'react';
import { 
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine, Line, BarChart, Bar 
} from 'recharts';
import { 
  RefreshCw, Download, Layers, Calendar, ChevronRight, Fuel, AlertTriangle, 
  CheckCircle, TrendingUp, Info, Clock, ShieldAlert, Zap, BarChart2, Globe,
  Sliders, Gauge, Truck, ArrowRight, ShieldCheck, Database, FileSpreadsheet
} from 'lucide-react';
import { FuelType } from '../types';
import { useRealtimeForecastEngine } from '../hooks/useRealtimeForecastEngine';
import { serverTimeService } from '../services/serverTimeService';

export const Forecasting: React.FC = () => {
  const engine = useRealtimeForecastEngine();

  // Local UI toggles
  const [showHistoricalOverlay, setShowHistoricalOverlay] = useState<boolean>(true);
  const [targetDate, setTargetDate] = useState<string>(() => serverTimeService.getRelativeDate(14));

  // Quick Scenario Presets mapped to Demand Surge %
  const scenarios = [
    { id: 'nominal', name: 'Nominal Baseline', surge: 0, description: 'Baseline operational demand matching confirmed schedules' },
    { id: 'upper', name: 'Peak Season Surge (+20%)', surge: 20, description: 'Simulating high-season tourist traffic & charter flight surge' },
    { id: 'lower', name: 'Low Demand (-15%)', surge: -15, description: 'Off-peak schedule with adverse weather or reduced uplifts' }
  ];

  const activeScenarioId = engine.demandSurgePercent > 10 ? 'upper' : engine.demandSurgePercent < -5 ? 'lower' : 'nominal';

  // Calculations for Stock Order Estimator Panel
  const parsedBurnRate = parseFloat(engine.burnRateInput.replace(/,/g, '')) || engine.nominalDailyBurnRate;
  const parsedReserve = parseFloat(engine.customReserveInput.replace(/,/g, '')) || engine.safeReserveThreshold;

  const todayMs = new Date(serverTimeService.getServerDate()).getTime();
  const targetMs = new Date(targetDate).getTime();
  const diffDays = Math.max(0, Math.ceil((targetMs - todayMs) / (1000 * 60 * 60 * 24)));

  const projectedConsumption = diffDays * parsedBurnRate;
  const projectedStockLevel = engine.totalUsableStock - projectedConsumption;
  const recommendedOrder = Math.max(0, (parsedReserve + projectedConsumption) - engine.totalUsableStock);

  return (
    <div className="p-4 lg:p-10 space-y-6 lg:space-y-10 pb-32 max-w-[1920px] mx-auto animate-in fade-in duration-300">
      {/* ── 1. REAL-TIME COMMAND HEADER ── */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 lg:gap-8 border-b border-outline pb-6 lg:pb-10">
        <div>
          <div className="flex items-center gap-3 mb-2">
            <h1 className="headline-lg tracking-tighter uppercase flex items-center">
              STOCK <span className="text-primary italic font-medium ml-3">FORECAST</span>
            </h1>
            <span className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 text-[9px] font-black tracking-widest uppercase">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping"></span>
              LIVE TELEMETRY
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-black text-on-surface-dim opacity-50 uppercase tracking-[0.25em] font-mono whitespace-nowrap">
              VELANA INTERNATIONAL AIRPORT (VIA)
            </span>
            <div className="h-1 w-1 rounded-full bg-on-surface-dim opacity-20 hidden md:block"></div>
            <span className="text-[10px] font-black text-primary uppercase tracking-[0.25em] whitespace-nowrap">
              Cross-Module Live Stream • UTC+5 Maldives
            </span>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex flex-wrap items-center gap-3">
          <button 
            onClick={engine.handleRecalculate}
            disabled={engine.isRecalculating}
            className="flex items-center px-4 py-2.5 lg:px-6 lg:py-3.5 bg-surface-dim border border-outline rounded-2xl text-[10px] font-black uppercase tracking-widest hover:bg-primary/5 hover:scale-105 active:scale-95 transition-all text-on-surface-dim shadow-sm"
          >
            <RefreshCw className={`w-4 h-4 mr-2.5 text-primary ${engine.isRecalculating ? 'animate-spin' : ''}`} />
            {engine.isRecalculating ? 'SYNCING DATA...' : 'RECALCULATE NOW'}
          </button>

          <button 
            onClick={engine.exportForecastCSV}
            className="flex items-center px-4 py-2.5 lg:px-6 lg:py-3.5 kinetic-gradient text-white rounded-2xl text-[10px] font-black uppercase tracking-[0.2em] shadow-premium hover:scale-105 active:scale-95 transition-all border-none"
          >
            <Download className="w-4 h-4 mr-2.5" />
            EXPORT CSV
          </button>

          <button 
            onClick={engine.exportForecastJSON}
            className="flex items-center px-4 py-2.5 lg:px-5 lg:py-3.5 bg-surface-dim border border-outline rounded-2xl text-[10px] font-black uppercase tracking-[0.2em] hover:bg-surface-container-high transition-all text-on-surface-dim"
            title="Export JSON telemetry payload"
          >
            <Database className="w-4 h-4 mr-2 text-primary opacity-70" />
            JSON
          </button>
        </div>
      </div>

      {/* ── 2. LIVE CROSS-MODULE TELEMETRY CARDS ── */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
        {/* Card 1: Tactical Stock Duration */}
        <div className="card-premium p-5 lg:p-6 flex flex-col justify-between relative overflow-hidden border-l-4 border-l-primary group">
          <div className="flex justify-between items-start mb-3">
            <div>
              <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Autonomy Status</span>
              <h3 className="text-xs font-black uppercase tracking-wider text-on-surface mt-0.5">Days Stock Will Last</h3>
            </div>
            <span className={`text-[8px] font-black px-2.5 py-1 rounded-md uppercase tracking-wider ${
              engine.daysStockWillLast < 22 
                ? 'bg-error/10 text-error border border-error/20' 
                : 'bg-success/10 text-success border border-success/20'
            }`}>
              {engine.daysStockWillLast < 22 ? 'REORDER ALERT' : 'SECURE'}
            </span>
          </div>

          <div className="space-y-3">
            <div className="flex items-baseline justify-between">
              <span className="text-3xl font-[900] text-primary font-mono tracking-tighter italic">
                {engine.daysStockWillLast} <span className="text-xs font-black not-italic tracking-wider uppercase opacity-40">Days</span>
              </span>
              <span className="text-[10px] font-mono font-black text-on-surface-dim opacity-70">
                {(engine.totalUsableStock / 1000000).toFixed(2)}M L Usable
              </span>
            </div>

            <div className="w-full bg-surface-lowest h-2 rounded-full overflow-hidden border border-outline/30">
              <div 
                className={`h-full transition-all duration-1000 ${engine.daysStockWillLast < 22 ? 'bg-error animate-pulse' : 'bg-primary'}`} 
                style={{ width: `${Math.min(100, (engine.daysStockWillLast / 45) * 100)}%` }}
              />
            </div>

            <div className="flex justify-between text-[8px] font-black text-on-surface-dim opacity-50 font-mono tracking-wider">
              <span>0 DAYS</span>
              <span>22D TARGET</span>
              <span>45D NOMINAL</span>
            </div>
          </div>
        </div>

        {/* Card 2: Active Hydrant Service Tank */}
        <div className="card-premium p-5 lg:p-6 flex flex-col justify-between relative overflow-hidden border-l-4 border-l-cyan-500 group">
          <div className="flex justify-between items-start mb-3">
            <div>
              <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Active Hydrant Supply</span>
              <h3 className="text-xs font-black uppercase tracking-wider text-on-surface mt-0.5">
                Service Tank ({engine.activeServiceTank?.name || 'TK-101'})
              </h3>
            </div>
            <span className={`text-[8px] font-black px-2.5 py-1 rounded-md uppercase tracking-wider ${
              engine.serviceTankStatus === 'CRITICAL_SWITCH_DUE' 
                ? 'bg-error/10 text-error border border-error/20 animate-pulse' 
                : engine.serviceTankStatus === 'MODERATE'
                ? 'bg-warning/10 text-warning border border-warning/20'
                : 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/30'
            }`}>
              {engine.serviceTankStatus === 'CRITICAL_SWITCH_DUE' ? 'SWITCH DUE' : engine.serviceTankStatus}
            </span>
          </div>

          <div className="space-y-3">
            <div className="flex items-baseline justify-between">
              <span className="text-3xl font-[900] text-cyan-400 font-mono tracking-tighter italic">
                {engine.serviceTankHoursRemaining} <span className="text-xs font-black not-italic tracking-wider uppercase opacity-40">Hours</span>
              </span>
              <span className="text-[10px] font-mono font-black text-on-surface-dim opacity-70">
                {engine.serviceTankPercent}% Full
              </span>
            </div>

            <div className="w-full bg-surface-lowest h-2 rounded-full overflow-hidden border border-outline/30">
              <div 
                className={`h-full transition-all duration-1000 ${engine.serviceTankStatus === 'CRITICAL_SWITCH_DUE' ? 'bg-error' : 'bg-cyan-500'}`} 
                style={{ width: `${Math.min(100, engine.serviceTankPercent)}%` }}
              />
            </div>

            <div className="flex justify-between text-[8px] font-black text-on-surface-dim opacity-50 font-mono tracking-wider">
              <span>{(engine.serviceTankUsable / 1000000).toFixed(2)}M L USABLE</span>
              <span>CAP: {(engine.serviceTankCapacity / 1000000).toFixed(1)}M L</span>
            </div>
          </div>
        </div>

        {/* Card 3: Intraday Uplift Target & Progress */}
        <div className="card-premium p-5 lg:p-6 flex flex-col justify-between relative overflow-hidden border-l-4 border-l-emerald-500 group">
          <div className="flex justify-between items-start mb-3">
            <div>
              <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">Intraday Operations</span>
              <h3 className="text-xs font-black uppercase tracking-wider text-on-surface mt-0.5">Today's Uplift Progress</h3>
            </div>
            <span className="text-[8px] font-black px-2.5 py-1 rounded-md bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 uppercase tracking-wider">
              {engine.todayProgressPercent}% COMPLETE
            </span>
          </div>

          <div className="space-y-3">
            <div className="flex items-baseline justify-between">
              <span className="text-2xl font-[900] text-emerald-400 font-mono tracking-tighter italic">
                {engine.todayDeliveredLiters.toLocaleString()} <span className="text-xs font-black not-italic tracking-wider uppercase opacity-40">L</span>
              </span>
              <span className="text-[10px] font-mono font-black text-on-surface-dim opacity-70">
                / {engine.todayProjectedTotal.toLocaleString()} L
              </span>
            </div>

            <div className="w-full bg-surface-lowest h-2 rounded-full overflow-hidden border border-outline/30">
              <div 
                className="h-full bg-emerald-500 transition-all duration-1000" 
                style={{ width: `${Math.min(100, engine.todayProgressPercent)}%` }}
              />
            </div>

            <div className="flex justify-between text-[8px] font-black text-on-surface-dim opacity-50 font-mono tracking-wider">
              <span>SCHED: {engine.todayRemainingScheduledLiters.toLocaleString()} L REMAINING</span>
            </div>
          </div>
        </div>

        {/* Card 4: 6-Hour Fleet Bottleneck Detector */}
        <div className="card-premium p-5 lg:p-6 flex flex-col justify-between relative overflow-hidden border-l-4 border-l-amber-500 group">
          <div className="flex justify-between items-start mb-3">
            <div>
              <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">6-Hour Turnaround</span>
              <h3 className="text-xs font-black uppercase tracking-wider text-on-surface mt-0.5">Fleet Capacity Load</h3>
            </div>
            <span className={`text-[8px] font-black px-2.5 py-1 rounded-md uppercase tracking-wider ${
              engine.bottleneckSeverity === 'CRITICAL' 
                ? 'bg-error/10 text-error border border-error/20 animate-pulse' 
                : engine.bottleneckSeverity === 'ELEVATED'
                ? 'bg-warning/10 text-warning border border-warning/20'
                : 'bg-success/10 text-success border border-success/20'
            }`}>
              {engine.bottleneckSeverity}
            </span>
          </div>

          <div className="space-y-3">
            <div className="flex items-baseline justify-between">
              <span className="text-2xl font-[900] text-amber-400 font-mono tracking-tighter italic">
                {engine.upcomingFlightsNext6h} <span className="text-xs font-black not-italic tracking-wider uppercase opacity-40">Flights</span>
              </span>
              <span className="text-[10px] font-mono font-black text-on-surface-dim opacity-70">
                {engine.totalFleetUnitsReady} Ready Units ({engine.operationalRefuellersCount} RF / {engine.operationalDispensersCount} HD)
              </span>
            </div>

            <p className="text-[9px] font-black text-on-surface-dim opacity-70 leading-snug line-clamp-2">
              {engine.bottleneckMessage}
            </p>

            <div className="flex justify-between text-[8px] font-black text-on-surface-dim opacity-50 font-mono tracking-wider">
              <span>DEMAND: {(engine.upcomingDemandNext6h / 1000).toFixed(0)}k L</span>
              <span>FLEET UNITS: {engine.totalFleetUnitsReady} ACTIVE</span>
            </div>
          </div>
        </div>
      </div>

      {/* ── 3. INTERACTIVE WHAT-IF STRESS SIMULATOR ── */}
      <div className="card-premium p-6 lg:p-8 border-2 border-primary/20 relative overflow-hidden">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-outline pb-6 mb-6">
          <div className="flex items-center gap-3">
            <div className="p-3 rounded-2xl bg-primary/10 border border-primary/20 shrink-0">
              <Sliders className="w-6 h-6 text-primary" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm sm:text-base font-black text-on-surface uppercase tracking-[0.15em]">
                  Interactive What-If Stress Simulator
                </h3>
                <span className="text-[8px] font-black px-2 py-0.5 rounded bg-primary/20 text-primary uppercase tracking-widest">
                  Live Engine
                </span>
              </div>
              <p className="text-[10px] font-black text-on-surface-dim uppercase tracking-widest opacity-60 mt-0.5">
                Adjust demand surge percentages and vessel delay schedules to simulate live buffer risk in real-time
              </p>
            </div>
          </div>

          {/* Quick Reset Button */}
          {(engine.demandSurgePercent !== 0 || engine.vesselDelayDays !== 0) && (
            <button
              onClick={() => {
                engine.setDemandSurgePercent(0);
                engine.setVesselDelayDays(0);
              }}
              className="text-[9px] font-black uppercase tracking-widest text-primary hover:underline self-start lg:self-auto"
            >
              Reset to Nominal
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 lg:gap-8 items-center">
          {/* Slider 1: Demand Surge Slider */}
          <div className="space-y-3 bg-surface-dim/40 p-4 rounded-2xl border border-outline/40">
            <div className="flex justify-between items-center text-[10px] font-black uppercase tracking-wider">
              <span className="text-on-surface-dim opacity-60">Flight Demand Surge</span>
              <span className={`font-mono text-sm ${engine.demandSurgePercent > 0 ? 'text-error' : engine.demandSurgePercent < 0 ? 'text-success' : 'text-primary'}`}>
                {engine.demandSurgePercent > 0 ? `+${engine.demandSurgePercent}%` : `${engine.demandSurgePercent}%`}
              </span>
            </div>
            <input 
              type="range"
              min="-30"
              max="50"
              step="5"
              value={engine.demandSurgePercent}
              onChange={(e) => engine.setDemandSurgePercent(parseInt(e.target.value, 10))}
              className="w-full accent-primary cursor-pointer"
            />
            <div className="flex justify-between text-[8px] font-black text-on-surface-dim opacity-40 font-mono">
              <span>-30% (Low)</span>
              <span>0% (Nominal)</span>
              <span>+50% (Extreme Peak)</span>
            </div>
          </div>

          {/* Slider 2: Vessel Delay Days Slider */}
          <div className="space-y-3 bg-surface-dim/40 p-4 rounded-2xl border border-outline/40">
            <div className="flex justify-between items-center text-[10px] font-black uppercase tracking-wider">
              <span className="text-on-surface-dim opacity-60">Tanker Vessel Delay</span>
              <span className={`font-mono text-sm ${engine.vesselDelayDays > 0 ? 'text-error' : 'text-primary'}`}>
                {engine.vesselDelayDays > 0 ? `+${engine.vesselDelayDays} Days` : 'On Schedule (0d)'}
              </span>
            </div>
            <input 
              type="range"
              min="0"
              max="14"
              step="1"
              value={engine.vesselDelayDays}
              onChange={(e) => engine.setVesselDelayDays(parseInt(e.target.value, 10))}
              className="w-full accent-primary cursor-pointer"
            />
            <div className="flex justify-between text-[8px] font-black text-on-surface-dim opacity-40 font-mono">
              <span>0 Days (On Time)</span>
              <span>+7 Days (Weather)</span>
              <span>+14 Days (Critical)</span>
            </div>
          </div>

          {/* Simulation Output Pill */}
          <div className="bg-surface-dim/60 p-4 rounded-2xl border border-outline/40 space-y-2">
            <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-wider opacity-60">Simulation Result</span>
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-black text-on-surface uppercase tracking-wider">Effective Daily Burn:</span>
              <span className="font-mono font-black text-primary text-sm">
                {engine.effectiveDailyBurnRate.toLocaleString()} L / Day
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-black text-on-surface-dim uppercase tracking-wider">Critical Buffer Breach:</span>
              <span className={`font-mono font-black text-xs ${engine.daysToCritical < 15 ? 'text-error' : 'text-success'}`}>
                {engine.criticalDateStr} ({engine.daysToCritical}d)
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* ── 4. SCENARIO PRESETS ── */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 lg:gap-6">
        {scenarios.map((sc) => (
          <button
            key={sc.id}
            onClick={() => engine.setDemandSurgePercent(sc.surge)}
            className={`card-premium p-5 lg:p-6 text-left transition-all relative overflow-hidden group hover:scale-[1.01] active:scale-[0.99] ${
              activeScenarioId === sc.id 
                ? 'border-primary shadow-lg ring-1 ring-primary/40' 
                : 'hover:border-primary/40'
            }`}
          >
            {activeScenarioId === sc.id && (
              <div className="absolute top-0 right-0 w-12 h-12 bg-primary/10 rounded-bl-[30px] flex items-center justify-center border-l border-b border-primary/20">
                <Layers className="w-4 h-4 text-primary" />
              </div>
            )}
            <div className="flex items-center space-x-3 mb-2">
              <span className={`text-[9px] font-black uppercase tracking-widest px-3 py-1 rounded-lg border transition-all ${
                activeScenarioId === sc.id 
                  ? 'kinetic-gradient text-white border-transparent' 
                  : 'bg-surface-dim text-on-surface-dim border-outline'
              }`}>
                {sc.name}
              </span>
            </div>
            <p className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60 leading-relaxed">
              {sc.description}
            </p>
          </button>
        ))}
      </div>

      {/* ── 5. PREDICTIVE INTERNATIONAL SCHEDULE UPLIFT ENGINE (JET A-1) ── */}
      {engine.selectedFuelType === FuelType.JET_A1 && (
        <div className="card-premium p-6 lg:p-8 space-y-6">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-outline/40 pb-6">
            <div className="flex items-center gap-3">
              <div className="p-3 rounded-2xl bg-primary/10 border border-primary/20 shrink-0">
                <Globe className="w-6 h-6 text-primary" />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-black text-on-surface uppercase tracking-[0.15em]">
                  Flight Schedule Predictive Uplift Engine
                </h3>
                <p className="text-[10px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">
                  Blended regression combining commercial airline schedules with 5-year historical uplift patterns
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2.5 w-full lg:w-auto">
              {/* Model Mode Switcher */}
              <div className="relative p-1 bg-surface-container-low rounded-full border border-outline grid grid-cols-3 w-full sm:w-auto min-w-[300px] shadow-inner">
                <button
                  onClick={() => engine.setPredictionModelMode('hybrid')}
                  className={`px-3 py-1.5 rounded-full text-[9px] sm:text-[10px] font-black uppercase tracking-wider transition-all whitespace-nowrap text-center ${
                    engine.predictionModelMode === 'hybrid'
                      ? 'kinetic-gradient text-white shadow-premium'
                      : 'text-on-surface-dim hover:text-on-surface'
                  }`}
                >
                  Hybrid (65/35)
                </button>
                <button
                  onClick={() => engine.setPredictionModelMode('schedule')}
                  className={`px-3 py-1.5 rounded-full text-[9px] sm:text-[10px] font-black uppercase tracking-wider transition-all whitespace-nowrap text-center ${
                    engine.predictionModelMode === 'schedule'
                      ? 'kinetic-gradient text-white shadow-premium'
                      : 'text-on-surface-dim hover:text-on-surface'
                  }`}
                >
                  Schedule Only
                </button>
                <button
                  onClick={() => engine.setPredictionModelMode('historical')}
                  className={`px-3 py-1.5 rounded-full text-[9px] sm:text-[10px] font-black uppercase tracking-wider transition-all whitespace-nowrap text-center ${
                    engine.predictionModelMode === 'historical'
                      ? 'kinetic-gradient text-white shadow-premium'
                      : 'text-on-surface-dim hover:text-on-surface'
                  }`}
                >
                  Historical
                </button>
              </div>

              {/* Category & Horizon Selectors */}
              <div className="flex items-center gap-2 w-full sm:w-auto">
                <select
                  value={engine.forecastCategoryFilter}
                  onChange={e => engine.setForecastCategoryFilter(e.target.value as any)}
                  className="flex-1 sm:flex-initial px-3 py-2 rounded-xl bg-surface-container-low border border-outline text-[11px] font-black text-on-surface uppercase tracking-wider focus:outline-none focus:border-primary"
                >
                  <option value="ALL">All Schedules</option>
                  <option value="INT">Intl Only</option>
                  <option value="DOM">Dom Only</option>
                </select>

                <select
                  value={engine.forecastDaysCount}
                  onChange={e => engine.setForecastDaysCount(Number(e.target.value))}
                  className="flex-1 sm:flex-initial px-3 py-2 rounded-xl bg-surface-container-low border border-outline text-[11px] font-black text-on-surface uppercase tracking-wider focus:outline-none focus:border-primary"
                >
                  <option value={7}>7 Days</option>
                  <option value={14}>14 Days</option>
                  <option value={30}>30 Days</option>
                  <option value={90}>90 Days</option>
                </select>
              </div>
            </div>
          </div>

          {/* Predictive Data Chart */}
          {(() => {
            const data = engine.predictiveScheduleData || [];
            const totalVolume = data.reduce((sum, item) => {
              const val = engine.predictionModelMode === 'hybrid' ? item.blendedEstimateUplift :
                          engine.predictionModelMode === 'schedule' ? item.predictedScheduleUplift : item.historicalBaselineUplift;
              return sum + val;
            }, 0);
            const avgDaily = data.length > 0 ? Math.round(totalVolume / data.length) : 0;
            const totalFlights = data.reduce((sum, item) => sum + item.scheduledFlightCount, 0);

            return (
              <div className="space-y-6">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="bg-surface-container-low/60 border border-outline/40 rounded-2xl p-4">
                    <div className="text-[10px] font-black uppercase tracking-widest text-on-surface-dim opacity-70">
                      Total Projected Uplift ({engine.forecastDaysCount} Days)
                    </div>
                    <div className="text-xl font-mono font-black text-primary mt-1">
                      {totalVolume.toLocaleString()} Liters
                    </div>
                  </div>

                  <div className="bg-surface-container-low/60 border border-outline/40 rounded-2xl p-4">
                    <div className="text-[10px] font-black uppercase tracking-widest text-on-surface-dim opacity-70">
                      Avg Daily Uplift Demand
                    </div>
                    <div className="text-xl font-mono font-black text-success mt-1">
                      {avgDaily.toLocaleString()} L / Day
                    </div>
                  </div>

                  <div className="bg-surface-container-low/60 border border-outline/40 rounded-2xl p-4">
                    <div className="text-[10px] font-black uppercase tracking-widest text-on-surface-dim opacity-70">
                      Scheduled Flight Operations
                    </div>
                    <div className="text-xl font-mono font-black text-on-surface mt-1">
                      {totalFlights} Flights ({Math.round(totalFlights / Math.max(1, engine.forecastDaysCount))} / Day)
                    </div>
                  </div>
                </div>

                <div className="h-64 w-full pt-4">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data} margin={{ top: 10, right: 10, left: 10, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" />
                      <XAxis dataKey="date" stroke="rgba(255,255,255,0.4)" tick={{ fontSize: 10, fill: 'rgba(255,255,255,0.6)' }} />
                      <YAxis stroke="rgba(255,255,255,0.4)" tick={{ fontSize: 10, fill: 'rgba(255,255,255,0.6)' }} tickFormatter={(val) => `${(val/1000).toFixed(0)}kL`} />
                      <Tooltip 
                        cursor={{ fill: 'transparent' }}
                        contentStyle={{ backgroundColor: 'var(--color-surface-dim)', borderColor: 'var(--color-outline)', color: 'var(--color-on-surface)', borderRadius: '12px', fontSize: '11px' }} 
                        formatter={(value: any) => [`${Number(value).toLocaleString()} Liters`, 'Predicted Uplift']}
                      />
                      <Bar 
                        dataKey={engine.predictionModelMode === 'hybrid' ? 'blendedEstimateUplift' : engine.predictionModelMode === 'schedule' ? 'predictedScheduleUplift' : 'historicalBaselineUplift'} 
                        fill="#0284c7" 
                        radius={[6, 6, 0, 0]} 
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* ── 6. MAIN 30-DAY DEPLETION SIMULATION & HISTORICAL OVERLAY ── */}
      <div className="card-premium p-6 lg:p-10">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8 border-b border-outline/40 pb-4">
          <div>
            <h3 className="text-sm font-black text-on-surface uppercase tracking-[0.25em] flex items-center">
              <Layers className="w-4 h-4 mr-3 text-primary opacity-60" />
              Live Depletion Curve & 30-Day Daily Simulation
            </h3>
            <p className="text-[10px] font-black text-on-surface-dim uppercase tracking-widest opacity-60 mt-1">
              Active Stock Balance: {(engine.totalUsableStock / 1000000).toFixed(2)}M Liters • Safe Buffer: {(engine.safeReserveThreshold / 1000000).toFixed(2)}M L
            </p>
          </div>
          
          <div className="flex flex-wrap items-center gap-4 text-[10px] font-black uppercase tracking-widest">
            <div className="flex items-center text-primary">
              <div className="w-2.5 h-1 bg-primary mr-2 rounded-full"></div>
              Projected Stock
            </div>
            {showHistoricalOverlay && (
              <div className="flex items-center text-success">
                <div className="w-2.5 h-1 border-t-2 border-dashed border-success mr-2"></div>
                5-Year Historical Average
              </div>
            )}
            <div className="flex items-center text-error">
              <div className="w-2.5 h-1 bg-error mr-2 rounded-full"></div>
              Critical Buffer
            </div>
            <button 
              onClick={() => setShowHistoricalOverlay(!showHistoricalOverlay)}
              className="text-[9px] px-3 py-1 bg-surface-dim border border-outline rounded-lg hover:text-primary transition-colors"
            >
              Toggle Overlay
            </button>
          </div>
        </div>

        <div className="h-[320px] sm:h-[450px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={engine.simulationData} margin={{ top: 10, right: 30, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="colorStock" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--color-primary)" stopOpacity={0.45}/>
                  <stop offset="95%" stopColor="var(--color-primary)" stopOpacity={0.02}/>
                </linearGradient>
              </defs>
              <XAxis 
                dataKey="day" 
                axisLine={false} 
                tickLine={false} 
                tick={{fontSize: 10, fontWeight: 900, fill: 'var(--color-on-surface-dim)', opacity: 0.6}} 
                dy={15}
              />
              <YAxis 
                axisLine={false} 
                tickLine={false} 
                tickFormatter={(val) => `${(val / 1000000).toFixed(1)}M`} 
                tick={{fontSize: 10, fontWeight: 900, fill: 'var(--color-on-surface-dim)', opacity: 0.6}}
                dx={-10}
              />
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline-dim)" />
              <Tooltip 
                contentStyle={{ 
                  backgroundColor: 'var(--color-surface-dim)', 
                  color: 'var(--color-on-surface)', 
                  borderRadius: '16px', 
                  border: '1px solid var(--color-outline)',
                  fontWeight: 900,
                  fontSize: '11px',
                  padding: '14px'
                }}
                formatter={(value: any, name: string) => [
                  `${Number(value).toLocaleString()} Liters`, 
                  name === 'stockLevel' ? 'PROJECTED USABLE STOCK' : name === 'historicalLevel' ? '5-YR HISTORICAL AVG' : name
                ]}
              />
              <ReferenceLine 
                y={engine.safeReserveThreshold} 
                stroke="var(--color-error)" 
                strokeDasharray="6 6" 
                strokeWidth={2} 
                label={{ position: 'top', value: 'SAFE BUFFER THRESHOLD', fill: 'var(--color-error)', fontSize: 9, fontWeight: 900 }} 
              />
              
              <Area 
                type="monotone" 
                dataKey="stockLevel" 
                name="stockLevel"
                stroke="var(--color-primary)" 
                fillOpacity={1} 
                fill="url(#colorStock)" 
                strokeWidth={3}
                animationDuration={1000}
              />

              {showHistoricalOverlay && (
                <Line 
                  type="monotone"
                  dataKey="historicalLevel"
                  name="historicalLevel"
                  stroke="var(--color-success)"
                  strokeWidth={2}
                  strokeDasharray="4 4"
                  dot={false}
                  animationDuration={1200}
                />
              )}
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* ── 7. UNIFIED SHIPMENT PIPELINE & REORDER PREDICTIONS ── */}
      <div className="card-premium p-6 lg:p-10">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 border-b border-outline pb-4">
          <div>
            <h3 className="text-sm font-black text-on-surface uppercase tracking-[0.25em] flex items-center">
              <Calendar className="w-5 h-5 mr-3 text-primary opacity-60" />
              Tanker Vessel Replenishment Pipeline (1-Month Horizon)
            </h3>
            <p className="text-[10px] font-black text-on-surface-dim uppercase tracking-widest opacity-60 mt-0.5">
              Live logistics tracking with What-If delay offsets applied: {engine.vesselDelayDays} Day(s) Delay
            </p>
          </div>
          <span className="text-[10px] font-black text-primary font-mono uppercase tracking-wider">
            {engine.upcomingShipments.length} Shipments Scheduled
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {engine.upcomingShipments.map((ship) => (
            <div 
              key={ship.id} 
              className="p-6 bg-surface-dim/40 rounded-3xl border border-outline/50 flex flex-col justify-between hover:scale-[1.01] transition-all group"
            >
              <div>
                <div className="flex justify-between items-start mb-4">
                  <div>
                    <h4 className="text-sm font-black text-on-surface group-hover:text-primary transition-colors tracking-tight uppercase italic">
                      {ship.vessel}
                    </h4>
                    <p className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-50 mt-0.5">
                      {ship.shipmentNo}
                    </p>
                  </div>
                  <span className={`text-[8px] font-black px-2.5 py-1 rounded-lg uppercase tracking-widest ${
                    ship.status === 'CONFIRMED' ? 'bg-success/10 text-success border border-success/20' :
                    ship.status === 'IN-TRANSIT' ? 'bg-primary/10 text-primary border border-primary/20' :
                    ship.status === 'DELAYED' ? 'bg-warning/10 text-warning border border-warning/20 animate-pulse' :
                    'bg-surface-dim text-on-surface-dim border border-outline'
                  }`}>
                    {ship.status}
                  </span>
                </div>

                <div className="space-y-2.5 py-2">
                  <div className="flex justify-between text-xs">
                    <span className="opacity-60 text-on-surface-dim">Order Volume:</span>
                    <span className="font-mono font-black text-on-surface">
                      {(ship.quantityLiters / 1000000).toFixed(2)}M L <span className="text-[10px] opacity-50">({ship.orderQtyMt} MT)</span>
                    </span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="opacity-60 text-on-surface-dim">Scheduled Arrival:</span>
                    <span className="font-mono font-black text-on-surface">
                      {ship.adjustedArrivalDate}
                    </span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="opacity-60 text-on-surface-dim">ETA Countdown:</span>
                    <span className="font-mono font-black text-primary">
                      {ship.etaDays <= 0 ? 'Arrived / Discharging' : `In ${ship.etaDays} Days`}
                    </span>
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-outline/40 flex items-center justify-between text-[9px] font-black uppercase tracking-widest text-on-surface-dim opacity-70 mt-4">
                <span>Buffer Safety:</span>
                {ship.etaDays <= engine.daysToCritical ? (
                  <span className="text-success flex items-center gap-1">
                    <CheckCircle className="w-3.5 h-3.5" /> Arrives in Safe Buffer
                  </span>
                ) : (
                  <span className="text-error flex items-center gap-1.5 animate-pulse">
                    <AlertTriangle className="w-3.5 h-3.5" /> Post-Depletion Arrival!
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ── 8. STOCK ORDER ESTIMATOR PANEL ── */}
      <div className="card-premium p-6 lg:p-10 border-t-4 border-t-primary">
        <div className="flex flex-col lg:flex-row justify-between gap-6 pb-6 border-b border-outline">
          <div>
            <h3 className="text-base font-black text-on-surface uppercase tracking-[0.25em] flex items-center mb-1">
              <Calendar className="w-5 h-5 mr-3 text-primary" />
              STOCK ORDER & PROCUREMENT ESTIMATOR
            </h3>
            <p className="text-[10px] font-black text-on-surface-dim uppercase tracking-widest opacity-60 leading-relaxed">
              Calculate replenishment requirements based on live usable fuel levels, custom projection dates, and burn rates.
            </p>
          </div>
          
          {/* Fuel Type Switcher Tabs */}
          <div className="flex bg-surface-dim p-1.5 rounded-2xl border border-outline self-start">
            {Object.values(FuelType).map((type) => (
              <button
                key={type}
                onClick={() => engine.setSelectedFuelType(type)}
                className={`px-4 py-2 text-[10px] font-black uppercase tracking-widest rounded-xl transition-all ${
                  engine.selectedFuelType === type 
                    ? 'kinetic-gradient text-white shadow-premium' 
                    : 'text-on-surface-dim opacity-60 hover:opacity-100'
                }`}
              >
                {type}
              </button>
            ))}
          </div>
        </div>

        {/* Form Inputs Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 py-6 border-b border-outline">
          <div>
            <label className="block text-[10px] font-black text-on-surface-dim uppercase mb-2 tracking-widest opacity-60">
              Target Projection Date
            </label>
            <div className="relative">
              <input 
                type="date"
                value={targetDate}
                min={serverTimeService.getServerDate()}
                onChange={(e) => setTargetDate(e.target.value)}
                className="w-full pl-12 pr-4 py-3.5 bg-surface-dim border border-outline rounded-2xl text-[11px] font-black uppercase tracking-widest focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none transition-all cursor-pointer text-on-surface"
              />
              <Calendar className="absolute left-4 top-1/2 transform -translate-y-1/2 w-4 h-4 text-primary opacity-50 pointer-events-none" />
            </div>
          </div>

          <div>
            <label className="block text-[10px] font-black text-on-surface-dim uppercase mb-2 tracking-widest opacity-60">
              Daily Burn Rate (Liters)
            </label>
            <div className="relative">
              <TrendingUp className="absolute left-4 top-1/2 transform -translate-y-1/2 w-4 h-4 text-primary opacity-50 pointer-events-none" />
              <input 
                type="text"
                inputMode="numeric"
                value={engine.burnRateInput ? parseInt(engine.burnRateInput.replace(/,/g, '')).toLocaleString() : ''}
                onChange={(e) => {
                  const val = e.target.value.replace(/,/g, '');
                  if (val === '' || /^\d*$/.test(val)) {
                    engine.setBurnRateInput(val);
                  }
                }}
                className="w-full pl-12 pr-4 py-3.5 bg-surface-dim border border-outline rounded-2xl text-[11px] font-black uppercase tracking-widest focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none transition-all text-on-surface font-mono"
                placeholder="162,000"
              />
            </div>
          </div>

          <div>
            <label className="block text-[10px] font-black text-on-surface-dim uppercase mb-2 tracking-widest opacity-60">
              Safe Buffer Stock (Liters)
            </label>
            <div className="relative">
              <Layers className="absolute left-4 top-1/2 transform -translate-y-1/2 w-4 h-4 text-primary opacity-50 pointer-events-none" />
              <input 
                type="text"
                inputMode="numeric"
                value={engine.customReserveInput ? parseInt(engine.customReserveInput.replace(/,/g, '')).toLocaleString() : ''}
                onChange={(e) => {
                  const val = e.target.value.replace(/,/g, '');
                  if (val === '' || /^\d*$/.test(val)) {
                    engine.setCustomReserveInput(val);
                  }
                }}
                className="w-full pl-12 pr-4 py-3.5 bg-surface-dim border border-outline rounded-2xl text-[11px] font-black uppercase tracking-widest focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none transition-all text-on-surface font-mono"
                placeholder="1,000,000"
              />
            </div>
          </div>
        </div>

        {/* Calculations Output */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-6">
          <div className="p-5 bg-surface-dim/40 rounded-2xl border border-outline flex flex-col justify-between">
            <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-50 mb-1">Live Current Stock</span>
            <div>
              <span className="text-xl font-black text-primary font-mono">{engine.totalUsableStock.toLocaleString()} L</span>
              <p className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest mt-1 opacity-60">
                Bulk: {(engine.bulkUsableStock / 1000000).toFixed(2)}M L | Mobile: {(engine.mobileUsableStock / 1000).toFixed(0)}k L
              </p>
            </div>
          </div>

          <div className="p-5 bg-surface-dim/40 rounded-2xl border border-outline flex flex-col justify-between">
            <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-50 mb-1">Target Horizon</span>
            <div>
              <span className="text-xl font-black text-on-surface font-mono">{diffDays} Days</span>
              <p className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest mt-1 opacity-60">
                To {targetDate}
              </p>
            </div>
          </div>

          <div className="p-5 bg-surface-dim/40 rounded-2xl border border-outline flex flex-col justify-between">
            <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-50 mb-1">Projected Stock Level</span>
            <div>
              <span className={`text-xl font-black font-mono ${projectedStockLevel < parsedReserve ? 'text-error' : 'text-success'}`}>
                {projectedStockLevel.toLocaleString()} L
              </span>
              <p className={`text-[9px] font-black uppercase tracking-widest mt-1 ${projectedStockLevel < parsedReserve ? 'text-error' : 'text-success'}`}>
                {projectedStockLevel < parsedReserve ? 'Below Safe Buffer' : 'Buffer Intact'}
              </p>
            </div>
          </div>

          <div className="p-5 bg-primary/5 rounded-2xl border border-primary/20 flex flex-col justify-between shadow-premium">
            <span className="text-[9px] font-black text-primary uppercase tracking-widest mb-1">Recommended Order</span>
            <div>
              <span className={`text-xl font-[900] font-mono ${recommendedOrder > 0 ? 'text-error' : 'text-success'}`}>
                {recommendedOrder > 0 ? `${recommendedOrder.toLocaleString()} L` : '0 L (SECURE)'}
              </span>
              <p className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest mt-1 opacity-60">
                {recommendedOrder > 0 ? 'Replenishment PR required' : 'No order required'}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
