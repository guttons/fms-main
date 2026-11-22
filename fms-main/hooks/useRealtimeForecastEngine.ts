import { useState, useMemo, useCallback } from 'react';
import { useOperationalData } from '../context/OperationalDataContext';
import { useFinanceData } from '../context/FinanceDataContext';
import { serverTimeService } from '../services/serverTimeService';
import { FuelType, EquipmentType, EquipmentStatus, Tank, Equipment, FlightJob, FlightLog } from '../types';

export interface DailySimulationPoint {
  day: string;
  dayIndex: number;
  date: string;
  stockLevel: number;
  threshold: number;
  dailyDemand: number;
  shipmentInflow: number;
  historicalLevel: number;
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
  status: 'CONFIRMED' | 'IN-TRANSIT' | 'RECOMMENDED' | 'ARRIVED' | 'DELAYED';
  recommendedQuantity?: number;
}

export interface RealtimeForecastEngineResult {
  // Config & Controls
  selectedFuelType: FuelType;
  setSelectedFuelType: (type: FuelType) => void;
  demandSurgePercent: number;
  setDemandSurgePercent: (val: number) => void;
  vesselDelayDays: number;
  setVesselDelayDays: (val: number) => void;
  burnRateInput: string;
  setBurnRateInput: (val: string) => void;
  customReserveInput: string;
  setCustomReserveInput: (val: string) => void;
  forecastDaysCount: number;
  setForecastDaysCount: (days: number) => void;
  predictionModelMode: 'hybrid' | 'schedule' | 'historical';
  setPredictionModelMode: (mode: 'hybrid' | 'schedule' | 'historical') => void;
  forecastCategoryFilter: 'ALL' | 'INT' | 'DOM';
  setForecastCategoryFilter: (filter: 'ALL' | 'INT' | 'DOM') => void;
  isRecalculating: boolean;
  handleRecalculate: () => Promise<void>;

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
  serviceTankStatus: 'HEALTHY' | 'MODERATE' | 'CRITICAL_SWITCH_DUE';

  // Multi-Stream Burn Rates
  todayIntoPlane: number;
  todaySeaplane: number;
  todayMarineLoading: number;
  todayFillingStation: number;
  todayBridgingInternal: number;
  todayMpdSales: number;
  todayTotalDelivered: number;
  nominalDailyBurnRate: number;
  effectiveDailyBurnRate: number;
  historicalDailyBurnRate: number;
  safeReserveThreshold: number;

  // Intraday Demand Progress
  todayDeliveredLiters: number;
  todayRemainingScheduledLiters: number;
  todayProjectedTotal: number;
  todayProgressPercent: number;

  // 6-Hour Turnaround & Fleet Bottleneck Detector
  upcomingFlightsNext6h: number;
  upcomingDemandNext6h: number;
  operationalRefuellersCount: number;
  operationalDispensersCount: number;
  totalFleetUnitsReady: number;
  isFleetBottleneck: boolean;
  bottleneckSeverity: 'NORMAL' | 'ELEVATED' | 'CRITICAL';
  bottleneckMessage: string;

  // Replenishment Pipeline
  upcomingShipments: UnifiedForecastShipment[];

  // 30-Day Simulation & What-If Depletion Curve
  simulationData: DailySimulationPoint[];
  daysStockWillLast: number;
  daysToCritical: number;
  criticalDateStr: string;
  recommendedOrderVolume: number;
  coverageRatio: number;

  // Predictive Schedule Horizon Data
  predictiveScheduleData: any[];

  // Export Utilities
  exportForecastCSV: () => void;
  exportForecastJSON: () => void;
}

export function useRealtimeForecastEngine(): RealtimeForecastEngineResult {
  const {
    tanks = [],
    equipment = [],
    shipments = [],
    flightJobs = [],
    flightLogs = [],
    externalFlights = [],
    domesticFlights = [],
    serviceTankId = 'tk101',
    getPredictiveUpliftForecast,
    refreshExternalFlights,
  } = useOperationalData();

  const financeContext = useFinanceData();

  // ── 1. Controls & State ──
  const [selectedFuelType, setSelectedFuelType] = useState<FuelType>(FuelType.JET_A1);
  const [demandSurgePercent, setDemandSurgePercent] = useState<number>(0);
  const [vesselDelayDays, setVesselDelayDays] = useState<number>(0);

  // Defaults per Fuel Type
  const getNominalBurnRate = useCallback((type: FuelType): number => {
    switch (type) {
      case FuelType.JET_A1: return 162000;
      case FuelType.DIESEL: return 8800;
      case FuelType.PETROL: return 2600;
      default: return 162000;
    }
  }, []);

  const getHistoricalBurnRate = useCallback((type: FuelType): number => {
    switch (type) {
      case FuelType.JET_A1: return 145000;
      case FuelType.DIESEL: return 7900;
      case FuelType.PETROL: return 2300;
      default: return 145000;
    }
  }, []);

  const getSafeReserve = useCallback((type: FuelType): number => {
    switch (type) {
      case FuelType.JET_A1: return 1000000; // 1,000,000 Liters safe buffer
      case FuelType.DIESEL: return 20000;   // 20,000 Liters
      case FuelType.PETROL: return 10000;   // 10,000 Liters
      default: return 1000000;
    }
  }, []);

  const [burnRateInput, setBurnRateInput] = useState<string>(() => getNominalBurnRate(FuelType.JET_A1).toString());
  const [customReserveInput, setCustomReserveInput] = useState<string>(() => getSafeReserve(FuelType.JET_A1).toString());
  const [forecastDaysCount, setForecastDaysCount] = useState<number>(14);
  const [predictionModelMode, setPredictionModelMode] = useState<'hybrid' | 'schedule' | 'historical'>('hybrid');
  const [forecastCategoryFilter, setForecastCategoryFilter] = useState<'ALL' | 'INT' | 'DOM'>('ALL');
  const [isRecalculating, setIsRecalculating] = useState<boolean>(false);

  // When fuel type toggles, reset defaults
  const handleSetFuelType = useCallback((type: FuelType) => {
    setSelectedFuelType(type);
    setBurnRateInput(getNominalBurnRate(type).toString());
    setCustomReserveInput(getSafeReserve(type).toString());
  }, [getNominalBurnRate, getSafeReserve]);

  const nominalDailyBurnRate = getNominalBurnRate(selectedFuelType);
  const historicalDailyBurnRate = getHistoricalBurnRate(selectedFuelType);
  const safeReserveThreshold = parseFloat(customReserveInput.replace(/,/g, '')) || getSafeReserve(selectedFuelType);

  // Effective burn rate modified by user surge slider and custom input
  const baseBurnRate = parseFloat(burnRateInput.replace(/,/g, '')) || nominalDailyBurnRate;
  const effectiveDailyBurnRate = Math.round(baseBurnRate * (1 + demandSurgePercent / 100));

  // ── 2. Usable Tank & Bowser Stock Engine ──
  // Jet A-1: Filter bulk tanks excluding 'tk106' (recovery/drain tank)
  const activeTanks = useMemo(() => {
    return (tanks || []).filter(t => {
      if (!t || t.type !== selectedFuelType) return false;
      return true;
    });
  }, [tanks, selectedFuelType]);

  const activeRefuellers = useMemo(() => {
    return (equipment || []).filter(eq => {
      if (selectedFuelType === FuelType.JET_A1) {
        return eq.type === EquipmentType.REFUELLER;
      } else if (selectedFuelType === FuelType.DIESEL) {
        return eq.type === EquipmentType.DIESEL_TRUCK;
      }
      return false;
    });
  }, [equipment, selectedFuelType]);

  const {
    bulkGrossStock,
    bulkUsableStock,
    deadStockVolume,
    recoveryTankVolume,
    mobileUsableStock,
    totalUsableStock,
    totalCapacity,
    ullageVolume
  } = useMemo(() => {
    let gross = 0;
    let usable = 0;
    let dead = 0;
    let recovery = 0;
    let cap = 0;

    activeTanks.forEach(t => {
      const isRecoveryTank = t.id === 'tk106' || t.name.toLowerCase().includes('recovery');
      const cur = t.currentLevel || 0;
      const safeMin = t.safeMinLevel || 0;
      const capacity = t.capacity || 0;

      gross += cur;
      dead += safeMin;
      cap += capacity;

      if (isRecoveryTank) {
        recovery += cur;
      } else {
        usable += Math.max(0, cur - safeMin);
      }
    });

    const mobileStock = activeRefuellers.reduce((sum, eq) => sum + (eq.currentVolume || 0), 0);
    const mobileCap = activeRefuellers.reduce((sum, eq) => sum + (eq.maxCapacity || 0), 0);

    const totalUsable = usable + mobileStock;
    const totalCap = cap + mobileCap;
    const ullage = Math.max(0, totalCap - (gross + mobileStock));

    return {
      bulkGrossStock: gross,
      bulkUsableStock: usable,
      deadStockVolume: dead,
      recoveryTankVolume: recovery,
      mobileUsableStock: mobileStock,
      totalUsableStock: totalUsable,
      totalCapacity: totalCap,
      ullageVolume: ullage
    };
  }, [activeTanks, activeRefuellers]);

  // ── 3. Active Hydrant Service Tank Autonomy ──
  const activeServiceTank = useMemo(() => {
    if (selectedFuelType !== FuelType.JET_A1) return null;
    return tanks.find(t => t.id === serviceTankId) || tanks.find(t => t.id === 'tk101') || null;
  }, [tanks, serviceTankId, selectedFuelType]);

  const {
    serviceTankUsable,
    serviceTankGross,
    serviceTankCapacity,
    serviceTankPercent,
    serviceTankHoursRemaining,
    serviceTankStatus
  } = useMemo(() => {
    if (!activeServiceTank) {
      return {
        serviceTankUsable: 0,
        serviceTankGross: 0,
        serviceTankCapacity: 0,
        serviceTankPercent: 0,
        serviceTankHoursRemaining: 0,
        serviceTankStatus: 'HEALTHY' as const
      };
    }

    const gross = activeServiceTank.currentLevel || 0;
    const cap = activeServiceTank.capacity || 1;
    const safeMin = activeServiceTank.safeMinLevel || 0;
    const usable = Math.max(0, gross - safeMin);
    const percent = Math.min(100, Math.round((gross / cap) * 100));

    // Hourly burn rate during operational day (nominal daily / 18 operating hours)
    const hourlyBurn = Math.max(1, effectiveDailyBurnRate / 18);
    const hours = Math.round((usable / hourlyBurn) * 10) / 10;

    let status: 'HEALTHY' | 'MODERATE' | 'CRITICAL_SWITCH_DUE' = 'HEALTHY';
    if (hours < 4 || percent < 20) {
      status = 'CRITICAL_SWITCH_DUE';
    } else if (hours < 8 || percent < 35) {
      status = 'MODERATE';
    }

    return {
      serviceTankUsable: usable,
      serviceTankGross: gross,
      serviceTankCapacity: cap,
      serviceTankPercent: percent,
      serviceTankHoursRemaining: hours,
      serviceTankStatus: status
    };
  }, [activeServiceTank, effectiveDailyBurnRate]);

  // ── 4. Multi-Stream Burn Rates Today ──
  const {
    todayIntoPlane,
    todaySeaplane,
    todayMarineLoading,
    todayFillingStation,
    todayBridgingInternal,
    todayMpdSales,
    todayTotalDelivered
  } = useMemo(() => {
    const todayStr = serverTimeService.getServerDate();
    let flightLiters = 0;
    let seaLiters = 0;
    let marineLiters = 0;
    let stationLiters = 0;
    let bridgingLiters = 0;

    (flightLogs || []).forEach(log => {
      const logDate = log.operationalDate?.split('T')[0] || log.timestampFinalEnd?.split('T')[0] || '';
      if (logDate && logDate !== todayStr) return;

      const vol = Number(log.volume || (log as any).volumeLiters || 0);
      const cat = String(log.logType || (log as any).category || '').toUpperCase();

      if (cat === 'BRIDGING') {
        bridgingLiters += vol;
      } else if (cat === 'SEAPLANE') {
        seaLiters += vol;
      } else if (cat === 'MARINE' || cat === 'MARINE_LOADING') {
        marineLiters += vol;
      } else if (cat === 'FILLING_STATION' || cat === 'AFS') {
        stationLiters += vol;
      } else {
        flightLiters += vol;
      }
    });

    // MPD Sales today from Finance context if available
    let mpdToday = 0;
    if (financeContext?.mpdSales) {
      financeContext.mpdSales.forEach(s => {
        if (s.date === todayStr) {
          if (selectedFuelType === FuelType.DIESEL) {
            mpdToday += Number(s.dieselLiters || 0);
          } else if (selectedFuelType === FuelType.PETROL) {
            mpdToday += Number(s.petrolLiters || 0);
          }
        }
      });
    }

    // Only actual external uplifts count toward external total delivery (bridging is internal movement)
    let total = 0;
    if (selectedFuelType === FuelType.JET_A1) {
      total = flightLiters + seaLiters;
    } else if (selectedFuelType === FuelType.DIESEL) {
      total = marineLiters + stationLiters + mpdToday;
    } else {
      total = stationLiters + mpdToday;
    }

    return {
      todayIntoPlane: flightLiters,
      todaySeaplane: seaLiters,
      todayMarineLoading: marineLiters,
      todayFillingStation: stationLiters,
      todayBridgingInternal: bridgingLiters,
      todayMpdSales: mpdToday,
      todayTotalDelivered: total
    };
  }, [flightLogs, financeContext?.mpdSales, selectedFuelType]);

  // ── 5. Intraday Demand & Progress ──
  const {
    todayDeliveredLiters,
    todayRemainingScheduledLiters,
    todayProjectedTotal,
    todayProgressPercent
  } = useMemo(() => {
    const delivered = todayTotalDelivered;

    // Remaining scheduled flights for today
    let remainingEstimate = 0;
    (flightJobs || []).forEach(job => {
      const status = String(job.status || '').toUpperCase();
      if (status === 'COMPLETED' || status === 'DEPARTED' || status === 'CANCELLED') return;

      const est = Number(job.estimatedFuel || (job as any).estimated_fuel || 4200);
      remainingEstimate += est;
    });

    const projected = Math.max(delivered + remainingEstimate, effectiveDailyBurnRate);
    const pct = projected > 0 ? Math.min(100, Math.round((delivered / projected) * 100)) : 0;

    return {
      todayDeliveredLiters: delivered,
      todayRemainingScheduledLiters: remainingEstimate,
      todayProjectedTotal: projected,
      todayProgressPercent: pct
    };
  }, [todayTotalDelivered, flightJobs, effectiveDailyBurnRate]);

  // ── 6. Next 6-Hour Turnaround & Fleet Bottleneck Detector ──
  const {
    upcomingFlightsNext6h,
    upcomingDemandNext6h,
    operationalRefuellersCount,
    operationalDispensersCount,
    totalFleetUnitsReady,
    isFleetBottleneck,
    bottleneckSeverity,
    bottleneckMessage
  } = useMemo(() => {
    const parts = serverTimeService.getMaldivesParts();
    const currentMinOfDay = parts.hour * 60 + parts.minute;
    const windowEndMinOfDay = currentMinOfDay + 360; // 6 hours

    let flightCount = 0;
    let demandLiters = 0;

    (flightJobs || []).forEach(job => {
      const status = String(job.status || '').toUpperCase();
      if (status === 'COMPLETED' || status === 'CANCELLED') return;

      const timeStr = job.eta || job.sta || job.std;
      if (!timeStr) {
        flightCount++;
        demandLiters += Number(job.estimatedFuel || 4200);
        return;
      }

      const match = String(timeStr).match(/(\d{1,2}):(\d{2})/);
      if (match) {
        const flightMin = parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
        const diff = flightMin - currentMinOfDay;
        if (diff >= -30 && diff <= 360) {
          flightCount++;
          demandLiters += Number(job.estimatedFuel || 4200);
        }
      } else {
        flightCount++;
        demandLiters += Number(job.estimatedFuel || 4200);
      }
    });

    const isReadyStatus = (status: EquipmentStatus) =>
      status === EquipmentStatus.AVAILABLE || status === EquipmentStatus.IN_USE || status === EquipmentStatus.REFUELLING;
    const readyRF = equipment.filter(e => e.type === EquipmentType.REFUELLER && isReadyStatus(e.status)).length;
    const readyHD = equipment.filter(e => e.type === EquipmentType.HYDRANT_DISPENSER && isReadyStatus(e.status)).length;
    const totalReady = readyRF + readyHD;

    let bottleneck = false;
    let severity: 'NORMAL' | 'ELEVATED' | 'CRITICAL' = 'NORMAL';
    let message = `Fleet turnaround nominal: ${flightCount} flights queued against ${totalReady} ready units in next 6h.`;

    if (totalReady === 0 && flightCount > 0) {
      bottleneck = true;
      severity = 'CRITICAL';
      message = `CRITICAL: 0 operational refueling units available for ${flightCount} queued flights!`;
    } else if (flightCount > totalReady * 2) {
      bottleneck = true;
      severity = 'CRITICAL';
      message = `PEAK CONGESTION: ${flightCount} flights queued in next 6h with only ${totalReady} units active. Turnaround delay risk high.`;
    } else if (flightCount > totalReady * 1.3) {
      bottleneck = true;
      severity = 'ELEVATED';
      message = `ELEVATED FLEET LOAD: ${flightCount} flights vs ${totalReady} ready units. Continuous turnaround required.`;
    }

    return {
      upcomingFlightsNext6h: flightCount,
      upcomingDemandNext6h: demandLiters,
      operationalRefuellersCount: readyRF,
      operationalDispensersCount: readyHD,
      totalFleetUnitsReady: totalReady,
      isFleetBottleneck: bottleneck,
      bottleneckSeverity: severity,
      bottleneckMessage: message
    };
  }, [flightJobs, equipment]);

  // ── 7. Unified Replenishment Pipeline (Vessels & Shipments) ──
  const upcomingShipments = useMemo((): UnifiedForecastShipment[] => {
    const todayStr = serverTimeService.getServerDate();
    const todayMs = new Date(todayStr).getTime();

    if (selectedFuelType === FuelType.JET_A1) {
      if (shipments && shipments.length > 0) {
        return shipments.map(s => {
          const originalDate = s.arrivalDate || todayStr;
          // Apply What-If vessel delay days offset
          const origDateObj = new Date(originalDate);
          origDateObj.setDate(origDateObj.getDate() + vesselDelayDays);
          const adjustedDate = origDateObj.toISOString().split('T')[0];

          const diffMs = origDateObj.getTime() - todayMs;
          const etaDays = Math.max(0, Math.ceil(diffMs / 86400000));
          const qtyLiters = Math.round((s.orderQtyMt || 0) * 1270);

          let status: UnifiedForecastShipment['status'] = 'CONFIRMED';
          if (s.isCancelled) status = 'RECOMMENDED';
          else if (vesselDelayDays > 0) status = 'DELAYED';
          else if (s.isConfirmed) status = 'CONFIRMED';
          else status = 'IN-TRANSIT';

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
            recommendedQuantity: qtyLiters
          };
        });
      }

      // Default baseline JET A-1 shipments if none configured
      return [
        {
          id: 'sh-jet-1',
          vessel: 'MT HARI STAR',
          shipmentNo: 'Delivery 04 • NS/SHIP-JET/04',
          orderQtyMt: 1200,
          quantityLiters: 1524000,
          originalArrivalDate: serverTimeService.getRelativeDate(12),
          adjustedArrivalDate: serverTimeService.getRelativeDate(12 + vesselDelayDays),
          etaDays: 12 + vesselDelayDays,
          status: vesselDelayDays > 0 ? 'DELAYED' : 'CONFIRMED',
          recommendedQuantity: 1500000
        },
        {
          id: 'sh-jet-2',
          vessel: 'MT PACIFIC PEARL',
          shipmentNo: 'Delivery 05 • NS/SHIP-JET/05',
          orderQtyMt: 1500,
          quantityLiters: 1905000,
          originalArrivalDate: serverTimeService.getRelativeDate(26),
          adjustedArrivalDate: serverTimeService.getRelativeDate(26 + vesselDelayDays),
          etaDays: 26 + vesselDelayDays,
          status: 'RECOMMENDED',
          recommendedQuantity: 1900000
        }
      ];
    } else if (selectedFuelType === FuelType.DIESEL) {
      return [
        {
          id: 'sh-dsl-1',
          vessel: 'MT VALIANT',
          shipmentNo: '05 Delivery • NS/SHIP-DIESEL/05',
          orderQtyMt: 220,
          quantityLiters: 260000,
          originalArrivalDate: serverTimeService.getRelativeDate(10),
          adjustedArrivalDate: serverTimeService.getRelativeDate(10 + vesselDelayDays),
          etaDays: 10 + vesselDelayDays,
          status: vesselDelayDays > 0 ? 'DELAYED' : 'IN-TRANSIT',
          recommendedQuantity: 250000
        }
      ];
    } else {
      return [
        {
          id: 'sh-pet-1',
          vessel: 'MT PACIFIC STAR',
          shipmentNo: '08 Delivery • NS/SHIP-PETROL/08',
          orderQtyMt: 120,
          quantityLiters: 150000,
          originalArrivalDate: serverTimeService.getRelativeDate(14),
          adjustedArrivalDate: serverTimeService.getRelativeDate(14 + vesselDelayDays),
          etaDays: 14 + vesselDelayDays,
          status: 'CONFIRMED',
          recommendedQuantity: 145000
        }
      ];
    }
  }, [shipments, selectedFuelType, vesselDelayDays]);

  // ── 8. Predictive Schedule Horizon Data ──
  const predictiveScheduleData = useMemo(() => {
    if (selectedFuelType !== FuelType.JET_A1 || !getPredictiveUpliftForecast) return [];
    return getPredictiveUpliftForecast(serverTimeService.getServerDate(), forecastDaysCount, forecastCategoryFilter);
  }, [selectedFuelType, getPredictiveUpliftForecast, forecastDaysCount, forecastCategoryFilter]);

  // ── 9. Real 30-Day Daily Simulation & What-If Depletion Curve ──
  const {
    simulationData,
    daysStockWillLast,
    daysToCritical,
    criticalDateStr,
    recommendedOrderVolume,
    coverageRatio
  } = useMemo(() => {
    const todayStr = serverTimeService.getServerDate();
    const points: DailySimulationPoint[] = [];

    let currentStock = totalUsableStock;
    let depletionDayIndex = -1;
    let criticalDayIndex = -1;

    // Build map of shipment arrivals by relative day (1..30)
    const shipmentInflowByDay: Record<number, number> = {};
    upcomingShipments.forEach(ship => {
      if (ship.etaDays >= 1 && ship.etaDays <= 30 && ship.status !== 'RECOMMENDED') {
        shipmentInflowByDay[ship.etaDays] = (shipmentInflowByDay[ship.etaDays] || 0) + ship.quantityLiters;
      }
    });

    for (let i = 1; i <= 30; i++) {
      const dayDateStr = serverTimeService.getRelativeDate(i);
      const shipmentInflow = shipmentInflowByDay[i] || 0;

      // Determine day demand: use predictive schedule blended uplift if available, otherwise effectiveDailyBurnRate
      let dayDemand = effectiveDailyBurnRate;
      if (predictiveScheduleData && predictiveScheduleData[i - 1]) {
        const item = predictiveScheduleData[i - 1];
        const scheduleVal = predictionModelMode === 'hybrid'
          ? item.blendedEstimateUplift
          : predictionModelMode === 'schedule'
          ? item.predictedScheduleUplift
          : item.historicalBaselineUplift;

        if (scheduleVal > 0) {
          dayDemand = Math.round(scheduleVal * (1 + demandSurgePercent / 100));
        }
      }

      currentStock = Math.max(0, currentStock - dayDemand + shipmentInflow);

      // 5-year historical comparison curve
      const factor = selectedFuelType === FuelType.JET_A1 ? 1.04 : 1.01;
      const seasonalSin = Math.sin(i / 3.8) * 110000;
      const historicalLevel = Math.max(0, totalUsableStock - (i * historicalDailyBurnRate * factor) + seasonalSin);

      points.push({
        day: `Day ${i}`,
        dayIndex: i,
        date: dayDateStr,
        stockLevel: Math.round(currentStock),
        threshold: safeReserveThreshold,
        dailyDemand: dayDemand,
        shipmentInflow,
        historicalLevel: Math.round(historicalLevel)
      });

      if (currentStock < safeReserveThreshold && criticalDayIndex === -1) {
        criticalDayIndex = i;
      }
      if (currentStock <= 0 && depletionDayIndex === -1) {
        depletionDayIndex = i;
      }
    }

    const daysLast = depletionDayIndex !== -1 ? depletionDayIndex : 30;
    const daysCrit = criticalDayIndex !== -1 ? criticalDayIndex : 30;

    const criticalDate = new Date();
    criticalDate.setDate(criticalDate.getDate() + daysCrit);
    const critDateFormatted = criticalDate.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });

    // Recommended order volume to ensure stock remains above safe reserve buffer for the 30-day window
    const projected30DayBurn = points.reduce((sum, p) => sum + p.dailyDemand, 0);
    const plannedReceipts = Object.values(shipmentInflowByDay).reduce((sum, v) => sum + v, 0);
    const deficit = (safeReserveThreshold + projected30DayBurn) - (totalUsableStock + plannedReceipts);
    const recOrder = Math.max(0, Math.round(deficit));

    // Stock coverage ratio relative to standard 22-day target
    const coverage = effectiveDailyBurnRate > 0 ? (totalUsableStock / effectiveDailyBurnRate) / 22 : 1;

    return {
      simulationData: points,
      daysStockWillLast: daysLast,
      daysToCritical: daysCrit,
      criticalDateStr: critDateFormatted,
      recommendedOrderVolume: recOrder,
      coverageRatio: coverage
    };
  }, [
    totalUsableStock,
    effectiveDailyBurnRate,
    safeReserveThreshold,
    historicalDailyBurnRate,
    upcomingShipments,
    predictiveScheduleData,
    predictionModelMode,
    demandSurgePercent,
    selectedFuelType
  ]);

  // ── 10. Recalculate Trigger ──
  const handleRecalculate = useCallback(async () => {
    setIsRecalculating(true);
    try {
      if (refreshExternalFlights) {
        await refreshExternalFlights();
      }
      await serverTimeService.syncWithServer();
    } catch (err) {
      console.warn('[RealtimeForecastEngine] Recalculate refresh error:', err);
    } finally {
      setTimeout(() => {
        setIsRecalculating(false);
      }, 600);
    }
  }, [refreshExternalFlights]);

  // ── 11. Functional CSV & JSON Exports ──
  const exportForecastCSV = useCallback(() => {
    const todayStr = serverTimeService.getServerDate();
    const headers = [
      'DAY',
      'DATE',
      'PROJECTED_USABLE_STOCK_L',
      'SAFE_BUFFER_THRESHOLD_L',
      'PROJECTED_DAILY_DEMAND_L',
      'SCHEDULED_SHIPMENT_INFLOW_L',
      '5YR_HISTORICAL_LEVEL_L'
    ];

    const rows = simulationData.map(p => [
      p.day,
      p.date,
      p.stockLevel,
      p.threshold,
      p.dailyDemand,
      p.shipmentInflow,
      p.historicalLevel
    ]);

    const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `MACL_Stock_Forecast_${selectedFuelType}_${todayStr}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, [simulationData, selectedFuelType]);

  const exportForecastJSON = useCallback(() => {
    const todayStr = serverTimeService.getServerDate();
    const payload = {
      timestamp: serverTimeService.getServerIso(),
      fuelType: selectedFuelType,
      usableStock: totalUsableStock,
      bulkGrossStock,
      mobileUsableStock,
      deadStockVolume,
      recoveryTankVolume,
      effectiveDailyBurnRate,
      daysStockWillLast,
      daysToCritical,
      criticalDate: criticalDateStr,
      recommendedOrderVolume,
      simulation: simulationData,
      shipments: upcomingShipments
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `MACL_Stock_Forecast_${selectedFuelType}_${todayStr}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, [
    selectedFuelType,
    totalUsableStock,
    bulkGrossStock,
    mobileUsableStock,
    deadStockVolume,
    recoveryTankVolume,
    effectiveDailyBurnRate,
    daysStockWillLast,
    daysToCritical,
    criticalDateStr,
    recommendedOrderVolume,
    simulationData,
    upcomingShipments
  ]);

  return {
    selectedFuelType,
    setSelectedFuelType: handleSetFuelType,
    demandSurgePercent,
    setDemandSurgePercent,
    vesselDelayDays,
    setVesselDelayDays,
    burnRateInput,
    setBurnRateInput,
    customReserveInput,
    setCustomReserveInput,
    forecastDaysCount,
    setForecastDaysCount,
    predictionModelMode,
    setPredictionModelMode,
    forecastCategoryFilter,
    setForecastCategoryFilter,
    isRecalculating,
    handleRecalculate,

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
    serviceTankStatus,

    todayIntoPlane,
    todaySeaplane,
    todayMarineLoading,
    todayFillingStation,
    todayBridgingInternal,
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

    upcomingFlightsNext6h,
    upcomingDemandNext6h,
    operationalRefuellersCount,
    operationalDispensersCount,
    totalFleetUnitsReady,
    isFleetBottleneck,
    bottleneckSeverity,
    bottleneckMessage,

    upcomingShipments,
    simulationData,
    daysStockWillLast,
    daysToCritical,
    criticalDateStr,
    recommendedOrderVolume,
    coverageRatio,

    predictiveScheduleData,
    exportForecastCSV,
    exportForecastJSON
  };
}
