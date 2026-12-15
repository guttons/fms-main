import { useState, useMemo, useCallback, useEffect } from 'react';
import { useOperationalData } from '../context/OperationalDataContext';
import { serverTimeService } from '../services/serverTimeService';
import { useServerClock } from './useServerClock';
import { api } from '../services/apiClient';
import { scheduleImportService } from '../services/scheduleImportService';
import {
  HISTORICAL_CHANNEL_DAILY_DEFAULTS,
  lookupHistoricalBacklogUplift,
} from '../services/historicalUpliftBaselines';
import {
  ProjectionPeriod,
  NonScheduledChannelKey,
  SingleDayProjectionMode,
  ChannelProjectionSetting,
  SingleDayProjectionEntry,
  ForecastManualProjections,
  getChannelRecurringDailyLiters,
  resolveChannelLitersForDate,
  loadCachedManualProjections,
  fetchRemoteManualProjections,
  saveManualProjectionsAndSync,
  subscribeManualProjections,
} from '../services/forecastProjectionService';
import {
  isRouteDomestic,
  isDepartureFuelingLeg,
  getPrimaryEndpointAirport,
  isScheduleExpired,
} from '../utils/airportClassification';
import {
  FuelType,
  EquipmentType,
  EquipmentStatus,
  Tank,
  Equipment,
  FlightJob,
  isDomesticFlight,
  isAdhocFlight,
} from '../types';

export type {
  ProjectionPeriod,
  NonScheduledChannelKey,
  SingleDayProjectionMode,
  ChannelProjectionSetting,
  SingleDayProjectionEntry,
  ForecastManualProjections,
};

export interface DailySimulationPoint {
  day: string;
  dayIndex: number;
  date: string;
  dateShort: string;
  stockLevel: number;          // P50 Expected Usable Stock
  stockP90: number;            // P90 High-Demand Stress Lower Bound
  stockP10: number;            // P10 Low-Demand Upper Bound
  confidenceBand: [number, number];
  baselineStockLevel: number;
  threshold: number;
  ullageCeiling: number;
  dailyDemand: number;
  intDemand: number;
  domDemand: number;
  seaplaneDemand: number;
  marineDemand: number;
  adhocDemand: number;
  shipmentInflow: number;
  shipmentLabel?: string;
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
  route: string;
  endpointAirport: string;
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
  category: 'STOCK' | 'SERVICE_TANK' | 'ULLAGE' | 'FLEET' | 'QC' | 'SCHEDULE' | 'DELAY';
  title: string;
  message: string;
  actionLabel: string;
  targetView?: string;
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
  projectedUllageOnArrival: number;
  ullageRisk: boolean;
}

export interface TankFarmZoneSummary {
  zone: string;
  tankCount: number;
  grossLiters: number;
  deadStockLiters: number;
  usableLiters: number;
  capacityLiters: number;
  ullageLiters: number;
  fillPercent: number;
}

export interface NffMainTankItem {
  id: string;
  name: string;
  capacityLiters: number;
  grossLiters: number;
  deadStockLiters: number;
  usableLiters: number;
  ullageLiters: number;
  fillPercent: number;
  isServiceTank: boolean;
  isIsolated: boolean;
}

export interface NffUllageSummary {
  capacityLiters: number;
  grossLiters: number;
  deadStockLiters: number;
  usableLiters: number;
  ullageLiters: number;
  fillPercent: number;
  freePercent: number;
  tankCount: number;
  tanks: NffMainTankItem[];
}

export interface ProjectedSalesSummary {
  dailyAvgLiters: number;
  next7DaysLiters: number;
  next14DaysLiters: number;
  next30DaysLiters: number;
  next7DaysMt: number;
  next30DaysMt: number;
}

export interface TopAirlineForecastRow {
  airline: string;
  scope: 'INT' | 'DOM';
  totalFlights: number;
  avgDailyFlights: number;
  avgPerFlightLiters: number;
  totalUpliftLiters: number;
  avgDailyUpliftLiters: number;
  sharePercent: number;
}

export interface ForecastAccuracyMetrics {
  wapePercent: number | null;
  biasPercent: number | null;
  evaluatedFlights: number;
  rating: 'EXCELLENT' | 'GOOD' | 'WATCH' | 'PENDING';
}

export interface DailyDemandChannelBreakdown {
  intScheduled: number;
  domScheduled: number;
  seaplane: number;
  marineLoading: number;
  adhocMovements: number;
  totalDailyForecast: number;
}

export interface ForecastAnalyticsBaseline {
  windowDays: number;
  generatedAt: string;
  flightAverages180d?: Record<string, number>;
  jetA1: {
    dailyAverage: number;
    avg7d: number;
    avg30d: number;
    daysObserved: number;
    stdDev30d?: number;
    dowFactors?: number[];
    hourlyProfile: number[];
    byDay: Array<{ date: string; liters: number; flights: number }>;
  };
  diesel: { dailyAverage: number; daysObserved: number; byDay: Array<{ date: string; liters: number }> };
  petrol: { dailyAverage: number; daysObserved: number; byDay: Array<{ date: string; liters: number }> };
  bridging: { dailyAverage: number; avgDailyTrips: number };
  channelDailyAvg30d?: {
    INT: number;
    DOM: number;
    SEAPLANE: number;
    MARINE: number;
    ADHOC?: number;
    BRIDGING: number;
    DIESEL_STATION: number;
    PETROL_STATION: number;
  };
}

export interface PredictiveScheduleDayRow {
  date: string;
  dateShort: string;
  dayName: string;
  scheduledFlightCount: number;
  intFlightCount: number;
  domFlightCount: number;
  predictedScheduleUplift: number;
  historicalBaselineUplift: number;
  blendedEstimateUplift: number;
  intBlendedUplift: number;
  domBlendedUplift: number;
  seaplaneUplift: number;
  marineUplift: number;
  adhocUplift: number;
  totalAirportUplift: number;
  hasSingleDayProjection?: boolean;
  singleDayNotes?: string[];
  airlineBreakdown: { airline: string; flightCount: number; estimatedUplift: number; scope?: 'INT' | 'DOM' }[];
}

export interface RealtimeForecastEngineResult {
  // Server Clock & Sync
  serverClock: ReturnType<typeof useServerClock>;
  lastTelemetrySyncAt: string;
  baselineSource: 'BIGQUERY_LIVE' | 'LOCAL_LOGS' | 'SCHEDULE_MODEL' | 'FALLBACK_MODEL';
  analyticsBaseline: ForecastAnalyticsBaseline | null;
  activeSchedulesCount: number;
  expiredSchedulesCount: number;
  activeDepartureLegsCount: number;
  activeIntSchedulesCount: number;
  activeDomSchedulesCount: number;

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

  // Persistent Non-Scheduled Projections (Admin-managed in System Settings → Flight Schedules)
  manualProjections: ForecastManualProjections;
  upcomingSingleDayProjections: SingleDayProjectionEntry[];
  updateManualProjection: (
    channel: NonScheduledChannelKey,
    patch: Partial<ChannelProjectionSetting>
  ) => void;
  autoMarineDailyAvg: number;
  autoAdhocDailyAvg: number;
  autoSeaplaneDailyAvg: number;
  effectiveMarineDailyAvg: number;
  effectiveAdhocDailyAvg: number;
  effectiveSeaplaneDailyAvg: number;

  // Cross-Module Pulse & Advisory Alerts (Zero Finance Connection)
  modulePulse: ModulePulseItem[];
  proactiveAlerts: ProactiveForecastAlert[];

  // Usable Inventory & NFF Main Tanks Ullage (JIG / IATA Standard)
  bulkGrossStock: number;
  bulkUsableStock: number;
  deadStockVolume: number;
  recoveryTankVolume: number;
  mobileUsableStock: number;
  totalUsableStock: number;
  totalCapacity: number;
  ullageVolume: number;
  nffSummary: NffUllageSummary;
  activeTanks: Tank[];
  activeRefuellers: Equipment[];
  tankFarmBreakdown: TankFarmZoneSummary[];

  // Service Tank Autonomy
  activeServiceTank: Tank | null;
  serviceTankUsable: number;
  serviceTankGross: number;
  serviceTankCapacity: number;
  serviceTankPercent: number;
  serviceTankHoursRemaining: number;
  projectedSwitchHour: string | null;
  serviceTankStatus: 'HEALTHY' | 'MODERATE' | 'CRITICAL_SWITCH_DUE';

  // Multi-Stream Burn Rates & Projected Coming Sales
  todayIntoPlane: number;
  todaySeaplane: number;
  todayMarineLoading: number;
  todayFillingStation: number;
  todayBridgingInternal: number;
  todayBridgingTrips: number;
  todayTotalDelivered: number;
  nominalDailyBurnRate: number;
  effectiveDailyBurnRate: number;
  historicalDailyBurnRate: number;
  dailyDemandBreakdown: DailyDemandChannelBreakdown;
  projectedSales: ProjectedSalesSummary;
  safeReserveThreshold: number;
  safeReserveDays: number;
  forecastAccuracy: ForecastAccuracyMetrics;

  // Intraday Demand Progress & 24h Curve
  todayDeliveredLiters: number;
  todayRemainingScheduledLiters: number;
  todayProjectedTotal: number;
  todayProgressPercent: number;
  intradayHourlyCurve: IntradayHourlyPoint[];
  liveFlightDemandFeed: LiveFlightDemandItem[];
  todayScheduleSwapsCount: number;

  // Turnaround, Fleet, QC, Crew & Delay Readiness
  upcomingFlightsNext6h: number;
  upcomingDemandNext6h: number;
  upcomingHydrantFlightsNext6h: number;
  upcomingRefuellerFlightsNext6h: number;
  upcomingRefuellerDemandNext6h: number;
  bowserBridgingDeficitNext6h: number;
  operationalRefuellersCount: number;
  operationalDispensersCount: number;
  totalFleetUnitsReady: number;
  qcHeldUnitIds: string[];
  activeShiftCrewCount: number;
  todayFuelDelaysCount: number;
  isFleetBottleneck: boolean;
  bottleneckSeverity: 'NORMAL' | 'ELEVATED' | 'CRITICAL';
  bottleneckMessage: string;
  hourlyBottleneckMatrix: HourlyBottleneckSlot[];

  // Replenishment Pipeline (Upcoming Active Vessels Only — Excludes Past Arrivals)
  upcomingShipments: UnifiedForecastShipment[];
  pastShipmentsHiddenCount: number;

  // Multi-Day Simulation & P10/P50/P90 Risk Envelope
  simulationData: DailySimulationPoint[];
  daysStockWillLast: number;
  p90DaysStockWillLast: number;
  baselineDaysStockWillLast: number;
  daysToCritical: number;
  criticalDateStr: string;
  p90CriticalDateStr: string;
  recommendedOrderVolume: number;
  recommendedOrderMt: number;
  litersPerMt: number;
  coverageRatio: number;

  // Predictive Schedule Horizon & Top Airlines Summary
  predictiveScheduleData: PredictiveScheduleDayRow[];
  topAirlinesSummary: TopAirlineForecastRow[];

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

// ASTM D1250 nominal liters per metric ton at 15°C
const LITERS_PER_MT: Record<FuelType, number> = {
  [FuelType.JET_A1]: 1270,
  [FuelType.DIESEL]: 1190,
  [FuelType.PETROL]: 1350,
};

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

function formatShortDate(isoDate: string): string {
  if (!isoDate || isoDate.length < 10) return isoDate;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const m = parseInt(isoDate.slice(5, 7), 10);
  const d = parseInt(isoDate.slice(8, 10), 10);
  return `${d} ${months[Math.max(0, Math.min(11, m - 1))]}`;
}

function isNffMainJetTank(t: Tank): boolean {
  if (!t || t.type !== FuelType.JET_A1) return false;
  if (t.id === 'tk106' || t.name.toLowerCase().includes('recovery')) return false;
  const idLower = t.id.toLowerCase();
  const nameUpper = t.name.toUpperCase();
  return idLower === 'tk101' || idLower === 'tk102' || idLower === 'tk103' || nameUpper.includes('NFF');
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
    qcEquipmentChecks = [],
    qcSamplingLogs = [],
    serviceTankId = 'tk101',
    lastTelemetrySyncAt,
    getPredictiveUpliftForecast,
    crossCheckDailyFlights,
    refreshData,
    refreshExternalFlights,
    refreshSupplementaryLogs,
  } = useOperationalData();

  // ── 1. Real BigQuery Historical Baseline + Persistent Non-Scheduled Projections ──
  const [analyticsBaseline, setAnalyticsBaseline] = useState<ForecastAnalyticsBaseline | null>(() => {
    try {
      const cached = localStorage.getItem('fms_forecast_analytics_baseline_v1');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed && parsed.jetA1) return parsed;
      }
    } catch {}
    return null;
  });
  const [manualProjections, setManualProjections] = useState<ForecastManualProjections>(() => loadCachedManualProjections());

  const loadAnalyticsBaseline = useCallback(async (force = false) => {
    try {
      const data = await api.analytics.getForecastBaseline(30, force);
      if (data && data.jetA1) {
        setAnalyticsBaseline(data);
        try {
          localStorage.setItem('fms_forecast_analytics_baseline_v1', JSON.stringify(data));
        } catch {}
      }
    } catch (err) {
      console.warn('[RealtimeForecastEngine] BigQuery baseline fetch skipped:', err);
    }
  }, []);

  const loadManualProjections = useCallback(async () => {
    try {
      const remote = await fetchRemoteManualProjections();
      if (remote) {
        setManualProjections(remote);
      }
    } catch {}
  }, []);

  const updateManualProjection = useCallback((
    channel: NonScheduledChannelKey,
    patch: Partial<ChannelProjectionSetting>
  ) => {
    setManualProjections(prev => {
      const next: ForecastManualProjections = {
        ...prev,
        [channel]: { ...prev[channel], ...patch },
        updatedAt: serverTimeService.getServerIso(),
      };
      void saveManualProjectionsAndSync(next);
      return next;
    });
  }, []);

  useEffect(() => {
    void loadAnalyticsBaseline(false);
    void loadManualProjections();
    void refreshSupplementaryLogs?.();
    const unsubProjections = subscribeManualProjections(next => {
      setManualProjections(next);
    });
    const bqTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void loadAnalyticsBaseline(false);
    }, 5 * 60 * 1000);
    const opsTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void refreshSupplementaryLogs?.();
    }, 60 * 1000);
    return () => {
      unsubProjections();
      clearInterval(bqTimer);
      clearInterval(opsTimer);
    };
  }, [loadAnalyticsBaseline, loadManualProjections, refreshSupplementaryLogs]);

  // ── 2. Controls & Scenario State ──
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

  const litersPerMt = LITERS_PER_MT[selectedFuelType] || 1270;

  // Destination-classified master schedule counts (automatically excludes expired schedules!)
  const {
    activeSchedulesCount,
    expiredSchedulesCount,
    activeDepartureLegsCount,
    activeIntSchedulesCount,
    activeDomSchedulesCount,
  } = useMemo(() => {
    const all = internationalSchedules || [];
    let expiredCnt = 0;
    const activeValid = all.filter(s => {
      if (!s) return false;
      if (isScheduleExpired(s, todayStr)) {
        expiredCnt += 1;
        return false;
      }
      return s.isActive !== false;
    });
    const depLegs = activeValid.filter(s => isDepartureFuelingLeg(s));
    let intCnt = 0;
    let domCnt = 0;
    depLegs.forEach(s => {
      if (isRouteDomestic({ origin: s.origin, destination: s.destination, isDomestic: s.isDomestic, flightNumber: s.flightNumber, airlineName: s.airlineName })) {
        domCnt += 1;
      } else {
        intCnt += 1;
      }
    });
    return {
      activeSchedulesCount: activeValid.length,
      expiredSchedulesCount: expiredCnt,
      activeDepartureLegsCount: depLegs.length,
      activeIntSchedulesCount: intCnt,
      activeDomSchedulesCount: domCnt,
    };
  }, [internationalSchedules, todayStr]);

  // Compute local flight log rolling averages by channel
  const localLogAverages = useMemo(() => {
    const byDayJet: Record<string, number> = {};
    const byDaySeaplane: Record<string, number> = {};
    const byDayMarine: Record<string, number> = {};
    const byDayAdhoc: Record<string, number> = {};
    const byDayDiesel: Record<string, number> = {};
    const byDayPetrol: Record<string, number> = {};

    (flightLogs || []).forEach(log => {
      if (isVoidOrCancelledLog(log)) return;
      const d = getLogMvtDate(log);
      if (!d) return;
      const vol = Number(log.volume || (log as any).volumeLiters || 0);
      if (vol <= 0) return;
      const cat = String(log.logType || (log as any).category || '').toUpperCase();
      const fnUpper = String(log.flightNumber || '').trim().toUpperCase();
      if (cat === 'BRIDGING') return;
      if (cat === 'FILLING_STATION' || cat === 'AFS' || fnUpper.startsWith('GROUND-')) {
        if (fnUpper.includes('PETROL') || String(log.remarks || '').toUpperCase().includes('PETROL')) {
          byDayPetrol[d] = (byDayPetrol[d] || 0) + vol;
        } else {
          byDayDiesel[d] = (byDayDiesel[d] || 0) + vol;
        }
      } else {
        byDayJet[d] = (byDayJet[d] || 0) + vol;
        if (cat === 'SEAPLANE' || fnUpper.startsWith('SEAPLANE')) {
          byDaySeaplane[d] = (byDaySeaplane[d] || 0) + vol;
        } else if (cat === 'MARINE' || cat === 'MARINE_LOADING' || fnUpper.startsWith('VESSEL-') || fnUpper.startsWith('MARINE')) {
          byDayMarine[d] = (byDayMarine[d] || 0) + vol;
        } else if (log.isAdhoc || !fnUpper || fnUpper === 'N/A' || fnUpper === '-') {
          byDayAdhoc[d] = (byDayAdhoc[d] || 0) + vol;
        }
      }
    });

    const avgOf = (map: Record<string, number>) => {
      const vals = Object.values(map).filter(v => v > 0);
      if (vals.length === 0) return 0;
      return Math.round(vals.reduce((s, v) => s + v, 0) / vals.length);
    };

    const jetVals = Object.values(byDayJet).filter(v => v > 0);
    const jetMean = avgOf(byDayJet);
    const jetStdDev = jetVals.length >= 3 && jetMean > 0
      ? Math.round(Math.sqrt(jetVals.reduce((acc, v) => acc + Math.pow(v - jetMean, 2), 0) / jetVals.length))
      : 0;

    // Day-of-week (0=Mon .. 6=Sun) historical Seaplane averages for realistic daily variation
    const seaDowSums = [0, 0, 0, 0, 0, 0, 0];
    const seaDowCounts = [0, 0, 0, 0, 0, 0, 0];
    Object.entries(byDaySeaplane).forEach(([dStr, vol]) => {
      if (vol <= 0 || dStr.length < 10) return;
      const jsDay = new Date(`${dStr}T12:00:00Z`).getUTCDay();
      const dowIdx = jsDay === 0 ? 6 : jsDay - 1;
      seaDowSums[dowIdx] += vol;
      seaDowCounts[dowIdx] += 1;
    });
    const seaOverallMean = avgOf(byDaySeaplane);
    const seaObservedDows = seaDowCounts.filter(c => c > 0).length;
    const seaplaneDowFactors = seaOverallMean > 0 && seaObservedDows >= 4
      ? seaDowSums.map((sum, idx) => {
          if (seaDowCounts[idx] === 0) return 1;
          const rawRatio = (sum / seaDowCounts[idx]) / seaOverallMean;
          return Math.max(0.75, Math.min(1.30, rawRatio));
        })
      : null;

    return {
      jetA1: jetMean,
      jetDays: jetVals.length,
      jetStdDev,
      seaplane: seaOverallMean,
      seaplaneDowFactors,
      marine: avgOf(byDayMarine),
      adhoc: avgOf(byDayAdhoc),
      diesel: avgOf(byDayDiesel),
      petrol: avgOf(byDayPetrol),
    };
  }, [flightLogs]);

  // Effective daily rates for Marine Loading, Ad-Hoc Movements, and Seaplane (Auto vs Management Manual Total)
  const autoMarineDailyAvg = useMemo(() => {
    if (selectedFuelType !== FuelType.JET_A1) return 0;
    const bqVal = analyticsBaseline?.channelDailyAvg30d?.MARINE || 0;
    if (bqVal > 0) return Math.round(bqVal);
    if (localLogAverages.marine > 0) return localLogAverages.marine;
    return HISTORICAL_CHANNEL_DAILY_DEFAULTS.MARINE_LOADING;
  }, [selectedFuelType, analyticsBaseline, localLogAverages.marine]);

  const autoAdhocDailyAvg = useMemo(() => {
    if (selectedFuelType !== FuelType.JET_A1) return 0;
    const bqVal = analyticsBaseline?.channelDailyAvg30d?.ADHOC || 0;
    if (bqVal > 0) return Math.round(bqVal);
    if (localLogAverages.adhoc > 0) return localLogAverages.adhoc;
    return HISTORICAL_CHANNEL_DAILY_DEFAULTS.ADHOC;
  }, [selectedFuelType, analyticsBaseline, localLogAverages.adhoc]);

  const autoSeaplaneDailyAvg = useMemo(() => {
    if (selectedFuelType !== FuelType.JET_A1) return 0;
    const bqVal = analyticsBaseline?.channelDailyAvg30d?.SEAPLANE || 0;
    if (bqVal > 0) return Math.round(bqVal);
    if (localLogAverages.seaplane > 0) return localLogAverages.seaplane;
    return HISTORICAL_CHANNEL_DAILY_DEFAULTS.SEAPLANE;
  }, [selectedFuelType, analyticsBaseline, localLogAverages.seaplane]);

  const effectiveMarineDailyAvg = useMemo(() => {
    if (selectedFuelType !== FuelType.JET_A1) return 0;
    return getChannelRecurringDailyLiters(manualProjections.marineLoading, autoMarineDailyAvg);
  }, [selectedFuelType, manualProjections.marineLoading, autoMarineDailyAvg]);

  const effectiveAdhocDailyAvg = useMemo(() => {
    if (selectedFuelType !== FuelType.JET_A1) return 0;
    return getChannelRecurringDailyLiters(manualProjections.adhocMovements, autoAdhocDailyAvg);
  }, [selectedFuelType, manualProjections.adhocMovements, autoAdhocDailyAvg]);

  const effectiveSeaplaneDailyAvg = useMemo(() => {
    if (selectedFuelType !== FuelType.JET_A1) return 0;
    return getChannelRecurringDailyLiters(manualProjections.seaplane, autoSeaplaneDailyAvg);
  }, [selectedFuelType, manualProjections.seaplane, autoSeaplaneDailyAvg]);

  const upcomingSingleDayProjections = useMemo(() => {
    return (manualProjections.singleDayProjections || []).filter(e => e.date >= todayStr && e.liters > 0);
  }, [manualProjections.singleDayProjections, todayStr]);

  // Predictive schedule horizon (calibrated with live BigQuery 180d per-flight averages + MACL historical backlog)
  const rawPredictiveScheduleAll = useMemo(() => {
    if (selectedFuelType !== FuelType.JET_A1 || !getPredictiveUpliftForecast) return [];
    return getPredictiveUpliftForecast(
      todayStr,
      Math.max(horizonDays, forecastDaysCount, 30) + 1,
      'ALL',
      analyticsBaseline?.flightAverages180d
    );
  }, [
    selectedFuelType,
    getPredictiveUpliftForecast,
    internationalSchedules,
    flightLogs,
    todayStr,
    horizonDays,
    forecastDaysCount,
    analyticsBaseline?.flightAverages180d,
  ]);

  // Day-of-week Seaplane baseline calculator:
  // Uses historical Seaplane DOW profile when available, otherwise BigQuery airport DOW seasonality
  // or scheduled INT arrival-wave correlation (normalized to mean 1.00 so weekly/monthly totals stay exact).
  const seaplaneDowMultipliers = useMemo((): number[] => {
    const normalize = (arr: number[]) => {
      const mean = arr.reduce((s, v) => s + v, 0) / 7;
      if (mean <= 0) return [1, 1, 1, 1, 1, 1, 1];
      return arr.map(v => Math.max(0.80, Math.min(1.25, v / mean)));
    };

    if (localLogAverages.seaplaneDowFactors && localLogAverages.seaplaneDowFactors.length === 7) {
      return normalize(localLogAverages.seaplaneDowFactors);
    }

    const bqDow = analyticsBaseline?.jetA1?.dowFactors;
    if (bqDow && bqDow.length === 7 && bqDow.some(f => Math.abs(f - 1) > 0.02)) {
      return normalize(bqDow.map(f => 0.5 + 0.5 * f));
    }

    // Derive normalized DOW transfer wave from 14-day scheduled INT traffic (resort transfers mirror INT waves)
    const sample14 = rawPredictiveScheduleAll.slice(0, 14);
    if (sample14.length >= 7) {
      const sums = [0, 0, 0, 0, 0, 0, 0];
      const cnts = [0, 0, 0, 0, 0, 0, 0];
      sample14.forEach(row => {
        const jsDay = new Date(`${row.date}T12:00:00Z`).getUTCDay();
        const idx = jsDay === 0 ? 6 : jsDay - 1;
        const intVal = row.intBlendedUplift ?? row.blendedEstimateUplift ?? 0;
        if (intVal > 0) {
          sums[idx] += intVal;
          cnts[idx] += 1;
        }
      });
      const avgs = sums.map((s, i) => (cnts[i] > 0 ? s / cnts[i] : 0));
      const positive = avgs.filter(v => v > 0);
      if (positive.length >= 4) {
        const overall = positive.reduce((a, b) => a + b, 0) / positive.length;
        const raw = avgs.map(v => (v > 0 && overall > 0 ? 0.55 + 0.45 * (v / overall) : 1));
        return normalize(raw);
      }
    }

    // Maldives resort changeover standard fallback (Fri/Sat/Sun busier, Tue/Wed lighter; mean = 1.00)
    return [0.98, 0.92, 0.93, 0.99, 1.08, 1.11, 0.99];
  }, [localLogAverages.seaplaneDowFactors, analyticsBaseline?.jetA1?.dowFactors, rawPredictiveScheduleAll]);

  const getSeaplaneBaselineForDate = useCallback((dateStr: string): number => {
    if (selectedFuelType !== FuelType.JET_A1 || effectiveSeaplaneDailyAvg <= 0) return 0;
    const jsDay = new Date(`${dateStr}T12:00:00Z`).getUTCDay();
    const dowIdx = jsDay === 0 ? 6 : jsDay - 1;
    const mult = seaplaneDowMultipliers[dowIdx] ?? 1;
    return Math.round(effectiveSeaplaneDailyAvg * mult);
  }, [selectedFuelType, effectiveSeaplaneDailyAvg, seaplaneDowMultipliers]);

  const scheduleAverageDailyJet = useMemo(() => {
    if (selectedFuelType !== FuelType.JET_A1 || rawPredictiveScheduleAll.length === 0) return 0;
    const sample = rawPredictiveScheduleAll.slice(0, 14);
    const activeSample = sample.filter(d => d.blendedEstimateUplift > 0);
    if (activeSample.length === 0) return 0;
    const total14d = activeSample.reduce((sum, d) => {
      const sea = resolveChannelLitersForDate(manualProjections, d.date, 'seaplane', getSeaplaneBaselineForDate(d.date)).liters;
      const mar = resolveChannelLitersForDate(manualProjections, d.date, 'marineLoading', effectiveMarineDailyAvg).liters;
      const adhoc = resolveChannelLitersForDate(manualProjections, d.date, 'adhocMovements', effectiveAdhocDailyAvg).liters;
      return sum + d.blendedEstimateUplift + sea + mar + adhoc;
    }, 0);
    return Math.round(total14d / activeSample.length);
  }, [
    selectedFuelType,
    rawPredictiveScheduleAll,
    manualProjections,
    getSeaplaneBaselineForDate,
    effectiveMarineDailyAvg,
    effectiveAdhocDailyAvg,
  ]);

  const baselineSource: 'BIGQUERY_LIVE' | 'LOCAL_LOGS' | 'SCHEDULE_MODEL' | 'FALLBACK_MODEL' = useMemo(() => {
    if (analyticsBaseline && analyticsBaseline.jetA1.daysObserved >= 1 && analyticsBaseline.jetA1.dailyAverage > 0) {
      return 'BIGQUERY_LIVE';
    }
    if (scheduleAverageDailyJet > 0) {
      return 'SCHEDULE_MODEL';
    }
    if (localLogAverages.jetDays >= 1 && localLogAverages.jetA1 > 0) {
      return 'LOCAL_LOGS';
    }
    return 'FALLBACK_MODEL';
  }, [analyticsBaseline, localLogAverages, scheduleAverageDailyJet]);

  const getNominalBurnRate = useCallback((type: FuelType): number => {
    if (type === FuelType.JET_A1) {
      const hasBq = analyticsBaseline && analyticsBaseline.jetA1.daysObserved >= 3 && analyticsBaseline.jetA1.dailyAverage > 0;
      const ewmaHistorical = hasBq
        ? Math.round(
            analyticsBaseline!.jetA1.avg7d > 0
              ? analyticsBaseline!.jetA1.avg7d * 0.6 + analyticsBaseline!.jetA1.dailyAverage * 0.4
              : analyticsBaseline!.jetA1.dailyAverage
          )
        : localLogAverages.jetDays >= 3 && localLogAverages.jetA1 > 0
        ? localLogAverages.jetA1
        : 0;

      if (predictionModelMode === 'schedule' && scheduleAverageDailyJet > 0) {
        return scheduleAverageDailyJet;
      }
      if (predictionModelMode === 'historical' && ewmaHistorical > 0) {
        return ewmaHistorical;
      }
      // Hybrid Aviation Standard: bottom-up historical-calibrated schedule + non-scheduled channels
      // Only blend with EWMA historical if EWMA represents full-airport volume (> 40% of schedule model)
      if (scheduleAverageDailyJet > 0) {
        if (ewmaHistorical >= scheduleAverageDailyJet * 0.4) {
          return Math.round(scheduleAverageDailyJet * 0.7 + ewmaHistorical * 0.3);
        }
        return scheduleAverageDailyJet;
      }
      if (ewmaHistorical > 0) return ewmaHistorical;
      return 850000;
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
  }, [analyticsBaseline, localLogAverages, scheduleAverageDailyJet, predictionModelMode]);

  const getHistoricalBurnRate = useCallback((type: FuelType): number => {
    if (type === FuelType.JET_A1) {
      if (analyticsBaseline && analyticsBaseline.jetA1.avg30d > 0) return Math.round(analyticsBaseline.jetA1.avg30d);
      if (localLogAverages.jetA1 > 0) return localLogAverages.jetA1;
      return Math.round(getNominalBurnRate(FuelType.JET_A1) * 0.96);
    }
    if (type === FuelType.DIESEL) {
      if (analyticsBaseline && analyticsBaseline.diesel.dailyAverage > 0) return Math.round(analyticsBaseline.diesel.dailyAverage);
      return localLogAverages.diesel || 11500;
    }
    if (analyticsBaseline && analyticsBaseline.petrol.dailyAverage > 0) return Math.round(analyticsBaseline.petrol.dailyAverage);
    return localLogAverages.petrol || 2900;
  }, [analyticsBaseline, localLogAverages, getNominalBurnRate]);

  const getSafeReserve = useCallback((type: FuelType): number => {
    switch (type) {
      case FuelType.JET_A1: return 2500000;
      case FuelType.DIESEL: return 25000;
      case FuelType.PETROL: return 12000;
      default: return 2500000;
    }
  }, []);

  const [burnRateInput, setBurnRateInputState] = useState<string>(() => getNominalBurnRate(FuelType.JET_A1).toString());
  const [customReserveInput, setCustomReserveInput] = useState<string>(() => getSafeReserve(FuelType.JET_A1).toString());

  useEffect(() => {
    if (!userEditedBurnRate) {
      setBurnRateInputState(getNominalBurnRate(selectedFuelType).toString());
    }
  }, [analyticsBaseline, selectedFuelType, getNominalBurnRate, userEditedBurnRate, predictionModelMode, scheduleAverageDailyJet]);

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
  const safeReserveDays = effectiveDailyBurnRate > 0 ? Math.round((safeReserveThreshold / effectiveDailyBurnRate) * 10) / 10 : 0;

  // ── 3. Usable Tank Stock & Dedicated NFF Main Tanks Ullage Engine ──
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

  // Dedicated NFF Main Tanks Ullage Summary (TK-101, TK-102, TK-103 for Jet A-1; NFF tanks for Diesel/Petrol)
  const nffSummary = useMemo((): NffUllageSummary => {
    const nffRaw = selectedFuelType === FuelType.JET_A1
      ? activeTanks.filter(isNffMainJetTank)
      : activeTanks.filter(t => t.name.toUpperCase().includes('NFF'));

    const sortedNff = [...nffRaw].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    let cap = 0;
    let gross = 0;
    let dead = 0;
    let usable = 0;
    let ullage = 0;

    const tankItems: NffMainTankItem[] = sortedNff.map(t => {
      const isIso = isolatedTankIds.includes(t.id) || t.status === 'ISOLATED' || t.status === 'MAINTENANCE';
      const tCap = t.capacity || 0;
      const tGross = t.currentLevel || 0;
      const tDead = t.safeMinLevel || 0;
      const tUsable = isIso ? 0 : Math.max(0, tGross - tDead);
      const tUllage = isIso ? 0 : Math.max(0, tCap - tGross);
      if (!isIso) {
        cap += tCap;
        gross += tGross;
        dead += tDead;
        usable += tUsable;
        ullage += tUllage;
      }
      return {
        id: t.id,
        name: t.name,
        capacityLiters: tCap,
        grossLiters: tGross,
        deadStockLiters: tDead,
        usableLiters: tUsable,
        ullageLiters: tUllage,
        fillPercent: tCap > 0 ? Math.min(100, Math.round((tGross / tCap) * 100)) : 0,
        isServiceTank: t.id === serviceTankId,
        isIsolated: isIso,
      };
    });

    const fillPct = cap > 0 ? Math.min(100, Math.round((gross / cap) * 100)) : 0;
    return {
      capacityLiters: cap,
      grossLiters: gross,
      deadStockLiters: dead,
      usableLiters: usable,
      ullageLiters: ullage,
      fillPercent: fillPct,
      freePercent: Math.max(0, 100 - fillPct),
      tankCount: tankItems.filter(t => !t.isIsolated).length,
      tanks: tankItems,
    };
  }, [activeTanks, selectedFuelType, isolatedTankIds, serviceTankId]);

  const tankFarmBreakdown = useMemo((): TankFarmZoneSummary[] => {
    const zoneMap = new Map<string, TankFarmZoneSummary>();
    const classifyZone = (t: Tank): string => {
      const u = t.name.toUpperCase();
      if (t.id === 'tk106' || u.includes('RECOVERY')) return 'Recovery (Excluded)';
      if (u.includes('NFF')) return 'New Fuel Farm (NFF)';
      if (u.includes('OFF')) return 'Old Fuel Farm (OFF)';
      if (u.includes('SPF') || t.id.startsWith('spf')) return 'Seaplane Farm (SPF)';
      if (u.includes('LFS') || u.includes('AFS') || t.id.startsWith('lfs') || t.id.startsWith('afs')) return 'Filling Stations (LFS/AFS)';
      return 'Bulk Infrastructure';
    };

    activeTanks.forEach(t => {
      if (isolatedTankIds.includes(t.id)) return;
      const zone = classifyZone(t);
      const isRec = zone.includes('Recovery');
      const cur = t.currentLevel || 0;
      const safeMin = t.safeMinLevel || 0;
      const cap = t.capacity || 0;
      const entry = zoneMap.get(zone) || {
        zone,
        tankCount: 0,
        grossLiters: 0,
        deadStockLiters: 0,
        usableLiters: 0,
        capacityLiters: 0,
        ullageLiters: 0,
        fillPercent: 0,
      };
      entry.tankCount += 1;
      entry.grossLiters += cur;
      entry.deadStockLiters += safeMin;
      entry.usableLiters += isRec ? 0 : Math.max(0, cur - safeMin);
      entry.capacityLiters += cap;
      entry.ullageLiters += Math.max(0, cap - cur);
      zoneMap.set(zone, entry);
    });

    if (activeRefuellers.length > 0) {
      const mobCap = activeRefuellers.reduce((s, eq) => s + (eq.maxCapacity || 0), 0);
      const mobCur = activeRefuellers.reduce((s, eq) => s + (eq.currentVolume || 0), 0);
      zoneMap.set('Mobile Bowsers', {
        zone: 'Mobile Bowsers',
        tankCount: activeRefuellers.length,
        grossLiters: mobCur,
        deadStockLiters: 0,
        usableLiters: mobCur,
        capacityLiters: mobCap,
        ullageLiters: Math.max(0, mobCap - mobCur),
        fillPercent: mobCap > 0 ? Math.round((mobCur / mobCap) * 100) : 0,
      });
    }

    const preferredOrder = [
      'New Fuel Farm (NFF)',
      'Old Fuel Farm (OFF)',
      'Seaplane Farm (SPF)',
      'Mobile Bowsers',
      'Filling Stations (LFS/AFS)',
      'Recovery (Excluded)',
    ];

    return Array.from(zoneMap.values())
      .map(z => ({
        ...z,
        fillPercent: z.capacityLiters > 0 ? Math.min(100, Math.round((z.grossLiters / z.capacityLiters) * 100)) : 0,
      }))
      .sort((a, b) => {
        const ia = preferredOrder.indexOf(a.zone);
        const ib = preferredOrder.indexOf(b.zone);
        return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
      });
  }, [activeTanks, activeRefuellers, isolatedTankIds]);

  // ── 4. Multi-Stream Real-Time Deliveries Today (Zero Finance Dependency) ──
  const {
    todayIntoPlane,
    todaySeaplane,
    todayMarineLoading,
    todayFillingStation,
    todayBridgingInternal,
    todayBridgingTrips,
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
      } else if (cat === 'MARINE' || cat === 'MARINE_LOADING' || fnUpper.startsWith('MARINE') || fnUpper.startsWith('VESSEL-')) {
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

    const stationForFuel = selectedFuelType === FuelType.PETROL ? stationPetrolLiters : stationDieselLiters;
    let total = 0;
    let hourlyActive = hourlyJet;
    if (selectedFuelType === FuelType.JET_A1) {
      total = flightLiters + seaLiters + marineLiters;
      hourlyActive = hourlyJet;
    } else if (selectedFuelType === FuelType.DIESEL) {
      total = stationDieselLiters;
      hourlyActive = hourlyDiesel;
    } else {
      total = stationPetrolLiters;
      hourlyActive = hourlyPetrol;
    }

    return {
      todayIntoPlane: flightLiters,
      todaySeaplane: seaLiters,
      todayMarineLoading: marineLiters,
      todayFillingStation: stationForFuel,
      todayBridgingInternal: bridgingLiters,
      todayBridgingTrips: bridgingTrips,
      todayTotalDelivered: total,
      todayActualByHour: hourlyActive,
      todayActualByFlightKey: flightActualMap,
    };
  }, [flightLogs, fillingStationLogs, bridgingLogs, selectedFuelType, todayStr, currentHour]);

  // ── 5. Unified Today's Flight Demand Pool (Historical-Backlog Calibrated) ──
  const scheduleLookup = useMemo(() => {
    const map = new Map<string, { uplift: number; aircraftType: string; origin: string; destination: string; isDomestic: boolean }>();
    (internationalSchedules || []).forEach(sch => {
      if (!sch.isActive || isScheduleExpired(sch, todayStr) || !isDepartureFuelingLeg(sch)) return;
      const isDom = isRouteDomestic({
        origin: sch.origin,
        destination: sch.destination,
        isDomestic: sch.isDomestic,
        flightNumber: sch.flightNumber,
        airlineName: sch.airlineName,
      });
      const k1 = normalizeFlightKey(sch.flightNumber);
      const k2 = normalizeFlightKey(scheduleImportService.parseMaclDepartureFlightNo(sch.flightNumber));
      const val = {
        uplift: Number(sch.estimatedUpliftLiters || 0),
        aircraftType: sch.aircraftType || '',
        origin: sch.origin || '',
        destination: sch.destination || '',
        isDomestic: isDom,
      };
      if (k1) map.set(k1, val);
      if (k2) map.set(k2, val);
    });
    return map;
  }, [internationalSchedules, todayStr]);

  const scheduleCrossChecks = useMemo(() => {
    if (!crossCheckDailyFlights) return [];
    try {
      return crossCheckDailyFlights(todayStr) || [];
    } catch {
      return [];
    }
  }, [crossCheckDailyFlights, internationalSchedules, flightJobs, todayStr]);

  const crossCheckByFlightKey = useMemo(() => {
    const map = new Map<string, { status: string; notes: string }>();
    scheduleCrossChecks.forEach(cc => {
      if (cc.status !== 'MATCHED') {
        map.set(normalizeFlightKey(cc.flightNumber), { status: cc.status, notes: cc.notes });
      }
    });
    return map;
  }, [scheduleCrossChecks]);

  const estimateFlightUplift = useCallback((job: any, isDom: boolean, routeStr: string): number => {
    const explicit = Number(job.estimatedFuel || job.estimated_fuel || 0);
    if (explicit > 0) return explicit;
    const key = normalizeFlightKey(job.flightNumber);
    const sch = scheduleLookup.get(key);
    const acType = job.aircraftType || sch?.aircraftType || (isDom ? 'ATR' : 'A320');
    // Prefer real MACL historical backlog / BigQuery 180d per-flight uplift
    const histMatch = lookupHistoricalBacklogUplift(
      job.flightNumber,
      acType,
      undefined,
      analyticsBaseline?.flightAverages180d
    );
    if (histMatch && histMatch.liters > 0) return histMatch.liters;
    if (sch && sch.uplift > 0) return sch.uplift;
    return scheduleImportService.estimateUpliftByRouteAndAircraft(
      0,
      acType,
      routeStr || job.route || `${sch?.origin || ''}-${sch?.destination || ''}`,
      isDom
    );
  }, [scheduleLookup, analyticsBaseline?.flightAverages180d]);

  const liveFlightDemandFeed = useMemo((): LiveFlightDemandItem[] => {
    const adhocList = briefingInfo?.staffAssignments?.adhocFlights || [];
    const combined: Array<{ job: any; forcedAdhoc?: boolean; fromDomList?: boolean }> = [
      ...(flightJobs || []).map(job => ({ job })),
      ...(domesticFlights || []).map(job => ({ job, fromDomList: true })),
      ...adhocList.map((job: any) => ({ job, forcedAdhoc: true })),
    ];

    const seenKeys = new Set<string>();
    const items: LiveFlightDemandItem[] = [];

    combined.forEach(({ job, forcedAdhoc, fromDomList }) => {
      if (!job || !job.flightNumber) return;
      const jobDate = job.date ? String(job.date).split('T')[0] : '';
      if (jobDate && jobDate !== todayStr) return;

      const statusUpper = String(job.status || 'PENDING').toUpperCase();
      if (statusUpper.includes('CANCEL') || statusUpper.includes('CNL')) return;

      const fk = normalizeFlightKey(job.flightNumber);
      if (!fk || seenKeys.has(fk)) return;
      seenKeys.add(fk);

      const schRef = scheduleLookup.get(fk);
      const combinedRoute = job.route || (schRef ? `${schRef.origin}-${schRef.destination}` : '');
      const isDom = combinedRoute
        ? isRouteDomestic({
            route: combinedRoute,
            origin: job.origin || schRef?.origin,
            destination: job.destination || schRef?.destination,
            flightNumber: job.flightNumber,
            isDomestic: fromDomList ? true : job.isDomestic,
          })
        : Boolean(fromDomList || isDomesticFlight(job));

      const isAdhoc = Boolean(forcedAdhoc || isAdhocFlight(job, briefingInfo));
      const category: 'INT' | 'DOM' | 'ADHOC' = isAdhoc ? 'ADHOC' : (isDom ? 'DOM' : 'INT');

      const plannedLiters = estimateFlightUplift(job, isDom, combinedRoute);
      const actualLiters = todayActualByFlightKey.get(fk) || 0;
      const varianceLiters = actualLiters > 0 ? actualLiters - plannedLiters : 0;
      const variancePercent = actualLiters > 0 && plannedLiters > 0
        ? Math.round((varianceLiters / plannedLiters) * 100)
        : 0;

      const eqUsage: 'HYDRANT' | 'REFUELLER' =
        job.equipmentUsage === 'REFUELLER' || isDom ? 'REFUELLER' : 'HYDRANT';

      const scheduledTime = job.std || job.eta || job.sta || job.scheduledTime || '--:--';
      const cc = crossCheckByFlightKey.get(fk);
      const endpointAirport = getPrimaryEndpointAirport({
        route: combinedRoute,
        origin: job.origin || schRef?.origin,
        destination: job.destination || schRef?.destination,
      });

      items.push({
        id: job.id || `flt-${fk}`,
        flightNumber: job.flightNumber,
        aircraftType: job.aircraftType || schRef?.aircraftType || (isDom ? 'ATR 72' : 'A320'),
        aircraftReg: job.aircraftReg || 'TBA',
        route: combinedRoute || (endpointAirport ? `MLE ➔ ${endpointAirport}` : '—'),
        endpointAirport: endpointAirport || '—',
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
  }, [flightJobs, domesticFlights, briefingInfo, todayStr, scheduleLookup, estimateFlightUplift, todayActualByFlightKey, crossCheckByFlightKey]);

  const forecastAccuracy = useMemo((): ForecastAccuracyMetrics => {
    const evaluated = liveFlightDemandFeed.filter(f => f.actualLiters > 0 && f.plannedLiters > 0);
    if (evaluated.length === 0) {
      return { wapePercent: null, biasPercent: null, evaluatedFlights: 0, rating: 'PENDING' };
    }
    const sumActual = evaluated.reduce((s, f) => s + f.actualLiters, 0);
    const sumPlanned = evaluated.reduce((s, f) => s + f.plannedLiters, 0);
    const sumAbsErr = evaluated.reduce((s, f) => s + Math.abs(f.actualLiters - f.plannedLiters), 0);
    const wape = sumActual > 0 ? Math.round((sumAbsErr / sumActual) * 1000) / 10 : 0;
    const bias = sumPlanned > 0 ? Math.round(((sumActual - sumPlanned) / sumPlanned) * 1000) / 10 : 0;
    const rating: ForecastAccuracyMetrics['rating'] =
      wape <= 10 ? 'EXCELLENT' : wape <= 18 ? 'GOOD' : 'WATCH';
    return { wapePercent: wape, biasPercent: bias, evaluatedFlights: evaluated.length, rating };
  }, [liveFlightDemandFeed]);

  const todayScheduleSwapsCount = useMemo(
    () => scheduleCrossChecks.filter(c => c.status === 'AIRCRAFT_SWAP' || c.status === 'UNSCHEDULED_ADDITION').length,
    [scheduleCrossChecks]
  );

  // ── 6. Active Service Tank Autonomy & 24-Hour Intraday Demand Curve ──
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

    const rawProfile = selectedFuelType === FuelType.JET_A1 && analyticsBaseline?.jetA1?.hourlyProfile?.length === 24
      ? analyticsBaseline.jetA1.hourlyProfile
      : null;
    const profileSum = rawProfile ? rawProfile.reduce((s, v) => s + v, 0) : 0;
    const hourlyWeights = profileSum > 0
      ? rawProfile!.map(v => v / profileSum)
      : DEFAULT_HOURLY_WEIGHTS;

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

    const avgHourlyBurn = Math.max(100, effectiveDailyBurnRate / 18);
    const finalStHours = !activeServiceTank
      ? 0
      : switchHr
      ? Math.round(hoursUntilSwitch * 10) / 10
      : Math.round((stUsable / avgHourlyBurn) * 10) / 10;

    let stStatus: 'HEALTHY' | 'MODERATE' | 'CRITICAL_SWITCH_DUE' = 'HEALTHY';
    if (activeServiceTank) {
      if (finalStHours < 8 || stUsable < 500_000) stStatus = 'CRITICAL_SWITCH_DUE';
      else if (finalStHours < 16 || stUsable < 1_200_000) stStatus = 'MODERATE';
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

  // ── 7. 12-Hour Fleet Turnaround Matrix + Live QC Holds ──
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
    qcHeldUnitIds,
    activeShiftCrewCount,
    todayFuelDelaysCount,
    isFleetBottleneck,
    bottleneckSeverity,
    bottleneckMessage,
    hourlyBottleneckMatrix,
  } = useMemo(() => {
    const heldSet = new Set<string>();
    (qcEquipmentChecks || []).forEach(chk => {
      if (chk.operationalDate === todayStr && chk.overallStatus === 'HOLD' && chk.equipmentId) {
        heldSet.add(chk.equipmentId.toUpperCase());
      }
    });
    (qcSamplingLogs || []).forEach(smp => {
      if (smp.operationalDate === todayStr && smp.overallResult === 'FAILED_HOLD' && smp.equipmentId) {
        heldSet.add(smp.equipmentId.toUpperCase());
      }
    });
    const heldList = Array.from(heldSet);

    const isReadyStatus = (status: EquipmentStatus, id: string) =>
      !heldSet.has(id.toUpperCase()) &&
      (status === EquipmentStatus.AVAILABLE || status === EquipmentStatus.IN_USE || status === EquipmentStatus.REFUELLING);

    const readyRFUnits = (equipment || []).filter(e => e.type === EquipmentType.REFUELLER && isReadyStatus(e.status, e.id));
    const readyHDUnits = (equipment || []).filter(e => e.type === EquipmentType.HYDRANT_DISPENSER && isReadyStatus(e.status, e.id));
    const readyRF = readyRFUnits.length;
    const readyHD = readyHDUnits.length;
    const totalReady = readyRF + readyHD;
    const onboardRefuellerFuel = readyRFUnits.reduce((sum, e) => sum + (e.currentVolume || 0), 0);

    const sa = briefingInfo?.staffAssignments;
    const crewSet = new Set<string>([
      ...(sa?.activeOperators || []),
      ...(sa?.activeOfficers || []),
      ...(sa?.hydrantOpsOfficers || []),
    ].filter(Boolean));
    const crewCount = crewSet.size;

    const fuelDelaysToday = (delayLogs || []).filter(d => {
      if (d.date !== todayStr) return false;
      const code = String(d.delayCode || '').trim();
      const reason = String(d.delayReason || '').toLowerCase();
      return code === '31' || code.includes('31') || reason.includes('fuel');
    }).length;

    const hdCapPerHr = Math.max(0, Math.round(readyHD * 2.2));
    const rfCapPerHr = Math.max(0, Math.round(readyRF * 1.6));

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
      if (diff < -720) diff += 1440;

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
      message = `Peak turnaround congestion at ${peakSlot?.hourLabel} MVT (${peakSlot?.hydrantFlights} HD / ${peakSlot?.refuellerFlights} RF flights).`;
    } else if (bridgingDeficit > 0) {
      bottleneck = true;
      if (severity === 'NORMAL') severity = 'ELEVATED';
      message = `Refueller bridging required: next 6h bowser demand exceeds onboard stock by ${bridgingDeficit.toLocaleString()} L.`;
    } else if (peakSeverity === 'ELEVATED') {
      message = `Elevated ramp load: ${flights6h} flights queued in next 6h across ${readyHD} HD + ${readyRF} RF ready units.`;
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
      qcHeldUnitIds: heldList,
      activeShiftCrewCount: crewCount,
      todayFuelDelaysCount: fuelDelaysToday,
      isFleetBottleneck: bottleneck,
      bottleneckSeverity: severity,
      bottleneckMessage: message,
      hourlyBottleneckMatrix: slots,
    };
  }, [equipment, qcEquipmentChecks, qcSamplingLogs, briefingInfo, delayLogs, todayStr, currentHour, currentMinOfDay, liveFlightDemandFeed]);

  // ── 8. Live Replenishment Pipeline (STRICTLY UPCOMING / ACTIVE — Excludes Past Discharged Vessels!) ──
  const { upcomingShipments, pastShipmentsHiddenCount } = useMemo(() => {
    const todayMs = new Date(`${todayStr}T00:00:00+05:00`).getTime();
    const matchingShipments = (shipments || []).filter(s => {
      if (!s) return false;
      if (s.fuelType) return s.fuelType === selectedFuelType;
      return selectedFuelType === FuelType.JET_A1;
    });

    let pastHidden = 0;
    const baseUllage = selectedFuelType === FuelType.JET_A1 && nffSummary.capacityLiters > 0
      ? nffSummary.ullageLiters
      : ullageVolume;
    const maxCapForUllage = selectedFuelType === FuelType.JET_A1 && nffSummary.capacityLiters > 0
      ? nffSummary.capacityLiters
      : totalCapacity;

    const upcoming: UnifiedForecastShipment[] = [];

    for (const s of matchingShipments) {
      if (s.status === 'COMPLETED' || s.isCancelled || s.status === 'CANCELLED') {
        pastHidden += 1;
        continue;
      }
      const originalDate = (s.arrivalDate || '').split('T')[0];
      if (!originalDate) continue;

      const origMs = new Date(`${originalDate}T00:00:00+05:00`).getTime();
      const adjustedMs = origMs + vesselDelayDays * 86400000;
      const adjustedDate = serverTimeService.formatMaldivesDate(adjustedMs);

      // Exclude historical vessels whose arrival date already passed (unless actively DISCHARGING today)
      if (adjustedDate < todayStr && s.status !== 'DISCHARGING') {
        pastHidden += 1;
        continue;
      }

      const etaDays = Math.max(0, Math.ceil((adjustedMs - todayMs) / 86400000));
      const qtyLiters = Math.round((s.orderQtyMt || 0) * litersPerMt);

      let status: UnifiedForecastShipment['status'] = 'CONFIRMED';
      if (s.status === 'DISCHARGING') status = 'DISCHARGING';
      else if (vesselDelayDays > 0 || s.status === 'DELAYED') status = 'DELAYED';
      else if (s.isConfirmed || s.status === 'CONFIRMED') status = 'CONFIRMED';
      else status = 'IN-TRANSIT';

      const projectedUllage = Math.min(maxCapForUllage, Math.round(baseUllage + etaDays * effectiveDailyBurnRate));
      const ullageRisk = qtyLiters > projectedUllage;

      upcoming.push({
        id: s.id,
        vessel: s.vessel || 'Scheduled Tanker',
        shipmentNo: `${s.shipmentNumber || '01'}${s.shipmentNoCode ? ` • ${s.shipmentNoCode}` : ''}`,
        deliveryNumber: s.shipmentNumber,
        orderQtyMt: s.orderQtyMt || 0,
        quantityLiters: qtyLiters,
        originalArrivalDate: originalDate,
        adjustedArrivalDate: adjustedDate,
        etaDays,
        status,
        projectedUllageOnArrival: projectedUllage,
        ullageRisk,
      });
    }

    upcoming.sort((a, b) => a.etaDays - b.etaDays);
    return { upcomingShipments: upcoming, pastShipmentsHiddenCount: pastHidden };
  }, [shipments, selectedFuelType, vesselDelayDays, todayStr, nffSummary.ullageLiters, nffSummary.capacityLiters, ullageVolume, totalCapacity, effectiveDailyBurnRate, litersPerMt]);

  // ── 9. Predictive Schedule Horizon & Top Airlines Summary ──
  const predictiveScheduleData = useMemo((): PredictiveScheduleDayRow[] => {
    if (selectedFuelType !== FuelType.JET_A1 || !getPredictiveUpliftForecast) return [];
    const baseList = forecastCategoryFilter === 'ALL'
      ? rawPredictiveScheduleAll.slice(0, forecastDaysCount)
      : getPredictiveUpliftForecast(todayStr, forecastDaysCount, forecastCategoryFilter, analyticsBaseline?.flightAverages180d);

    const includeNonSched = forecastCategoryFilter === 'ALL';

    return baseList.map(row => {
      const seaRes = includeNonSched
        ? resolveChannelLitersForDate(manualProjections, row.date, 'seaplane', getSeaplaneBaselineForDate(row.date))
        : { liters: 0, hasSingleDayEntry: false, entries: [] };
      const marRes = includeNonSched
        ? resolveChannelLitersForDate(manualProjections, row.date, 'marineLoading', effectiveMarineDailyAvg)
        : { liters: 0, hasSingleDayEntry: false, entries: [] };
      const adhocRes = includeNonSched
        ? resolveChannelLitersForDate(manualProjections, row.date, 'adhocMovements', effectiveAdhocDailyAvg)
        : { liters: 0, hasSingleDayEntry: false, entries: [] };

      const dayEntries = [...marRes.entries, ...adhocRes.entries, ...seaRes.entries];
      const singleDayNotes = dayEntries.map(e => {
        const chLabel = e.channel === 'marineLoading' ? 'Marine' : e.channel === 'adhocMovements' ? 'Ad-Hoc' : 'Seaplane';
        const modeTag = e.mode === 'OVERRIDE' ? 'Set' : '+';
        return `${chLabel} ${modeTag}${Math.round(e.liters / 1000)}k L${e.notes ? ` (${e.notes})` : ''}`;
      });

      return {
        date: row.date,
        dateShort: formatShortDate(row.date),
        dayName: row.dayName,
        scheduledFlightCount: row.scheduledFlightCount,
        intFlightCount: row.intFlightCount ?? 0,
        domFlightCount: row.domFlightCount ?? 0,
        predictedScheduleUplift: row.predictedScheduleUplift,
        historicalBaselineUplift: row.historicalBaselineUplift,
        blendedEstimateUplift: row.blendedEstimateUplift,
        intBlendedUplift: row.intBlendedUplift ?? row.blendedEstimateUplift,
        domBlendedUplift: row.domBlendedUplift ?? 0,
        seaplaneUplift: seaRes.liters,
        marineUplift: marRes.liters,
        adhocUplift: adhocRes.liters,
        totalAirportUplift: row.blendedEstimateUplift + seaRes.liters + marRes.liters + adhocRes.liters,
        hasSingleDayProjection: dayEntries.length > 0,
        singleDayNotes,
        airlineBreakdown: row.airlineBreakdown || [],
      };
    });
  }, [
    selectedFuelType,
    getPredictiveUpliftForecast,
    internationalSchedules,
    flightLogs,
    rawPredictiveScheduleAll,
    forecastDaysCount,
    forecastCategoryFilter,
    todayStr,
    analyticsBaseline?.flightAverages180d,
    manualProjections,
    getSeaplaneBaselineForDate,
    effectiveMarineDailyAvg,
    effectiveAdhocDailyAvg,
  ]);

  const topAirlinesSummary = useMemo((): TopAirlineForecastRow[] => {
    if (predictiveScheduleData.length === 0) return [];
    const agg = new Map<string, { airline: string; scope: 'INT' | 'DOM'; flights: number; liters: number }>();
    let grandTotal = 0;

    predictiveScheduleData.forEach(day => {
      day.airlineBreakdown.forEach(a => {
        const scope: 'INT' | 'DOM' = a.scope === 'DOM' ? 'DOM' : 'INT';
        const key = `${a.airline}__${scope}`;
        const cur = agg.get(key) || { airline: a.airline, scope, flights: 0, liters: 0 };
        cur.flights += a.flightCount;
        cur.liters += a.estimatedUplift;
        grandTotal += a.estimatedUplift;
        agg.set(key, cur);
      });
    });

    const days = Math.max(1, predictiveScheduleData.length);
    return Array.from(agg.values())
      .map(item => ({
        airline: item.airline,
        scope: item.scope,
        totalFlights: item.flights,
        avgDailyFlights: Math.round((item.flights / days) * 10) / 10,
        avgPerFlightLiters: item.flights > 0 ? Math.round(item.liters / item.flights) : 0,
        totalUpliftLiters: item.liters,
        avgDailyUpliftLiters: Math.round(item.liters / days),
        sharePercent: grandTotal > 0 ? Math.round((item.liters / grandTotal) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.totalUpliftLiters - a.totalUpliftLiters);
  }, [predictiveScheduleData]);

  // ── 10. Multi-Day Simulation with P10/P50/P90 Risk Envelope & Projected Coming Sales ──
  const {
    simulationData,
    daysStockWillLast,
    p90DaysStockWillLast,
    baselineDaysStockWillLast,
    daysToCritical,
    criticalDateStr,
    p90CriticalDateStr,
    recommendedOrderVolume,
    recommendedOrderMt,
    coverageRatio,
    dailyDemandBreakdown,
    projectedSales,
  } = useMemo(() => {
    const simDays = Math.max(horizonDays, 30);
    const points: DailySimulationPoint[] = [];

    let currentStock = totalUsableStock;
    let p90Stock = totalUsableStock;
    let p10Stock = totalUsableStock;
    let baselineStock = baselineStockSummary.totalUsableStock;
    let depletionDay: number | null = null;
    let p90DepletionDay: number | null = null;
    let baselineDepletionDay: number | null = null;
    let criticalDay: number | null = null;
    let p90CriticalDay: number | null = null;

    const rawStd = selectedFuelType === FuelType.JET_A1
      ? (analyticsBaseline?.jetA1?.stdDev30d || localLogAverages.jetStdDev || Math.round(effectiveDailyBurnRate * 0.11))
      : Math.round(effectiveDailyBurnRate * 0.12);
    const dailySigma = Math.min(Math.round(effectiveDailyBurnRate * 0.16), Math.max(Math.round(effectiveDailyBurnRate * 0.08), rawStd));

    const dowFactors = analyticsBaseline?.jetA1?.dowFactors && analyticsBaseline.jetA1.dowFactors.length === 7
      ? analyticsBaseline.jetA1.dowFactors
      : [1, 1, 1, 1, 1, 1, 1];

    const whatIfInflowByDay: Record<number, { liters: number; vessels: string[] }> = {};
    const baselineInflowByDay: Record<number, number> = {};
    const todayMs = new Date(`${todayStr}T00:00:00+05:00`).getTime();

    upcomingShipments.forEach(ship => {
      if (ship.status === 'RECOMMENDED') return;
      if (ship.etaDays >= 1 && ship.etaDays <= simDays) {
        if (!whatIfInflowByDay[ship.etaDays]) {
          whatIfInflowByDay[ship.etaDays] = { liters: 0, vessels: [] };
        }
        whatIfInflowByDay[ship.etaDays].liters += ship.quantityLiters;
        whatIfInflowByDay[ship.etaDays].vessels.push(`${ship.vessel} (${ship.orderQtyMt.toLocaleString()} MT)`);
      }
      const origMs = new Date(`${ship.originalArrivalDate}T00:00:00+05:00`).getTime();
      const origEta = Math.max(0, Math.ceil((origMs - todayMs) / 86400000));
      if (origEta >= 1 && origEta <= simDays) {
        baselineInflowByDay[origEta] = (baselineInflowByDay[origEta] || 0) + ship.quantityLiters;
      }
    });

    const usableCapacityCeiling = Math.max(0, totalCapacity - deadStockVolume);
    let sumInt = 0;
    let sumDom = 0;
    let sumSea = 0;
    let sumMar = 0;
    let sumAdhoc = 0;
    let sumTotal = 0;

    for (let i = 1; i <= simDays; i++) {
      const dayDateStr = serverTimeService.getRelativeDate(i);
      const dayInflowObj = whatIfInflowByDay[i];
      const shipmentInflow = dayInflowObj?.liters || 0;
      const baseInflow = baselineInflowByDay[i] || 0;

      const utcCal = new Date(`${dayDateStr}T12:00:00Z`);
      const jsDay = utcCal.getUTCDay();
      const dowIdx = jsDay === 0 ? 6 : jsDay - 1;
      const dowMult = selectedFuelType === FuelType.JET_A1 ? (dowFactors[dowIdx] || 1) : 1;

      let dayInt = 0;
      let dayDom = 0;
      let daySea = selectedFuelType === FuelType.JET_A1
        ? resolveChannelLitersForDate(manualProjections, dayDateStr, 'seaplane', getSeaplaneBaselineForDate(dayDateStr)).liters
        : 0;
      let dayMar = selectedFuelType === FuelType.JET_A1
        ? resolveChannelLitersForDate(manualProjections, dayDateStr, 'marineLoading', effectiveMarineDailyAvg).liters
        : 0;
      let dayAdhoc = selectedFuelType === FuelType.JET_A1
        ? resolveChannelLitersForDate(manualProjections, dayDateStr, 'adhocMovements', effectiveAdhocDailyAvg).liters
        : 0;
      let baseDayDemand = Math.round(baseBurnRate * dowMult);

      const schItem = rawPredictiveScheduleAll.find(item => item.date === dayDateStr) || rawPredictiveScheduleAll[i - 1];
      if (selectedFuelType === FuelType.JET_A1 && schItem && schItem.blendedEstimateUplift > 0 && !userEditedBurnRate) {
        if (predictionModelMode === 'historical') {
          baseDayDemand = Math.round(historicalDailyBurnRate * dowMult);
          dayInt = Math.round(Math.max(0, baseDayDemand - daySea - dayMar - dayAdhoc) * 0.88);
          dayDom = Math.max(0, baseDayDemand - daySea - dayMar - dayAdhoc - dayInt);
        } else {
          // Hybrid & Schedule modes: bottom-up historical-calibrated INT + DOM + Seaplane + Marine Loading + Ad-Hoc
          dayInt = schItem.intBlendedUplift ?? schItem.blendedEstimateUplift;
          dayDom = schItem.domBlendedUplift ?? 0;
          baseDayDemand = dayInt + dayDom + daySea + dayMar + dayAdhoc;
        }
      } else if (selectedFuelType === FuelType.JET_A1) {
        const remForSched = Math.max(0, baseDayDemand - daySea - dayMar - dayAdhoc);
        dayInt = Math.round(remForSched * 0.88);
        dayDom = Math.max(0, remForSched - dayInt);
      }

      const surgeMult = 1 + demandSurgePercent / 100;
      const dayIntAdj = Math.round(dayInt * surgeMult);
      const dayDomAdj = Math.round(dayDom * surgeMult);
      const daySeaAdj = Math.round(daySea * surgeMult);
      const dayMarAdj = Math.round(dayMar * surgeMult);
      const dayAdhocAdj = Math.round(dayAdhoc * surgeMult + charterExtraLiters);
      const dayDemand = selectedFuelType === FuelType.JET_A1
        ? Math.max(100, dayIntAdj + dayDomAdj + daySeaAdj + dayMarAdj + dayAdhocAdj)
        : Math.max(100, Math.round(baseDayDemand * surgeMult));

      if (i <= horizonDays) {
        sumInt += dayIntAdj;
        sumDom += dayDomAdj;
        sumSea += daySeaAdj;
        sumMar += dayMarAdj;
        sumAdhoc += dayAdhocAdj;
        sumTotal += dayDemand;
      }

      const prevStock = currentStock;
      currentStock = Math.max(0, currentStock - dayDemand + shipmentInflow);

      // Independent P90 (high-demand +12% stress) and P10 (low-demand -10%) trajectories
      // so the risk band never floats artificially above 0 after depletion.
      const prevP90 = p90Stock;
      const p90DayDemand = Math.round(dayDemand * 1.12);
      p90Stock = Math.max(0, p90Stock - p90DayDemand + shipmentInflow);

      const p10DayDemand = Math.round(dayDemand * 0.90);
      p10Stock = Math.min(
        Math.round(usableCapacityCeiling || (p10Stock + shipmentInflow)),
        Math.max(0, p10Stock - p10DayDemand + shipmentInflow)
      );

      const prevBase = baselineStock;
      baselineStock = Math.max(0, baselineStock - baseDayDemand + baseInflow);

      const stockP90 = Math.round(p90Stock);
      const stockP10 = Math.round(p10Stock);

      if (criticalDay === null && currentStock < safeReserveThreshold) criticalDay = i;
      if (p90CriticalDay === null && stockP90 < safeReserveThreshold) p90CriticalDay = i;
      if (depletionDay === null && currentStock <= 0) {
        const fraction = dayDemand > 0 ? Math.min(1, Math.max(0, prevStock / dayDemand)) : 0;
        depletionDay = Math.round(((i - 1) + fraction) * 10) / 10;
      }
      if (p90DepletionDay === null && stockP90 <= 0) {
        const fraction = p90DayDemand > 0 ? Math.min(1, Math.max(0, prevP90 / p90DayDemand)) : 0;
        p90DepletionDay = Math.round(((i - 1) + fraction) * 10) / 10;
      }
      if (baselineDepletionDay === null && baselineStock <= 0) {
        const fraction = baseDayDemand > 0 ? Math.min(1, Math.max(0, prevBase / baseDayDemand)) : 0;
        baselineDepletionDay = Math.round(((i - 1) + fraction) * 10) / 10;
      }

      const historicalLevel = Math.max(0, Math.round(totalUsableStock - i * historicalDailyBurnRate));

      points.push({
        day: `D+${i}`,
        dayIndex: i,
        date: dayDateStr,
        dateShort: formatShortDate(dayDateStr),
        stockLevel: Math.round(currentStock),
        stockP90,
        stockP10,
        confidenceBand: [stockP90, stockP10],
        baselineStockLevel: Math.round(baselineStock),
        threshold: safeReserveThreshold,
        ullageCeiling: Math.round(usableCapacityCeiling),
        dailyDemand: dayDemand,
        intDemand: dayIntAdj,
        domDemand: dayDomAdj,
        seaplaneDemand: daySeaAdj,
        marineDemand: dayMarAdj,
        adhocDemand: dayAdhocAdj,
        shipmentInflow,
        shipmentLabel: dayInflowObj?.vessels.join(', '),
        historicalLevel,
      });
    }

    const horizonPoints = points.slice(0, horizonDays);
    const avgSimDaily = Math.max(1, Math.round(sumTotal / horizonDays));
    const finalDaysLast = depletionDay !== null
      ? depletionDay
      : Math.min(120, Math.round((simDays + (currentStock / avgSimDaily)) * 10) / 10);

    const lastP90Stock = points[points.length - 1]?.stockP90 ?? 0;
    const finalP90DaysLast = p90DepletionDay !== null
      ? p90DepletionDay
      : Math.min(120, Math.round((simDays + (lastP90Stock / Math.max(1, avgSimDaily + dailySigma * 0.5))) * 10) / 10);

    const finalBaseDaysLast = baselineDepletionDay !== null
      ? baselineDepletionDay
      : Math.min(120, Math.round((simDays + (baselineStock / Math.max(1, baseBurnRate))) * 10) / 10);

    const finalDaysCrit = criticalDay !== null
      ? criticalDay
      : Math.min(120, Math.max(simDays, Math.floor(simDays + Math.max(0, currentStock - safeReserveThreshold) / avgSimDaily)));

    const finalP90DaysCrit = p90CriticalDay !== null
      ? p90CriticalDay
      : Math.min(120, Math.max(simDays, Math.floor(simDays + Math.max(0, lastP90Stock - safeReserveThreshold) / avgSimDaily)));

    const critIsoDate = serverTimeService.getRelativeDate(Math.round(finalDaysCrit));
    const critDateFormatted = serverTimeService.formatDisplayDate(`${critIsoDate}T12:00:00+05:00`, false);
    const p90CritIsoDate = serverTimeService.getRelativeDate(Math.round(finalP90DaysCrit));
    const p90CritDateFormatted = serverTimeService.formatDisplayDate(`${p90CritIsoDate}T12:00:00+05:00`, false);

    const projectedHorizonBurn = horizonPoints.reduce((sum, p) => sum + p.dailyDemand, 0);
    const plannedReceipts = horizonPoints.reduce((sum, p) => sum + p.shipmentInflow, 0);
    const deficit = (safeReserveThreshold + projectedHorizonBurn) - (totalUsableStock + plannedReceipts);
    const recOrder = Math.max(0, Math.round(deficit));
    const recOrderMt = Math.round(recOrder / litersPerMt);

    const coverage = avgSimDaily > 0 ? (totalUsableStock / avgSimDaily) / 22 : 1;

    const next7DaysLiters = points.slice(0, 7).reduce((s, p) => s + p.dailyDemand, 0);
    const next14DaysLiters = points.slice(0, 14).reduce((s, p) => s + p.dailyDemand, 0);
    const next30DaysLiters = points.slice(0, 30).reduce((s, p) => s + p.dailyDemand, 0);

    return {
      simulationData: horizonPoints,
      daysStockWillLast: finalDaysLast,
      p90DaysStockWillLast: finalP90DaysLast,
      baselineDaysStockWillLast: finalBaseDaysLast,
      daysToCritical: finalDaysCrit,
      criticalDateStr: critDateFormatted,
      p90CriticalDateStr: p90CritDateFormatted,
      recommendedOrderVolume: recOrder,
      recommendedOrderMt: recOrderMt,
      coverageRatio: coverage,
      dailyDemandBreakdown: {
        intScheduled: Math.round(sumInt / horizonDays),
        domScheduled: Math.round(sumDom / horizonDays),
        seaplane: Math.round(sumSea / horizonDays),
        marineLoading: Math.round(sumMar / horizonDays),
        adhocMovements: Math.round(sumAdhoc / horizonDays),
        totalDailyForecast: avgSimDaily,
      },
      projectedSales: {
        dailyAvgLiters: avgSimDaily,
        next7DaysLiters,
        next14DaysLiters,
        next30DaysLiters,
        next7DaysMt: Math.round(next7DaysLiters / litersPerMt),
        next30DaysMt: Math.round(next30DaysLiters / litersPerMt),
      },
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
    rawPredictiveScheduleAll,
    manualProjections,
    getSeaplaneBaselineForDate,
    effectiveMarineDailyAvg,
    effectiveAdhocDailyAvg,
    predictionModelMode,
    demandSurgePercent,
    charterExtraLiters,
    todayStr,
    selectedFuelType,
    analyticsBaseline,
    localLogAverages.jetStdDev,
    userEditedBurnRate,
    litersPerMt,
  ]);

  // ── 11. Live Connected Modules Strip (ZERO Finance — Replaced with NFF Main Ullage!) ──
  const modulePulse = useMemo((): ModulePulseItem[] => {
    const nextShip = upcomingShipments.find(s => s.status !== 'RECOMMENDED');
    const completedCount = liveFlightDemandFeed.filter(f => f.status === 'COMPLETED').length;

    return [
      {
        id: 'stock',
        label: `Remaining ${selectedFuelType}`,
        targetView: 'stock',
        status: daysStockWillLast < 14 ? 'CRIT' : (daysStockWillLast < 22 || serviceTankStatus === 'CRITICAL_SWITCH_DUE') ? 'WARN' : 'LIVE',
        metric: `${(totalUsableStock / 1_000_000).toFixed(2)}M L`,
        subtext: `${daysStockWillLast}d cover • ${activeTanks.length} tanks`,
      },
      {
        id: 'nff-ullage',
        label: 'NFF Main Ullage',
        targetView: 'stock',
        status: nffSummary.fillPercent > 90 ? 'WARN' : 'LIVE',
        metric: `${(nffSummary.ullageLiters / 1_000_000).toFixed(2)}M L`,
        subtext: `${nffSummary.freePercent}% free (${nffSummary.tankCount} NFF tanks)`,
      },
      {
        id: 'sales',
        label: 'Coming Sales (7d)',
        targetView: 'intoplane',
        status: 'LIVE',
        metric: `${(projectedSales.next7DaysLiters / 1_000_000).toFixed(2)}M L`,
        subtext: `~${(projectedSales.dailyAvgLiters / 1000).toFixed(0)}k L/d avg`,
      },
      {
        id: 'marine',
        label: 'Upcoming Tankers',
        targetView: 'marine',
        status: upcomingShipments.some(s => s.ullageRisk) ? 'WARN' : 'LIVE',
        metric: nextShip ? `ETA ${nextShip.etaDays}d` : 'None Scheduled',
        subtext: nextShip ? `${nextShip.vessel} (${nextShip.orderQtyMt.toLocaleString()} MT)` : 'No upcoming vessel',
      },
      {
        id: 'schedule',
        label: 'Active Schedule',
        targetView: 'admin',
        status: todayScheduleSwapsCount > 0 ? 'WARN' : 'LIVE',
        metric: activeDepartureLegsCount > 0 ? `${activeIntSchedulesCount} INT / ${activeDomSchedulesCount} DOM` : `${liveFlightDemandFeed.length} FIDS`,
        subtext: expiredSchedulesCount > 0 ? `${expiredSchedulesCount} expired hidden` : `${completedCount}/${liveFlightDemandFeed.length} done today`,
      },
      {
        id: 'equipment',
        label: 'Fleet & QC',
        targetView: qcHeldUnitIds.length > 0 ? 'qc' : 'equipment',
        status: bottleneckSeverity === 'CRITICAL' || qcHeldUnitIds.length > 0 ? 'WARN' : 'LIVE',
        metric: `${operationalDispensersCount} HD / ${operationalRefuellersCount} RF`,
        subtext: qcHeldUnitIds.length > 0 ? `${qcHeldUnitIds.length} on QC Hold` : `${activeShiftCrewCount} shift crew`,
      },
    ];
  }, [
    selectedFuelType,
    upcomingShipments,
    liveFlightDemandFeed,
    daysStockWillLast,
    serviceTankStatus,
    totalUsableStock,
    activeTanks.length,
    nffSummary,
    projectedSales,
    todayScheduleSwapsCount,
    activeDepartureLegsCount,
    activeIntSchedulesCount,
    activeDomSchedulesCount,
    expiredSchedulesCount,
    qcHeldUnitIds.length,
    bottleneckSeverity,
    operationalDispensersCount,
    operationalRefuellersCount,
    activeShiftCrewCount,
  ]);

  // ── 12. Advisory Threshold Alerts (Operational Only — ZERO Finance Mentions) ──
  const proactiveAlerts = useMemo((): ProactiveForecastAlert[] => {
    const alerts: ProactiveForecastAlert[] = [];

    if (daysStockWillLast < 14) {
      alerts.push({
        id: 'crit-stock-cover',
        severity: 'critical',
        category: 'STOCK',
        title: `Critical Stock Cover: ${daysStockWillLast} Days Remaining`,
        message: `${selectedFuelType} usable stock breaches safe reserve on ${criticalDateStr} (P90 stress: ${p90CriticalDateStr}). Review upcoming tanker schedule in Executive Portal.`,
        actionLabel: 'Open Executive Board',
        targetView: 'executive',
        recommendedQty: recommendedOrderVolume,
      });
    } else if (daysStockWillLast < 22) {
      alerts.push({
        id: 'warn-stock-cover',
        severity: 'warning',
        category: 'STOCK',
        title: `Reorder Window Open (${daysStockWillLast} Days Cover)`,
        message: `Below 22-day VIA target cover. Projected ${horizonDays}d replenishment need: ${(recommendedOrderVolume / 1_000_000).toFixed(2)}M L (~${recommendedOrderMt.toLocaleString()} MT).`,
        actionLabel: 'Open Executive Board',
        targetView: 'executive',
        recommendedQty: recommendedOrderVolume,
      });
    }

    if (activeServiceTank && serviceTankStatus === 'CRITICAL_SWITCH_DUE') {
      alerts.push({
        id: 'crit-service-tank',
        severity: 'critical',
        category: 'SERVICE_TANK',
        title: `Service Tank Switch Due (${activeServiceTank.name})`,
        message: `${serviceTankHoursRemaining}h (${(serviceTankUsable / 1000).toFixed(0)}k L usable) remaining${projectedSwitchHour ? ` — projected switch ~${projectedSwitchHour} MVT` : ''}. Verify standby tank JIG settling & water drain.`,
        actionLabel: '',
      });
    }

    const ullageRiskShipment = upcomingShipments.find(s => s.ullageRisk);
    if (ullageRiskShipment) {
      alerts.push({
        id: `ullage-risk-${ullageRiskShipment.id}`,
        severity: 'warning',
        category: 'ULLAGE',
        title: `NFF Arrival Ullage Watch: ${ullageRiskShipment.vessel}`,
        message: `Parcel ${(ullageRiskShipment.quantityLiters / 1_000_000).toFixed(2)}M L (ETA ${ullageRiskShipment.etaDays}d) exceeds projected NFF ullage (${(ullageRiskShipment.projectedUllageOnArrival / 1_000_000).toFixed(2)}M L).`,
        actionLabel: 'Review Shipment Board',
        targetView: 'executive',
      });
    }

    if (qcHeldUnitIds.length > 0) {
      alerts.push({
        id: 'qc-fleet-hold',
        severity: 'warning',
        category: 'QC',
        title: `QC Hold Active on ${qcHeldUnitIds.length} Unit(s): ${qcHeldUnitIds.join(', ')}`,
        message: `Excluded from available ramp turnaround capacity until Quality Control clears the hold.`,
        actionLabel: '',
      });
    }

    if (isFleetBottleneck) {
      alerts.push({
        id: 'fleet-bottleneck',
        severity: bottleneckSeverity === 'CRITICAL' ? 'critical' : 'warning',
        category: 'FLEET',
        title: bowserBridgingDeficitNext6h > 0 ? 'Refueller Bridging Deficit (Next 6h)' : 'Peak Turnaround Ramp Load',
        message: bottleneckMessage,
        actionLabel: '',
      });
    }

    return alerts;
  }, [
    daysStockWillLast,
    selectedFuelType,
    criticalDateStr,
    p90CriticalDateStr,
    recommendedOrderVolume,
    recommendedOrderMt,
    horizonDays,
    activeServiceTank,
    serviceTankStatus,
    serviceTankHoursRemaining,
    serviceTankUsable,
    projectedSwitchHour,
    upcomingShipments,
    qcHeldUnitIds,
    isFleetBottleneck,
    bottleneckSeverity,
    bowserBridgingDeficitNext6h,
    bottleneckMessage,
  ]);

  // ── 13. Live Full-Suite Synchronization Across Operational Modules ──
  const handleRecalculate = useCallback(async () => {
    setIsRecalculating(true);
    try {
      await Promise.allSettled([
        refreshData ? refreshData() : Promise.resolve(),
        refreshExternalFlights ? refreshExternalFlights() : Promise.resolve(),
        refreshSupplementaryLogs ? refreshSupplementaryLogs() : Promise.resolve(),
        loadAnalyticsBaseline(true),
        loadManualProjections(),
        serverTimeService.syncWithServer(),
      ]);
    } catch (err) {
      console.warn('[RealtimeForecastEngine] Recalculate refresh error:', err);
    } finally {
      setTimeout(() => setIsRecalculating(false), 350);
    }
  }, [refreshData, refreshExternalFlights, refreshSupplementaryLogs, loadAnalyticsBaseline, loadManualProjections]);

  // ── 14. CSV & JSON Telemetry Exports ──
  const exportForecastCSV = useCallback(() => {
    const headers = [
      'DAY',
      'DATE_MVT',
      'P50_USABLE_STOCK_L',
      'P90_STRESS_STOCK_L',
      'P10_UPPER_STOCK_L',
      'SAFE_RESERVE_L',
      'TOTAL_DAILY_SALES_L',
      'INT_SCHEDULED_L',
      'DOM_SCHEDULED_L',
      'SEAPLANE_L',
      'MARINE_LOADING_L',
      'ADHOC_MOVEMENTS_L',
      'TANKER_INFLOW_L',
    ];
    const rows = simulationData.map(p => [
      p.day,
      p.date,
      p.stockLevel,
      p.stockP90,
      p.stockP10,
      p.threshold,
      p.dailyDemand,
      p.intDemand,
      p.domDemand,
      p.seaplaneDemand,
      p.marineDemand,
      p.adhocDemand,
      p.shipmentInflow,
    ]);
    const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `MACL_Fuel_Forecast_${selectedFuelType}_${todayStr}.csv`;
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
      fuelType: selectedFuelType,
      horizonDays,
      nffMainUllage: nffSummary,
      projectedSales,
      dailyDemandBreakdown,
      manualProjections,
      inventory: {
        totalUsableStock,
        bulkGrossStock,
        bulkUsableStock,
        mobileUsableStock,
        deadStockVolume,
        recoveryTankVolume,
        ullageVolume,
        tankFarmBreakdown,
      },
      autonomy: {
        daysStockWillLast,
        p90DaysStockWillLast,
        daysToCritical,
        criticalDateStr,
        p90CriticalDateStr,
        recommendedOrderVolume,
        recommendedOrderMt,
      },
      simulation: simulationData,
      upcomingShipments,
      topAirlinesSummary,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `MACL_Fuel_Forecast_${selectedFuelType}_${todayStr}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, [
    todayStr,
    serverClock.mvtTimeWithSeconds,
    selectedFuelType,
    horizonDays,
    nffSummary,
    projectedSales,
    dailyDemandBreakdown,
    manualProjections,
    totalUsableStock,
    bulkGrossStock,
    bulkUsableStock,
    mobileUsableStock,
    deadStockVolume,
    recoveryTankVolume,
    ullageVolume,
    tankFarmBreakdown,
    daysStockWillLast,
    p90DaysStockWillLast,
    daysToCritical,
    criticalDateStr,
    p90CriticalDateStr,
    recommendedOrderVolume,
    recommendedOrderMt,
    simulationData,
    upcomingShipments,
    topAirlinesSummary,
  ]);

  return {
    serverClock,
    lastTelemetrySyncAt,
    baselineSource,
    analyticsBaseline,
    activeSchedulesCount,
    expiredSchedulesCount,
    activeDepartureLegsCount,
    activeIntSchedulesCount,
    activeDomSchedulesCount,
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
    manualProjections,
    upcomingSingleDayProjections,
    updateManualProjection,
    autoMarineDailyAvg,
    autoAdhocDailyAvg,
    autoSeaplaneDailyAvg,
    effectiveMarineDailyAvg,
    effectiveAdhocDailyAvg,
    effectiveSeaplaneDailyAvg,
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
    nffSummary,
    activeTanks,
    activeRefuellers,
    tankFarmBreakdown,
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
    todayTotalDelivered,
    nominalDailyBurnRate,
    effectiveDailyBurnRate,
    historicalDailyBurnRate,
    dailyDemandBreakdown,
    projectedSales,
    safeReserveThreshold,
    safeReserveDays,
    forecastAccuracy,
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
    qcHeldUnitIds,
    activeShiftCrewCount,
    todayFuelDelaysCount,
    isFleetBottleneck,
    bottleneckSeverity,
    bottleneckMessage,
    hourlyBottleneckMatrix,
    upcomingShipments,
    pastShipmentsHiddenCount,
    simulationData,
    daysStockWillLast,
    p90DaysStockWillLast,
    baselineDaysStockWillLast,
    daysToCritical,
    criticalDateStr,
    p90CriticalDateStr,
    recommendedOrderVolume,
    recommendedOrderMt,
    litersPerMt,
    coverageRatio,
    predictiveScheduleData,
    topAirlinesSummary,
    exportForecastCSV,
    exportForecastJSON,
  };
}
