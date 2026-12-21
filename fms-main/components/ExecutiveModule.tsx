import React, { useState, useMemo } from 'react';
import { 
  LineChart, Line, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, 
  ResponsiveContainer, Legend, BarChart, Bar, Cell, ReferenceLine 
} from 'recharts';
import { 
  Calendar, FileText, TrendingUp, ShieldCheck, AlertTriangle, 
  ArrowUpRight, Info, Database, Layers, Ship, Plane, Compass, Activity, Clock,
  Plus, Trash2, Sliders, RefreshCw, Eye, EyeOff, Droplets, Briefcase
} from 'lucide-react';
import { FuelType, User } from '../types';
import { useOperationalData } from '../context/OperationalDataContext';
import { serverTimeService } from '../services/serverTimeService';
import { supabaseService } from '../services/supabaseService';
import { useSlidingPill } from '../hooks/useSlidingPill';
import { ExecutiveMultiYearComparison } from './ExecutiveMultiYearComparison';
import { getMarineDischargeRecords } from '../utils/marineDischarges';
import {
  loadCachedManualProjections,
  getChannelRecurringDailyLiters,
} from '../services/forecastProjectionService';
import { HISTORICAL_CHANNEL_DAILY_DEFAULTS } from '../services/historicalUpliftBaselines';

interface ExecutiveModuleProps {
  user?: User | null;
  setActiveView?: (view: string) => void;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

const addDaysIso = (iso: string, offsetDays: number): string => {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, (d || 1) + offsetDays));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
};

const CustomTooltip: React.FC<any> = ({ active, payload, label }) => {
  if (active && payload && payload.length) {
    const closingStockObj = payload.find((item: any) => item.name === 'Closing Stock');
    const ullageObj = payload.find((item: any) => item.name === 'Available Ullage');
    const rawData = payload[0]?.payload || {};
    const closingStock = rawData.closingStock;
    const isCancelled = rawData.isCancelled;
    const availableUllage = rawData.remainingUllageAfterReceipt !== undefined 
      ? Math.max(0, rawData.remainingUllageAfterReceipt)
      : (ullageObj ? Number(ullageObj.value) : 0);

    return (
      <div className="bg-[var(--color-surface-dim)] border border-[var(--color-outline)] p-4 rounded-xl shadow-premium space-y-1.5 min-w-[200px]">
        <p className="text-xs font-black text-[var(--color-on-surface)] uppercase tracking-wider mb-2">
          {label} {isCancelled && <span className="text-error text-[9px] ml-1.5">(CANCELLED)</span>}
        </p>
        {closingStockObj && (
          <div className="flex justify-between items-center gap-6">
            <span className="font-bold text-[var(--color-on-surface-dim)] opacity-85">Closing Stock:</span>
            <span className={`font-mono font-black ${isCancelled ? 'text-on-surface-dim/50 line-through' : 'text-primary'}`}>{closingStock?.toLocaleString()} L</span>
          </div>
        )}
        {ullageObj && (
          <div className="flex justify-between items-center gap-6">
            <span className="font-bold text-[var(--color-on-surface-dim)] opacity-85">Available Ullage:</span>
            <span className="font-mono font-black text-[var(--color-on-surface)]">{availableUllage?.toLocaleString()} L</span>
          </div>
        )}
      </div>
    );
  }
  return null;
};

export const ExecutiveModule: React.FC<ExecutiveModuleProps> = ({ user, setActiveView }) => {
  const todayIso = useMemo(() => serverTimeService.getServerDate(), []);
  const [selectedDate, setSelectedDate] = useState<string>(() => serverTimeService.getServerDate());
  const [isMobile, setIsMobile] = useState(false);

  React.useEffect(() => {
    const checkMobile = () => setIsMobile(window.innerWidth < 768);
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  const { 
    tanks = [], 
    shipments = [],
    flightLogs = [],
    internationalSchedules = [],
    getPredictiveUpliftForecast,
    updateShipment: handleUpdateShipment, 
    addShipment: handleAddShipment, 
    removeShipment: handleRemoveShipment 
  } = useOperationalData();

  const nffTanks = useMemo(() => tanks.filter(t => ['tk101', 'tk102', 'tk103'].includes(t.id)), [tanks]);
  const jetFarmTanks = useMemo(
    () =>
      tanks.filter(
        t =>
          t.type === FuelType.JET_A1 &&
          t.id !== 'tk106' &&
          !t.name.toLowerCase().includes('recovery') &&
          !t.name.toLowerCase().includes('seaplane')
      ),
    [tanks]
  );
  const maxCapacity = useMemo(() => nffTanks.reduce((acc, t) => acc + t.capacity, 0), [nffTanks]);
  const tanksCurrentLevel = useMemo(() => nffTanks.reduce((acc, t) => acc + t.currentLevel, 0), [nffTanks]);
  const totalJetFarmStock = useMemo(() => jetFarmTanks.reduce((acc, t) => acc + t.currentLevel, 0), [jetFarmTanks]);

  const [dailyJetTotals, setDailyJetTotals] = useState<Record<string, number>>({});
  const [mtdDetails, setMtdDetails] = useState<{ volume: number; flights: number; variance: number | null }>({
    volume: 0,
    flights: 0,
    variance: null,
  });

  // Fetch real 30-day Jet A-1 sales and real MTD / prior-year MTD figures from BigQuery Log History
  React.useEffect(() => {
    let cancelled = false;
    const dates30: string[] = [];
    for (let i = 30; i >= 0; i--) {
      dates30.push(addDaysIso(selectedDate, -i));
    }

    supabaseService.getDailyJetSalesForDates(dates30).then(({ dailyTotals }) => {
      if (!cancelled) setDailyJetTotals(dailyTotals);
    });

    const [yStr, mStr, dStr] = selectedDate.split('-');
    const y = Number(yStr) || 2026;
    const monthStart = `${yStr}-${mStr}-01`;
    const prevYearMonthStart = `${y - 1}-${mStr}-01`;
    const prevYearSameDay = `${y - 1}-${mStr}-${dStr}`;

    Promise.all([
      supabaseService.getFlightLogs({ startDate: monthStart, endDate: selectedDate, limit: 1 }),
      supabaseService.getFlightLogs({ startDate: prevYearMonthStart, endDate: prevYearSameDay, limit: 1 }),
    ]).then(([curMtd, prevMtd]) => {
      if (cancelled) return;
      const curVol = Math.round(Number(curMtd?.totalVolume || 0));
      const curFlights = Math.round(Number(curMtd?.totalCount || 0));
      const prevVol = Math.round(Number(prevMtd?.totalVolume || 0));
      const variance = prevVol > 0 ? Number((((curVol - prevVol) / prevVol) * 100).toFixed(1)) : null;
      setMtdDetails({ volume: curVol, flights: curFlights, variance });
    }).catch(() => {});

    return () => { cancelled = true; };
  }, [selectedDate]);

  // Merge live in-memory flightLogs with BigQuery daily totals (no mock data)
  const mergedDailyJetSales = useMemo(() => {
    const map: Record<string, number> = { ...dailyJetTotals };
    const localMap: Record<string, number> = {};
    for (const log of flightLogs || []) {
      if (log.logType === 'FILLING_STATION' || log.logType === 'BRIDGING') continue;
      if (log.status && log.status !== 'COMPLETED') continue;
      const d = (log.operationalDate || log.created_at || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
      const v = Number(log.volume || 0);
      if (v > 0) localMap[d] = (localMap[d] || 0) + v;
    }
    for (const [d, v] of Object.entries(localMap)) {
      map[d] = Math.max(map[d] || 0, Math.round(v));
    }
    return map;
  }, [dailyJetTotals, flightLogs]);

  // Compute 100% real stock & coverage snapshot from live tanks, real sales logs, and real shipments
  const snapshot = useMemo(() => {
    const physicalBalance = Math.round(totalJetFarmStock > 0 ? totalJetFarmStock : tanksCurrentLevel);
    const deadStock = 500000;
    const usableFuel = Math.max(0, physicalBalance - deadStock);

    const prevDayIso = addDaysIso(selectedDate, -1);
    const prevDaySales = Math.round(mergedDailyJetSales[prevDayIso] || 0);
    const selectedDaySales = Math.round(mergedDailyJetSales[selectedDate] || 0);

    // Real 7-day moving average from days with actual sales
    const last7Values: number[] = [];
    for (let i = 1; i <= 7; i++) {
      const val = mergedDailyJetSales[addDaysIso(selectedDate, -i)] || 0;
      if (val > 0) last7Values.push(val);
    }
    const sevenDayAvgSales =
      last7Values.length > 0
        ? Math.round(last7Values.reduce((s, v) => s + v, 0) / last7Values.length)
        : prevDaySales;

    // Marine Oversight receipt on selectedDate (if any)
    const receiptsOnDate = getMarineDischargeRecords()
      .filter(r => r.product === FuelType.JET_A1 && r.date === selectedDate)
      .reduce((s, r) => s + (r.volume15Liters || r.observedLiters), 0);

    const openingStock = Math.max(0, physicalBalance + selectedDaySales - receiptsOnDate);
    const daysRemaining = sevenDayAvgSales > 0 ? parseFloat((usableFuel / sevenDayAvgSales).toFixed(1)) : 0;
    const estimatedLastTill = daysRemaining > 0 ? addDaysIso(selectedDate, Math.floor(daysRemaining)) : '—';

    // Next non-cancelled shipment from live shipments board
    const upcoming = (shipments || [])
      .filter(s => !s.isCancelled && s.arrivalDate && s.arrivalDate >= selectedDate)
      .sort((a, b) => a.arrivalDate.localeCompare(b.arrivalDate))[0] || null;

    const getDiffDays = (a: string, b: string) => {
      const d1 = new Date(`${a}T00:00:00Z`).getTime();
      const d2 = new Date(`${b}T00:00:00Z`).getTime();
      return Math.round((d2 - d1) / 86400000);
    };

    const nextShipmentArrival = upcoming ? upcoming.arrivalDate : 'None Scheduled';
    const nextShipmentVessel = upcoming ? `${upcoming.vessel} (${upcoming.shipmentNumber})` : 'Add in Shipment Forecast';
    const orderQtyMt = upcoming ? Number(upcoming.orderQtyMt || 0) : 0;
    const orderQtyLiters = Math.round(orderQtyMt * 1270);
    const daysToShipment = upcoming ? Math.max(0, getDiffDays(selectedDate, upcoming.arrivalDate)) : null;

    const coverageStatus: 'secure' | 'warning' | 'critical' =
      daysRemaining >= 22 ? 'secure' : daysRemaining >= 15 ? 'warning' : 'critical';

    return {
      date: selectedDate,
      openingStock,
      physicalBalance,
      deadStock,
      usableFuel,
      prevDaySales,
      sevenDayAvgSales,
      daysRemaining,
      estimatedLastTill,
      nextShipmentArrival,
      nextShipmentVessel,
      orderQtyMt,
      orderQtyLiters,
      daysToShipment,
      coverageStatus,
    };
  }, [selectedDate, totalJetFarmStock, tanksCurrentLevel, mergedDailyJetSales, shipments]);

  // Real 30-day stock coverage trend curve reconstructed backward from real stock + real daily sales & discharges
  const trendData = useMemo(() => {
    const dischargesByDate: Record<string, number> = {};
    for (const r of getMarineDischargeRecords()) {
      if (r.product === FuelType.JET_A1 && r.date) {
        dischargesByDate[r.date] = (dischargesByDate[r.date] || 0) + (r.volume15Liters || r.observedLiters);
      }
    }

    const avgBurn = snapshot.sevenDayAvgSales > 0 ? snapshot.sevenDayAvgSales : 1;
    const points: Array<{ date: string; daysRemaining: number; usableFuel: number }> = [];
    let runningUsable = snapshot.usableFuel;

    // Walk backward from selectedDate to reconstruct each historical day's usable stock
    for (let i = 0; i < 30; i++) {
      const dIso = addDaysIso(selectedDate, -i);
      const dayBurn = mergedDailyJetSales[dIso] || avgBurn;
      const daysRem = snapshot.sevenDayAvgSales > 0 ? parseFloat((Math.max(0, runningUsable) / avgBurn).toFixed(1)) : 0;
      points.unshift({
        date: dIso.slice(5),
        daysRemaining: daysRem,
        usableFuel: Math.max(0, Math.round(runningUsable)),
      });
      // Prior day usable stock = current usable + day's sales - day's receipt
      runningUsable = Math.max(0, runningUsable + (mergedDailyJetSales[dIso] || 0) - (dischargesByDate[dIso] || 0));
      void dayBurn;
    }
    return points;
  }, [selectedDate, snapshot.usableFuel, snapshot.sevenDayAvgSales, mergedDailyJetSales]);

  // Dynamic window safety calculation (Usable Stock Days vs Days to Shipment Arrival)
  const safetyWindow = useMemo(() => {
    if (snapshot.daysToShipment === null) return null;
    return parseFloat((snapshot.daysRemaining - snapshot.daysToShipment).toFixed(1));
  }, [snapshot]);

  const [activeTab, setActiveTab] = useState<'daily' | 'shipment' | 'yoy'>('daily');
  const tabPill = useSlidingPill(activeTab);
  const [currentDate, setCurrentDate] = useState<string>(() => serverTimeService.getServerDate());
  const [initialStock, setInitialStock] = useState<number | null>(null);
  const [showPastDeliveries, setShowPastDeliveries] = useState<boolean>(true);
  const activeInitialStock = initialStock !== null ? initialStock : tanksCurrentLevel;

  // Live Forecast Daily Jet A-1 Burn Rate (Synced directly with Schedule + Seaplane/Marine/Ad-Hoc projections)
  const liveForecastDailySales = useMemo(() => {
    try {
      const manual = loadCachedManualProjections();
      const sea = getChannelRecurringDailyLiters(manual.seaplane, HISTORICAL_CHANNEL_DAILY_DEFAULTS.SEAPLANE);
      const mar = getChannelRecurringDailyLiters(manual.marineLoading, HISTORICAL_CHANNEL_DAILY_DEFAULTS.MARINE_LOADING);
      const adhoc = getChannelRecurringDailyLiters(manual.adhocMovements, HISTORICAL_CHANNEL_DAILY_DEFAULTS.ADHOC);
      if (getPredictiveUpliftForecast) {
        const fc = getPredictiveUpliftForecast(currentDate, 14, 'ALL');
        const activeDays = fc.filter(d => d.blendedEstimateUplift > 0);
        if (activeDays.length > 0) {
          const avgSched = activeDays.reduce((s, d) => s + d.blendedEstimateUplift, 0) / activeDays.length;
          return Math.round(avgSched + sea + mar + adhoc);
        }
      }
    } catch {}
    return snapshot.sevenDayAvgSales > 0 ? snapshot.sevenDayAvgSales : 850000;
  }, [getPredictiveUpliftForecast, internationalSchedules, currentDate, snapshot.sevenDayAvgSales]);

  const handleSyncForecastBurnToShipments = () => {
    if (!liveForecastDailySales || liveForecastDailySales <= 0) return;
    shipments.forEach((s, idx) => {
      if (!s.isCancelled && s.arrivalDate >= currentDate) {
        handleUpdateShipment(idx, { averageSales: liveForecastDailySales });
      }
    });
  };

  const getDaysBetween = (d1Str: string, d2Str: string) => {
    const d1 = new Date(d1Str);
    const d2 = new Date(d2Str);
    d1.setHours(0,0,0,0);
    d2.setHours(0,0,0,0);
    const diffTime = d2.getTime() - d1.getTime();
    return Math.round(diffTime / (1000 * 60 * 60 * 24));
  };

  const calculatedShipments = useMemo(() => {
    let prevDate = currentDate;
    let prevClosingStock = activeInitialStock;
    
    return shipments.map((shipment, index) => {
      // Check if shipment arrival date is in the past relative to the Forecast Base Date
      const isPast = shipment.arrivalDate < currentDate;
      
      let days = 0;
      if (!isPast) {
        days = getDaysBetween(prevDate, shipment.arrivalDate);
        if (prevDate === currentDate && index === 0) {
          days = Math.max(0, days - 1);
        }
      }
      
      // Auto-confirm logic: automatically confirm if date of arrival is less than 30 days from the Forecast Base Date (today)
      const daysFromBase = getDaysBetween(currentDate, shipment.arrivalDate);
      const autoConfirmed = !shipment.isCancelled && (shipment.isConfirmed || daysFromBase < 30);
      
      const estimatedSales = isPast ? 0 : days * shipment.averageSales;
      const orderQtyLiters = shipment.orderQtyMt * 1270;
      const openingStock = isPast ? activeInitialStock : (index === 0 ? activeInitialStock : prevClosingStock);
      const availableUllageAtArrival = Math.max(0, maxCapacity - openingStock);
      
      // If the shipment is cancelled or in the past, no future fuel receipt is added to the forecast calculations
      const receiptQty = (shipment.isCancelled || isPast) ? 0 : orderQtyLiters;
      const closingStock = isPast ? openingStock : (openingStock - estimatedSales + receiptQty);
      const remainingUllageAfterReceipt = maxCapacity - closingStock;
      const stockAvailableAtVesselArrival = isPast 
        ? openingStock - shipment.deadStock
        : openingStock - estimatedSales - shipment.deadStock;
      
      const stockDaysAtArrival = shipment.averageSales > 0 
        ? parseFloat(((stockAvailableAtVesselArrival / shipment.averageSales) - 1).toFixed(2))
        : 0;
        
      if (isPast) {
        // If this shipment is in the past, the next shipment's calculation timeline starts from currentDate
        prevDate = currentDate;
        prevClosingStock = activeInitialStock;
      } else {
        prevDate = shipment.arrivalDate;
        prevClosingStock = closingStock;
      }
      
      return {
        ...shipment,
        isPast,
        isConfirmed: autoConfirmed,
        daysBetween: days,
        openingStock,
        orderQtyLiters,
        estimatedSales,
        availableUllageAtArrival,
        closingStock,
        closingStockChartVal: Math.max(0, closingStock),
        remainingUllageAfterReceipt,
        remainingUllageDisplay: Math.max(0, maxCapacity - Math.max(0, closingStock)),
        stockAvailableAtVesselArrival,
        stockDaysAtArrival,
        fillPercentAfterReceipt: maxCapacity > 0 ? Math.round((Math.max(0, closingStock) / maxCapacity) * 100) : 0,
        netBalanceLiters: receiptQty - estimatedSales,
      };
    });
  }, [shipments, currentDate, activeInitialStock, maxCapacity]);

  const pastDeliveriesCount = useMemo(
    () => calculatedShipments.filter(s => s.isPast).length,
    [calculatedShipments]
  );

  const visibleShipments = useMemo(() => {
    const upcomingOnly = calculatedShipments.filter(s => !s.isPast);
    if (!showPastDeliveries && upcomingOnly.length > 0) {
      return upcomingOnly.slice(0, 6);
    }
    return calculatedShipments.slice(-6);
  }, [calculatedShipments, showPastDeliveries]);

  const shipmentStrategySummary = useMemo(() => {
    const upcoming = calculatedShipments.filter(s => !s.isPast && !s.isCancelled);
    const nextVessel = upcoming[0] || null;
    const minCoverDays = upcoming.length > 0
      ? Math.min(...upcoming.map(s => s.stockDaysAtArrival))
      : null;
    const totalPlannedMt = upcoming.reduce((acc, s) => acc + (s.orderQtyMt || 0), 0);
    const nffUllage = Math.max(0, maxCapacity - activeInitialStock);
    const nffFillPct = maxCapacity > 0 ? Math.round((activeInitialStock / maxCapacity) * 100) : 0;
    return {
      upcomingCount: upcoming.length,
      nextVessel,
      minCoverDays,
      totalPlannedMt,
      nffUllage,
      nffFillPct,
    };
  }, [calculatedShipments, maxCapacity, activeInitialStock]);

  const renderCustomTick = (props: any) => {
    const { x, y, payload } = props;
    const shipment = calculatedShipments.find(s => s.shipmentNumber === payload.value);
    const color = shipment?.isCancelled 
      ? '#ef4444' // red/error for cancelled
      : shipment?.isConfirmed 
        ? '#22c55e' // success green
        : '#f59e0b'; // warning yellow-orange
        
    const match = payload.value.match(/(\d+)/);
    const num = match ? match[1] : payload.value;
    const labelText = isMobile 
      ? `${num}${shipment?.isCancelled ? '✗' : ''}` 
      : `${payload.value}${shipment?.isCancelled ? ' (CANC)' : ''}`;

    return (
      <text x={x} y={y + 12} textAnchor="middle" fill={color} fontSize={isMobile ? 9 : 11} fontWeight={800} className="uppercase tracking-wider">
        {labelText}
      </text>
    );
  };



  return (
    <div 
      className="p-3 sm:p-6 lg:p-8 space-y-6 lg:space-y-8 pb-32 w-full"
      onClick={(e) => {
        const activeEl = document.activeElement;
        if (activeEl instanceof HTMLInputElement && activeEl.type === 'date') {
          if (e.target !== activeEl) {
            activeEl.blur();
          }
        }
      }}
    >
      {/* Header Panel */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-5 lg:gap-8 border-b border-outline pb-5 sm:pb-6">
        <div className="flex items-center gap-3 sm:gap-4 min-w-0">
          <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl sm:rounded-2xl kinetic-gradient text-white shadow-premium flex items-center justify-center shrink-0">
            <Briefcase className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl lg:text-3xl font-[900] text-on-surface tracking-tighter uppercase leading-tight mb-1">
              EXECUTIVE <span className="font-medium italic text-primary">PORTAL</span>
            </h1>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
               <span className="text-[11px] lg:text-xs font-bold text-on-surface-dim opacity-70 uppercase tracking-[0.2em] font-mono">Maldives Airports Co. Ltd</span>
               <div className="h-1 w-1 rounded-full bg-on-surface-dim opacity-30"></div>
               <span className="text-[11px] lg:text-xs font-bold text-primary uppercase tracking-[0.2em]">Velana Fuel Strategy Dashboard</span>
            </div>
          </div>
        </div>

        {/* Historical Archive Retrieval Calendar Selector + Live Fuel Forecast Icon Button */}
        <div className="flex flex-wrap items-end gap-3 shrink-0">
          {setActiveView && (
            <button
              type="button"
              onClick={() => setActiveView('forecasting')}
              aria-label="Open Fuel Forecast"
              title="Open Real-Time Aviation Fuel Forecast"
              className="w-[46px] h-[46px] rounded-2xl kinetic-gradient text-white shadow-premium active:scale-95 transition-all inline-flex items-center justify-center cursor-pointer"
            >
              <TrendingUp className="w-5 h-5" />
            </button>
          )}
          <div className="flex flex-col space-y-1.5">
            <label className="text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider opacity-70">Archive Snapshot Date</label>
            <div className="relative flex items-center gap-3 bg-surface-dim border border-outline px-4 py-2.5 rounded-2xl shadow-inner hover:border-primary/50 transition-colors">
              <Calendar className="w-4 h-4 text-primary shrink-0 opacity-70 pointer-events-none" />
              <input 
                type="date" 
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                onClick={(e) => { try { if ('showPicker' in HTMLInputElement.prototype) (e.target as HTMLInputElement).showPicker(); } catch {} }}
                className="bg-transparent border-none outline-none text-xs lg:text-sm font-bold font-mono uppercase text-on-surface cursor-pointer select-none focus:ring-0 w-[148px]"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Tab Selector (3 Tabs with Squircle Sliding Indicator) */}
      <div className="mb-2 flex justify-center sm:justify-start">
        <div
          ref={tabPill.containerRef}
          className="bg-surface-dim p-1 rounded-xl border border-outline grid grid-cols-3 sm:inline-flex gap-1 relative w-full sm:w-auto shadow-inner overflow-hidden"
        >
          <div
            className="absolute top-1 bottom-1 kinetic-gradient-no-glow rounded-lg transition-all duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)] shadow-premium pointer-events-none"
            style={{ left: tabPill.style.left, width: tabPill.style.width, opacity: tabPill.style.opacity }}
          />
          {[
            { id: 'daily' as const, label: 'Daily Stock & Coverage', shortLabel: 'Daily Stock' },
            { id: 'shipment' as const, label: 'Shipment Forecast', shortLabel: 'Shipments' },
            { id: 'yoy' as const, label: 'Multi-Year Comparison', shortLabel: 'Multi-Year' },
          ].map((tab) => (
            <button
              key={tab.id}
              ref={tabPill.setItemRef(tab.id)}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`py-2.5 sm:py-3 px-2 sm:px-6 rounded-lg text-[10px] sm:text-xs font-black uppercase tracking-wider relative z-10 transition-colors duration-300 sm:whitespace-nowrap cursor-pointer ${
                activeTab === tab.id ? 'text-white' : 'text-on-surface-dim hover:text-on-surface opacity-75'
              }`}
            >
              <span className="sm:hidden">{tab.shortLabel}</span>
              <span className="hidden sm:inline">{tab.label}</span>
            </button>
          ))}
        </div>
      </div>

      {activeTab === 'daily' ? (
        <>
          {/* ── DAILY SUMMARY SECTION ── */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 lg:gap-7">
            
            {/* Widget 1: Stock Position */}
            <div className="card-premium p-6 lg:p-7 bg-gradient-to-br from-sky-500/[0.11] via-surface to-surface border border-sky-500/25 border-t-4 border-t-sky-500 flex flex-col justify-between space-y-6">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] lg:text-xs font-extrabold text-sky-400 uppercase tracking-[0.18em]">Stock Position</span>
                  <div className="p-2 rounded-xl bg-sky-500/15 text-sky-400 border border-sky-500/25">
                    <Database className="w-4 h-4" />
                  </div>
                </div>
                <h3 className="text-base lg:text-lg font-black uppercase text-on-surface mt-1.5 border-b border-sky-500/20 pb-3">
                  Inventory Sounding Dips
                </h3>
                
                <div className="space-y-4 mt-5">
                  <div className="flex justify-between items-center text-xs lg:text-sm font-semibold text-on-surface-dim border-b border-outline/30 pb-2.5">
                    <span>Opening Inventory Stock:</span>
                    <span className="font-mono font-bold text-on-surface text-sm lg:text-base">{snapshot.openingStock.toLocaleString()} L</span>
                  </div>
                  <div className="flex justify-between items-center text-xs lg:text-sm font-semibold text-on-surface-dim border-b border-outline/30 pb-2.5">
                    <span>Physical Sound Balance:</span>
                    <span className="font-mono font-bold text-on-surface text-sm lg:text-base">{snapshot.physicalBalance.toLocaleString()} L</span>
                  </div>
                  <div className="flex justify-between items-center text-xs lg:text-sm font-semibold text-on-surface-dim border-b border-outline/30 pb-2.5">
                    <span>Dead Stock Calibration:</span>
                    <span className="font-mono font-semibold text-on-surface-dim text-sm lg:text-base">{snapshot.deadStock.toLocaleString()} L</span>
                  </div>
                  <div className="flex justify-between items-baseline text-sm font-black text-sky-400 pt-2">
                    <span>Usable Fuel Available:</span>
                    <span className="font-mono text-2xl lg:text-3xl">{snapshot.usableFuel.toLocaleString()} L</span>
                  </div>
                </div>
              </div>
              
              {/* Visual Usable Progress Bar */}
              <div className="space-y-2 pt-3">
                <div className="flex justify-between text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase">
                  <span>Dead Stock ({snapshot.physicalBalance > 0 ? Math.round((snapshot.deadStock / snapshot.physicalBalance) * 100) : 0}%)</span>
                  <span className="text-sky-400">Usable ({snapshot.physicalBalance > 0 ? Math.round((snapshot.usableFuel / snapshot.physicalBalance) * 100) : 0}%)</span>
                </div>
                <div className="h-2.5 w-full bg-surface-dim rounded-full overflow-hidden flex border border-outline/20">
                  <div className="h-full bg-on-surface-dim opacity-30" style={{ width: `${snapshot.physicalBalance > 0 ? Math.min(100, (snapshot.deadStock / snapshot.physicalBalance) * 100) : 0}%` }}></div>
                  <div className="h-full kinetic-gradient shadow-glow" style={{ width: `${snapshot.physicalBalance > 0 ? Math.min(100, (snapshot.usableFuel / snapshot.physicalBalance) * 100) : 0}%` }}></div>
                </div>
              </div>
            </div>

            {/* Widget 2: Sales Analysis */}
            <div className="card-premium p-6 lg:p-7 bg-gradient-to-br from-amber-500/[0.11] via-surface to-surface border border-amber-500/25 border-t-4 border-t-amber-500 flex flex-col justify-between space-y-6">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] lg:text-xs font-extrabold text-amber-400 uppercase tracking-[0.18em]">Sales Analysis</span>
                  <div className="p-2 rounded-xl bg-amber-500/15 text-amber-400 border border-amber-500/25">
                    <TrendingUp className="w-4 h-4" />
                  </div>
                </div>
                <h3 className="text-base lg:text-lg font-black uppercase text-on-surface mt-1.5 border-b border-amber-500/20 pb-3">
                  Daily Burn Rates
                </h3>
                
                <div className="space-y-4 mt-5">
                  <div className="bg-sky-500/[0.08] border border-sky-500/25 p-4 rounded-xl flex justify-between items-center">
                    <div>
                      <span className="text-[11px] lg:text-xs font-bold text-sky-400 uppercase tracking-wider block">Previous Day Sales</span>
                      <span className="text-xl lg:text-2xl font-black text-on-surface font-mono block mt-0.5">{snapshot.prevDaySales.toLocaleString()} L</span>
                    </div>
                    <div className="px-3 py-1.5 bg-sky-500/15 border border-sky-500/25 rounded-lg text-sky-400 text-xs font-black font-mono">
                      Day Sale
                    </div>
                  </div>

                  <div className="bg-emerald-500/[0.08] border border-emerald-500/25 p-4 rounded-xl flex justify-between items-center">
                    <div>
                      <span className="text-[11px] lg:text-xs font-bold text-emerald-400 uppercase tracking-wider block">7-Day Moving Average</span>
                      <span className="text-xl lg:text-2xl font-black text-on-surface font-mono block mt-0.5">{snapshot.sevenDayAvgSales.toLocaleString()} L</span>
                    </div>
                    <div className="px-3 py-1.5 bg-emerald-500/15 border border-emerald-500/25 rounded-lg text-emerald-400 text-xs font-black font-mono">
                      7D Average
                    </div>
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-outline/30 flex justify-between items-center">
                <span className="text-xs font-bold text-on-surface-dim uppercase">Comparison Variance:</span>
                {snapshot.sevenDayAvgSales > 0 ? (
                <span className={`text-xs lg:text-sm font-black flex items-center gap-1 ${
                  snapshot.prevDaySales > snapshot.sevenDayAvgSales ? 'text-amber-400' : 'text-emerald-400'
                }`}>
                  {snapshot.prevDaySales > snapshot.sevenDayAvgSales ? (
                    <>
                      <ArrowUpRight className="w-4 h-4" /> +{Math.round(((snapshot.prevDaySales - snapshot.sevenDayAvgSales) / snapshot.sevenDayAvgSales) * 100)}% vs Average
                    </>
                  ) : (
                    <>
                      <ArrowUpRight className="w-4 h-4 rotate-90" /> -{Math.round(((snapshot.sevenDayAvgSales - snapshot.prevDaySales) / snapshot.sevenDayAvgSales) * 100)}% vs Average
                    </>
                  )}
                </span>
                ) : (
                  <span className="text-xs font-mono text-on-surface-dim">—</span>
                )}
              </div>
            </div>

            {/* Widget 3: Availability Projections */}
            <div className={`card-premium p-6 lg:p-7 bg-gradient-to-br via-surface to-surface border border-t-4 flex flex-col justify-between space-y-6 ${
              snapshot.coverageStatus === 'secure'
                ? 'from-emerald-500/[0.12] border-emerald-500/25 border-t-emerald-500'
                : snapshot.coverageStatus === 'warning'
                ? 'from-amber-500/[0.12] border-amber-500/25 border-t-amber-500'
                : 'from-rose-500/[0.12] border-rose-500/30 border-t-rose-500'
            }`}>
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className={`text-[11px] lg:text-xs font-extrabold uppercase tracking-[0.18em] ${
                    snapshot.coverageStatus === 'secure' ? 'text-emerald-400' : snapshot.coverageStatus === 'warning' ? 'text-amber-400' : 'text-rose-400'
                  }`}>Availability Projections</span>
                  <div className={`p-2 rounded-xl border ${
                    snapshot.coverageStatus === 'secure'
                      ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/25'
                      : snapshot.coverageStatus === 'warning'
                      ? 'bg-amber-500/15 text-amber-400 border-amber-500/25'
                      : 'bg-rose-500/15 text-rose-400 border-rose-500/25'
                  }`}>
                    <Compass className="w-4 h-4" />
                  </div>
                </div>
                <h3 className={`text-base lg:text-lg font-black uppercase text-on-surface mt-1.5 border-b pb-3 ${
                  snapshot.coverageStatus === 'secure' ? 'border-emerald-500/20' : snapshot.coverageStatus === 'warning' ? 'border-amber-500/20' : 'border-rose-500/20'
                }`}>
                  Endurance Forecasting
                </h3>

                <div className="grid grid-cols-2 gap-4 mt-5">
                  <div className={`border p-4 rounded-xl ${
                    snapshot.coverageStatus === 'secure'
                      ? 'bg-emerald-500/[0.08] border-emerald-500/25'
                      : snapshot.coverageStatus === 'warning'
                      ? 'bg-amber-500/[0.08] border-amber-500/25'
                      : 'bg-rose-500/[0.08] border-rose-500/25'
                  }`}>
                    <span className="text-[11px] lg:text-xs font-bold text-on-surface-dim uppercase tracking-wider block">Stock Duration</span>
                    <span className={`text-3xl lg:text-4xl font-black font-mono tracking-tight block mt-1 ${
                      snapshot.coverageStatus === 'secure' ? 'text-emerald-400' : snapshot.coverageStatus === 'warning' ? 'text-amber-400' : 'text-rose-400'
                    }`}>{snapshot.daysRemaining} <span className="text-xs font-bold uppercase opacity-75">Days</span></span>
                  </div>
                  <div className="bg-violet-500/[0.08] border border-violet-500/25 p-4 rounded-xl">
                    <span className="text-[11px] lg:text-xs font-bold text-violet-400 uppercase tracking-wider block">Depletion Date</span>
                    <span className="text-base lg:text-lg font-black text-on-surface font-mono block mt-2 whitespace-nowrap">{snapshot.estimatedLastTill}</span>
                  </div>
                </div>
              </div>

              <div className="p-4 bg-primary/5 border border-primary/20 rounded-xl flex gap-3 items-start">
                <Info className="w-5 h-5 text-primary shrink-0 opacity-80 mt-0.5" />
                <p className="text-xs font-semibold text-on-surface-dim leading-relaxed">
                  Depletion date reflects usable stocks only, based on current moving sales averages. Reorder point is 22 days.
                </p>
              </div>
            </div>

          </div>

          {/* ── SHIPMENT WINDOW ANALYSIS & MONTHLY PERFORMANCE OVERVIEW ── */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-5 lg:gap-7">
            
            {/* Shipment Window Analysis Widget */}
            <div className="xl:col-span-2 card-premium p-6 lg:p-7 bg-gradient-to-br from-cyan-500/[0.09] via-surface to-surface border border-cyan-500/25 border-t-4 border-t-cyan-500 flex flex-col justify-between space-y-6">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] lg:text-xs font-extrabold text-cyan-400 uppercase tracking-[0.18em]">Shipment Window Analysis</span>
                  <div className="p-2 rounded-xl bg-cyan-500/15 text-cyan-400 border border-cyan-500/25">
                    <Ship className="w-4 h-4" />
                  </div>
                </div>
                <h3 className="text-base lg:text-lg font-black uppercase text-on-surface mt-1.5 border-b border-cyan-500/20 pb-3">
                  Tanker Discharge Interface Window
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-5">
                  {/* Next Arrival */}
                  <div className="bg-sky-500/[0.08] border border-sky-500/25 rounded-xl overflow-hidden">
                    <div className="px-4 py-4">
                      <span className="text-[11px] lg:text-xs font-bold text-sky-400 uppercase tracking-wider block mb-1.5">Next Arrival Date</span>
                      <span className="text-lg lg:text-xl font-black text-on-surface font-mono block leading-tight">{snapshot.nextShipmentArrival}</span>
                      <span className="text-xs font-bold text-sky-400 block mt-1.5 uppercase tracking-wide truncate">{snapshot.nextShipmentVessel}</span>
                    </div>
                  </div>
                  {/* Order Quantity */}
                  <div className="bg-emerald-500/[0.08] border border-emerald-500/25 rounded-xl overflow-hidden">
                    <div className="px-4 py-4">
                      <span className="text-[11px] lg:text-xs font-bold text-emerald-400 uppercase tracking-wider block mb-1.5">Order Quantity</span>
                      <span className="text-lg lg:text-xl font-black text-on-surface font-mono block leading-tight">{snapshot.orderQtyMt > 0 ? `${snapshot.orderQtyMt.toLocaleString()} MT` : '—'}</span>
                      <span className="text-xs font-semibold text-on-surface-dim block mt-1.5 font-mono">{snapshot.orderQtyLiters > 0 ? `${snapshot.orderQtyLiters.toLocaleString()} L` : 'No order scheduled'}</span>
                    </div>
                  </div>
                  {/* Arrival Window */}
                  <div className="bg-violet-500/[0.08] border border-violet-500/25 rounded-xl overflow-hidden">
                    <div className="px-4 py-4">
                      <span className="text-[11px] lg:text-xs font-bold text-violet-400 uppercase tracking-wider block mb-1.5">Arrival Window</span>
                      <span className="text-lg lg:text-xl font-black text-violet-400 font-mono block leading-tight">{snapshot.daysToShipment !== null ? `${snapshot.daysToShipment} Days` : '—'}</span>
                      <span className="text-xs font-semibold text-on-surface-dim block mt-1.5">{snapshot.daysToShipment !== null ? 'From selected date' : 'Add delivery in Shipment Forecast'}</span>
                    </div>
                  </div>
                </div>
              </div>

              {safetyWindow !== null && (
              <div className={`p-4 border rounded-xl flex items-center justify-between gap-4 text-xs lg:text-sm font-bold
                ${safetyWindow >= 0 ? 'bg-success/10 border-success/30 text-success' : 'bg-error/10 border-error/30 text-error'}
              `}>
                <div className="flex items-center gap-3">
                  <ShieldCheck className="w-5 h-5 shrink-0" />
                  <span className="text-xs lg:text-sm font-bold">
                    {safetyWindow >= 0 
                      ? `Safety Window Secure: Next tanker arrives ${safetyWindow} days before stock depletion.`
                      : `Safety Window Critical Alert: Depletion projected ${Math.abs(safetyWindow)} days before shipment arrival!`
                    }
                  </span>
                </div>
                <span className="font-mono text-sm lg:text-base font-black whitespace-nowrap">
                  {safetyWindow >= 0 ? `+${safetyWindow} Days` : `${safetyWindow} Days`}
                </span>
              </div>
              )}
            </div>

            {/* Monthly Performance Overview (MTD) */}
            <div className="card-premium p-6 lg:p-7 bg-gradient-to-br from-indigo-500/[0.11] via-surface to-surface border border-indigo-500/25 border-t-4 border-t-indigo-500 flex flex-col justify-between space-y-6">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] lg:text-xs font-extrabold text-indigo-400 uppercase tracking-[0.18em]">Monthly Performance</span>
                  <div className="p-2 rounded-xl bg-indigo-500/15 text-indigo-400 border border-indigo-500/25">
                    <Layers className="w-4 h-4" />
                  </div>
                </div>
                <h3 className="text-base lg:text-lg font-black uppercase text-on-surface mt-1.5 border-b border-indigo-500/20 pb-3">
                  Month-to-Date (MTD) Summary
                </h3>

                <div className="space-y-4 mt-5">
                  <div className="flex justify-between items-center text-xs lg:text-sm font-semibold text-on-surface-dim border-b border-outline/30 pb-2.5">
                    <span>Total Uplift Volume (L):</span>
                    <span className="font-mono text-indigo-400 font-black text-base lg:text-lg">{mtdDetails.volume.toLocaleString()} L</span>
                  </div>
                  <div className="flex justify-between items-center text-xs lg:text-sm font-semibold text-on-surface-dim border-b border-outline/30 pb-2.5">
                    <span>Total Flights Served:</span>
                    <span className="font-mono text-on-surface font-black text-base lg:text-lg">{mtdDetails.flights.toLocaleString()} Flights</span>
                  </div>
                  <div className="flex justify-between items-center text-xs lg:text-sm font-black pt-1">
                    <span className="text-on-surface-dim">YoY Variance (vs. Last Year):</span>
                    {mtdDetails.variance !== null ? (
                      <span className={`flex items-center font-mono gap-1 text-base lg:text-lg font-black ${mtdDetails.variance >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        <ArrowUpRight className={`w-4 h-4 ${mtdDetails.variance < 0 ? 'rotate-90' : ''}`} /> {mtdDetails.variance >= 0 ? '+' : ''}{mtdDetails.variance}%
                      </span>
                    ) : (
                      <span className="font-mono text-sm text-on-surface-dim">No prior-year logs</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-outline/30 flex justify-between items-center text-xs font-bold uppercase text-indigo-400/80 tracking-wider">
                <span>Billing Period: MTD Real-Time</span>
                <span>Aviation Sector</span>
              </div>
            </div>

          </div>

          {/* ── STOCK DAYS COVERAGE TREND GRAPH (30 DAYS) ── */}
          <div className="grid grid-cols-1 gap-6 lg:gap-8">
            <div className="card-premium p-6 lg:p-7">
              <h3 className="text-sm lg:text-base font-black text-on-surface uppercase tracking-[0.15em] mb-6 flex items-center">
                <Activity className="w-4 h-4 mr-3 text-primary opacity-75 animate-pulse" />
                Stock Coverage Days Remaining Trend Curve [Last 30-Day Snapshot Archive]
              </h3>
              <div className="h-[290px]">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={trendData} margin={{ top: 10, right: 30, left: 10, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline-dim)" />
                    <XAxis dataKey="date" tick={{fontSize: 11, fill: 'var(--color-on-surface-dim)', fontWeight: 700}} axisLine={false} tickLine={false} />
                    <YAxis label={{ value: 'Days Remaining', angle: -90, position: 'insideLeft', style: {fontSize: '11px', fill: 'var(--color-on-surface-dim)', fontWeight: 700} }} tick={{fontSize: 11, fill: 'var(--color-on-surface-dim)'}} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={{ backgroundColor: 'var(--color-surface-dim)', border: '1px solid var(--color-outline)', borderRadius: '12px', fontSize: '13px' }} />
                    <Legend wrapperStyle={{ fontSize: '12px', fontWeight: 700 }} iconType="circle" />
                    <Line type="monotone" dataKey="daysRemaining" name="Stock Days Remaining" stroke="var(--color-primary)" strokeWidth={3.5} dot={false} activeDot={{ r: 6 }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </>
      ) : activeTab === 'yoy' ? (
        <ExecutiveMultiYearComparison
          flightLogs={flightLogs}
          shipments={shipments}
          getPredictiveUpliftForecast={getPredictiveUpliftForecast}
        />
      ) : (
        <div className="space-y-6 lg:space-y-8 animate-in fade-in duration-300">
          {/* ── EXECUTIVE SHIPMENT STRATEGY KPI STRIP ── */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 lg:gap-5">
            <div className="card-premium p-5 bg-gradient-to-br from-sky-500/[0.11] via-surface to-surface border border-sky-500/25 border-t-4 border-t-sky-500 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-sky-400">NFF Starting Stock</span>
                <Database className="w-4 h-4 text-sky-400 opacity-80" />
              </div>
              <div className="text-2xl lg:text-3xl font-black font-mono text-on-surface tracking-tight">
                {(activeInitialStock / 1_000_000).toFixed(2)}M <span className="text-sm font-bold text-on-surface-dim">L</span>
              </div>
              <div className="flex items-center justify-between text-xs font-mono text-on-surface-dim">
                <span>{Math.round(activeInitialStock / 1270).toLocaleString()} MT</span>
                <span className="text-sky-400 font-bold">{shipmentStrategySummary.nffFillPct}% of {(maxCapacity / 1_000_000).toFixed(1)}M L</span>
              </div>
            </div>

            <div className="card-premium p-5 bg-gradient-to-br from-cyan-500/[0.11] via-surface to-surface border border-cyan-500/25 border-t-4 border-t-cyan-500 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-cyan-400">NFF Available Ullage</span>
                <Droplets className="w-4 h-4 text-cyan-400 opacity-80" />
              </div>
              <div className="text-2xl lg:text-3xl font-black font-mono text-cyan-400 tracking-tight">
                {(shipmentStrategySummary.nffUllage / 1_000_000).toFixed(2)}M <span className="text-sm font-bold text-on-surface-dim">L</span>
              </div>
              <div className="flex items-center justify-between text-xs font-mono text-on-surface-dim">
                <span>{Math.round(shipmentStrategySummary.nffUllage / 1270).toLocaleString()} MT free</span>
                <span className="text-cyan-400 font-bold">{100 - shipmentStrategySummary.nffFillPct}% open</span>
              </div>
            </div>

            <div className="card-premium p-5 bg-gradient-to-br from-violet-500/[0.11] via-surface to-surface border border-violet-500/25 border-t-4 border-t-violet-500 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-violet-400">Live Forecast Daily Burn</span>
                <TrendingUp className="w-4 h-4 text-violet-400 opacity-80" />
              </div>
              <div className="text-2xl lg:text-3xl font-black font-mono text-on-surface tracking-tight">
                {(liveForecastDailySales / 1_000_000).toFixed(2)}M <span className="text-sm font-bold text-on-surface-dim">L/d</span>
              </div>
              <div className="flex items-center justify-between text-xs font-mono text-on-surface-dim">
                <span>~{Math.round(liveForecastDailySales / 1270).toLocaleString()} MT/d</span>
                <span className="text-violet-400 font-bold">Schedule + Live Ops</span>
              </div>
            </div>

            <div className={`card-premium p-5 bg-gradient-to-br via-surface to-surface border border-t-4 flex flex-col justify-between gap-2 ${
              shipmentStrategySummary.minCoverDays !== null && shipmentStrategySummary.minCoverDays < 14
                ? 'from-rose-500/[0.13] border-rose-500/35 border-t-rose-500'
                : shipmentStrategySummary.minCoverDays !== null && shipmentStrategySummary.minCoverDays < 22
                ? 'from-amber-500/[0.13] border-amber-500/30 border-t-amber-500'
                : 'from-emerald-500/[0.12] border-emerald-500/30 border-t-emerald-500'
            }`}>
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-on-surface-dim">Upcoming Pipeline</span>
                <Ship className="w-4 h-4 text-primary opacity-80" />
              </div>
              <div className="text-2xl lg:text-3xl font-black font-mono text-on-surface tracking-tight">
                {shipmentStrategySummary.nextVessel ? `ETA ${shipmentStrategySummary.nextVessel.daysBetween}d` : 'None'}
              </div>
              <div className="flex items-center justify-between text-xs font-mono text-on-surface-dim">
                <span className="truncate">
                  {shipmentStrategySummary.nextVessel
                    ? `${shipmentStrategySummary.nextVessel.vessel} (${shipmentStrategySummary.nextVessel.orderQtyMt.toLocaleString()} MT)`
                    : 'Add upcoming vessel'}
                </span>
                {shipmentStrategySummary.minCoverDays !== null && (
                  <span className={`font-black shrink-0 ml-1 ${
                    shipmentStrategySummary.minCoverDays < 14 ? 'text-rose-400' : shipmentStrategySummary.minCoverDays < 22 ? 'text-amber-400' : 'text-emerald-400'
                  }`}>
                    Min {Math.round(shipmentStrategySummary.minCoverDays)}d
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* ── SHIPMENT FORECAST STRATEGY BOARD ── */}
          <div className="card-premium p-3 sm:p-6 lg:p-8 overflow-hidden">
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-5 mb-6 border-b border-outline/30 pb-5 px-1 sm:px-0">
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <h3 className="text-base lg:text-xl font-black uppercase text-on-surface flex items-center">
                    <Ship className="w-5 h-5 mr-2.5 text-primary" /> Shipment Forecast Strategy Board
                  </h3>
                  {pastDeliveriesCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowPastDeliveries(v => !v)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[11px] font-bold transition-colors cursor-pointer ${
                        showPastDeliveries
                          ? 'bg-primary/15 text-primary border-primary/35'
                          : 'bg-surface-dim text-on-surface-dim border-outline hover:text-on-surface'
                      }`}
                    >
                      {showPastDeliveries ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      {showPastDeliveries ? `Hide Completed (${pastDeliveriesCount})` : `Show Completed (${pastDeliveriesCount})`}
                    </button>
                  )}
                </div>
                <p className="text-xs font-semibold text-on-surface-dim opacity-80 mt-1.5 uppercase tracking-wider">
                  NFF Max Capacity: {maxCapacity.toLocaleString()} L ({nffTanks.length || 3} Main Tanks) · ASTM 1,270 L/MT · Target Cover ≥ 22 Days
                </p>
              </div>
              
              {/* Controls */}
              <div className="flex flex-wrap items-end gap-3 bg-surface-dim/40 border border-outline/50 p-3.5 rounded-2xl w-full xl:w-auto">
                {/* Current Date Control */}
                <div className="flex flex-col space-y-1 flex-1 sm:flex-initial">
                  <label className="text-[10px] font-bold text-on-surface-dim uppercase tracking-wider opacity-75">Forecast Base Date</label>
                  <div className="relative flex items-center bg-surface-lowest border border-outline rounded-xl focus-within:ring-1 focus-within:ring-primary transition-all min-w-[155px]">
                    <input 
                      type="date" 
                      value={currentDate}
                      onChange={(e) => setCurrentDate(e.target.value)}
                      onClick={(e) => { try { if ('showPicker' in HTMLInputElement.prototype) (e.target as HTMLInputElement).showPicker(); } catch {} }}
                      className="bg-transparent text-xs lg:text-sm font-black uppercase text-on-surface outline-none cursor-pointer w-full pl-9 pr-3 py-2 text-center"
                    />
                    <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-primary opacity-65 pointer-events-none" />
                  </div>
                </div>
                
                {/* Initial Stock Control */}
                <div className="flex flex-col space-y-1 flex-1 sm:flex-initial">
                  <label className="text-[10px] font-bold text-on-surface-dim uppercase tracking-wider opacity-75">Starting NFF Stock [L]</label>
                  <input 
                    type="text" 
                    inputMode="numeric"
                    value={activeInitialStock.toLocaleString()}
                    onChange={(e) => {
                      const clean = e.target.value.replace(/,/g, '').replace(/\D/g, '');
                      const num = clean === '' ? 0 : parseInt(clean, 10);
                      setInitialStock(num);
                    }}
                    className="bg-surface-lowest border border-outline px-3 py-2 rounded-xl text-xs lg:text-sm font-mono text-on-surface font-black focus:ring-1 focus:ring-primary outline-none min-w-[145px] text-center"
                  />
                </div>

                {/* Sync Forecast Burn + Add/Remove Delivery Controls */}
                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={handleSyncForecastBurnToShipments}
                    className="px-3.5 py-2 rounded-xl bg-violet-500/15 text-violet-400 border border-violet-500/30 hover:bg-violet-500/25 text-xs font-black uppercase tracking-wider transition-all flex items-center gap-1.5 h-[38px] cursor-pointer"
                    title={`Apply live Fuel Forecast daily sales rate (${liveForecastDailySales.toLocaleString()} L/d) to upcoming deliveries`}
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Sync Live Burn
                  </button>
                  <button 
                    onClick={handleAddShipment}
                    className="btn-add-delivery px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider transition-all flex items-center gap-1.5 h-[38px] shadow-premium border-none"
                  >
                    <Plus className="w-4 h-4" /> Add Delivery
                  </button>
                  {shipments.length > 5 && (
                    <button 
                      onClick={handleRemoveShipment}
                      className="bg-error/15 text-error border border-error/25 hover:bg-red-600 hover:text-white hover:border-transparent px-3.5 py-2 rounded-xl text-xs font-black uppercase tracking-wider transition-all flex items-center gap-1.5 h-[38px]"
                    >
                      <Trash2 className="w-4 h-4" /> Remove Last
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Horizontal Scroll Table wrapper (fits exactly 2 deliveries side-by-side on mobile) */}
            <div className="mobile-table-cqi-host">
            <div className="table-responsive-container shipment-forecast-scroll custom-scrollbar border border-outline rounded-2xl bg-surface-dim/20 shadow-inner">
              <table
                className="w-full border-collapse text-left text-xs table-fixed shipment-forecast-table sm:min-w-[1000px]"
                style={{ '--delivery-count': visibleShipments.length } as React.CSSProperties}
              >
                <colgroup>
                  <col className="shipment-forecast-col-param w-12 sm:w-64" />
                  {visibleShipments.map((s) => (
                    <col key={s.id} className="shipment-forecast-col-delivery sm:w-48" />
                  ))}
                </colgroup>
                <thead>
                  <tr>
                    <th className="sticky left-0 bg-surface border-r border-b border-outline px-2 sm:px-5 py-3.5 sm:py-4 font-black uppercase text-on-surface text-xs lg:text-sm tracking-wider w-12 sm:w-64 z-20 text-center sm:text-left group cursor-pointer focus:outline-none" tabIndex={0}>
                      <div className="flex items-center justify-center sm:justify-start relative">
                        <Sliders className="w-4 h-4 text-primary opacity-75 sm:hidden" />
                        <span className="hidden sm:inline">Parameter</span>
                        <div className="absolute left-full top-1/2 -translate-y-1/2 ml-2.5 px-2.5 py-1.5 bg-surface-container text-[9px] font-black text-on-surface uppercase tracking-wider rounded-xl border border-outline shadow-premium opacity-0 pointer-events-none group-hover:opacity-100 group-focus:opacity-100 transition-opacity duration-200 whitespace-nowrap z-50 sm:hidden font-sans">
                          <span className="absolute right-full top-1/2 -translate-y-1/2 w-0 h-0 border-y-4 border-y-transparent border-r-4 border-r-outline" />
                          Parameter
                        </div>
                      </div>
                    </th>
                    {visibleShipments.map((s) => {
                      const originalIdx = shipments.findIndex(item => item.id === s.id);
                      return (
                        <th 
                          key={s.id} 
                          className={`shipment-forecast-snap px-1.5 sm:px-4 py-3 sm:py-4 text-center font-bold border-b border-r border-outline/30 last:border-r-0 sm:w-48 transition-colors duration-300 z-10 ${
                            s.isCancelled
                              ? 'bg-error/5 text-on-surface-dim opacity-70'
                              : s.isConfirmed ? 'bg-primary/10 text-primary' : 'bg-surface-lowest'
                          }`}
                        >
                          <div className="flex flex-col items-center space-y-1.5">
                            <span className="text-[9px] sm:text-xs lg:text-sm font-black uppercase tracking-wider truncate max-w-full">{s.shipmentNumber}</span>
                            <button
                              onClick={() => {
                                if (s.isCancelled) {
                                  handleUpdateShipment(originalIdx, { isConfirmed: false, isCancelled: false });
                                } else if (s.isConfirmed) {
                                  handleUpdateShipment(originalIdx, { isConfirmed: false, isCancelled: true });
                                } else {
                                  handleUpdateShipment(originalIdx, { isConfirmed: true, isCancelled: false });
                                }
                              }}
                              className={`px-2 sm:px-3 py-1 rounded-full text-[8px] sm:text-[10px] font-black uppercase tracking-wider transition-all whitespace-nowrap ${
                                s.isCancelled
                                  ? 'bg-error/20 text-error border border-error/30 hover:bg-error hover:text-white'
                                  : s.isConfirmed 
                                    ? 'bg-success/20 text-success border border-success/30 hover:bg-success hover:text-white' 
                                    : 'bg-warning/20 text-warning border border-warning/30 hover:bg-warning hover:text-white'
                              }`}
                            >
                              {s.isCancelled ? '✗ Cancelled' : s.isConfirmed ? '✓ Confirmed' : '⚡ Forecast'}
                            </button>
                          </div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {/* Vessel Name */}
                  <tr className="hover:bg-surface-dim/20 transition-colors border-b border-outline/30">
                    <td className="sticky left-0 bg-surface border-r border-outline px-2 sm:px-5 py-1 font-bold text-on-surface-dim z-10 w-12 sm:w-64 group cursor-pointer focus:outline-none" tabIndex={0}>
                      <div className="flex items-center justify-center sm:justify-start h-12 relative">
                        <Ship className="w-4 h-4 sm:w-3.5 sm:h-3.5 sm:mr-2.5 text-primary opacity-75 sm:opacity-55 shrink-0" />
                        <span className="hidden sm:inline text-xs lg:text-sm leading-tight">Vessel Name</span>
                        <div className="absolute left-full top-1/2 -translate-y-1/2 ml-2.5 px-2.5 py-1.5 bg-surface-container text-[9px] font-black text-on-surface uppercase tracking-wider rounded-xl border border-outline shadow-premium opacity-0 pointer-events-none group-hover:opacity-100 group-focus:opacity-100 transition-opacity duration-200 whitespace-nowrap z-50 sm:hidden font-sans">
                          <span className="absolute right-full top-1/2 -translate-y-1/2 w-0 h-0 border-y-4 border-y-transparent border-r-4 border-r-outline" />
                          Vessel Name
                        </div>
                      </div>
                    </td>
                    {visibleShipments.map((s) => {
                      const originalIdx = shipments.findIndex(item => item.id === s.id);
                      return (
                        <td key={s.id} className={`px-1 sm:px-3 py-1 text-center border-r border-outline/20 last:border-r-0 ${
                          s.isCancelled ? 'bg-error/5 opacity-70' : s.isConfirmed ? 'bg-primary/5' : ''
                        }`}>
                          <input 
                            type="text" 
                            value={s.vessel}
                            onChange={(e) => handleUpdateShipment(originalIdx, { vessel: e.target.value })}
                            className={`bg-transparent border border-transparent hover:border-outline/50 focus:border-primary focus:bg-surface-lowest outline-none rounded-lg px-1 sm:px-2.5 py-1.5 text-xs sm:text-sm lg:text-base font-black text-center w-full transition-all ${
                              s.isCancelled ? 'text-on-surface-dim/40 line-through' : 'text-on-surface'
                            }`}
                          />
                        </td>
                      );
                    })}
                  </tr>

                  {/* Date of Arrival */}
                  <tr className="hover:bg-surface-dim/20 transition-colors border-b border-outline/30">
                    <td className="sticky left-0 bg-surface border-r border-outline px-2 sm:px-5 py-1 font-bold text-on-surface-dim z-10 w-12 sm:w-64 group cursor-pointer focus:outline-none" tabIndex={0}>
                      <div className="flex items-center justify-center sm:justify-start h-12 relative">
                        <Calendar className="w-4 h-4 sm:w-3.5 sm:h-3.5 sm:mr-2.5 text-primary opacity-75 sm:opacity-55 shrink-0" />
                        <span className="hidden sm:inline text-xs lg:text-sm leading-tight">Date of Arrival</span>
                        <div className="absolute left-full top-1/2 -translate-y-1/2 ml-2.5 px-2.5 py-1.5 bg-surface-container text-[9px] font-black text-on-surface uppercase tracking-wider rounded-xl border border-outline shadow-premium opacity-0 pointer-events-none group-hover:opacity-100 group-focus:opacity-100 transition-opacity duration-200 whitespace-nowrap z-50 sm:hidden font-sans">
                          <span className="absolute right-full top-1/2 -translate-y-1/2 w-0 h-0 border-y-4 border-y-transparent border-r-4 border-r-outline" />
                          Date of Arrival
                        </div>
                      </div>
                    </td>
                    {visibleShipments.map((s) => {
                      const originalIdx = shipments.findIndex(item => item.id === s.id);
                      return (
                        <td key={s.id} className={`px-1 sm:px-3 py-1 text-center border-r border-outline/20 last:border-r-0 ${
                          s.isCancelled ? 'bg-error/5 opacity-70' : s.isConfirmed ? 'bg-primary/5' : ''
                        }`}>
                          <input 
                            type="date" 
                            value={s.arrivalDate}
                            onChange={(e) => handleUpdateShipment(originalIdx, { arrivalDate: e.target.value })}
                            onClick={(e) => {
                              e.stopPropagation();
                              try { if ('showPicker' in HTMLInputElement.prototype) (e.target as HTMLInputElement).showPicker(); } catch {}
                            }}
                            className={`bg-transparent border border-transparent hover:border-outline/50 focus:border-primary focus:bg-surface-lowest outline-none rounded-lg px-0.5 sm:px-2.5 py-1.5 text-[10px] sm:text-xs lg:text-sm font-mono text-center w-full transition-all cursor-pointer font-black ${
                              s.isCancelled ? 'text-on-surface-dim/40' : 'text-on-surface'
                            }`}
                          />
                        </td>
                      );
                    })}
                  </tr>

                  {/* Days Until/Between Arrival */}
                  <tr className="hover:bg-surface-dim/20 transition-colors border-b border-outline/30">
                    <td className="sticky left-0 bg-surface border-r border-outline px-2 sm:px-5 py-1 font-bold text-on-surface-dim z-10 w-12 sm:w-64 group cursor-pointer focus:outline-none" tabIndex={0}>
                      <div className="flex items-center justify-center sm:justify-start h-12 relative">
                        <Clock className="w-4 h-4 sm:w-3.5 sm:h-3.5 sm:mr-2.5 text-primary opacity-75 sm:opacity-55 shrink-0" />
                        <span className="hidden sm:inline text-xs lg:text-sm leading-tight">Days until / between arrival</span>
                        <div className="absolute left-full top-1/2 -translate-y-1/2 ml-2.5 px-2.5 py-1.5 bg-surface-container text-[9px] font-black text-on-surface uppercase tracking-wider rounded-xl border border-outline shadow-premium opacity-0 pointer-events-none group-hover:opacity-100 group-focus:opacity-100 transition-opacity duration-200 whitespace-nowrap z-50 sm:hidden font-sans">
                          <span className="absolute right-full top-1/2 -translate-y-1/2 w-0 h-0 border-y-4 border-y-transparent border-r-4 border-r-outline" />
                          Days until / between arrival
                        </div>
                      </div>
                    </td>
                    {visibleShipments.map((s) => (
                      <td key={s.id} className={`px-1.5 sm:px-4 py-3 text-center text-[11px] sm:text-xs lg:text-sm font-mono font-black border-r border-outline/20 last:border-r-0 ${
                        s.isCancelled ? 'bg-error/5 text-on-surface-dim/40 opacity-70' : 'text-on-surface'
                      } ${s.isConfirmed && !s.isCancelled ? 'bg-primary/5' : ''}`}>
                        {s.daysBetween} Days
                      </td>
                    ))}
                  </tr>

                  {/* Opening Stock */}
                  <tr className="hover:bg-surface-dim/20 transition-colors border-b border-outline/30">
                    <td className="sticky left-0 bg-surface border-r border-outline px-2 sm:px-5 py-1 font-bold text-on-surface-dim z-10 w-12 sm:w-64 group cursor-pointer focus:outline-none" tabIndex={0}>
                      <div className="flex items-center justify-center sm:justify-start h-12 relative">
                        <Database className="w-4 h-4 sm:w-3.5 sm:h-3.5 sm:mr-2.5 text-primary opacity-75 sm:opacity-55 shrink-0" />
                        <span className="hidden sm:inline text-xs lg:text-sm leading-tight">Opening Stock [L]</span>
                        <div className="absolute left-full top-1/2 -translate-y-1/2 ml-2.5 px-2.5 py-1.5 bg-surface-container text-[9px] font-black text-on-surface uppercase tracking-wider rounded-xl border border-outline shadow-premium opacity-0 pointer-events-none group-hover:opacity-100 group-focus:opacity-100 transition-opacity duration-200 whitespace-nowrap z-50 sm:hidden font-sans">
                          <span className="absolute right-full top-1/2 -translate-y-1/2 w-0 h-0 border-y-4 border-y-transparent border-r-4 border-r-outline" />
                          Opening Stock [L]
                        </div>
                      </div>
                    </td>
                    {visibleShipments.map((s) => (
                      <td key={s.id} className={`px-1.5 sm:px-4 py-3 text-center text-[11px] sm:text-xs lg:text-sm font-mono font-bold border-r border-outline/20 last:border-r-0 ${
                        s.isCancelled ? 'bg-error/5 text-on-surface-dim/40 opacity-70' : 'text-on-surface-dim'
                      } ${s.isConfirmed && !s.isCancelled ? 'bg-primary/5' : ''}`}>
                        {s.openingStock.toLocaleString()}
                      </td>
                    ))}
                  </tr>

                  {/* Order Quantity [MT] */}
                  <tr className="hover:bg-surface-dim/20 transition-colors border-b border-outline/30">
                    <td className="sticky left-0 bg-surface border-r border-outline px-2 sm:px-5 py-1 font-bold text-on-surface-dim z-10 w-12 sm:w-64 group cursor-pointer focus:outline-none" tabIndex={0}>
                      <div className="flex items-center justify-center sm:justify-start h-12 relative">
                        <Layers className="w-4 h-4 sm:w-3.5 sm:h-3.5 sm:mr-2.5 text-primary opacity-75 sm:opacity-55 shrink-0" />
                        <span className="hidden sm:inline text-xs lg:text-sm leading-tight">Order Quantity [MT]</span>
                        <div className="absolute left-full top-1/2 -translate-y-1/2 ml-2.5 px-2.5 py-1.5 bg-surface-container text-[9px] font-black text-on-surface uppercase tracking-wider rounded-xl border border-outline shadow-premium opacity-0 pointer-events-none group-hover:opacity-100 group-focus:opacity-100 transition-opacity duration-200 whitespace-nowrap z-50 sm:hidden font-sans">
                          <span className="absolute right-full top-1/2 -translate-y-1/2 w-0 h-0 border-y-4 border-y-transparent border-r-4 border-r-outline" />
                          Order Quantity [MT]
                        </div>
                      </div>
                    </td>
                    {visibleShipments.map((s) => {
                      const originalIdx = shipments.findIndex(item => item.id === s.id);
                      return (
                        <td key={s.id} className={`px-1 sm:px-3 py-1 text-center border-r border-outline/20 last:border-r-0 ${
                          s.isCancelled ? 'bg-error/5 opacity-70' : s.isConfirmed ? 'bg-primary/5' : ''
                        }`}>
                          <input 
                            type="text" 
                            inputMode="numeric"
                            value={s.orderQtyMt.toLocaleString()}
                            onChange={(e) => {
                              const clean = e.target.value.replace(/,/g, '').replace(/\D/g, '');
                              const num = clean === '' ? 0 : parseInt(clean, 10);
                              handleUpdateShipment(originalIdx, { orderQtyMt: num });
                            }}
                            className={`bg-transparent border border-transparent hover:border-outline/50 focus:border-primary focus:bg-surface-lowest outline-none rounded-lg px-1 sm:px-2.5 py-1.5 text-sm sm:text-base lg:text-lg font-mono text-center w-full transition-all font-black ${
                              s.isCancelled ? 'text-on-surface-dim/40 line-through' : s.isConfirmed ? 'text-emerald-400' : 'text-amber-400'
                            }`}
                          />
                        </td>
                      );
                    })}
                  </tr>

                  {/* Order Quantity [L] */}
                  <tr className="hover:bg-surface-dim/20 transition-colors border-b border-outline/30">
                    <td className="sticky left-0 bg-surface border-r border-outline px-2 sm:px-5 py-1 font-bold text-on-surface-dim z-10 w-12 sm:w-64 group cursor-pointer focus:outline-none" tabIndex={0}>
                      <div className="flex items-center justify-center sm:justify-start h-12 relative">
                        <Layers className="w-4 h-4 sm:w-3.5 sm:h-3.5 sm:mr-2.5 text-primary opacity-75 sm:opacity-55 shrink-0" />
                        <span className="hidden sm:inline text-xs lg:text-sm leading-tight">Order Quantity [L]</span>
                        <div className="absolute left-full top-1/2 -translate-y-1/2 ml-2.5 px-2.5 py-1.5 bg-surface-container text-[9px] font-black text-on-surface uppercase tracking-wider rounded-xl border border-outline shadow-premium opacity-0 pointer-events-none group-hover:opacity-100 group-focus:opacity-100 transition-opacity duration-200 whitespace-nowrap z-50 sm:hidden font-sans">
                          <span className="absolute right-full top-1/2 -translate-y-1/2 w-0 h-0 border-y-4 border-y-transparent border-r-4 border-r-outline" />
                          Order Quantity [L]
                        </div>
                      </div>
                    </td>
                    {visibleShipments.map((s) => (
                      <td key={s.id} className={`px-1.5 sm:px-4 py-3.5 text-center text-sm sm:text-base lg:text-lg font-mono font-black border-r border-outline/20 last:border-r-0 ${
                        s.isCancelled 
                          ? 'text-on-surface-dim/40 line-through bg-error/5 opacity-70' 
                          : s.isConfirmed 
                            ? 'text-emerald-400 bg-primary/5' 
                            : 'text-amber-400'
                      }`}>
                        {s.orderQtyLiters.toLocaleString()}
                      </td>
                    ))}
                  </tr>

                  {/* 5-Yr Trend Recommended Qty [L] */}
                  <tr className="hover:bg-surface-dim/20 transition-colors border-b border-outline/30">
                    <td className="sticky left-0 bg-surface border-r border-outline px-2 sm:px-5 py-1 font-bold text-on-surface-dim z-10 w-12 sm:w-64 group cursor-pointer focus:outline-none" tabIndex={0}>
                      <div className="flex items-center justify-center sm:justify-start h-12 relative">
                        <TrendingUp className="w-4 h-4 sm:w-3.5 sm:h-3.5 sm:mr-2.5 text-primary opacity-75 sm:opacity-55 shrink-0" />
                        <span className="hidden sm:inline text-xs lg:text-sm leading-tight">5-Yr Recommended Qty [L]</span>
                        <div className="absolute left-full top-1/2 -translate-y-1/2 ml-2.5 px-2.5 py-1.5 bg-surface-container text-[9px] font-black text-on-surface uppercase tracking-wider rounded-xl border border-outline shadow-premium opacity-0 pointer-events-none group-hover:opacity-100 group-focus:opacity-100 transition-opacity duration-200 whitespace-nowrap z-50 sm:hidden font-sans">
                          <span className="absolute right-full top-1/2 -translate-y-1/2 w-0 h-0 border-y-4 border-y-transparent border-r-4 border-r-outline" />
                          5-Yr Recommended Qty [L]
                        </div>
                      </div>
                    </td>
                    {visibleShipments.map((s) => {
                      const recLiters = Math.round((s.daysBetween || 19) * (s.averageSales || 665000));
                      return (
                        <td key={s.id} className={`px-1.5 sm:px-4 py-3 text-center text-[11px] sm:text-xs lg:text-sm font-mono font-black text-primary border-r border-outline/20 last:border-r-0 ${
                          s.isCancelled 
                            ? 'text-on-surface-dim/40 line-through bg-error/5 opacity-70' 
                            : 'bg-primary/5'
                        }`}>
                          {recLiters.toLocaleString()} L
                        </td>
                      );
                    })}
                  </tr>

                  {/* Total Estimated Sales */}
                  <tr className="hover:bg-surface-dim/20 transition-colors border-b border-outline/30">
                    <td className="sticky left-0 bg-surface border-r border-outline px-2 sm:px-5 py-1 font-bold text-on-surface-dim z-10 w-12 sm:w-64 group cursor-pointer focus:outline-none" tabIndex={0}>
                      <div className="flex items-center justify-center sm:justify-start h-12 relative">
                        <TrendingUp className="w-4 h-4 sm:w-3.5 sm:h-3.5 sm:mr-2.5 text-primary opacity-75 sm:opacity-55 shrink-0" />
                        <span className="hidden sm:inline text-xs lg:text-sm leading-tight">Total Estimated Sales [L]</span>
                        <div className="absolute left-full top-1/2 -translate-y-1/2 ml-2.5 px-2.5 py-1.5 bg-surface-container text-[9px] font-black text-on-surface uppercase tracking-wider rounded-xl border border-outline shadow-premium opacity-0 pointer-events-none group-hover:opacity-100 group-focus:opacity-100 transition-opacity duration-200 whitespace-nowrap z-50 sm:hidden font-sans">
                          <span className="absolute right-full top-1/2 -translate-y-1/2 w-0 h-0 border-y-4 border-y-transparent border-r-4 border-r-outline" />
                          Total Estimated Sales [L]
                        </div>
                      </div>
                    </td>
                    {visibleShipments.map((s) => (
                      <td key={s.id} className={`px-1.5 sm:px-4 py-3 text-center text-[11px] sm:text-xs lg:text-sm font-mono font-bold border-r border-outline/20 last:border-r-0 ${
                        s.isCancelled ? 'bg-error/5 text-on-surface-dim/40 opacity-70' : 'text-on-surface-dim'
                      } ${s.isConfirmed && !s.isCancelled ? 'bg-primary/5' : ''}`}>
                        {s.estimatedSales.toLocaleString()}
                      </td>
                    ))}
                  </tr>

                  {/* Available Ullage */}
                  <tr className="hover:bg-surface-dim/20 transition-colors border-b border-outline/30">
                    <td className="sticky left-0 bg-surface border-r border-outline px-2 sm:px-5 py-1 font-bold text-on-surface-dim z-10 w-12 sm:w-64 group cursor-pointer focus:outline-none" tabIndex={0}>
                      <div className="flex items-center justify-center sm:justify-start h-12 relative">
                        <Info className="w-4 h-4 sm:w-3.5 sm:h-3.5 sm:mr-2.5 text-primary opacity-75 sm:opacity-55 shrink-0" />
                        <span className="hidden sm:inline text-xs lg:text-sm leading-tight">Available Ullage at arrival [L]</span>
                        <div className="absolute left-full top-1/2 -translate-y-1/2 ml-2.5 px-2.5 py-1.5 bg-surface-container text-[9px] font-black text-on-surface uppercase tracking-wider rounded-xl border border-outline shadow-premium opacity-0 pointer-events-none group-hover:opacity-100 group-focus:opacity-100 transition-opacity duration-200 whitespace-nowrap z-50 sm:hidden font-sans">
                          <span className="absolute right-full top-1/2 -translate-y-1/2 w-0 h-0 border-y-4 border-y-transparent border-r-4 border-r-outline" />
                          Available Ullage at arrival [L]
                        </div>
                      </div>
                    </td>
                    {visibleShipments.map((s) => (
                      <td key={s.id} className={`px-1.5 sm:px-4 py-3 text-center text-[11px] sm:text-xs lg:text-sm font-mono font-bold border-r border-outline/20 last:border-r-0 ${
                        s.isCancelled ? 'bg-error/5 text-on-surface-dim/40 opacity-70' : 'text-on-surface-dim'
                      } ${s.isConfirmed && !s.isCancelled ? 'bg-primary/5' : ''}`}>
                        {s.availableUllageAtArrival.toLocaleString()}
                      </td>
                    ))}
                  </tr>

                  {/* Closing Stock */}
                  <tr className="hover:bg-surface-dim/20 transition-colors border-b border-outline/30">
                    <td className="sticky left-0 bg-surface border-r border-outline px-2 sm:px-5 py-1 font-bold text-on-surface-dim z-10 w-12 sm:w-64 group cursor-pointer focus:outline-none" tabIndex={0}>
                      <div className="flex items-center justify-center sm:justify-start h-12 relative">
                        <Database className="w-4 h-4 sm:w-3.5 sm:h-3.5 sm:mr-2.5 text-primary opacity-75 sm:opacity-55 shrink-0" />
                        <span className="hidden sm:inline text-xs lg:text-sm leading-tight">Closing Stock [L]</span>
                        <div className="absolute left-full top-1/2 -translate-y-1/2 ml-2.5 px-2.5 py-1.5 bg-surface-container text-[9px] font-black text-on-surface uppercase tracking-wider rounded-xl border border-outline shadow-premium opacity-0 pointer-events-none group-hover:opacity-100 group-focus:opacity-100 transition-opacity duration-200 whitespace-nowrap z-50 sm:hidden font-sans">
                          <span className="absolute right-full top-1/2 -translate-y-1/2 w-0 h-0 border-y-4 border-y-transparent border-r-4 border-r-outline" />
                          Closing Stock [L]
                        </div>
                      </div>
                    </td>
                    {visibleShipments.map((s) => (
                      <td key={s.id} className={`px-1.5 sm:px-4 py-3.5 text-center border-r border-outline/20 last:border-r-0 ${
                        s.isCancelled ? 'bg-error/5 text-on-surface-dim/40 opacity-70' : s.closingStock < 0 ? 'bg-rose-500/10' : 'bg-surface-dim/25'
                      } ${s.isConfirmed && !s.isCancelled && s.closingStock >= 0 ? 'bg-primary/5' : ''}`}>
                        <div className={`text-sm sm:text-base lg:text-lg font-mono font-black ${
                          s.isCancelled ? 'text-on-surface-dim/40' : s.closingStock < 0 ? 'text-rose-400' : 'text-on-surface'
                        }`}>
                          {s.closingStock.toLocaleString()}
                        </div>
                        {!s.isCancelled && (
                          <div className={`text-[10px] font-mono font-bold mt-0.5 ${s.closingStock < 0 ? 'text-rose-400' : 'text-sky-400'}`}>
                            {s.closingStock < 0 ? 'DEFICIT' : `${s.fillPercentAfterReceipt}% NFF Fill`}
                          </div>
                        )}
                      </td>
                    ))}
                  </tr>

                  {/* Remaining Ullage after receipt */}
                  <tr className="hover:bg-surface-dim/20 transition-colors border-b border-outline/30">
                    <td className="sticky left-0 bg-surface border-r border-outline px-2 sm:px-5 py-1 font-bold text-on-surface-dim z-10 w-12 sm:w-64 group cursor-pointer focus:outline-none" tabIndex={0}>
                      <div className="flex items-center justify-center sm:justify-start h-12 relative">
                        <Info className="w-4 h-4 sm:w-3.5 sm:h-3.5 sm:mr-2.5 text-primary opacity-75 sm:opacity-55 shrink-0" />
                        <span className="hidden sm:inline text-xs lg:text-sm leading-tight">Remaining Ullage after receipt [L]</span>
                        <div className="absolute left-full top-1/2 -translate-y-1/2 ml-2.5 px-2.5 py-1.5 bg-surface-container text-[9px] font-black text-on-surface uppercase tracking-wider rounded-xl border border-outline shadow-premium opacity-0 pointer-events-none group-hover:opacity-100 group-focus:opacity-100 transition-opacity duration-200 whitespace-nowrap z-50 sm:hidden font-sans">
                          <span className="absolute right-full top-1/2 -translate-y-1/2 w-0 h-0 border-y-4 border-y-transparent border-r-4 border-r-outline" />
                          Remaining Ullage after receipt [L]
                        </div>
                      </div>
                    </td>
                    {visibleShipments.map((s) => {
                      const isOverfill = s.remainingUllageAfterReceipt < 0;
                      return (
                        <td 
                          key={s.id} 
                          className={`px-1.5 sm:px-4 py-3.5 text-center text-sm sm:text-base lg:text-lg font-mono border-r border-outline/20 last:border-r-0 ${
                            isOverfill 
                              ? 'text-error font-black bg-error/15' 
                              : s.isCancelled 
                                ? 'text-on-surface-dim/45 font-bold bg-error/5 opacity-70' 
                                : 'text-cyan-400 font-black'
                          } ${s.isConfirmed && !s.isCancelled && !isOverfill ? 'bg-primary/5' : ''}`}
                        >
                          {isOverfill ? (
                            <span className="flex flex-col items-center">
                              <span className="text-xs font-black uppercase tracking-wider">OVERFILL RISK</span>
                              <span className="text-sm font-black">-{Math.abs(s.remainingUllageAfterReceipt).toLocaleString()}</span>
                            </span>
                          ) : (
                            s.remainingUllageAfterReceipt.toLocaleString()
                          )}
                        </td>
                      );
                    })}
                  </tr>

                  {/* Dead Stock */}
                  <tr className="hover:bg-surface-dim/20 transition-colors border-b border-outline/30">
                    <td className="sticky left-0 bg-surface border-r border-outline px-2 sm:px-5 py-1 font-bold text-on-surface-dim z-10 w-12 sm:w-64 group cursor-pointer focus:outline-none" tabIndex={0}>
                      <div className="flex items-center justify-center sm:justify-start h-12 relative">
                        <ShieldCheck className="w-4 h-4 sm:w-3.5 sm:h-3.5 sm:mr-2.5 text-primary opacity-75 sm:opacity-55 shrink-0" />
                        <span className="hidden sm:inline text-xs lg:text-sm leading-tight">Dead Stock [L]</span>
                        <div className="absolute left-full top-1/2 -translate-y-1/2 ml-2.5 px-2.5 py-1.5 bg-surface-container text-[9px] font-black text-on-surface uppercase tracking-wider rounded-xl border border-outline shadow-premium opacity-0 pointer-events-none group-hover:opacity-100 group-focus:opacity-100 transition-opacity duration-200 whitespace-nowrap z-50 sm:hidden font-sans">
                          <span className="absolute right-full top-1/2 -translate-y-1/2 w-0 h-0 border-y-4 border-y-transparent border-r-4 border-r-outline" />
                          Dead Stock [L]
                        </div>
                      </div>
                    </td>
                    {visibleShipments.map((s) => {
                      const originalIdx = shipments.findIndex(item => item.id === s.id);
                      return (
                        <td key={s.id} className={`px-1 sm:px-3 py-1 text-center border-r border-outline/20 last:border-r-0 ${
                          s.isCancelled ? 'bg-error/5 opacity-70' : s.isConfirmed ? 'bg-primary/5' : ''
                        }`}>
                          <input 
                            type="text" 
                            inputMode="numeric"
                            value={s.deadStock.toLocaleString()}
                            onChange={(e) => {
                              const clean = e.target.value.replace(/,/g, '').replace(/\D/g, '');
                              const num = clean === '' ? 0 : parseInt(clean, 10);
                              handleUpdateShipment(originalIdx, { deadStock: num });
                            }}
                            className={`bg-transparent border border-transparent hover:border-outline/50 focus:border-primary focus:bg-surface-lowest outline-none rounded-lg px-1 sm:px-2.5 py-1.5 text-[11px] sm:text-xs lg:text-sm font-mono text-center w-full transition-all font-black ${
                              s.isCancelled ? 'text-error/40 line-through' : 'text-error'
                            }`}
                          />
                        </td>
                      );
                    })}
                  </tr>

                  {/* Stock Available at arrival */}
                  <tr className="hover:bg-surface-dim/20 transition-colors border-b border-outline/30">
                    <td className="sticky left-0 bg-surface border-r border-outline px-2 sm:px-5 py-1 font-bold text-on-surface-dim z-10 w-12 sm:w-64 group cursor-pointer focus:outline-none" tabIndex={0}>
                      <div className="flex items-center justify-center sm:justify-start h-12 relative">
                        <Database className="w-4 h-4 sm:w-3.5 sm:h-3.5 sm:mr-2.5 text-primary opacity-75 sm:opacity-55 shrink-0" />
                        <span className="hidden sm:inline text-xs lg:text-sm leading-tight">Stock available at arrival [L]</span>
                        <div className="absolute left-full top-1/2 -translate-y-1/2 ml-2.5 px-2.5 py-1.5 bg-surface-container text-[9px] font-black text-on-surface uppercase tracking-wider rounded-xl border border-outline shadow-premium opacity-0 pointer-events-none group-hover:opacity-100 group-focus:opacity-100 transition-opacity duration-200 whitespace-nowrap z-50 sm:hidden font-sans">
                          <span className="absolute right-full top-1/2 -translate-y-1/2 w-0 h-0 border-y-4 border-y-transparent border-r-4 border-r-outline" />
                          Stock available at arrival [L]
                        </div>
                      </div>
                    </td>
                    {visibleShipments.map((s) => (
                      <td key={s.id} className={`px-1.5 sm:px-4 py-3.5 text-center text-sm sm:text-base lg:text-lg font-mono font-black border-r border-outline/20 last:border-r-0 ${
                        s.isCancelled ? 'bg-error/5 text-on-surface-dim/40 opacity-70' : s.stockAvailableAtVesselArrival < 0 ? 'text-rose-400 bg-rose-500/10' : 'text-on-surface'
                      } ${s.isConfirmed && !s.isCancelled && s.stockAvailableAtVesselArrival >= 0 ? 'bg-primary/5' : ''}`}>
                        {s.stockAvailableAtVesselArrival.toLocaleString()}
                      </td>
                    ))}
                  </tr>

                  {/* Average Daily Sales */}
                  <tr className="hover:bg-surface-dim/20 transition-colors border-b border-outline/30">
                    <td className="sticky left-0 bg-surface border-r border-outline px-2 sm:px-5 py-1 font-bold text-on-surface-dim z-10 w-12 sm:w-64 group cursor-pointer focus:outline-none" tabIndex={0}>
                      <div className="flex items-center justify-center sm:justify-start h-12 relative">
                        <TrendingUp className="w-4 h-4 sm:w-3.5 sm:h-3.5 sm:mr-2.5 text-primary opacity-75 sm:opacity-55 shrink-0" />
                        <span className="hidden sm:inline text-xs lg:text-sm leading-tight">Average Daily Sales [L]</span>
                        <div className="absolute left-full top-1/2 -translate-y-1/2 ml-2.5 px-2.5 py-1.5 bg-surface-container text-[9px] font-black text-on-surface uppercase tracking-wider rounded-xl border border-outline shadow-premium opacity-0 pointer-events-none group-hover:opacity-100 group-focus:opacity-100 transition-opacity duration-200 whitespace-nowrap z-50 sm:hidden font-sans">
                          <span className="absolute right-full top-1/2 -translate-y-1/2 w-0 h-0 border-y-4 border-y-transparent border-r-4 border-r-outline" />
                          Average Daily Sales [L]
                        </div>
                      </div>
                    </td>
                    {visibleShipments.map((s) => {
                      const originalIdx = shipments.findIndex(item => item.id === s.id);
                      return (
                        <td key={s.id} className={`px-1 sm:px-3 py-1 text-center border-r border-outline/20 last:border-r-0 ${
                          s.isCancelled ? 'bg-error/5 opacity-70' : s.isConfirmed ? 'bg-primary/5' : ''
                        }`}>
                          <input 
                            type="text" 
                            inputMode="numeric"
                            value={s.averageSales.toLocaleString()}
                            onChange={(e) => {
                              const clean = e.target.value.replace(/,/g, '').replace(/\D/g, '');
                              const num = clean === '' ? 0 : parseInt(clean, 10);
                              handleUpdateShipment(originalIdx, { averageSales: num });
                            }}
                            className={`bg-transparent border border-transparent hover:border-outline/50 focus:border-primary focus:bg-surface-lowest outline-none rounded-lg px-1 sm:px-2.5 py-1.5 text-sm sm:text-base lg:text-lg font-mono text-center text-on-surface w-full transition-all font-black ${
                              s.isCancelled ? 'text-on-surface-dim/40' : 'text-on-surface'
                            }`}
                          />
                        </td>
                      );
                    })}
                  </tr>

                  {/* Stock days at arrival */}
                  <tr className="hover:bg-surface-dim/20 transition-colors">
                    <td className="sticky left-0 bg-surface border-r border-outline px-2 sm:px-5 py-1 font-bold text-on-surface-dim z-10 w-12 sm:w-64 group cursor-pointer focus:outline-none" tabIndex={0}>
                      <div className="flex items-center justify-center sm:justify-start h-12 relative">
                        <Clock className="w-4 h-4 sm:w-3.5 sm:h-3.5 sm:mr-2.5 text-primary opacity-75 sm:opacity-55 shrink-0" />
                        <span className="hidden sm:inline text-xs lg:text-sm leading-tight">Stock days at arrival</span>
                        <div className="absolute left-full top-1/2 -translate-y-1/2 ml-2.5 px-2.5 py-1.5 bg-surface-container text-[9px] font-black text-on-surface uppercase tracking-wider rounded-xl border border-outline shadow-premium opacity-0 pointer-events-none group-hover:opacity-100 group-focus:opacity-100 transition-opacity duration-200 whitespace-nowrap z-50 sm:hidden font-sans">
                          <span className="absolute right-full top-1/2 -translate-y-1/2 w-0 h-0 border-y-4 border-y-transparent border-r-4 border-r-outline" />
                          Stock days at arrival
                        </div>
                      </div>
                    </td>
                    {visibleShipments.map((s) => {
                      const isCritical = s.stockDaysAtArrival < 14;
                      const isWatch = !isCritical && s.stockDaysAtArrival < 22;
                      return (
                        <td 
                          key={s.id} 
                          className={`px-1.5 sm:px-4 py-4 text-center font-mono font-black border-r border-outline/20 last:border-r-0 ${
                            s.isCancelled
                              ? 'text-on-surface-dim/45 bg-error/5 opacity-70'
                              : isCritical
                              ? 'text-rose-400 bg-rose-500/15'
                              : isWatch
                              ? 'text-amber-400 bg-amber-500/15'
                              : 'text-emerald-400 bg-emerald-500/10'
                          }`}
                        >
                          <span className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl border text-sm sm:text-base lg:text-xl font-black ${
                            s.isCancelled
                              ? 'border-outline/40 bg-surface-dim/40'
                              : isCritical
                              ? 'border-rose-500/35 bg-rose-500/15 text-rose-400'
                              : isWatch
                              ? 'border-amber-500/35 bg-amber-500/15 text-amber-400'
                              : 'border-emerald-500/35 bg-emerald-500/15 text-emerald-400'
                          }`}>
                            {isCritical || isWatch ? (
                              <AlertTriangle className="w-4 h-4 shrink-0" />
                            ) : (
                              <ShieldCheck className="w-4 h-4 shrink-0" />
                            )}
                            <span>{Math.round(s.stockDaysAtArrival)}d</span>
                          </span>
                        </td>
                      );
                    })}
                  </tr>
                </tbody>
              </table>
            </div>
            </div>
          </div>

          {/* ── UPGRADED SHIPMENT FORECAST VISUAL ANALYTICS (3 CHARTS + READINESS TABLE) ── */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Chart 1: Closing Stock vs NFF Max Tank Capacity (43.5M L) */}
            <div className="card-premium p-6 lg:p-7 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm lg:text-base font-black text-on-surface uppercase tracking-[0.12em] flex items-center">
                    <Activity className="w-4 h-4 mr-2 text-primary" /> Closing Stock vs NFF Capacity
                  </h4>
                  <p className="text-xs text-on-surface-dim mt-0.5">
                    Post-discharge stock vs available ullage against {(maxCapacity / 1_000_000).toFixed(1)}M L NFF ceiling
                  </p>
                </div>
                <span className="text-[11px] font-mono font-bold px-2.5 py-1 rounded-lg bg-sky-500/10 text-sky-400 border border-sky-500/25">
                  Max {(maxCapacity / 1_000_000).toFixed(1)}M L
                </span>
              </div>
              <div className="h-[280px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={visibleShipments} margin={{ top: 14, right: 16, left: 4, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline-dim)" />
                    <XAxis dataKey="shipmentNumber" tick={renderCustomTick} axisLine={false} tickLine={false} interval={0} />
                    <YAxis
                      domain={[0, Math.ceil(maxCapacity / 5_000_000) * 5_000_000]}
                      tickFormatter={(val) => `${(val / 1_000_000).toFixed(0)}M`}
                      tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)', fontWeight: 700 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip content={<CustomTooltip />} cursor={{ fill: 'rgba(148,163,184,0.06)' }} />
                    <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 700 }} />
                    <ReferenceLine y={maxCapacity} stroke="#ef4444" strokeDasharray="5 4" strokeWidth={1.5} label={{ value: 'Max NFF Cap', position: 'insideTopRight', fill: '#ef4444', fontSize: 10, fontWeight: 800 }} />
                    <ReferenceLine y={2500000} stroke="#f59e0b" strokeDasharray="4 4" strokeWidth={1.2} label={{ value: 'Dead Stock 2.5M', position: 'insideBottomRight', fill: '#f59e0b', fontSize: 10, fontWeight: 700 }} />
                    <Bar dataKey="closingStockChartVal" name="Closing Stock" stackId="a" fill="#0ea5e9" radius={[0, 0, 0, 0]} maxBarSize={68}>
                      {visibleShipments.map((entry, index) => (
                        <Cell 
                          key={`cell-${index}`} 
                          fill={entry.isCancelled ? '#4b5563' : entry.remainingUllageAfterReceipt < 0 || entry.closingStock < 0 ? '#ef4444' : '#0ea5e9'} 
                          opacity={entry.isCancelled ? 0.4 : 0.92}
                        />
                      ))}
                    </Bar>
                    <Bar dataKey="remainingUllageDisplay" name="Available Ullage" stackId="a" fill="#1e293b" stroke="var(--color-outline)" radius={[8, 8, 0, 0]} maxBarSize={68} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Chart 2: Stock Coverage Days at Vessel Arrival */}
            <div className="card-premium p-6 lg:p-7 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm lg:text-base font-black text-on-surface uppercase tracking-[0.12em] flex items-center">
                    <TrendingUp className="w-4 h-4 mr-2 text-primary" /> Coverage Days at Vessel Arrival
                  </h4>
                  <p className="text-xs text-on-surface-dim mt-0.5">
                    Remaining usable days upon tanker arrival vs VIA 22-day target &amp; 14-day critical limit
                  </p>
                </div>
                <span className="text-[11px] font-mono font-bold px-2.5 py-1 rounded-lg bg-emerald-500/10 text-emerald-400 border border-emerald-500/25">
                  Target ≥ 22d
                </span>
              </div>
              <div className="h-[280px]">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={visibleShipments} margin={{ top: 14, right: 16, left: 4, bottom: 8 }}>
                    <defs>
                      <linearGradient id="execCoverFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#0ea5e9" stopOpacity={0.32} />
                        <stop offset="95%" stopColor="#0ea5e9" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline-dim)" />
                    <XAxis dataKey="shipmentNumber" tick={renderCustomTick} axisLine={false} tickLine={false} interval={0} />
                    <YAxis tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)', fontWeight: 700 }} axisLine={false} tickLine={false} tickFormatter={v => `${v}d`} />
                    <Tooltip 
                      formatter={(value: any) => [`${Math.round(Number(value || 0))} Days`, 'Stock Coverage at Arrival']}
                      contentStyle={{ backgroundColor: 'var(--color-surface-dim)', border: '1px solid var(--color-outline)', borderRadius: '12px', fontSize: '12px' }} 
                    />
                    <ReferenceLine y={22} stroke="#10b981" strokeDasharray="5 4" strokeWidth={1.5} label={{ value: '22d Target', position: 'insideTopRight', fill: '#10b981', fontSize: 10, fontWeight: 800 }} />
                    <ReferenceLine y={14} stroke="#f59e0b" strokeDasharray="4 4" strokeWidth={1.3} label={{ value: '14d Reorder', position: 'insideTopRight', fill: '#f59e0b', fontSize: 10, fontWeight: 700 }} />
                    <ReferenceLine y={0} stroke="#ef4444" strokeWidth={1.2} />
                    <Area
                      type="monotone"
                      dataKey="stockDaysAtArrival"
                      name="Stock Days at Arrival"
                      stroke="#0ea5e9"
                      strokeWidth={3}
                      fill="url(#execCoverFill)"
                      activeDot={{ r: 7 }}
                      dot={(props: any) => {
                        const { cx, cy, payload } = props;
                        const isCrit = payload.stockDaysAtArrival < 14;
                        const isWarn = !isCrit && payload.stockDaysAtArrival < 22;
                        const fill = isCrit ? '#ef4444' : isWarn ? '#f59e0b' : '#10b981';
                        return (
                          <circle key={`dot-${payload.id}`} cx={cx} cy={cy} r={6} fill={fill} stroke="#ffffff" strokeWidth={2} />
                        );
                      }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* ── CHART 3 + DELIVERY PARCEL VS DEMAND READINESS SUMMARY ── */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            <div className="xl:col-span-6 card-premium p-6 lg:p-7 space-y-4">
              <div>
                <h4 className="text-sm lg:text-base font-black text-on-surface uppercase tracking-[0.12em] flex items-center">
                  <Layers className="w-4 h-4 mr-2 text-emerald-400" /> Parcel Supply vs Cycle Sales Demand
                </h4>
                <p className="text-xs text-on-surface-dim mt-0.5">
                  Compares each vessel&apos;s cargo volume against projected sales burn between arrivals
                </p>
              </div>
              <div className="h-[260px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={visibleShipments} margin={{ top: 10, right: 12, left: 4, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline-dim)" />
                    <XAxis dataKey="shipmentNumber" tick={renderCustomTick} axisLine={false} tickLine={false} interval={0} />
                    <YAxis tickFormatter={(val) => `${(val / 1_000_000).toFixed(0)}M`} tick={{ fontSize: 11, fill: 'var(--color-on-surface-dim)', fontWeight: 700 }} axisLine={false} tickLine={false} />
                    <Tooltip
                      contentStyle={{ backgroundColor: 'var(--color-surface-dim)', border: '1px solid var(--color-outline)', borderRadius: '12px', fontSize: '12px' }}
                      formatter={(value: any, name: any) => [`${Number(value || 0).toLocaleString()} L`, name]}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px', fontWeight: 700 }} />
                    <Bar dataKey="orderQtyLiters" name="Order Parcel (L)" fill="#10b981" radius={[6, 6, 0, 0]} maxBarSize={36} />
                    <Bar dataKey="estimatedSales" name="Cycle Sales Burn (L)" fill="#f59e0b" radius={[6, 6, 0, 0]} maxBarSize={36} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Executive Delivery Readiness Summary Table */}
            <div className="xl:col-span-6 card-premium p-6 lg:p-7 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm lg:text-base font-black text-on-surface uppercase tracking-[0.12em] flex items-center">
                    <ShieldCheck className="w-4 h-4 mr-2 text-sky-400" /> Delivery Readiness &amp; Net Balance
                  </h4>
                  <p className="text-xs text-on-surface-dim mt-0.5">
                    Executive snapshot of parcel sizing, ullage clearance, and cycle surplus/deficit
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto -mx-2 sm:mx-0">
                <table className="w-full text-left border-collapse min-w-[520px]">
                  <thead>
                    <tr className="border-b border-outline text-[10.5px] font-extrabold uppercase tracking-wider text-on-surface-dim bg-surface-dim/50">
                      <th className="py-2.5 px-3">Delivery / Vessel</th>
                      <th className="py-2.5 px-2.5">ETA</th>
                      <th className="py-2.5 px-2.5 text-right">Parcel</th>
                      <th className="py-2.5 px-2.5 text-right">Net Cycle Balance</th>
                      <th className="py-2.5 px-3 text-right">Ullage / Cover</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-outline/40 text-xs font-mono">
                    {visibleShipments.map(s => {
                      const isOverfill = s.remainingUllageAfterReceipt < 0;
                      const isCrit = s.stockDaysAtArrival < 14;
                      const isWatch = !isCrit && s.stockDaysAtArrival < 22;
                      return (
                        <tr key={s.id} className={`hover:bg-surface-dim/40 transition-colors ${s.isCancelled ? 'opacity-50' : ''}`}>
                          <td className="py-3 px-3 font-sans">
                            <div className="font-black text-on-surface text-xs lg:text-sm">{s.shipmentNumber}</div>
                            <div className="text-[11px] text-on-surface-dim font-semibold">{s.vessel}</div>
                          </td>
                          <td className="py-3 px-2.5">
                            <div className="font-bold text-on-surface">{s.arrivalDate}</div>
                            <div className="text-[10.5px] text-sky-400 font-bold">{s.isPast ? 'Completed' : `${s.daysBetween}d cycle`}</div>
                          </td>
                          <td className="py-3 px-2.5 text-right">
                            <div className="font-black text-emerald-400 text-sm">{s.orderQtyMt.toLocaleString()} MT</div>
                            <div className="text-[10.5px] text-on-surface-dim">{(s.orderQtyLiters / 1_000_000).toFixed(2)}M L</div>
                          </td>
                          <td className="py-3 px-2.5 text-right">
                            <div className={`font-black text-sm ${s.netBalanceLiters >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {s.netBalanceLiters >= 0 ? '+' : ''}{(s.netBalanceLiters / 1_000_000).toFixed(2)}M L
                            </div>
                            <div className="text-[10.5px] text-on-surface-dim">
                              Burn {(s.estimatedSales / 1_000_000).toFixed(2)}M L
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right">
                            <span className={`inline-block px-2 py-0.5 rounded-lg text-[10px] font-sans font-black uppercase border ${
                              isOverfill
                                ? 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                                : isCrit
                                ? 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                                : isWatch
                                ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                                : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                            }`}>
                              {isOverfill ? 'OVERFILL' : `${Math.round(s.stockDaysAtArrival)}d Cover`}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
