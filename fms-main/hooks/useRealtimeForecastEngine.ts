import { useState, useMemo, useCallback, useEffect } from 'react';
import { useOperationalData } from '../context/OperationalDataContext';
import { useFinanceData } from '../context/FinanceDataContext';
import { serverTimeService } from '../services/serverTimeService';
import { useServerClock } from './useServerClock';
import { api } from '../services/apiClient';
import { scheduleImportService } from '../services/scheduleImportService';
import {
  FuelType,
  EquipmentType,
  EquipmentStatus,
  Tank,
  Equipment,
  FlightJob,
  UserRole,
  isDomesticFlight,
  isAdhocFlight,
} from '../types';

export interface DailySimulationPoint {
  day: string;
  dayIndex: number;
  date: string;
  stockLevel: number;
  baselineStockLevel: number;
  threshold: number;
  ullageCeiling: number;
  dailyDemand: number;
  shipmentInflow: number;
  historicalLevel: number;
}

export interface IntradayHourlyPoint {
  hour: string;
  hourNum: number;
  actualLiters: number;
  remainingScheduledLiters: number;
  historicalAvgLiters: number;
  totalProjectedLiters: number;
  projectedServiceTankLiters: number;
  isCurrentHour: boolean;
  isPast: boolean;
}

export interface LiveFlightDemandItem {
  id: string;
  flightNumber: string;
  aircraftType: string;
  aircraftReg: string;
  stand: string;
  category: 'INT' | 'DOM' | 'ADHOC';
  equipmentUsage: 'HYDRANT' | 'REFUELLER';
  scheduledTime: string;
  status: string;
  plannedLiters: number;
  actualLiters: number;
  varianceLiters: number;
  variancePercent: number;
  isSwapOrAddition: boolean;
  swapNote?: string;
  rawJob?: FlightJob;
}

export interface HourlyBottleneckSlot {
  hourLabel: string;
  hourNum: number;
  hydrantFlights: number;
  refuellerFlights: number;
  hydrantDemandLiters: number;
  refuellerDemandLiters: number;
  hydrantCapacityFlights: number;
  refuellerCapacityFlights: number;
  hydrantLoadPct: number;
  refuellerLoadPct: number;
  severity: 'NORMAL' | 'ELEVATED' | 'CRITICAL';
}

export interface ModulePulseItem {
  id: string;
  label: string;
  targetView: string;
  status: 'LIVE' | 'WARN' | 'CRIT';
  metric: string;
  subtext: string;
}

export interface ProactiveForecastAlert {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  category: 'STOCK' | 'SERVICE_TANK' | 'ULLAGE' | 'FLEET' | 'SCHEDULE' | 'DELAY' | 'FINANCE';
  title: string;
  message: string;
  actionLabel: string;
  targetView?: string;
  canRaisePR?: boolean;
  canBroadcast?: boolean;
  recommendedQty?: number;
}

export interface UnifiedForecastShipment {
  id: string;
  vessel: string;
  shipmentNo: string;
  deliveryNumber?: string;
  orderQtyMt: number;
  quantityLiters: number;
  originalArrivalDate: string;
  adjustedArrivalDate: string;
  etaDays: number;
  status: 'CONFIRMED' | 'IN-TRANSIT' | 'DISCHARGING' | 'RECOMMENDED' | 'ARRIVED' | 'DELAYED';
  recommendedQuantity?: number;
  projectedUllageOnArrival?: number;
  ullageRisk?: boolean;
}

export interface CommercialProjectionSummary {
  activeRateUsd: number;
  activeRateMvr: number;
  usdToMvrRate: number;
  todayRevenueUsd: number;
  projectedDailyRevenueUsd: number;
  projected30dRevenueUsd: number;
  openPRsCount: number;
  openPRsLiters: number;
  lowBalanceCustomers: Array<{
    id: string;
    name: string;
    balance: number;
    estimated5DaysSales: number;
    coverageDays: number;
    currency: string;
  }>;
}

export interface ForecastAnalyticsBaseline {
  windowDays: number;
  generatedAt: string;
  jetA1: {
    dailyAverage: number;
    avg7d: number;
    avg30d: number;
    daysObserved: number;
    hourlyProfile: number[];
    byDay: Array<{ date: string; liters: number; flights: number }>;
  };
  diesel: { dailyAverage: number; daysObserved: number; byDay: Array<{ date: string; liters: number }> };
  petrol: { dailyAverage: number; daysObserved: number; byDay: Array<{ date: string; liters: number }> };
  bridging: { dailyAverage: number; avgDailyTrips: number };
}

export interface RealtimeForecastEngineResult {
  // Server Clock & Sync
  serverClock: ReturnType<typeof useServerClock>;
  lastTelemetrySyncAt: string;
  baselineSource: 'BIGQUERY_LIVE' | 'LOCAL_LOGS' | 'FALLBACK_MODEL';
  analyticsBaseline: ForecastAnalyticsBaseline | null;

  // Config & Controls
  selectedFuelType: FuelType;
  setSelectedFuelType: (type: FuelType) => void;
  demandSurgePercent: number;
  setDemandSurgePercent: (val: number) => void;
  vesselDelayDays: number;
  setVesselDelayDays: (val: number) => void;
  extraChartersPerDay: number;
  setExtraChartersPerDay: (val: number) => void;
  isolatedTankIds: string[];
  toggleIsolatedTank: (tankId: string) => void;
  resetWhatIf: () => void;
  hasActiveWhatIf: boolean;
  burnRateInput: string;
  setBurnRateInput: (val: string) => void;
  customReserveInput: string;
  setCustomReserveInput: (val: string) => void;
  horizonDays: 14 | 30 | 60 | 90;
  setHorizonDays: (days: 14 | 30 | 60 | 90) => void;
  forecastDaysCount: number;
  setForecastDaysCount: (days: number) => void;
  predictionModelMode: 'hybrid' | 'schedule' | 'historical';
  setPredictionModelMode: (mode: 'hybrid' | 'schedule' | 'historical') => void;
  forecastCategoryFilter: 'ALL' | 'INT' | 'DOM';
  setForecastCategoryFilter: (filter: 'ALL' | 'INT' | 'DOM') => void;
  isRecalculating: boolean;
  handleRecalculate: () => Promise<void>;

  // Cross-Module Pulse & Proactive Alerts
  modulePulse: ModulePulseItem[];
  proactiveAlerts: ProactiveForecastAlert[];

  // Usable Inventory Telemetry
  bulkGrossStock: number;
  bulkUsableStock: number;
  deadStockVolume: number;
  recoveryTankVolume: number;
  mobileUsableStock: number;
  totalUsableStock: number;
  totalCapacity: number;
  ullageVolume: number;
  activeTanks: Tank[];
  activeRefuellers: Equipment[];

  // Service Tank Autonomy
  activeServiceTank: Tank | null;
  serviceTankUsable: number;
  serviceTankGross: number;
  serviceTankCapacity: number;
  serviceTankPercent: number;
  serviceTankHoursRemaining: number;
  projectedSwitchHour: string | null;
  serviceTankStatus: 'HEALTHY' | 'MODERATE' | 'CRITICAL_SWITCH_DUE';

  // Multi-Stream Burn Rates
  todayIntoPlane: number;
  todaySeaplane: number;
  todayMarineLoading: number;
  todayFillingStation: number;
  todayBridgingInternal: number;
  todayBridgingTrips: number;
  todayMpdSales: number;
  todayTotalDelivered: number;
  nominalDailyBurnRate: number;
  effectiveDailyBurnRate: number;
  historicalDailyBurnRate: number;
  safeReserveThreshold: number;

  // Intraday Demand Progress & 24h Curve
  todayDeliveredLiters: number;
  todayRemainingScheduledLiters: number;
  todayProjectedTotal: number;
  todayProgressPercent: number;
  intradayHourlyCurve: IntradayHourlyPoint[];
  liveFlightDemandFeed: LiveFlightDemandItem[];
  todayScheduleSwapsCount: number;

  // Turnaround, Fleet, Crew & Delay Bottleneck Detector
  upcomingFlightsNext6h: number;
  upcomingDemandNext6h: number;
  upcomingHydrantFlightsNext6h: number;
  upcomingRefuellerFlightsNext6h: number;
  upcomingRefuellerDemandNext6h: number;
  bowserBridgingDeficitNext6h: number;
  operationalRefuellersCount: number;
  operationalDispensersCount: number;
  totalFleetUnitsReady: number;
  activeShiftCrewCount: number;
  todayFuelDelaysCount: number;
  isFleetBottleneck: boolean;
  bottleneckSeverity: 'NORMAL' | 'ELEVATED' | 'CRITICAL';
  bottleneckMessage: string;
  hourlyBottleneckMatrix: HourlyBottleneckSlot[];

  // Replenishment Pipeline
  upcomingShipments: UnifiedForecastShipment[];

  // Multi-Day Simulation & What-If Depletion Curve
  simulationData: DailySimulationPoint[];
  daysStockWillLast: number;
  baselineDaysStockWillLast: number;
  daysToCritical: number;
  criticalDateStr: string;
  recommendedOrderVolume: number;
  coverageRatio: number;

  // Predictive Schedule Horizon Data
  predictiveScheduleData: any[];

  // Commercial & Financial Projection
  commercialProjection: CommercialProjectionSummary;

  // Bidirectional Cross-Module Actions
  raiseProcurementPR: (quantityLiters: number, plattsRate?: number) => { success: boolean; message: string };
  broadcastForecastAlert: (
    title: string,
    message: string,
    severity?: 'medium' | 'warning' | 'critical',
    targetRole?: UserRole
  ) => Promise<boolean>;

  // Export Utilities
  exportForecastCSV: () => void;
  exportForecastJSON: () => void;
}

const DEFAULT_HOURLY_WEIGHTS = [
  0.025, 0.02, 0.015, 0.015, 0.02, 0.03,
  0.05, 0.065, 0.075, 0.08, 0.075, 0.065,
  0.055, 0.05, 0.045, 0.05, 0.055, 0.055,
  0.045, 0.035, 0.028, 0.02, 0.015, 0.012
];

function parseTimeToMinutes(timeStr?: string): number | null {
  if (!timeStr) return null;
  const trimmed = String(timeStr).trim();
  if (trimmed.includes('T')) {
    const d = new Date(trimmed);
    if (!isNaN(d.getTime())) {
      const p = serverTimeService.getMaldivesParts(d.getTime());
      return p.hour * 60 + p.minute;
    }
  }
  const m = trimmed.match(/(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function getLogMvtDate(log: any): string {
  const raw = log.operationalDate || log.timestampFinalEnd || log.timestampStart || log.date || log.created_at;
  if (!raw) return '';
  const str = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const formatted = serverTimeService.formatMaldivesDate(str);
  return formatted || str.split('T')[0];
}

function isVoidOrCancelledLog(log: any): boolean {
  const status = String(log.status || '').toUpperCase();
  if (status === 'VOID' || status === 'CANCELLED' || status === 'DELETED') return true;
  if (log.isDeleted === true || log.is_deleted === true) return true;
  const rem = String(log.remarks || '').toUpperCase();
  if (rem.includes('[VOID]') || rem.startsWith('VOID')) return true;
  return false;
}

function normalizeFlightKey(flightNumber?: string): string {
  return String(flightNumber || '').replace(/[\s\-]/g, '').toUpperCase();
}

export function useRealtimeForecastEngine(): RealtimeForecastEngineResult {
  const serverClock = useServerClock(30000);
  const todayStr = serverClock.mvtDate;
  const currentHour = serverClock.mvtParts.hour;
  const currentMinOfDay = serverClock.mvtParts.hour * 60 + serverClock.mvtParts.minute;

  const {
    tanks = [],
    equipment = [],
    shipments = [],
    flightJobs = [],
    domesticFlights = [],
    flightLogs = [],
    fillingStationLogs = [],
    bridgingLogs = [],
    briefingInfo,
    internationalSchedules = [],
    delayLogs = [],
    serviceTankId = 'tk101',
    lastTelemetrySyncAt,
    getPredictiveUpliftForecast,
    crossCheckDailyFlights,
    refreshData,
    refreshExternalFlights,
    refreshSupplementaryLogs,
    createAlert,
  } = useOperationalData();

  const financeContext = useFinanceData();

  // ── 1. Real BigQuery Historical Baseline Fetch ──
  const [analyticsBaseline, setAnalyticsBaseline] = useState<ForecastAnalyticsBaseline | null>(null);

  const loadAnalyticsBaseline = useCallback(async (force = false) => {
    try {
      const data = await api.analytics.getForecastBaseline(30, force);
      if (data && data.jetA1) {
        setAnalyticsBaseline(data);
      }
    } catch (err) {
      // Gracefully fall back to local flight logs / nominal model if BigQuery API is unreachable
      console.warn('[RealtimeForecastEngine] BigQuery baseline fetch skipped:', err);
    }
  }, []);

  useEffect(() => {
    void loadAnalyticsBaseline(false);
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void loadAnalyticsBaseline(false);
    }, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [loadAnalyticsBaseline]);

  // ── 2. Controls & What-If Simulator State ──
  const [selectedFuelType, setSelectedFuelType] = useState<FuelType>(FuelType.JET_A1);
  const [demandSurgePercent, setDemandSurgePercent] = useState<number>(0);
  const [vesselDelayDays, setVesselDelayDays] = useState<number>(0);
  const [extraChartersPerDay, setExtraChartersPerDay] = useState<number>(0);
  const [isolatedTankIds, setIsolatedTankIds] = useState<string[]>([]);
  const [horizonDays, setHorizonDays] = useState<14 | 30 | 60 | 90>(30);
  const [forecastDaysCount, setForecastDaysCount] = useState<number>(14);
  const [predictionModelMode, setPredictionModelMode] = useState<'hybrid' | 'schedule' | 'historical'>('hybrid');
  const [forecastCategoryFilter, setForecastCategoryFilter] = useState<'ALL' | 'INT' | 'DOM'>('ALL');
  const [isRecalculating, setIsRecalculating] = useState<boolean>(false);
  const [userEditedBurnRate, setUserEditedBurnRate] = useState<boolean>(false);

  // Compute local flight log rolling daily average as secondary ground truth if BigQuery baseline has no rows
  const localLogAverages = useMemo(() => {
    const byDayJet: Record<string, number> = {};
    const byDayDiesel: Record<string, number> = {};
    const byDayPetrol: Record<string, number> = {};

    (flightLogs || []).forEach(log => {
      if (isVoidOrCancelledLog(log)) return;
      const d = getLogMvtDate(log);
      if (!d) return;
      const vol = Number(log.volume || (log as any).volumeLiters || 0);
      if (vol <= 0) return;
      const cat = String(log.logType || (log as any).category || '').toUpperCase();
      const fnUpper = String(log.flightNumber || '').toUpperCase();
      if (cat === 'BRIDGING') return;
      if (cat === 'FILLING_STATION' || cat === 'AFS' || fnUpper.startsWith('GROUND-')) {
        if (fnUpper.includes('PETROL') || String(log.remarks || '').toUpperCase().includes('PETROL')) {
          byDayPetrol[d] = (byDayPetrol[d] || 0) + vol;
        } else {
          byDayDiesel[d] = (byDayDiesel[d] || 0) + vol;
        }
      } else {
        // Into-Plane, Seaplane, and Marine Loading (Jet A-1 barges) are Jet A-1
        byDayJet[d] = (byDayJet[d] || 0) + vol;
      }
    });

    const avgOf = (map: Record<string, number>) => {
      const vals = Object.values(map).filter(v => v > 0);
      if (vals.length === 0) return 0;
      return Math.round(vals.reduce((s, v) => s + v, 0) / vals.length);
    };

    return {
      jetA1: avgOf(byDayJet),
      jetDays: Object.keys(byDayJet).length,
      diesel: avgOf(byDayDiesel),
      petrol: avgOf(byDayPetrol),
    };
  }, [flightLogs]);

  const baselineSource: 'BIGQUERY_LIVE' | 'LOCAL_LOGS' | 'FALLBACK_MODEL' = useMemo(() => {
    if (analyticsBaseline && analyticsBaseline.jetA1.daysObserved >= 1 && analyticsBaseline.jetA1.dailyAverage > 0) {
      return 'BIGQUERY_LIVE';
    }
    if (localLogAverages.jetDays >= 1 && localLogAverages.jetA1 > 0) {
      return 'LOCAL_LOGS';
    }
    return 'FALLBACK_MODEL';
  }, [analyticsBaseline, localLogAverages]);

  const getNominalBurnRate = useCallback((type: FuelType): number => {
    if (type === FuelType.JET_A1) {
      if (analyticsBaseline && analyticsBaseline.jetA1.daysObserved >= 3 && analyticsBaseline.jetA1.dailyAverage > 0) {
        return Math.round(analyticsBaseline.jetA1.avg7d > 0
          ? analyticsBaseline.jetA1.avg7d * 0.6 + analyticsBaseline.jetA1.dailyAverage * 0.4
          : analyticsBaseline.jetA1.dailyAverage);
      }
      if (localLogAverages.jetDays >= 2 && localLogAverages.jetA1 > 0) return localLogAverages.jetA1;
      return 550000; // Realistic VIA nominal Jet A-1 daily baseline (~550k L/day)
    }
    if (type === FuelType.DIESEL) {
      if (analyticsBaseline && analyticsBaseline.diesel.daysObserved >= 2 && analyticsBaseline.diesel.dailyAverage > 0) {
        return Math.round(analyticsBaseline.diesel.dailyAverage);
      }
      if (localLogAverages.diesel > 0) return localLogAverages.diesel;
      return 12500;
    }
    if (analyticsBaseline && analyticsBaseline.petrol.daysObserved >= 2 && analyticsBaseline.petrol.dailyAverage > 0) {
      return Math.round(analyticsBaseline.petrol.dailyAverage);
    }
    if (localLogAverages.petrol > 0) return localLogAverages.petrol;
    return 3200;
  }, [analyticsBaseline, localLogAverages]);

  const getHistoricalBurnRate = useCallback((type: FuelType): number => {
    if (type === FuelType.JET_A1) {
      if (analyticsBaseline && analyticsBaseline.jetA1.avg30d > 0) return Math.round(analyticsBaseline.jetA1.avg30d);
      return Math.round(getNominalBurnRate(FuelType.JET_A1) * 0.94);
    }
    if (type === FuelType.DIESEL) {
      if (analyticsBaseline && analyticsBaseline.diesel.dailyAverage > 0) return Math.round(analyticsBaseline.diesel.dailyAverage);
      return 11500;
    }
    if (analyticsBaseline && analyticsBaseline.petrol.dailyAverage > 0) return Math.round(analyticsBaseline.petrol.dailyAverage);
    return 2900;
  }, [analyticsBaseline, getNominalBurnRate]);

  const getSafeReserve = useCallback((type: FuelType): number => {
    switch (type) {
      case FuelType.JET_A1: return 2500000; // 2.5M L VIA operational safety buffer
      case FuelType.DIESEL: return 25000;
      case FuelType.PETROL: return 12000;
      default: return 2500000;
    }
  }, []);

  const [burnRateInput, setBurnRateInputState] = useState<string>(() => getNominalBurnRate(FuelType.JET_A1).toString());
  const [customReserveInput, setCustomReserveInput] = useState<string>(() => getSafeReserve(FuelType.JET_A1).toString());

  // Automatically sync burn rate input when BigQuery baseline arrives unless user manually typed a custom burn rate
  useEffect(() => {
    if (!userEditedBurnRate) {
      setBurnRateInputState(getNominalBurnRate(selectedFuelType).toString());
    }
  }, [analyticsBaseline, selectedFuelType, getNominalBurnRate, userEditedBurnRate]);

  const setBurnRateInput = useCallback((val: string) => {
    setUserEditedBurnRate(true);
    setBurnRateInputState(val);
  }, []);

  const handleSetFuelType = useCallback((type: FuelType) => {
    setSelectedFuelType(type);
    setUserEditedBurnRate(false);
    setIsolatedTankIds([]);
    setBurnRateInputState(getNominalBurnRate(type).toString());
    setCustomReserveInput(getSafeReserve(type).toString());
  }, [getNominalBurnRate, getSafeReserve]);

  const toggleIsolatedTank = useCallback((tankId: string) => {
    setIsolatedTankIds(prev =>
      prev.includes(tankId) ? prev.filter(id => id !== tankId) : [...prev, tankId]
    );
  }, []);

  const resetWhatIf = useCallback(() => {
    setDemandSurgePercent(0);
    setVesselDelayDays(0);
    setExtraChartersPerDay(0);
    setIsolatedTankIds([]);
    setUserEditedBurnRate(false);
    setBurnRateInputState(getNominalBurnRate(selectedFuelType).toString());
  }, [getNominalBurnRate, selectedFuelType]);

  const hasActiveWhatIf = demandSurgePercent !== 0 || vesselDelayDays !== 0 || extraChartersPerDay !== 0 || isolatedTankIds.length > 0;

  const nominalDailyBurnRate = getNominalBurnRate(selectedFuelType);
  const historicalDailyBurnRate = getHistoricalBurnRate(selectedFuelType);
  const safeReserveThreshold = parseFloat(customReserveInput.replace(/,/g, '')) || getSafeReserve(selectedFuelType);

  const charterExtraLiters = selectedFuelType === FuelType.JET_A1 ? extraChartersPerDay * 32000 : 0;
  const baseBurnRate = parseFloat(burnRateInput.replace(/,/g, '')) || nominalDailyBurnRate;
  const effectiveDailyBurnRate = Math.max(100, Math.round(baseBurnRate * (1 + demandSurgePercent / 100) + charterExtraLiters));

  // ── 3. Usable Tank & Bowser Stock Engine (Respects What-If Isolated Tanks) ──
  const activeTanks = useMemo(() => {
    return (tanks || []).filter(t => t && t.type === selectedFuelType);
  }, [tanks, selectedFuelType]);

  const activeRefuellers = useMemo(() => {
    return (equipment || []).filter(eq => {
      if (selectedFuelType === FuelType.JET_A1) return eq.type === EquipmentType.REFUELLER;
      if (selectedFuelType === FuelType.DIESEL) return eq.type === EquipmentType.DIESEL_TRUCK;
      return false;
    });
  }, [equipment, selectedFuelType]);

  const computeStockSummary = useCallback((excludedTankIds: string[]) => {
    let gross = 0;
    let usable = 0;
    let dead = 0;
    let recovery = 0;
    let cap = 0;

    activeTanks.forEach(t => {
      const isRecoveryTank = t.id === 'tk106' || t.name.toLowerCase().includes('recovery');
      const isIsolated = excludedTankIds.includes(t.id) || t.status === 'ISOLATED' || t.status === 'MAINTENANCE';
      const cur = t.currentLevel || 0;
      const safeMin = t.safeMinLevel || 0;
      const capacity = t.capacity || 0;

      gross += cur;
      dead += safeMin;

      if (isRecoveryTank) {
        recovery += cur;
      } else if (!isIsolated) {
        cap += capacity;
        usable += Math.max(0, cur - safeMin);
      }
    });

    const mobileStock = activeRefuellers.reduce((sum, eq) => sum + (eq.currentVolume || 0), 0);
    const mobileCap = activeRefuellers.reduce((sum, eq) => sum + (eq.maxCapacity || 0), 0);

    const totalUsable = usable + mobileStock;
    const totalCap = cap + mobileCap;
    const usableBulkGross = activeTanks.reduce((s, t) => {
      const isRec = t.id === 'tk106' || t.name.toLowerCase().includes('recovery');
      const isIso = excludedTankIds.includes(t.id) || t.status === 'ISOLATED' || t.status === 'MAINTENANCE';
      return (isRec || isIso) ? s : s + (t.currentLevel || 0);
    }, 0);
    const ullage = Math.max(0, cap - usableBulkGross);

    return {
      bulkGrossStock: gross,
      bulkUsableStock: usable,
      deadStockVolume: dead,
      recoveryTankVolume: recovery,
      mobileUsableStock: mobileStock,
      totalUsableStock: totalUsable,
      totalCapacity: totalCap,
      ullageVolume: ullage,
    };
  }, [activeTanks, activeRefuellers]);

  const baselineStockSummary = useMemo(() => computeStockSummary([]), [computeStockSummary]);
  const {
    bulkGrossStock,
    bulkUsableStock,
    deadStockVolume,
    recoveryTankVolume,
    mobileUsableStock,
    totalUsableStock,
    totalCapacity,
    ullageVolume,
  } = useMemo(() => computeStockSummary(isolatedTankIds), [computeStockSummary, isolatedTankIds]);

  // ── 4. Multi-Stream Real-Time Deliveries Today ──
  const {
    todayIntoPlane,
    todaySeaplane,
    todayMarineLoading,
    todayFillingStation,
    todayBridgingInternal,
    todayBridgingTrips,
    todayMpdSales,
    todayTotalDelivered,
    todayActualByHour,
    todayActualByFlightKey,
  } = useMemo(() => {
    let flightLiters = 0;
    let seaLiters = 0;
    let marineLiters = 0;
    let stationDieselLiters = 0;
    let stationPetrolLiters = 0;
    let bridgingLiters = 0;
    let bridgingTrips = 0;

    const hourlyJet = new Array(24).fill(0);
    const hourlyDiesel = new Array(24).fill(0);
    const hourlyPetrol = new Array(24).fill(0);
    const flightActualMap = new Map<string, number>();

    const seenLogIds = new Set<string>();
    const combinedLogs = [...(flightLogs || []), ...(fillingStationLogs || [])];

    combinedLogs.forEach(log => {
      if (!log || isVoidOrCancelledLog(log)) return;
      if (log.id && seenLogIds.has(log.id)) return;
      if (log.id) seenLogIds.add(log.id);

      const logDate = getLogMvtDate(log);
      if (logDate && logDate !== todayStr) return;

      const vol = Number(log.volume || (log as any).volumeLiters || 0);
      if (vol <= 0) return;

      const cat = String(log.logType || (log as any).category || '').toUpperCase();
      const fnUpper = String(log.flightNumber || '').toUpperCase();
      const timeMin = parseTimeToMinutes(log.timestampFinalEnd || log.timestampStart || log.timestampPosition || log.created_at);
      const hr = timeMin !== null ? Math.min(23, Math.max(0, Math.floor(timeMin / 60))) : currentHour;

      if (cat === 'BRIDGING') {
        bridgingLiters += vol;
        bridgingTrips += 1;
      } else if (cat === 'SEAPLANE' || fnUpper.startsWith('SEAPLANE')) {
        seaLiters += vol;
        hourlyJet[hr] += vol;
      } else if (cat === 'MARINE' || cat === 'MARINE_LOADING' || fnUpper.startsWith('MARINE')) {
        // MACL Marine Loading loads Jet A-1 to seaplane/resort barges
        marineLiters += vol;
        hourlyJet[hr] += vol;
      } else if (cat === 'FILLING_STATION' || cat === 'AFS' || fnUpper.startsWith('GROUND-')) {
        const isPetrol = fnUpper.includes('PETROL') || String(log.remarks || '').toUpperCase().includes('PETROL');
        if (isPetrol) {
          stationPetrolLiters += vol;
          hourlyPetrol[hr] += vol;
        } else {
          stationDieselLiters += vol;
          hourlyDiesel[hr] += vol;
        }
      } else {
        flightLiters += vol;
        hourlyJet[hr] += vol;
        const fk = normalizeFlightKey(log.flightNumber);
        if (fk) {
          flightActualMap.set(fk, (flightActualMap.get(fk) || 0) + vol);
        }
      }
    });

    // Dedicated BigQuery bridgingLogs for today (if not already counted in flightLogs)
    (bridgingLogs || []).forEach(b => {
      const bDate = getLogMvtDate(b);
      if (bDate && bDate !== todayStr) return;
      if ((b as any).isDeleted) return;
      const v = Number(b.volume || 0);
      if (v > 0) {
        bridgingLiters += v;
        bridgingTrips += 1;
      }
    });

    // MPD Sales today from Finance context
    let mpdToday = 0;
    if (financeContext?.mpdSales) {
      financeContext.mpdSales.forEach(s => {
        if (s.date === todayStr) {
          if (selectedFuelType === FuelType.DIESEL) {
            const v = Number(s.dieselLiters || 0);
            mpdToday += v;
            hourlyDiesel[currentHour] += v;
          } else if (selectedFuelType === FuelType.PETROL) {
            const v = Number(s.petrolLiters || 0);
            mpdToday += v;
            hourlyPetrol[currentHour] += v;
          }
        }
      });
    }

    const stationForFuel = selectedFuelType === FuelType.PETROL ? stationPetrolLiters : stationDieselLiters;
    let total = 0;
    let hourlyActive = hourlyJet;
    if (selectedFuelType === FuelType.JET_A1) {
      // External Jet A-1 outflow = Into-Plane + Seaplane + Marine Loading (Bridging is internal)
      total = flightLiters + seaLiters + marineLiters;
      hourlyActive = hourlyJet;
    } else if (selectedFuelType === FuelType.DIESEL) {
      total = stationDieselLiters + mpdToday;
      hourlyActive = hourlyDiesel;
    } else {
      total = stationPetrolLiters + mpdToday;
      hourlyActive = hourlyPetrol;
    }

    return {
      todayIntoPlane: flightLiters,
      todaySeaplane: seaLiters,
      todayMarineLoading: marineLiters,
      todayFillingStation: stationForFuel,
      todayBridgingInternal: bridgingLiters,
      todayBridgingTrips: bridgingTrips,
      todayMpdSales: mpdToday,
      todayTotalDelivered: total,
      todayActualByHour: hourlyActive,
      todayActualByFlightKey: flightActualMap,
    };
  }, [flightLogs, fillingStationLogs, bridgingLogs, financeContext?.mpdSales, selectedFuelType, todayStr, currentHour]);

  // ── 5. Unified Today's Flight Demand Pool (INT + DOM + ADHOC) + Accurate Aircraft/Route Uplift ──
  const scheduleLookup = useMemo(() => {
    const map = new Map<string, { uplift: number; aircraftType: string }>();
    (internationalSchedules || []).forEach(sch => {
      if (!sch.isActive) return;
      const k1 = normalizeFlightKey(sch.flightNumber);
      const k2 = normalizeFlightKey(scheduleImportService.parseMaclDepartureFlightNo(sch.flightNumber));
      const val = { uplift: Number(sch.estimatedUpliftLiters || 0), aircraftType: sch.aircraftType || '' };
      if (k1 && val.uplift > 0) map.set(k1, val);
      if (k2 && val.uplift > 0) map.set(k2, val);
    });
    return map;
  }, [internationalSchedules]);

  const scheduleCrossChecks = useMemo(() => {
    if (!crossCheckDailyFlights) return [];
    try {
      return crossCheckDailyFlights(todayStr) || [];
    } catch {
      return [];
    }
  }, [crossCheckDailyFlights, todayStr]);

  const crossCheckByFlightKey = useMemo(() => {
    const map = new Map<string, { status: string; notes: string }>();
    scheduleCrossChecks.forEach(cc => {
      if (cc.status !== 'MATCHED') {
        map.set(normalizeFlightKey(cc.flightNumber), { status: cc.status, notes: cc.notes });
      }
    });
    return map;
  }, [scheduleCrossChecks]);

  const estimateFlightUplift = useCallback((job: any, isDom: boolean): number => {
    const explicit = Number(job.estimatedFuel || job.estimated_fuel || 0);
    if (explicit > 0) return explicit;
    const key = normalizeFlightKey(job.flightNumber);
    const sch = scheduleLookup.get(key);
    if (sch && sch.uplift > 0) return sch.uplift;
    return scheduleImportService.estimateUpliftByRouteAndAircraft(
      0,
      job.aircraftType || sch?.aircraftType || (isDom ? 'ATR 72' : 'A320'),
      job.route || '',
      isDom
    );
  }, [scheduleLookup]);

  const liveFlightDemandFeed = useMemo((): LiveFlightDemandItem[] => {
    const adhocList = briefingInfo?.staffAssignments?.adhocFlights || [];
    const combined: Array<{ job: any; forcedCategory?: 'INT' | 'DOM' | 'ADHOC' }> = [
      ...(flightJobs || []).map(job => ({ job })),
      ...(domesticFlights || []).map(job => ({ job, forcedCategory: 'DOM' as const })),
      ...adhocList.map((job: any) => ({ job, forcedCategory: 'ADHOC' as const })),
    ];

    const seenKeys = new Set<string>();
    const items: LiveFlightDemandItem[] = [];

    combined.forEach(({ job, forcedCategory }) => {
      if (!job || !job.flightNumber) return;
      const jobDate = job.date ? String(job.date).split('T')[0] : '';
      if (jobDate && jobDate !== todayStr) return;

      const statusUpper = String(job.status || 'PENDING').toUpperCase();
      if (statusUpper.includes('CANCEL') || statusUpper.includes('CNL')) return;

      const fk = normalizeFlightKey(job.flightNumber);
      if (!fk || seenKeys.has(fk)) return;
      seenKeys.add(fk);

      const isDom = forcedCategory === 'DOM' || isDomesticFlight(job);
      const isAdhoc = forcedCategory === 'ADHOC' || isAdhocFlight(job, briefingInfo);
      const category: 'INT' | 'DOM' | 'ADHOC' = isAdhoc ? 'ADHOC' : (isDom ? 'DOM' : 'INT');

      const plannedLiters = estimateFlightUplift(job, isDom);
      const actualLiters = todayActualByFlightKey.get(fk) || 0;
      const varianceLiters = actualLiters > 0 ? actualLiters - plannedLiters : 0;
      const variancePercent = actualLiters > 0 && plannedLiters > 0
        ? Math.round((varianceLiters / plannedLiters) * 100)
        : 0;

      const eqUsage: 'HYDRANT' | 'REFUELLER' =
        job.equipmentUsage === 'REFUELLER' || isDom ? 'REFUELLER' : 'HYDRANT';

      const scheduledTime = job.std || job.eta || job.sta || job.scheduledTime || '--:--';
      const cc = crossCheckByFlightKey.get(fk);

      items.push({
        id: job.id || `flt-${fk}`,
        flightNumber: job.flightNumber,
        aircraftType: job.aircraftType || (isDom ? 'ATR 72' : 'A320'),
        aircraftReg: job.aircraftReg || 'TBA',
        stand: job.stand || job.gate || '---',
        category,
        equipmentUsage: eqUsage,
        scheduledTime,
        status: actualLiters > 0 ? 'COMPLETED' : statusUpper,
        plannedLiters,
        actualLiters,
        varianceLiters,
        variancePercent,
        isSwapOrAddition: Boolean(cc && (cc.status === 'AIRCRAFT_SWAP' || cc.status === 'UNSCHEDULED_ADDITION')),
        swapNote: cc?.notes,
        rawJob: job,
      });
    });

    items.sort((a, b) => {
      const aMin = parseTimeToMinutes(a.scheduledTime) ?? 9999;
      const bMin = parseTimeToMinutes(b.scheduledTime) ?? 9999;
      return aMin - bMin;
    });

    return items;
  }, [flightJobs, domesticFlights, briefingInfo, todayStr, estimateFlightUplift, todayActualByFlightKey, crossCheckByFlightKey]);

  const todayScheduleSwapsCount = useMemo(
    () => scheduleCrossChecks.filter(c => c.status === 'AIRCRAFT_SWAP' || c.status === 'UNSCHEDULED_ADDITION').length,
    [scheduleCrossChecks]
  );

  // ── 6. Active Service Tank Autonomy & 24-Hour Intraday Demand vs Supply Curve ──
  const activeServiceTank = useMemo(() => {
    if (selectedFuelType !== FuelType.JET_A1) return null;
    return tanks.find(t => t.id === serviceTankId) || tanks.find(t => t.id === 'tk101') || null;
  }, [tanks, serviceTankId, selectedFuelType]);

  const {
    todayDeliveredLiters,
    todayRemainingScheduledLiters,
    todayProjectedTotal,
    todayProgressPercent,
    intradayHourlyCurve,
    serviceTankUsable,
    serviceTankGross,
    serviceTankCapacity,
    serviceTankPercent,
    serviceTankHoursRemaining,
    projectedSwitchHour,
    serviceTankStatus,
  } = useMemo(() => {
    const delivered = todayTotalDelivered;
    const hourlyScheduledRem = new Array(24).fill(0);

    if (selectedFuelType === FuelType.JET_A1) {
      liveFlightDemandFeed.forEach(item => {
        if (item.status === 'COMPLETED' || item.status === 'DEPARTED') return;
        const m = parseTimeToMinutes(item.scheduledTime);
        const hr = m !== null ? Math.min(23, Math.max(0, Math.floor(m / 60))) : Math.min(23, currentHour + 1);
        hourlyScheduledRem[hr] += Math.round(item.plannedLiters * (1 + demandSurgePercent / 100));
      });
    }

    const remainingScheduled = selectedFuelType === FuelType.JET_A1
      ? hourlyScheduledRem.reduce((s, v) => s + v, 0)
      : Math.max(0, Math.round(effectiveDailyBurnRate * Math.max(0, (24 - currentHour) / 24)));

    const projected = Math.max(delivered + remainingScheduled, Math.round(effectiveDailyBurnRate * 0.65));
    const pct = projected > 0 ? Math.min(100, Math.round((delivered / projected) * 100)) : 0;

    // Historical hourly weights from BigQuery profile (or default operational curve)
    const rawProfile = selectedFuelType === FuelType.JET_A1 && analyticsBaseline?.jetA1?.hourlyProfile?.length === 24
      ? analyticsBaseline.jetA1.hourlyProfile
      : null;
    const profileSum = rawProfile ? rawProfile.reduce((s, v) => s + v, 0) : 0;
    const hourlyWeights = profileSum > 0
      ? rawProfile!.map(v => v / profileSum)
      : DEFAULT_HOURLY_WEIGHTS;

    // Service Tank trajectory across remaining hours of today
    const stGross = activeServiceTank?.currentLevel || 0;
    const stCap = activeServiceTank?.capacity || 1;
    const stSafeMin = activeServiceTank?.safeMinLevel || 0;
    const stUsable = Math.max(0, stGross - stSafeMin);
    const stPercent = activeServiceTank ? Math.min(100, Math.round((stGross / stCap) * 100)) : 0;

    let runningStUsable = stUsable;
    let switchHr: string | null = null;
    let hoursUntilSwitch = 0;

    const curve: IntradayHourlyPoint[] = [];
    for (let h = 0; h < 24; h++) {
      const actual = Math.round(todayActualByHour[h] || 0);
      const histAvg = Math.round(historicalDailyBurnRate * hourlyWeights[h]);
      let remSched = 0;
      if (h >= currentHour) {
        remSched = selectedFuelType === FuelType.JET_A1
          ? Math.round(hourlyScheduledRem[h] || (remainingScheduled === 0 ? effectiveDailyBurnRate * hourlyWeights[h] : 0))
          : Math.round(effectiveDailyBurnRate * hourlyWeights[h]);
      }

      if (h >= currentHour && activeServiceTank) {
        const expectedHourDraw = Math.max(remSched, histAvg * 0.5);
        if (runningStUsable > 0) {
          if (runningStUsable <= expectedHourDraw && !switchHr) {
            switchHr = `${String(h).padStart(2, '0')}:00`;
            hoursUntilSwitch += expectedHourDraw > 0 ? runningStUsable / expectedHourDraw : 0;
            runningStUsable = 0;
          } else {
            runningStUsable = Math.max(0, runningStUsable - expectedHourDraw);
            hoursUntilSwitch += 1;
          }
        }
      }

      curve.push({
        hour: `${String(h).padStart(2, '0')}:00`,
        hourNum: h,
        actualLiters: actual,
        remainingScheduledLiters: remSched,
        historicalAvgLiters: histAvg,
        totalProjectedLiters: actual + remSched,
        projectedServiceTankLiters: h < currentHour ? stUsable : Math.round(runningStUsable),
        isCurrentHour: h === currentHour,
        isPast: h < currentHour,
      });
    }

    // If service tank lasts past midnight, estimate total hours using effective hourly burn
    const avgHourlyBurn = Math.max(100, effectiveDailyBurnRate / 18);
    const finalStHours = !activeServiceTank
      ? 0
      : switchHr
      ? Math.round(hoursUntilSwitch * 10) / 10
      : Math.round((stUsable / avgHourlyBurn) * 10) / 10;

    let stStatus: 'HEALTHY' | 'MODERATE' | 'CRITICAL_SWITCH_DUE' = 'HEALTHY';
    if (activeServiceTank) {
      if (finalStHours < 6 || stPercent < 20) stStatus = 'CRITICAL_SWITCH_DUE';
      else if (finalStHours < 10 || stPercent < 35) stStatus = 'MODERATE';
    }

    return {
      todayDeliveredLiters: delivered,
      todayRemainingScheduledLiters: remainingScheduled,
      todayProjectedTotal: projected,
      todayProgressPercent: pct,
      intradayHourlyCurve: curve,
      serviceTankUsable: stUsable,
      serviceTankGross: stGross,
      serviceTankCapacity: stCap,
      serviceTankPercent: stPercent,
      serviceTankHoursRemaining: finalStHours,
      projectedSwitchHour: switchHr,
      serviceTankStatus: stStatus,
    };
  }, [
    todayTotalDelivered,
    selectedFuelType,
    liveFlightDemandFeed,
    demandSurgePercent,
    effectiveDailyBurnRate,
    historicalDailyBurnRate,
    currentHour,
    analyticsBaseline,
    todayActualByHour,
    activeServiceTank,
  ]);

  // ── 7. 12-Hour Hydrant vs Refueller Bottleneck Matrix, Crew & Fuel Delays ──
  const {
    upcomingFlightsNext6h,
    upcomingDemandNext6h,
    upcomingHydrantFlightsNext6h,
    upcomingRefuellerFlightsNext6h,
    upcomingRefuellerDemandNext6h,
    bowserBridgingDeficitNext6h,
    operationalRefuellersCount,
    operationalDispensersCount,
    totalFleetUnitsReady,
    activeShiftCrewCount,
    todayFuelDelaysCount,
    isFleetBottleneck,
    bottleneckSeverity,
    bottleneckMessage,
    hourlyBottleneckMatrix,
  } = useMemo(() => {
    const isReadyStatus = (status: EquipmentStatus) =>
      status === EquipmentStatus.AVAILABLE || status === EquipmentStatus.IN_USE || status === EquipmentStatus.REFUELLING;

    const readyRFUnits = (equipment || []).filter(e => e.type === EquipmentType.REFUELLER && isReadyStatus(e.status));
    const readyHDUnits = (equipment || []).filter(e => e.type === EquipmentType.HYDRANT_DISPENSER && isReadyStatus(e.status));
    const readyRF = readyRFUnits.length;
    const readyHD = readyHDUnits.length;
    const totalReady = readyRF + readyHD;
    const onboardRefuellerFuel = readyRFUnits.reduce((sum, e) => sum + (e.currentVolume || 0), 0);

    // Active shift crew from Shift Briefing
    const sa = briefingInfo?.staffAssignments;
    const crewSet = new Set<string>([
      ...(sa?.activeOperators || []),
      ...(sa?.activeOfficers || []),
      ...(sa?.hydrantOpsOfficers || []),
    ].filter(Boolean));
    const crewCount = crewSet.size;

    // Fuel-attributed delays today (IATA Code 31 or mentioning fuel)
    const fuelDelaysToday = (delayLogs || []).filter(d => {
      if (d.date !== todayStr) return false;
      const code = String(d.delayCode || '').trim();
      const reason = String(d.delayReason || '').toLowerCase();
      return code === '31' || code.includes('31') || reason.includes('fuel');
    }).length;

    // Capacity per hour (MACL turnaround throughput): HD ~ 2.2 flights/hr/unit, RF ~ 1.6 flights/hr/unit
    const hdCapPerHr = Math.max(0, Math.round(readyHD * 2.2));
    const rfCapPerHr = Math.max(0, Math.round(readyRF * 1.6));

    // Build next 12h rolling hourly buckets with proper midnight wrap-around
    const slots: HourlyBottleneckSlot[] = Array.from({ length: 12 }, (_, idx) => {
      const hr = (currentHour + idx) % 24;
      return {
        hourLabel: `${String(hr).padStart(2, '0')}:00`,
        hourNum: hr,
        hydrantFlights: 0,
        refuellerFlights: 0,
        hydrantDemandLiters: 0,
        refuellerDemandLiters: 0,
        hydrantCapacityFlights: hdCapPerHr,
        refuellerCapacityFlights: rfCapPerHr,
        hydrantLoadPct: 0,
        refuellerLoadPct: 0,
        severity: 'NORMAL',
      };
    });

    let flights6h = 0;
    let demand6h = 0;
    let hdFlights6h = 0;
    let rfFlights6h = 0;
    let rfDemand6h = 0;

    liveFlightDemandFeed.forEach(item => {
      if (item.status === 'COMPLETED' || item.status === 'DEPARTED') return;
      const m = parseTimeToMinutes(item.scheduledTime);
      let diff = m !== null ? m - currentMinOfDay : 60;
      if (diff < -720) diff += 1440; // Midnight wrap-around (e.g. 23:00 looking at 01:30 flight)

      if (diff >= -30 && diff <= 360) {
        flights6h += 1;
        demand6h += item.plannedLiters;
        if (item.equipmentUsage === 'HYDRANT') {
          hdFlights6h += 1;
        } else {
          rfFlights6h += 1;
          rfDemand6h += item.plannedLiters;
        }
      }

      if (diff >= -30 && diff < 720) {
        const slotIdx = Math.min(11, Math.max(0, Math.floor(Math.max(0, diff) / 60)));
        if (item.equipmentUsage === 'HYDRANT') {
          slots[slotIdx].hydrantFlights += 1;
          slots[slotIdx].hydrantDemandLiters += item.plannedLiters;
        } else {
          slots[slotIdx].refuellerFlights += 1;
          slots[slotIdx].refuellerDemandLiters += item.plannedLiters;
        }
      }
    });

    let peakSeverity: 'NORMAL' | 'ELEVATED' | 'CRITICAL' = 'NORMAL';
    for (const slot of slots) {
      slot.hydrantLoadPct = slot.hydrantCapacityFlights > 0
        ? Math.round((slot.hydrantFlights / slot.hydrantCapacityFlights) * 100)
        : (slot.hydrantFlights > 0 ? 150 : 0);
      slot.refuellerLoadPct = slot.refuellerCapacityFlights > 0
        ? Math.round((slot.refuellerFlights / slot.refuellerCapacityFlights) * 100)
        : (slot.refuellerFlights > 0 ? 150 : 0);

      const maxLoad = Math.max(slot.hydrantLoadPct, slot.refuellerLoadPct);
      if (maxLoad >= 100) {
        slot.severity = 'CRITICAL';
        peakSeverity = 'CRITICAL';
      } else if (maxLoad >= 75) {
        slot.severity = 'ELEVATED';
        if (peakSeverity === 'NORMAL') peakSeverity = 'ELEVATED';
      }
    }

    const bridgingDeficit = Math.max(0, rfDemand6h - onboardRefuellerFuel);
    let bottleneck = peakSeverity !== 'NORMAL' || bridgingDeficit > 0;
    let severity: 'NORMAL' | 'ELEVATED' | 'CRITICAL' = peakSeverity;
    let message = `Turnaround nominal: ${flights6h} flights (${hdFlights6h} HD / ${rfFlights6h} RF) queued against ${readyHD} HD + ${readyRF} RF ready units.`;

    if (totalReady === 0 && flights6h > 0) {
      bottleneck = true;
      severity = 'CRITICAL';
      message = `CRITICAL: 0 operational refueling units available for ${flights6h} queued flights in next 6h!`;
    } else if (peakSeverity === 'CRITICAL') {
      const peakSlot = slots.find(s => s.severity === 'CRITICAL');
      message = `PEAK CONGESTION at ${peakSlot?.hourLabel} MVT (${peakSlot?.hydrantFlights} HD / ${peakSlot?.refuellerFlights} RF flights). Immediate crew/equipment staging required.`;
    } else if (bridgingDeficit > 0) {
      bottleneck = true;
      if (severity === 'NORMAL') severity = 'ELEVATED';
      message = `BOWSER BRIDGING REQUIRED: Next 6h Refueller demand (${rfDemand6h.toLocaleString()} L) exceeds onboard bowser fuel by ${bridgingDeficit.toLocaleString()} L.`;
    } else if (peakSeverity === 'ELEVATED') {
      message = `ELEVATED LOAD: ${flights6h} flights queued in next 6h against ${readyHD} HD + ${readyRF} RF units. Continuous turnaround required.`;
    }

    return {
      upcomingFlightsNext6h: flights6h,
      upcomingDemandNext6h: demand6h,
      upcomingHydrantFlightsNext6h: hdFlights6h,
      upcomingRefuellerFlightsNext6h: rfFlights6h,
      upcomingRefuellerDemandNext6h: rfDemand6h,
      bowserBridgingDeficitNext6h: bridgingDeficit,
      operationalRefuellersCount: readyRF,
      operationalDispensersCount: readyHD,
      totalFleetUnitsReady: totalReady,
      activeShiftCrewCount: crewCount,
      todayFuelDelaysCount: fuelDelaysToday,
      isFleetBottleneck: bottleneck,
      bottleneckSeverity: severity,
      bottleneckMessage: message,
      hourlyBottleneckMatrix: slots,
    };
  }, [equipment, briefingInfo, delayLogs, todayStr, currentHour, currentMinOfDay, liveFlightDemandFeed]);

  // ── 8. Unified Replenishment Pipeline (Synced via Supabase app_settings) ──
  const upcomingShipments = useMemo((): UnifiedForecastShipment[] => {
    const todayMs = new Date(`${todayStr}T00:00:00+05:00`).getTime();

    const mapRawShipment = (s: any): UnifiedForecastShipment => {
      const originalDate = s.arrivalDate || todayStr;
      const origMs = new Date(`${originalDate}T00:00:00+05:00`).getTime();
      const adjustedMs = origMs + vesselDelayDays * 86400000;
      const adjustedDate = serverTimeService.formatMaldivesDate(adjustedMs);
      const etaDays = Math.max(0, Math.ceil((adjustedMs - todayMs) / 86400000));
      const qtyLiters = Math.round((s.orderQtyMt || 0) * 1270);

      let status: UnifiedForecastShipment['status'] = 'CONFIRMED';
      if (s.status === 'DISCHARGING') status = 'DISCHARGING';
      else if (s.isCancelled || s.status === 'CANCELLED') status = 'RECOMMENDED';
      else if (vesselDelayDays > 0 || s.status === 'DELAYED') status = 'DELAYED';
      else if (s.isConfirmed || s.status === 'CONFIRMED') status = 'CONFIRMED';
      else status = 'IN-TRANSIT';

      // Project available ullage on vessel arrival date (current ullage + expected depletion until arrival)
      const projectedUllage = Math.min(totalCapacity, Math.round(ullageVolume + etaDays * effectiveDailyBurnRate));
      const ullageRisk = status !== 'RECOMMENDED' && qtyLiters > projectedUllage;

      return {
        id: s.id,
        vessel: s.vessel || 'MT JET REPLENISHER',
        shipmentNo: `${s.shipmentNumber || '01'} • ${s.shipmentNoCode || 'NS/SHIP-JET/' + s.id}`,
        deliveryNumber: s.shipmentNumber,
        orderQtyMt: s.orderQtyMt || 0,
        quantityLiters: qtyLiters,
        originalArrivalDate: originalDate,
        adjustedArrivalDate: adjustedDate,
        etaDays,
        status,
        recommendedQuantity: qtyLiters,
        projectedUllageOnArrival: projectedUllage,
        ullageRisk,
      };
    };

    const matchingShipments = (shipments || []).filter(s => {
      if (s.fuelType) return s.fuelType === selectedFuelType;
      return selectedFuelType === FuelType.JET_A1;
    });

    if (matchingShipments.length > 0) {
      return matchingShipments.map(mapRawShipment).sort((a, b) => a.etaDays - b.etaDays);
    }

    if (selectedFuelType === FuelType.DIESEL) {
      return [
        mapRawShipment({
          id: 'sh-dsl-1',
          vessel: 'MT VALIANT',
          shipmentNumber: '05 Delivery',
          shipmentNoCode: 'NS/SHIP-DIESEL/05',
          orderQtyMt: 220,
          arrivalDate: serverTimeService.getRelativeDate(10),
          isConfirmed: false,
        }),
      ];
    }
    if (selectedFuelType === FuelType.PETROL) {
      return [
        mapRawShipment({
          id: 'sh-pet-1',
          vessel: 'MT PACIFIC STAR',
          shipmentNumber: '08 Delivery',
          shipmentNoCode: 'NS/SHIP-PETROL/08',
          orderQtyMt: 120,
          arrivalDate: serverTimeService.getRelativeDate(14),
          isConfirmed: true,
        }),
      ];
    }
    return [];
  }, [shipments, selectedFuelType, vesselDelayDays, todayStr, ullageVolume, totalCapacity, effectiveDailyBurnRate]);

  // ── 9. Predictive Schedule Horizon Data (ALL for Main Farm Curve + Filtered for Tab View) ──
  const predictiveScheduleDataAll = useMemo(() => {
    if (selectedFuelType !== FuelType.JET_A1 || !getPredictiveUpliftForecast) return [];
    return getPredictiveUpliftForecast(todayStr, Math.max(horizonDays, forecastDaysCount), 'ALL');
  }, [selectedFuelType, getPredictiveUpliftForecast, todayStr, horizonDays, forecastDaysCount]);

  const predictiveScheduleData = useMemo(() => {
    if (selectedFuelType !== FuelType.JET_A1 || !getPredictiveUpliftForecast) return [];
    if (forecastCategoryFilter === 'ALL') return predictiveScheduleDataAll.slice(0, forecastDaysCount);
    return getPredictiveUpliftForecast(todayStr, forecastDaysCount, forecastCategoryFilter);
  }, [selectedFuelType, getPredictiveUpliftForecast, todayStr, forecastDaysCount, forecastCategoryFilter, predictiveScheduleDataAll]);

  // ── 10. Uncapped Multi-Day Simulation (14/30/60/90d) — Baseline vs What-If ──
  const {
    simulationData,
    daysStockWillLast,
    baselineDaysStockWillLast,
    daysToCritical,
    criticalDateStr,
    recommendedOrderVolume,
    coverageRatio,
  } = useMemo(() => {
    const simDays = horizonDays;
    const points: DailySimulationPoint[] = [];

    let currentStock = totalUsableStock;
    let baselineStock = baselineStockSummary.totalUsableStock;
    let depletionDay: number | null = null;
    let baselineDepletionDay: number | null = null;
    let criticalDay: number | null = null;

    // Shipment inflow maps (What-If delayed vs Baseline original)
    const whatIfInflowByDay: Record<number, number> = {};
    const baselineInflowByDay: Record<number, number> = {};
    const todayMs = new Date(`${todayStr}T00:00:00+05:00`).getTime();

    upcomingShipments.forEach(ship => {
      if (ship.status === 'RECOMMENDED') return;
      if (ship.etaDays >= 1 && ship.etaDays <= simDays) {
        whatIfInflowByDay[ship.etaDays] = (whatIfInflowByDay[ship.etaDays] || 0) + ship.quantityLiters;
      }
      const origMs = new Date(`${ship.originalArrivalDate}T00:00:00+05:00`).getTime();
      const origEta = Math.max(0, Math.ceil((origMs - todayMs) / 86400000));
      if (origEta >= 1 && origEta <= simDays) {
        baselineInflowByDay[origEta] = (baselineInflowByDay[origEta] || 0) + ship.quantityLiters;
      }
    });

    const usableCapacityCeiling = Math.max(0, totalCapacity - deadStockVolume);

    for (let i = 1; i <= simDays; i++) {
      const dayDateStr = serverTimeService.getRelativeDate(i);
      const shipmentInflow = whatIfInflowByDay[i] || 0;
      const baseInflow = baselineInflowByDay[i] || 0;

      // Main depletion curve always models TOTAL airport consumption (decoupled from DOM/INT tab filter)
      let baseDayDemand = baseBurnRate;
      const schItem = predictiveScheduleDataAll[i - 1];
      if (schItem) {
        const scheduleVal = predictionModelMode === 'hybrid'
          ? schItem.blendedEstimateUplift
          : predictionModelMode === 'schedule'
          ? schItem.predictedScheduleUplift
          : schItem.historicalBaselineUplift;
        if (scheduleVal > 0) {
          baseDayDemand = scheduleVal;
        }
      }

      const dayDemand = Math.max(100, Math.round(baseDayDemand * (1 + demandSurgePercent / 100) + charterExtraLiters));

      const prevStock = currentStock;
      currentStock = Math.max(0, currentStock - dayDemand + shipmentInflow);

      const prevBase = baselineStock;
      baselineStock = Math.max(0, baselineStock - baseDayDemand + baseInflow);

      if (criticalDay === null && currentStock < safeReserveThreshold) {
        criticalDay = i;
      }
      if (depletionDay === null && currentStock <= 0) {
        const fraction = dayDemand > 0 ? Math.min(1, Math.max(0, prevStock / dayDemand)) : 0;
        depletionDay = Math.round(((i - 1) + fraction) * 10) / 10;
      }
      if (baselineDepletionDay === null && baselineStock <= 0) {
        const fraction = baseDayDemand > 0 ? Math.min(1, Math.max(0, prevBase / baseDayDemand)) : 0;
        baselineDepletionDay = Math.round(((i - 1) + fraction) * 10) / 10;
      }

      // Real rolling historical comparison (no fake Math.sin wave!)
      const historicalLevel = Math.max(0, Math.round(totalUsableStock - i * historicalDailyBurnRate));

      points.push({
        day: `D+${i}`,
        dayIndex: i,
        date: dayDateStr,
        stockLevel: Math.round(currentStock),
        baselineStockLevel: Math.round(baselineStock),
        threshold: safeReserveThreshold,
        ullageCeiling: Math.round(usableCapacityCeiling),
        dailyDemand: dayDemand,
        shipmentInflow,
        historicalLevel,
      });
    }

    // Uncapped runway projection beyond horizonDays
    const finalDaysLast = depletionDay !== null
      ? depletionDay
      : Math.min(120, Math.round((simDays + (currentStock / Math.max(1, effectiveDailyBurnRate))) * 10) / 10);

    const finalBaseDaysLast = baselineDepletionDay !== null
      ? baselineDepletionDay
      : Math.min(120, Math.round((simDays + (baselineStock / Math.max(1, baseBurnRate))) * 10) / 10);

    const finalDaysCrit = criticalDay !== null
      ? criticalDay
      : Math.min(120, Math.max(simDays, Math.floor(simDays + Math.max(0, currentStock - safeReserveThreshold) / Math.max(1, effectiveDailyBurnRate))));

    // Server-time-pinned critical date (NO local new Date()!)
    const critIsoDate = serverTimeService.getRelativeDate(Math.round(finalDaysCrit));
    const critDateFormatted = serverTimeService.formatDisplayDate(`${critIsoDate}T12:00:00+05:00`, false);

    // Recommended order volume across selected horizon accounting for confirmed shipments
    const projectedHorizonBurn = points.reduce((sum, p) => sum + p.dailyDemand, 0);
    const plannedReceipts = Object.values(whatIfInflowByDay).reduce((sum, v) => sum + v, 0);
    const deficit = (safeReserveThreshold + projectedHorizonBurn) - (totalUsableStock + plannedReceipts);
    const recOrder = Math.max(0, Math.round(deficit));

    const coverage = effectiveDailyBurnRate > 0 ? (totalUsableStock / effectiveDailyBurnRate) / 22 : 1;

    return {
      simulationData: points,
      daysStockWillLast: finalDaysLast,
      baselineDaysStockWillLast: finalBaseDaysLast,
      daysToCritical: finalDaysCrit,
      criticalDateStr: critDateFormatted,
      recommendedOrderVolume: recOrder,
      coverageRatio: coverage,
    };
  }, [
    horizonDays,
    totalUsableStock,
    baselineStockSummary.totalUsableStock,
    totalCapacity,
    deadStockVolume,
    baseBurnRate,
    effectiveDailyBurnRate,
    safeReserveThreshold,
    historicalDailyBurnRate,
    upcomingShipments,
    predictiveScheduleDataAll,
    predictionModelMode,
    demandSurgePercent,
    charterExtraLiters,
    todayStr,
  ]);

  // ── 11. Commercial & Financial Projection (Live Finance Context) ──
  const commercialProjection = useMemo((): CommercialProjectionSummary => {
    const usdToMvrRate = financeContext?.activeUsdToMvrRate || 15.42;
    const activeRateRec = financeContext?.getActiveFuelRate
      ? financeContext.getActiveFuelRate('INT', '', 'USD')
      : { rateUsd: 1.19197, rateMvr: 18.38 };

    const activeRateUsd = selectedFuelType === FuelType.JET_A1
      ? (activeRateRec?.rateUsd || 1.19197)
      : selectedFuelType === FuelType.DIESEL
      ? (17.54 / usdToMvrRate)
      : (20.50 / usdToMvrRate);
    const activeRateMvr = activeRateUsd * usdToMvrRate;

    const openPRs = (financeContext?.procurementPRs || []).filter(
      pr => pr.fuelType === selectedFuelType && pr.status !== 'AP_ENTERED_ORACLE'
    );
    const openPRsLiters = openPRs.reduce((s, pr) => s + Number(pr.quantityLiters || 0), 0);

    const lowBalanceCustomers = (financeContext?.customers || [])
      .filter(c => c.classification === 'ADVANCE' && (c.estimated5DaysSales || 0) > 0)
      .map(c => {
        const bal = Number(c.runningBalance ?? c.advanceBalance ?? 0);
        const dailySales = (c.estimated5DaysSales || 1) / 5;
        const covDays = dailySales > 0 ? Math.round((bal / dailySales) * 10) / 10 : 99;
        return {
          id: c.id,
          name: c.name,
          balance: bal,
          estimated5DaysSales: c.estimated5DaysSales,
          coverageDays: covDays,
          currency: c.currency || 'USD',
        };
      })
      .filter(c => c.coverageDays < 5)
      .sort((a, b) => a.coverageDays - b.coverageDays);

    return {
      activeRateUsd,
      activeRateMvr,
      usdToMvrRate,
      todayRevenueUsd: Math.round(todayDeliveredLiters * activeRateUsd),
      projectedDailyRevenueUsd: Math.round(effectiveDailyBurnRate * activeRateUsd),
      projected30dRevenueUsd: Math.round(effectiveDailyBurnRate * 30 * activeRateUsd),
      openPRsCount: openPRs.length,
      openPRsLiters,
      lowBalanceCustomers,
    };
  }, [financeContext, selectedFuelType, todayDeliveredLiters, effectiveDailyBurnRate]);

  // ── 12. Live Cross-Module Pulse Strip (7 Connected Modules) ──
  const modulePulse = useMemo((): ModulePulseItem[] => {
    const nextShip = upcomingShipments.find(s => s.status !== 'RECOMMENDED');
    const fillPct = totalCapacity > 0 ? Math.round(((bulkGrossStock + mobileUsableStock) / totalCapacity) * 100) : 0;
    const completedCount = liveFlightDemandFeed.filter(f => f.status === 'COMPLETED').length;
    const queuedCount = liveFlightDemandFeed.length - completedCount;

    return [
      {
        id: 'stock',
        label: 'Tank Farm',
        targetView: 'stock',
        status: daysStockWillLast < 14 ? 'CRIT' : (daysStockWillLast < 22 || serviceTankStatus === 'CRITICAL_SWITCH_DUE') ? 'WARN' : 'LIVE',
        metric: `${(totalUsableStock / 1_000_000).toFixed(2)}M L`,
        subtext: `${fillPct}% cap • ${activeTanks.length} tanks`,
      },
      {
        id: 'marine',
        label: 'Tanker Pipeline',
        targetView: 'marine',
        status: upcomingShipments.some(s => s.ullageRisk) ? 'WARN' : 'LIVE',
        metric: nextShip ? `ETA ${nextShip.etaDays}d` : 'No Vessel',
        subtext: nextShip ? `${nextShip.vessel} (${(nextShip.quantityLiters / 1_000_000).toFixed(1)}M L)` : 'Schedule tanker',
      },
      {
        id: 'intoplane',
        label: 'Into-Plane Ops',
        targetView: 'intoplane',
        status: todayFuelDelaysCount > 0 ? 'WARN' : 'LIVE',
        metric: `${(todayDeliveredLiters / 1000).toFixed(1)}k L`,
        subtext: `${completedCount} done • ${queuedCount} queued`,
      },
      {
        id: 'schedule',
        label: 'Live FIDS & Sched',
        targetView: 'schedule',
        status: todayScheduleSwapsCount > 0 ? 'WARN' : 'LIVE',
        metric: `${liveFlightDemandFeed.length} Flights`,
        subtext: todayScheduleSwapsCount > 0 ? `${todayScheduleSwapsCount} swaps/adds` : 'Synced live',
      },
      {
        id: 'equipment',
        label: 'Fleet & Bridging',
        targetView: 'equipment',
        status: bottleneckSeverity === 'CRITICAL' ? 'CRIT' : bottleneckSeverity === 'ELEVATED' ? 'WARN' : 'LIVE',
        metric: `${operationalDispensersCount} HD / ${operationalRefuellersCount} RF`,
        subtext: `${(mobileUsableStock / 1000).toFixed(0)}k L onboard`,
      },
      {
        id: 'briefing',
        label: 'Shift & Delays',
        targetView: 'briefing',
        status: todayFuelDelaysCount > 0 ? 'WARN' : 'LIVE',
        metric: `${activeShiftCrewCount} Crew`,
        subtext: todayFuelDelaysCount > 0 ? `${todayFuelDelaysCount} Code-31 delay` : '0 fuel delays',
      },
      {
        id: 'finance',
        label: 'Commercial / PR',
        targetView: 'finance',
        status: commercialProjection.lowBalanceCustomers.length > 0 ? 'WARN' : 'LIVE',
        metric: `$${(commercialProjection.projectedDailyRevenueUsd / 1000).toFixed(0)}k/d`,
        subtext: commercialProjection.lowBalanceCustomers.length > 0
          ? `${commercialProjection.lowBalanceCustomers.length} low-bal accts`
          : `${commercialProjection.openPRsCount} open PRs`,
      },
    ];
  }, [
    upcomingShipments,
    totalCapacity,
    bulkGrossStock,
    mobileUsableStock,
    liveFlightDemandFeed,
    daysStockWillLast,
    serviceTankStatus,
    totalUsableStock,
    activeTanks.length,
    todayFuelDelaysCount,
    todayDeliveredLiters,
    todayScheduleSwapsCount,
    bottleneckSeverity,
    operationalDispensersCount,
    operationalRefuellersCount,
    activeShiftCrewCount,
    commercialProjection,
  ]);

  // ── 13. Proactive Threshold Alert Engine ──
  const proactiveAlerts = useMemo((): ProactiveForecastAlert[] => {
    const alerts: ProactiveForecastAlert[] = [];

    if (daysStockWillLast < 14) {
      alerts.push({
        id: 'crit-stock-cover',
        severity: 'critical',
        category: 'STOCK',
        title: `Critical Stock Cover: ${daysStockWillLast} Days Remaining`,
        message: `${selectedFuelType} usable stock breaches safety reserve on ${criticalDateStr}. Expedite tanker delivery or raise immediate Procurement PR.`,
        actionLabel: 'Raise Procurement PR',
        canRaisePR: true,
        canBroadcast: true,
        recommendedQty: recommendedOrderVolume || Math.round(effectiveDailyBurnRate * 15),
      });
    } else if (daysStockWillLast < 22) {
      alerts.push({
        id: 'warn-stock-cover',
        severity: 'warning',
        category: 'STOCK',
        title: `Stock Cover Below 22-Day Policy (${daysStockWillLast} Days)`,
        message: `Projected ${horizonDays}d window requires ${(recommendedOrderVolume / 1_000_000).toFixed(2)}M L additional replenishment to preserve safe buffer.`,
        actionLabel: 'Raise PR',
        canRaisePR: true,
        canBroadcast: true,
        recommendedQty: recommendedOrderVolume || Math.round(effectiveDailyBurnRate * 10),
      });
    }

    if (activeServiceTank && serviceTankStatus === 'CRITICAL_SWITCH_DUE') {
      alerts.push({
        id: 'crit-service-tank',
        severity: 'critical',
        category: 'SERVICE_TANK',
        title: `Hydrant Service Tank Switch Due (${activeServiceTank.name})`,
        message: `Only ${serviceTankHoursRemaining}h (${(serviceTankUsable / 1000).toFixed(0)}k L usable) remaining${projectedSwitchHour ? ` — projected switch at ${projectedSwitchHour} MVT` : ''}. Prepare standby tank settling/water check.`,
        actionLabel: 'Open Tank Farm',
        targetView: 'stock',
        canBroadcast: true,
      });
    }

    const ullageRiskShipment = upcomingShipments.find(s => s.ullageRisk);
    if (ullageRiskShipment) {
      alerts.push({
        id: `ullage-risk-${ullageRiskShipment.id}`,
        severity: 'warning',
        category: 'ULLAGE',
        title: `Tanker Ullage Overflow Risk: ${ullageRiskShipment.vessel}`,
        message: `Parcel ${(ullageRiskShipment.quantityLiters / 1_000_000).toFixed(2)}M L arriving in ${ullageRiskShipment.etaDays}d exceeds projected farm ullage (${((ullageRiskShipment.projectedUllageOnArrival || 0) / 1_000_000).toFixed(2)}M L).`,
        actionLabel: 'Open Tanker Ops',
        targetView: 'marine',
        canBroadcast: true,
      });
    }

    if (isFleetBottleneck) {
      alerts.push({
        id: 'fleet-bottleneck',
        severity: bottleneckSeverity === 'CRITICAL' ? 'critical' : 'warning',
        category: 'FLEET',
        title: bowserBridgingDeficitNext6h > 0 ? 'Refueller Bowser Bridging Deficit' : 'Peak Turnaround Fleet Bottleneck',
        message: bottleneckMessage,
        actionLabel: bowserBridgingDeficitNext6h > 0 ? 'Open Bridging' : 'Open Equipment',
        targetView: bowserBridgingDeficitNext6h > 0 ? 'bridging' : 'equipment',
        canBroadcast: true,
      });
    }

    if (todayScheduleSwapsCount > 0) {
      alerts.push({
        id: 'sched-swaps',
        severity: 'info',
        category: 'SCHEDULE',
        title: `${todayScheduleSwapsCount} Live Aircraft Swaps / Unscheduled Additions`,
        message: `Live FIDS diverges from uploaded Master Schedule. Forecast uplift estimates have auto-adjusted to live aircraft types.`,
        actionLabel: 'Inspect Schedule',
        targetView: 'schedule',
      });
    }

    if (commercialProjection.lowBalanceCustomers.length > 0) {
      const top = commercialProjection.lowBalanceCustomers[0];
      alerts.push({
        id: `fin-low-bal-${top.id}`,
        severity: 'warning',
        category: 'FINANCE',
        title: `Advance Account Watch: ${top.name} (${top.coverageDays}d cover)`,
        message: `${commercialProjection.lowBalanceCustomers.length} advance customer account(s) hold less than 5 days of projected fuel sales balance.`,
        actionLabel: 'Open Finance',
        targetView: 'finance',
      });
    }

    return alerts;
  }, [
    daysStockWillLast,
    selectedFuelType,
    criticalDateStr,
    recommendedOrderVolume,
    effectiveDailyBurnRate,
    horizonDays,
    activeServiceTank,
    serviceTankStatus,
    serviceTankHoursRemaining,
    serviceTankUsable,
    projectedSwitchHour,
    upcomingShipments,
    isFleetBottleneck,
    bottleneckSeverity,
    bowserBridgingDeficitNext6h,
    bottleneckMessage,
    todayScheduleSwapsCount,
    commercialProjection.lowBalanceCustomers,
  ]);

  // ── 14. Bidirectional Cross-Module Actions ──
  const handleRecalculate = useCallback(async () => {
    setIsRecalculating(true);
    try {
      await Promise.allSettled([
        refreshData ? refreshData() : Promise.resolve(),
        refreshExternalFlights ? refreshExternalFlights() : Promise.resolve(),
        refreshSupplementaryLogs ? refreshSupplementaryLogs() : Promise.resolve(),
        loadAnalyticsBaseline(true),
        serverTimeService.syncWithServer(),
      ]);
    } catch (err) {
      console.warn('[RealtimeForecastEngine] Recalculate refresh error:', err);
    } finally {
      setTimeout(() => setIsRecalculating(false), 350);
    }
  }, [refreshData, refreshExternalFlights, refreshSupplementaryLogs, loadAnalyticsBaseline]);

  const raiseProcurementPR = useCallback((quantityLiters: number, plattsRate = 88.5): { success: boolean; message: string } => {
    const qty = Math.max(10000, Math.round(quantityLiters));
    if (!financeContext?.createProcurementPR) {
      return { success: false, message: 'Finance procurement module is unavailable.' };
    }
    financeContext.createProcurementPR(selectedFuelType, qty, plattsRate);
    void createAlert({
      severity: 'medium',
      alertType: 'FORECAST_PR_RAISED',
      message: `Procurement PR raised from Live Forecast: ${qty.toLocaleString()} L ${selectedFuelType} @ Platts $${plattsRate}/bbl.`,
      timestamp: serverTimeService.getServerIso(),
      acknowledged: false,
      targetRole: UserRole.FINANCE,
    });
    return {
      success: true,
      message: `Procurement PR created for ${qty.toLocaleString()} L (${selectedFuelType}) and synced with Finance.`,
    };
  }, [financeContext, selectedFuelType, createAlert]);

  const broadcastForecastAlert = useCallback(async (
    title: string,
    message: string,
    severity: 'medium' | 'warning' | 'critical' = 'warning',
    targetRole?: UserRole
  ): Promise<boolean> => {
    if (!createAlert) return false;
    return await createAlert({
      severity,
      alertType: 'FORECAST_ADVISORY',
      message: `[FORECAST] ${title}: ${message}`,
      timestamp: serverTimeService.getServerIso(),
      acknowledged: false,
      targetRole,
    });
  }, [createAlert]);

  // ── 15. CSV & JSON Telemetry Exports ──
  const exportForecastCSV = useCallback(() => {
    const headers = [
      'DAY',
      'DATE_MVT',
      'PROJECTED_USABLE_STOCK_L',
      'BASELINE_STOCK_L',
      'SAFE_BUFFER_THRESHOLD_L',
      'PROJECTED_DAILY_DEMAND_L',
      'SCHEDULED_SHIPMENT_INFLOW_L',
      'HISTORICAL_TREND_L',
    ];
    const rows = simulationData.map(p => [
      p.day,
      p.date,
      p.stockLevel,
      p.baselineStockLevel,
      p.threshold,
      p.dailyDemand,
      p.shipmentInflow,
      p.historicalLevel,
    ]);
    const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `MACL_Live_Forecast_${selectedFuelType}_${todayStr}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, [simulationData, selectedFuelType, todayStr]);

  const exportForecastJSON = useCallback(() => {
    const payload = {
      serverTimestampUtc: serverTimeService.getServerIso(),
      maldivesDate: todayStr,
      maldivesTime: serverClock.mvtTimeWithSeconds,
      baselineSource,
      fuelType: selectedFuelType,
      horizonDays,
      whatIf: { demandSurgePercent, vesselDelayDays, extraChartersPerDay, isolatedTankIds },
      inventory: {
        totalUsableStock,
        bulkGrossStock,
        bulkUsableStock,
        mobileUsableStock,
        deadStockVolume,
        recoveryTankVolume,
        ullageVolume,
      },
      burnRates: {
        effectiveDailyBurnRate,
        nominalDailyBurnRate,
        historicalDailyBurnRate,
        todayDeliveredLiters,
        todayRemainingScheduledLiters,
      },
      autonomy: {
        daysStockWillLast,
        baselineDaysStockWillLast,
        daysToCritical,
        criticalDateStr,
        recommendedOrderVolume,
      },
      proactiveAlerts,
      intradayHourlyCurve,
      hourlyBottleneckMatrix,
      simulation: simulationData,
      shipments: upcomingShipments,
      commercialProjection,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `MACL_Live_Forecast_${selectedFuelType}_${todayStr}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, [
    todayStr,
    serverClock.mvtTimeWithSeconds,
    baselineSource,
    selectedFuelType,
    horizonDays,
    demandSurgePercent,
    vesselDelayDays,
    extraChartersPerDay,
    isolatedTankIds,
    totalUsableStock,
    bulkGrossStock,
    bulkUsableStock,
    mobileUsableStock,
    deadStockVolume,
    recoveryTankVolume,
    ullageVolume,
    effectiveDailyBurnRate,
    nominalDailyBurnRate,
    historicalDailyBurnRate,
    todayDeliveredLiters,
    todayRemainingScheduledLiters,
    daysStockWillLast,
    baselineDaysStockWillLast,
    daysToCritical,
    criticalDateStr,
    recommendedOrderVolume,
    proactiveAlerts,
    intradayHourlyCurve,
    hourlyBottleneckMatrix,
    simulationData,
    upcomingShipments,
    commercialProjection,
  ]);

  return {
    serverClock,
    lastTelemetrySyncAt,
    baselineSource,
    analyticsBaseline,
    selectedFuelType,
    setSelectedFuelType: handleSetFuelType,
    demandSurgePercent,
    setDemandSurgePercent,
    vesselDelayDays,
    setVesselDelayDays,
    extraChartersPerDay,
    setExtraChartersPerDay,
    isolatedTankIds,
    toggleIsolatedTank,
    resetWhatIf,
    hasActiveWhatIf,
    burnRateInput,
    setBurnRateInput,
    customReserveInput,
    setCustomReserveInput,
    horizonDays,
    setHorizonDays,
    forecastDaysCount,
    setForecastDaysCount,
    predictionModelMode,
    setPredictionModelMode,
    forecastCategoryFilter,
    setForecastCategoryFilter,
    isRecalculating,
    handleRecalculate,
    modulePulse,
    proactiveAlerts,
    bulkGrossStock,
    bulkUsableStock,
    deadStockVolume,
    recoveryTankVolume,
    mobileUsableStock,
    totalUsableStock,
    totalCapacity,
    ullageVolume,
    activeTanks,
    activeRefuellers,
    activeServiceTank,
    serviceTankUsable,
    serviceTankGross,
    serviceTankCapacity,
    serviceTankPercent,
    serviceTankHoursRemaining,
    projectedSwitchHour,
    serviceTankStatus,
    todayIntoPlane,
    todaySeaplane,
    todayMarineLoading,
    todayFillingStation,
    todayBridgingInternal,
    todayBridgingTrips,
    todayMpdSales,
    todayTotalDelivered,
    nominalDailyBurnRate,
    effectiveDailyBurnRate,
    historicalDailyBurnRate,
    safeReserveThreshold,
    todayDeliveredLiters,
    todayRemainingScheduledLiters,
    todayProjectedTotal,
    todayProgressPercent,
    intradayHourlyCurve,
    liveFlightDemandFeed,
    todayScheduleSwapsCount,
    upcomingFlightsNext6h,
    upcomingDemandNext6h,
    upcomingHydrantFlightsNext6h,
    upcomingRefuellerFlightsNext6h,
    upcomingRefuellerDemandNext6h,
    bowserBridgingDeficitNext6h,
    operationalRefuellersCount,
    operationalDispensersCount,
    totalFleetUnitsReady,
    activeShiftCrewCount,
    todayFuelDelaysCount,
    isFleetBottleneck,
    bottleneckSeverity,
    bottleneckMessage,
    hourlyBottleneckMatrix,
    upcomingShipments,
    simulationData,
    daysStockWillLast,
    baselineDaysStockWillLast,
    daysToCritical,
    criticalDateStr,
    recommendedOrderVolume,
    coverageRatio,
    predictiveScheduleData,
    commercialProjection,
    raiseProcurementPR,
    broadcastForecastAlert,
    exportForecastCSV,
    exportForecastJSON,
  };
}
