
import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Equipment, Tank, FlightJob, EquipmentStatus as EqStatus, Alert, FlightLog, BridgingLog, StaffMember, UserRole, Vessel, ShipmentData, InternationalSchedule, ScheduleCrossCheckResult, PredictiveUpliftForecast, isDomesticFlight, DelayLog, TicketCategory, TicketSequenceConfig, QcEquipmentCheck, QcSamplingLog, DailyVehicleQcSummary, CarriedForwardFlight, BriefingHandoverSummary, VvipBriefingEntry } from '../types';
import { EQUIPMENT, TANKS } from '../constants';
import { supabaseService } from '../services/supabaseService';
import { qcService } from '../services/qcService';
import { evaluateDailyVehicleQcStatus } from '../constants/qcChecklists';
import { scheduleImportService } from '../services/scheduleImportService';
import { supabase } from '../supabase';
import { sendNativeNotification, subscribeToWebPush } from '../utils/pwa';
import { cleanAircraftTypeName } from '../services/aircraftLookupService';
import { ticketGeneratorService, DEFAULT_TICKET_SEQUENCES } from '../services/ticketGeneratorService';
import { serverTimeService } from '../services/serverTimeService';

import { INITIAL_STAFF_LIST } from '../constants/staffList';

interface ShiftBriefingInfo {
  info: { text: string; type: string; isHighAlert?: boolean }[];
  dieselNeeds: string[];
  staffAssignments?: {
    activeOperators: string[];
    activeOfficers: string[];
    hydrantOpsOfficers: string[];
    dutySupervisor?: string;
    shiftInCharge?: string;
    dutySupervisors?: string[];
    shiftInCharges?: string[];
    attendees?: string[];
    dailyCompleted?: string[];
    frozenFlights?: {
      intl?: any[];
      domestic?: any[];
      adhoc?: any[];
    } | null;
    adhocFlights?: any[];
    staffStatuses?: Record<string, string>;
    domesticTeams?: any[];
    equipmentAssignments?: Record<string, { op1: string; op2: string }>;
    dieselAssignments?: Record<string, { op1: string; op2: string }>;
    stockAssignment?: { staffId: string };
    jetTransfer?: { op1: string; op2: string; enabled: boolean };
    remarks?: string;
    dutyAttendance?: Record<string, boolean>;
    vvipFlights?: VvipBriefingEntry[];
    carriedForwardIn?: CarriedForwardFlight[];
    carriedForwardOut?: CarriedForwardFlight[];
    handoverSignOff?: BriefingHandoverSummary | null;
  };
}

export type BriefingInfo = ShiftBriefingInfo;

export type BriefingShift = 'Morning' | 'Evening' | 'Night';

interface OperationalDataContextType {
  equipment: Equipment[];
  tanks: Tank[];
  flightJobs: FlightJob[];
  rawFlightJobs: FlightJob[];
  domesticFlights: any[];
  externalFlights: any[];
  isExternalFlightsLoading: boolean;
  refreshExternalFlights: () => Promise<void>;
  briefingInfo: ShiftBriefingInfo;
  selectedBriefingShift: BriefingShift;
  setSelectedBriefingShift: (shift: BriefingShift) => void;
  selectedBriefingDate: string;
  setSelectedBriefingDate: (date: string) => void;
  alerts: Alert[];
  domesticAssignments: any[];
  flightLogs: FlightLog[];
  fillingStationLogs: FlightLog[];
  bridgingLogs: BridgingLog[];
  lastTelemetrySyncAt: string;
  refreshSupplementaryLogs: () => Promise<void>;
  emitTelemetryPulse: (source: string) => void;
  isAlertsLoading: boolean;
  shipments: ShipmentData[];
  updateShipment: (index: number, fields: Partial<ShipmentData>) => void;
  addShipment: () => void;
  removeShipment: () => void;
  updateEquipmentStatus: (id: string, status: EqStatus) => void;
  updateEquipment: (id: string, updates: Partial<Equipment>) => Promise<void>;
  addEquipment: (eq: Omit<Equipment, 'id' | 'lastUpdated'>) => Promise<void>;
  deleteEquipment: (id: string) => Promise<void>;
  updateTankLevel: (id: string, newLevel: number) => Promise<void>;
  addTank: (tank: Omit<Tank, 'id' | 'lastUpdated'>) => Promise<void>;
  updateTank: (id: string, updates: Partial<Omit<Tank, 'id'>>) => Promise<void>;
  deleteTank: (id: string) => Promise<void>;
  updateBriefingInfo: (info: any[], dieselNeeds: string[], staffAssignments?: any) => Promise<void>;
  updateFlightJob: (id: string, updates: Partial<FlightJob>) => Promise<void>;
  addFlightJob: (job: FlightJob) => Promise<void>;
  deleteFlightJob: (id: string) => Promise<void>;
  updateFlightLog: (id: string, updates: Partial<FlightLog>) => Promise<void>;
  addFlightLogEntry: (log: FlightLog) => void;
  deleteFlightLogEntry: (id: string, fallbackFlightNumber?: string, fallbackDeliveryNumber?: string, operationalDate?: string) => void;
  createAlert: (alert: Omit<Alert, 'id'>) => Promise<boolean>;
  acknowledgeAlert: (id: string, staffName?: string) => Promise<void>;
  acknowledgeAllAlerts: (ids: string[]) => Promise<void>;
  clearAllAlerts: () => Promise<void>;
  deleteAlerts: (ids: string[]) => Promise<void>;
  updateDomesticAssignment: (teamName: string, op1: string, op2: string) => Promise<void>;
  refreshData: () => Promise<void>;
  isLoading: boolean;
  staff: StaffMember[];
  addStaff: (member: Omit<StaffMember, 'id'>) => Promise<void>;
  updateStaff: (id: string, updates: Partial<Omit<StaffMember, 'id'>>) => Promise<void>;
  deleteStaff: (id: string) => Promise<void>;
  vessels: Vessel[];
  addVessel: (vessel: Omit<Vessel, 'id' | 'created_at'>) => Promise<void>;
  updateVessel: (id: string, updates: Partial<Omit<Vessel, 'id'>>) => Promise<void>;
  deleteVessel: (id: string) => Promise<void>;
  serviceTankId: string;
  setServiceTankId: (tankId: string) => Promise<void>;
  internationalSchedules: InternationalSchedule[];
  importInternationalSchedules: (schedules: InternationalSchedule[]) => Promise<void>;
  saveInternationalSchedule: (schedule: InternationalSchedule) => Promise<void>;
  deleteInternationalSchedule: (id: string) => Promise<void>;
  deleteAllInternationalSchedules: () => Promise<void>;
  toggleInternationalScheduleActive: (id: string, isActive: boolean) => Promise<void>;
  crossCheckDailyFlights: (dateStr?: string) => ScheduleCrossCheckResult[];
  getPredictiveUpliftForecast: (startDateStr?: string, daysCount?: number, categoryFilter?: 'ALL' | 'INT' | 'DOM', liveBigQueryFlightAvgs?: Record<string, number>) => PredictiveUpliftForecast[];
  delayLogs: DelayLog[];
  createDelayLog: (log: Omit<DelayLog, 'id'>) => Promise<DelayLog>;
  updateDelayLog: (id: string, updates: Partial<DelayLog>) => Promise<void>;
  deleteDelayLog: (id: string) => Promise<void>;
  ticketSequences: Record<TicketCategory, TicketSequenceConfig>;
  isTicketAutoEnabled: (category: TicketCategory) => boolean;
  refreshTicketSequences: () => Promise<void>;
  generateTicketNumber: (category: TicketCategory, operatorId?: string, forceAuto?: boolean) => Promise<{ success: boolean; ticketNumber?: string; isAutoEnabled: boolean; message?: string }>;
  updateTicketSequence: (category: TicketCategory, updates: Partial<TicketSequenceConfig>, currentUser?: any) => Promise<void>;
  previewNextTicketNumber: (category: TicketCategory) => string;
  // Aviation Quality Control Checks (OM-001, O-003-I, O-003)
  qcEquipmentChecks: QcEquipmentCheck[];
  qcSamplingLogs: QcSamplingLog[];
  refreshQcData: () => Promise<void>;
  saveQcEquipmentCheck: (check: QcEquipmentCheck) => Promise<QcEquipmentCheck>;
  saveQcSamplingLog: (log: QcSamplingLog) => Promise<QcSamplingLog>;
  deleteQcEquipmentCheck: (id: string) => Promise<void>;
  deleteQcSamplingLog: (id: string) => Promise<void>;
  getDailyQcStatus: (equipmentId: string, operationalDate?: string) => DailyVehicleQcSummary;
}

const OperationalDataContext = createContext<OperationalDataContextType | undefined>(undefined);

const mapDomesticAssignments = (data: any[]) => {
  return data.map(da => ({
    ...da,
    op1: da.operator1_id || da.op1 || '',
    op2: da.operator2_id || da.op2 || '',
    operator1_id: da.operator1_id || da.op1 || '',
    operator2_id: da.operator2_id || da.op2 || ''
  }));
};

const INITIAL_SHIPMENTS: ShipmentData[] = [
  {
    id: '168',
    shipmentNumber: '168 Delivery',
    shipmentNoCode: 'NS/SHIP-JET A-1/168',
    vessel: 'MT.ALIMAS',
    arrivalDate: '2026-06-12',
    isConfirmed: true,
    isCancelled: false,
    orderQtyMt: 10000,
    averageSales: 552887,
    deadStock: 2500000
  },
  {
    id: '169',
    shipmentNumber: '169 Delivery',
    shipmentNoCode: 'NS/SHIP-JET A-1/169',
    vessel: 'MT.NEON',
    arrivalDate: '2026-07-14',
    isConfirmed: false,
    isCancelled: false,
    orderQtyMt: 13000,
    averageSales: 665000,
    deadStock: 2500000
  },
  {
    id: '170',
    shipmentNumber: '170 Delivery',
    shipmentNoCode: 'NS/SHIP-JET A-1/170',
    vessel: 'MT.NEON',
    arrivalDate: '2026-08-02',
    isConfirmed: false,
    isCancelled: false,
    orderQtyMt: 11000,
    averageSales: 745000,
    deadStock: 2500000
  },
  {
    id: '171',
    shipmentNumber: '171 Delivery',
    shipmentNoCode: 'NS/SHIP-JET A-1/171',
    vessel: 'MT.NEON',
    arrivalDate: '2026-08-21',
    isConfirmed: false,
    isCancelled: false,
    orderQtyMt: 10000,
    averageSales: 732000,
    deadStock: 2500000
  },
  {
    id: '172',
    shipmentNumber: '172 Delivery',
    shipmentNoCode: 'NS/SHIP-JET A-1/172',
    vessel: 'MT.NEON',
    arrivalDate: '2026-09-09',
    isConfirmed: false,
    isCancelled: false,
    orderQtyMt: 10000,
    averageSales: 727000,
    deadStock: 2500000
  }
];

// ── Helper: Deduplicate Alerts and Identify Redundant IDs ────────────────────
export const deduplicateAlerts = (rawAlerts: Alert[]): { uniqueAlerts: Alert[]; duplicateIds: string[] } => {
  if (!Array.isArray(rawAlerts)) return { uniqueAlerts: [], duplicateIds: [] };

  // 1. Sort raw alerts so UNACKNOWLEDGED alerts ALWAYS take priority over acknowledged ones,
  // and newer alerts take priority over older ones.
  const sorted = [...rawAlerts].sort((a, b) => {
    // Unacknowledged (false) comes before acknowledged (true)
    if (!a.acknowledged && b.acknowledged) return -1;
    if (a.acknowledged && !b.acknowledged) return 1;
    // Then newest first
    const timeA = new Date(a.timestamp || 0).getTime();
    const timeB = new Date(b.timestamp || 0).getTime();
    return timeB - timeA;
  });

  const seen = new Set<string>();
  const uniqueAlerts: Alert[] = [];
  const duplicateIds: string[] = [];

  for (const alert of sorted) {
    if (!alert || !alert.id) continue;

    const cleanFlight = (alert.flightNumber || alert.metadata?.flightNumber || '').replace(/\s+/g, '').toUpperCase();
    const type = alert.alertType || 'GENERAL';
    const target = alert.assignedStaffId || alert.targetRole || 'ALL';
    // Distinguish acknowledged from unacknowledged so historical alerts NEVER purge an active alert!
    const ackState = alert.acknowledged ? 'ACK' : 'UNACK';
    const alertDate = alert.flightDate || (alert.timestamp && alert.timestamp.length > 10 ? alert.timestamp.split('T')[0] : 'NODATE');

    let dedupeKey: string;
    if (['LANDED', 'ETA_15MIN', 'ETA_5MIN', 'REQUEST_FUELING', 'NO_FUEL', 'ALERT_CANCELLED'].includes(type) && cleanFlight) {
      // For tactical alerts on a flight, deduplicate by type, flight number, date, target, and ackState
      dedupeKey = `${type}:${cleanFlight}:${alertDate}:${target}:${ackState}`;
    } else {
      // For general alerts, deduplicate by message, date, target, and ackState
      dedupeKey = `${type}:${target}:${alertDate}:${(alert.message || '').trim()}:${ackState}`;
    }

    if (seen.has(dedupeKey)) {
      duplicateIds.push(alert.id);
    } else {
      seen.add(dedupeKey);
      uniqueAlerts.push(alert);
    }
  }

  return { uniqueAlerts, duplicateIds };
};

const getSentAlertsCache = (type: string, dateStr: string): Set<string> => {
  try {
    const raw = localStorage.getItem(`fms_sent_${type.toLowerCase()}_${dateStr}`);
    return raw ? new Set(JSON.parse(raw)) : new Set();
  } catch {
    return new Set();
  }
};

const persistSentAlertToCache = (type: string, dateStr: string, key: string) => {
  try {
    const cacheKey = `fms_sent_${type.toLowerCase()}_${dateStr}`;
    const set = getSentAlertsCache(type, dateStr);
    set.add(key);
    localStorage.setItem(cacheKey, JSON.stringify(Array.from(set)));
  } catch {}
};

export const OperationalDataProvider: React.FC<{ children: React.ReactNode; user: any }> = ({ children, user: appUser }) => {
  const [shipments, setShipments] = useState<ShipmentData[]>(() => {
    try {
      const saved = localStorage.getItem('fms_shipments');
      return saved ? JSON.parse(saved) : INITIAL_SHIPMENTS;
    } catch (e) {
      console.error("Local storage parse failed for shipments", e);
      return INITIAL_SHIPMENTS;
    }
  });
  const [equipment, setEquipment] = useState<Equipment[]>(() => {
    try {
      const saved = localStorage.getItem('fms_equipment');
      if (saved) {
        const parsed = JSON.parse(saved);
        // Merge saved data with mock data to ensure structural integrity (e.g., missing 'type' or 'maxCapacity')
        return EQUIPMENT.map(mock => {
          const live = parsed.find((p: any) => p.id === mock.id);
          return live ? { ...mock, ...live } : mock;
        });
      }
      return EQUIPMENT;
    } catch (e) {
      console.error("Local storage parse failed for equipment", e);
      return EQUIPMENT;
    }
  });

  const [tanks, setTanks] = useState<Tank[]>(() => {
    try {
      const saved = localStorage.getItem('fms_tanks');
      return saved ? JSON.parse(saved) : TANKS;
    } catch (e) {
      console.error("Local storage parse failed for tanks", e);
      return TANKS;
    }
  });

  const [flightJobs, setFlightJobs] = useState<FlightJob[]>(() => {
    try {
      const saved = localStorage.getItem('fms_flight_jobs');
      return saved ? JSON.parse(saved) : [];
    } catch (e) {
      console.error("Local storage parse failed for jobs", e);
      return [];
    }
  });

  const [domesticFlights, setDomesticFlights] = useState<any[]>(() => {
    try {
      const saved = localStorage.getItem('fms_domestic_flights');
      return saved ? JSON.parse(saved) : [];
    } catch (e) {
      return [];
    }
  });

  const [externalFlights, setExternalFlights] = useState<any[]>(() => {
    try {
      const saved = localStorage.getItem('fms_external_flights_cache');
      return saved ? JSON.parse(saved) : [];
    } catch (e) {
      return [];
    }
  });
  const [delayLogs, setDelayLogs] = useState<DelayLog[]>(() => {
    try {
      const saved = localStorage.getItem('fms_delay_logs');
      return saved ? JSON.parse(saved) : [];
    } catch (e) {
      return [];
    }
  });
  const [qcEquipmentChecks, setQcEquipmentChecks] = useState<QcEquipmentCheck[]>(() => qcService.getLocalEquipmentChecks());
  const [qcSamplingLogs, setQcSamplingLogs] = useState<QcSamplingLog[]>(() => qcService.getLocalSamplingLogs());
  const [isExternalFlightsLoading, setIsExternalFlightsLoading] = useState(false);

  const findRelatedArrival = (depFlight: any, allFlights: any[]) => {
    if (!depFlight.flightNumber) return null;
    const depCode = depFlight.airlineCode || depFlight.flightNumber.split(' ')[0];
    const depNumStr = depFlight.flightNumber.replace(/[^\d]/g, '');
    const depNum = depNumStr ? parseInt(depNumStr, 10) : null;
    
    const arrivals = allFlights.filter((f: any) => {
      if (f.type !== 'arrival') return false;
      if (f.date !== depFlight.date) return false;
      const arrCode = f.airlineCode || f.flightNumber.split(' ')[0];
      return arrCode && depCode && arrCode.toUpperCase() === depCode.toUpperCase();
    });
    
    if (arrivals.length === 0) return null;
    
    let bestMatch: any = null;
    let bestScore = -1;
    
    arrivals.forEach((arr: any) => {
      let score = 0;
      const arrNumStr = arr.flightNumber.replace(/[^\d]/g, '');
      const arrNum = arrNumStr ? parseInt(arrNumStr, 10) : null;
      
      if (depNum !== null && arrNum !== null) {
        const diff = depNum - arrNum;
        if (diff === 1) {
          score += 100; // e.g. UL 102 matched to UL 101 arrival
        } else if (diff === 0) {
          score += 50;  // same flight number
        } else if (Math.abs(diff) < 5) {
          score += 20;
        }
      }
      
      const sta = arr.scheduledTime;
      const std = depFlight.scheduledTime;
      if (sta && std) {
        const [staH, staM] = sta.split(':').map(Number);
        const [stdH, stdM] = std.split(':').map(Number);
        const staMin = staH * 60 + staM;
        const stdMin = stdH * 60 + stdM;
        const timeDiff = stdMin - staMin;
        
        if (timeDiff > 0 && timeDiff <= 240) {
          score += (240 - timeDiff) / 10; // prefer closer time
        } else if (timeDiff > 0) {
          score += 5;
        } else {
          score -= 50;
        }
      }
      
      if (arr.gate && depFlight.gate && arr.gate === depFlight.gate) {
        score += 30;
      }
      
      if (score > bestScore) {
        bestScore = score;
        bestMatch = arr;
      }
    });
    
    return bestMatch;
  };

  const getMergedFidsStatus = (f: any, liveFlightsList: any[]) => {
    let resolvedFidsStatus = f.status || 'PENDING';
    if (f.type === 'departure') {
      const related = findRelatedArrival(f, liveFlightsList);
      if (related && related.status) {
        const arrStatus = (related.status || '').toUpperCase();
        const depStatus = (f.status || '').toUpperCase();
        if (arrStatus.includes('LAND') || arrStatus.includes('ARRIV')) {
          const isGateOrOnTime = 
            depStatus.includes('GATE') || 
            depStatus.includes('CLOSE') || 
            depStatus.includes('TIME') || 
            depStatus.includes('SCH') || 
            depStatus.includes('PENDING') ||
            !depStatus;
          if (isGateOrOnTime) {
            resolvedFidsStatus = related.status;
          }
        }
      }
    }
    return resolvedFidsStatus;
  };

  const [internationalSchedules, setInternationalSchedules] = useState<InternationalSchedule[]>(() => {
    try {
      const stored = localStorage.getItem('fms_intl_schedules');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return supabaseService.normalizeInternationalSchedulesList(parsed);
        }
      }
    } catch {}
    return [];
  });

  const [selectedBriefingShift, setSelectedBriefingShiftState] = useState<BriefingShift>(() => {
    try {
      const saved = localStorage.getItem('fms_selected_shift');
      if (saved) return saved as BriefingShift;
    } catch(e) {}
    
    // Auto-detect current shift based on Maldives authoritative time
    const parts = serverTimeService.getMaldivesParts();
    const hour = parts.hour;
    const min = parts.minute;
    const time = hour + min / 60;
    
    // Morning: 07:30 (7.5) to 16:00 (16.0)
    // Evening: 15:00 (15.0) to 23:30 (23.5)
    // Night: 22:30 (22.5) to 08:30 (8.5)
    if (time >= 7.5 && time < 15.0) return 'Morning';
    if (time >= 15.0 && time < 22.5) return 'Evening';
    return 'Night';
  });

  const [selectedBriefingDate, setSelectedBriefingDateState] = useState<string>(() => {
    return serverTimeService.getServerDate();
  });

  useEffect(() => {
    let cancelled = false;
    const loadIntlSchedules = async () => {
      try {
        const data = await supabaseService.getInternationalSchedules();
        if (!cancelled) setInternationalSchedules(data);
      } catch (e) {
        console.error('Failed to load international schedules:', e);
      }
    };
    loadIntlSchedules();
    return () => { cancelled = true; };
  }, [appUser]);

  const mergedFlightJobs = useMemo(() => {
    let activeExternal = externalFlights;
    if (!activeExternal || activeExternal.length === 0) {
      try {
        const cached = localStorage.getItem('fms_external_flights_cache');
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed) && parsed.length > 0) {
            activeExternal = parsed;
          }
        }
      } catch (e) {}
    }

    if (!activeExternal || activeExternal.length === 0) {
      return flightJobs.filter(job => !isDomesticFlight(job));
    }
    const dbJobs = flightJobs.filter(job => !['j1', 'j2', 'j3', 'j4'].includes(job.id) && !isDomesticFlight(job));
    const merged = [...dbJobs];
    const liveIntl = activeExternal.filter((f: any) => {
      if (f.category?.toLowerCase() !== 'international' || isDomesticFlight(f)) return false;
      const statusLower = (f.status || '').toLowerCase();
      return !(statusLower.includes('cancel') || statusLower.includes('cnl'));
    });

    const getStatusFromFids = (fidsStatus?: string, currentStatus?: string) => {
      const current = currentStatus || 'PENDING';
      if (current === 'IN_PROGRESS' || current === 'COMPLETED') {
        return current;
      }
      if (!fidsStatus) {
        return current;
      }
      return fidsStatus.toUpperCase();
    };

    liveIntl.forEach((lf: any) => {
      const lfNumNorm = (lf.flightNumber || '').replace(/\s+/g, '').toLowerCase();
      const lfDateStr = lf.date ? lf.date.split('T')[0] : selectedBriefingDate;
      const existingJobIdx = merged.findIndex(
        (job) => {
          if (lf.id && job.id === lf.id) return true;
          const jobNumNorm = (job.flightNumber || '').replace(/\s+/g, '').toLowerCase();
          if (!jobNumNorm || !lfNumNorm || jobNumNorm !== lfNumNorm) return false;
          const jobDateStr = job.date ? job.date.split('T')[0] : '';
          return !jobDateStr || !lfDateStr || jobDateStr === lfDateStr;
        }
      );

      let staVal = lf.type === 'arrival' ? (lf.scheduledTime || lf.sta || '') : '';
      let stdVal = (lf.type === 'departure' ? lf.scheduledTime : '') || lf.std || (lf.type !== 'arrival' ? lf.scheduledTime : '') || '';
      let etaVal = lf.type === 'arrival' ? (lf.estimatedTime || lf.scheduledTime) : '';
      let standVal = lf.gate || '';
      
      let routeStr = lf.type === 'arrival' 
        ? `${lf.originCode || lf.origin || ''} ➔ MLE`
        : `MLE ➔ ${lf.destinationCode || lf.destination || ''}`;

      if (lf.type === 'departure') {
        const related = findRelatedArrival(lf, liveIntl);
        if (related) {
          staVal = related.scheduledTime;
          etaVal = related.estimatedTime || related.scheduledTime;
          const originStr = related.originCode || related.origin || '';
          routeStr = `${originStr} ➔ MLE ➔ ${lf.destinationCode || lf.destination || ''}`;
          if (!standVal && related.gate) {
            standVal = related.gate;
          }
        }
      }

      const schMatch = (internationalSchedules || []).find((s: InternationalSchedule) => {
        const cleanS = (s.flightNumber || '').replace(/[\s\-\/]/g, '').toUpperCase();
        const cleanL = (lf.flightNumber || '').replace(/[\s\-\/]/g, '').toUpperCase();
        if (cleanS === cleanL) return true;
        const depS = scheduleImportService.parseMaclDepartureFlightNo(cleanS);
        const depL = scheduleImportService.parseMaclDepartureFlightNo(cleanL);
        if (depS === depL) return true;
        
        const parseFlt = (flt: string) => {
          const clean = (flt || '').replace(/[\s\-\/]/g, '').toUpperCase();
          const match = clean.match(/^([A-Z]{2,3}|[A-Z0-9]{2})(0*\d+)$/);
          if (match) return { code: match[1], num: parseInt(match[2], 10) };
          return null;
        };

        const pS = parseFlt(cleanS) || parseFlt(depS);
        const pL = parseFlt(cleanL) || parseFlt(depL);
        if (pS && pL && pS.code === pL.code) {
          if (Math.abs(pS.num - pL.num) <= 2) return true;
          const strS = String(pS.num);
          const strL = String(pL.num);
          if (strS.startsWith(strL) || strL.startsWith(strS)) return true;
        }
        return false;
      });

      const fallbackAc = scheduleImportService.getSmartAircraftFallback(lf.flightNumber, routeStr);
      const rawAc = schMatch?.aircraftType || (lf.aircraftType && !lf.aircraftType.toUpperCase().includes('WIDEBODY') ? lf.aircraftType : fallbackAc);
      const matchedAcType = scheduleImportService.normalizeAircraftType(rawAc);
      const resolvedFids = getMergedFidsStatus(lf, liveIntl);

      if (existingJobIdx !== -1) {
        const currentStatus = merged[existingJobIdx].status;
        const newStatus = getStatusFromFids(resolvedFids, currentStatus);
        const existingJob = merged[existingJobIdx];
        const existingAc = existingJob.aircraftType;
        const isGenericExisting = !existingAc || ['A320', 'Widebody Heavy', 'Widebody', 'N/A', ''].includes(existingAc);
        const resolvedAircraftType = existingJob.userEditedAircraftType
          ? existingJob.aircraftType
          : (!isGenericExisting
              ? scheduleImportService.normalizeAircraftType(existingAc)
              : matchedAcType);

        const rawOfficer = merged[existingJobIdx].assignedOfficer || '';
        const cleanOfficer = rawOfficer && !/^u\d+b?$/i.test(rawOfficer) ? rawOfficer : '';

        merged[existingJobIdx] = {
          ...merged[existingJobIdx],
          aircraftType: resolvedAircraftType,
          userEditedAircraftType: existingJob.userEditedAircraftType || lf.userEditedAircraftType,
          aircraftReg: (merged[existingJobIdx].aircraftReg && merged[existingJobIdx].aircraftReg !== '8Q-TBA' && !merged[existingJobIdx].aircraftReg.startsWith('8Q-DOM')) ? merged[existingJobIdx].aircraftReg : ((lf.aircraftReg && lf.aircraftReg !== '8Q-TBA' && !lf.aircraftReg.startsWith('8Q-DOM')) ? lf.aircraftReg : ''),
          sta: staVal || merged[existingJobIdx].sta,
          eta: etaVal || merged[existingJobIdx].eta,
          std: stdVal || merged[existingJobIdx].std,
          stand: (merged[existingJobIdx].stand && merged[existingJobIdx].stand !== '---') ? merged[existingJobIdx].stand : (standVal || '---'),
          route: routeStr || merged[existingJobIdx].route,
          date: lfDateStr || (merged[existingJobIdx].date ? merged[existingJobIdx].date.split('T')[0] : selectedBriefingDate),
          type: lf.type || merged[existingJobIdx].type,
          assignedOfficer: cleanOfficer,
          status: newStatus,
          fidsStatus: resolvedFids
        };
      } else {
        const newStatus = getStatusFromFids(resolvedFids, 'PENDING');
        merged.push({
          id: lf.id || `fj-live-${lf.flightNumber}-${lf.scheduledTime}`,
          flightNumber: lf.flightNumber,
          aircraftReg: (lf.aircraftReg && lf.aircraftReg !== '8Q-TBA' && !lf.aircraftReg.startsWith('8Q-DOM')) ? lf.aircraftReg : '',
          aircraftType: matchedAcType,
          stand: standVal || '---',
          sta: staVal,
          eta: etaVal,
          std: stdVal,
          assignedTo: '',
          assignedOfficer: '',
          equipmentUsage: 'HYDRANT',
          status: newStatus,
          route: routeStr,
          isVirtual: true,
          date: lfDateStr,
          type: lf.type,
          fidsStatus: resolvedFids
        });
      }
    });

    // Deduplicate by normalized flight number and date so duplicate records (e.g. DB job + live FIDS virtual entry) never both exist!
    const seenFlightKeys = new Set<string>();
    // Sort so DB jobs for the selected briefing date come first
    const sortedMerged = [...merged].sort((a, b) => {
      const aDateMatch = (a.date ? a.date.split('T')[0] : '') === selectedBriefingDate ? 1 : 0;
      const bDateMatch = (b.date ? b.date.split('T')[0] : '') === selectedBriefingDate ? 1 : 0;
      const aScore = (a.isVirtual ? 0 : 4) + (aDateMatch ? 2 : 0) + (a.userEditedAircraftType ? 1 : 0);
      const bScore = (b.isVirtual ? 0 : 4) + (bDateMatch ? 2 : 0) + (b.userEditedAircraftType ? 1 : 0);
      return bScore - aScore;
    });

    return sortedMerged.filter(job => {
      if (!job.id) return false;
      const cleanNo = (job.flightNumber || '').replace(/\s+/g, '').toLowerCase();
      const jobDate = job.date ? job.date.split('T')[0] : selectedBriefingDate;
      const key = `${cleanNo}_${jobDate}`;
      if (cleanNo && seenFlightKeys.has(key)) {
        return false;
      }
      if (cleanNo) {
        seenFlightKeys.add(key);
      }
      return true;
    });
  }, [flightJobs, externalFlights, internationalSchedules, selectedBriefingDate]);

  const mergedDomesticFlights = useMemo(() => {
    let activeExternal = externalFlights;
    if (!activeExternal || activeExternal.length === 0) {
      try {
        const cached = localStorage.getItem('fms_external_flights_cache');
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed) && parsed.length > 0) {
            activeExternal = parsed;
          }
        }
      } catch (e) {}
    }

    if (!activeExternal || activeExternal.length === 0) {
      return domesticFlights;
    }
    const liveDom = activeExternal.filter((f: any) => {
      if (f.category?.toLowerCase() !== 'domestic' && !isDomesticFlight(f)) return false;
      const statusLower = (f.status || '').toLowerCase();
      return !(statusLower.includes('cancel') || statusLower.includes('cnl'));
    });
    const domFromLive = liveDom.map((f: any, idx: number) => {
      let staVal = f.type === 'arrival' ? f.scheduledTime : '';
      let stdVal = f.type === 'departure' ? f.scheduledTime : '';
      let etaVal = f.type === 'arrival' ? (f.estimatedTime || f.scheduledTime) : '';

      let routeStr = f.type === 'arrival' 
        ? `${f.originCode || f.origin || ''} ➔ MLE`
        : `MLE ➔ ${f.destinationCode || f.destination || ''}`;

      if (f.type === 'departure') {
        const related = findRelatedArrival(f, liveDom);
        if (related) {
          staVal = related.scheduledTime;
          etaVal = related.estimatedTime || related.scheduledTime;
          const originStr = related.originCode || related.origin || '';
          routeStr = `${originStr} ➔ MLE ➔ ${f.destinationCode || f.destination || ''}`;
        }
      }

      const cleanNo = (f.flightNumber || '').replace(/\s+/g, '').toLowerCase();
      const fDateStr = f.date ? f.date.split('T')[0] : selectedBriefingDate;
      const matchingJob = flightJobs.find((j: any) => 
        (j.flightNumber || '').replace(/\s+/g, '').toLowerCase() === cleanNo &&
        (!j.date || j.date.split('T')[0] === fDateStr)
      );

      const schMatch = (internationalSchedules || []).find((s: InternationalSchedule) => {
        const cleanS = (s.flightNumber || '').replace(/[\s\-]/g, '').toUpperCase();
        const cleanF = (f.flightNumber || '').replace(/[\s\-]/g, '').toUpperCase();
        return cleanS === cleanF;
      });

      const resolvedFids = getMergedFidsStatus(f, liveDom);
      let status = 'PENDING';
      const currentStatus = matchingJob?.status;

      if (currentStatus === 'IN_PROGRESS' || currentStatus === 'COMPLETED') {
        status = currentStatus;
      } else {
        status = resolvedFids.toUpperCase();
      }

      const cleanMatchReg = (matchingJob?.aircraftReg && matchingJob.aircraftReg !== '8Q-TBA' && !matchingJob.aircraftReg.startsWith('8Q-DOM')) ? matchingJob.aircraftReg : '';
      const cleanFReg = (f.aircraftReg && f.aircraftReg !== '8Q-TBA' && !f.aircraftReg.startsWith('8Q-DOM')) ? f.aircraftReg : '';
      const rawAcType = matchingJob?.aircraftType || schMatch?.aircraftType || f.aircraftType || 'ATR';

      return {
        id: f.id || `dom-${f.flightNumber}-${f.scheduledTime}-${idx}`,
        flightNumber: f.flightNumber,
        aircraftReg: cleanMatchReg || cleanFReg || '',
        aircraftType: cleanAircraftTypeName(rawAcType),
        stand: matchingJob?.stand || f.gate || 'D01',
        assignedTeam: `Team ${(idx % 3) + 1}`,
        status,
        fidsStatus: resolvedFids,
        sta: staVal,
        eta: etaVal,
        std: stdVal,
        route: routeStr,
        date: fDateStr,
        type: f.type,
        isDomestic: true,
        vehicleId: currentStatus === 'IN_PROGRESS' ? matchingJob?.vehicleId : undefined
      };
    });

    const existingDomNos = new Set(liveDom.map((f: any) => (f.flightNumber || '').replace(/\s+/g, '').toLowerCase()));
    const extraDomJobs = flightJobs
      .filter(j => isDomesticFlight(j) && !existingDomNos.has((j.flightNumber || '').replace(/\s+/g, '').toLowerCase()))
      .map((j, idx) => ({
        ...j,
        assignedTeam: (j as any).assignedTeam || `Team ${((liveDom.length + idx) % 3) + 1}`,
        isDomestic: true
      }));

    return [...domFromLive, ...extraDomJobs];
  }, [domesticFlights, externalFlights, flightJobs, internationalSchedules, selectedBriefingDate]);

  const refreshExternalFlights = useCallback(async () => {
    try {
      setIsExternalFlightsLoading(true);
      const flights = await supabaseService.getExternalFlights();
      setExternalFlights(flights);
    } catch (error) {
      console.error('Error fetching external flights:', error);
    } finally {
      setIsExternalFlightsLoading(false);
    }
  }, []);

  const setSelectedBriefingShift = (shift: BriefingShift) => {
    setBriefingInfo(prev => {
      if (!prev) return prev;
      return {
        ...prev,
        staffAssignments: prev.staffAssignments ? {
          ...prev.staffAssignments,
          adhocFlights: [],
          dutyAttendance: {},
          vvipFlights: [],
          carriedForwardIn: [],
          carriedForwardOut: [],
          handoverSignOff: null,
        } : {
          activeOperators: [],
          activeOfficers: [],
          hydrantOpsOfficers: [],
          dutySupervisor: '',
          shiftInCharge: '',
          adhocFlights: [],
          dutyAttendance: {},
          vvipFlights: [],
          carriedForwardIn: [],
          carriedForwardOut: [],
          handoverSignOff: null,
        }
      };
    });
    setSelectedBriefingShiftState(shift);
  };

  const setSelectedBriefingDate = (date: string) => {
    setBriefingInfo(prev => {
      if (!prev) return prev;
      return {
        ...prev,
        staffAssignments: prev.staffAssignments ? {
          ...prev.staffAssignments,
          adhocFlights: [],
          dutyAttendance: {},
          vvipFlights: [],
          carriedForwardIn: [],
          carriedForwardOut: [],
          handoverSignOff: null,
        } : {
          activeOperators: [],
          activeOfficers: [],
          hydrantOpsOfficers: [],
          dutySupervisor: '',
          shiftInCharge: '',
          adhocFlights: [],
          dutyAttendance: {},
          vvipFlights: [],
          carriedForwardIn: [],
          carriedForwardOut: [],
          handoverSignOff: null,
        }
      };
    });
    setSelectedBriefingDateState(date);
  };

  const [briefingInfo, setBriefingInfo] = useState<ShiftBriefingInfo>(() => {
    const saved = localStorage.getItem(`fms_briefing_info_${selectedBriefingDate}_${selectedBriefingShift}`);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed.staffAssignments && parsed.staffAssignments.adhocFlights === undefined) {
          parsed.staffAssignments.adhocFlights = [];
        }
        return parsed;
      } catch (e) {}
    }
    return {
      info: [
        { text: 'Ready before 15 mins/PPE/360 Walkaround check/Following speed limits/Marshaling when required', type: 'critical', isHighAlert: true },
        { text: 'Officers should NOT stay inside the Bowser while refuelling is in progress', type: 'standard' },
        { text: 'The officer and operator have the responsibility to check and complete the daily refueller check', type: 'standard' },
        { text: 'All hose related issues must be reported with specific hose identification number clearly stated', type: 'standard' },
        { text: 'Rf 16 & 17 check if gear changed to NEUTRAL after parking', type: 'standard' },
      ],
      dieselNeeds: [],
      staffAssignments: {
        activeOperators: [],
        activeOfficers: [],
        hydrantOpsOfficers: [],
        dutySupervisors: [],
        shiftInCharges: [],
        adhocFlights: []
      }
    };
  });

  const [alerts, setAlerts] = useState<Alert[]>(() => {
    try {
      const saved = localStorage.getItem('fms_alerts');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const realOnly = parsed.filter((a: any) => a && a.id && !['a1', 'a2', 'a3'].includes(String(a.id)) && !String(a.id).startsWith('push-'));
          return deduplicateAlerts(realOnly).uniqueAlerts;
        }
      }
      return [];
    } catch (e) {
      return [];
    }
  });
  const [flightLogs, setFlightLogs] = useState<FlightLog[]>(() => {
    try {
      const saved = localStorage.getItem('fms_recent_flight_logs');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch (e) {}
    return [];
  });
  const [fillingStationLogs, setFillingStationLogs] = useState<FlightLog[]>([]);
  const [bridgingLogs, setBridgingLogs] = useState<BridgingLog[]>([]);
  const [lastTelemetrySyncAt, setLastTelemetrySyncAt] = useState<string>(() => serverTimeService.getServerIso());
  const telemetryChannelRef = useRef<any>(null);
  const bqPulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const markTelemetrySync = useCallback(() => {
    setLastTelemetrySyncAt(serverTimeService.getServerIso());
  }, []);
  const [domesticAssignments, setDomesticAssignments] = useState<any[]>(() => {
    try {
      const saved = localStorage.getItem('fms_domestic_assignments');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch (e) {}
    return [];
  });
  const [staff, setStaff] = useState<StaffMember[]>(() => {
    try {
      const saved = localStorage.getItem('fms_staff_list');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch (e) {}
    return INITIAL_STAFF_LIST;
  });
  const [vessels, setVessels] = useState<Vessel[]>([]);
  const [isAlertsLoading, setIsAlertsLoading] = useState(false);

  const [serviceTankId, setServiceTankIdState] = useState<string>(() => {
    try {
      return localStorage.getItem('fms_service_tank') || 'tk101';
    } catch (e) {
      return 'tk101';
    }
  });

  const setServiceTankId = async (tankId: string) => {
    setServiceTankIdState(tankId);
    localStorage.setItem('fms_service_tank', tankId);
    if (appUser) {
      try {
        await supabaseService.setServiceTank(tankId);
      } catch (error) {
        console.error('Failed to sync service tank to Supabase:', error);
      }
    }
  };

  const [isLoading, setIsLoading] = useState(true);
  const pendingAlertHashes = React.useRef<Set<string>>(new Set());
  const initialAlertsLoadedRef = React.useRef(false);
  const loadedAlertIdsRef = React.useRef<Set<string>>(new Set());
  const replenishmentLocks = React.useRef<Record<string, number>>({});
  const prevFlightStatusesRef = React.useRef<Map<string, string>>(new Map());
  const todayDateStr = serverTimeService.getServerDate();
  const landedAlertsSentRef = React.useRef<Set<string>>(getSentAlertsCache('landed', todayDateStr));
  const flightLogsRef = React.useRef(flightLogs);
  useEffect(() => {
    flightLogsRef.current = flightLogs;
  }, [flightLogs]);

  // Sync alerts to localStorage whenever updated
  useEffect(() => {
    try {
      localStorage.setItem('fms_alerts', JSON.stringify(alerts));
    } catch (e) {}
  }, [alerts]);

  // Local sync to localStorage for persistence fallback
  useEffect(() => {
    localStorage.setItem('fms_shipments', JSON.stringify(shipments));
  }, [shipments]);

  const emitTelemetryPulse = useCallback((source: string) => {
    markTelemetrySync();
    try {
      if (telemetryChannelRef.current) {
        telemetryChannelRef.current.send({
          type: 'broadcast',
          event: 'telemetry_pulse',
          payload: { source, at: serverTimeService.getServerIso(), by: appUser?.id || 'system' }
        });
      }
    } catch {}
  }, [appUser?.id, markTelemetrySync]);

  const refreshSupplementaryLogs = useCallback(async () => {
    if (!appUser) return;
    try {
      const todayStr = serverTimeService.getServerDate();
      const [fsRes, brRes] = await Promise.all([
        supabaseService.getFillingStationLogs({ startDate: todayStr, endDate: todayStr, limit: 200 }).catch(() => ({ logs: [] })),
        supabaseService.getBridgingLogs({ startDate: todayStr, endDate: todayStr, limit: 200 }).catch(() => ({ logs: [] }))
      ]);
      if (fsRes?.logs) setFillingStationLogs(fsRes.logs);
      if (brRes?.logs) setBridgingLogs(brRes.logs);
      markTelemetrySync();
    } catch (e) {
      console.warn('[OperationalData] refreshSupplementaryLogs error:', e);
    }
  }, [appUser, markTelemetrySync]);

  const persistShipments = useCallback((next: ShipmentData[]) => {
    try {
      localStorage.setItem('fms_shipments', JSON.stringify(next));
    } catch {}
    if (appUser) {
      supabaseService.saveShipmentsPipeline(next).catch(console.warn);
      emitTelemetryPulse('shipments');
    }
  }, [appUser, emitTelemetryPulse]);

  const updateShipment = (index: number, fields: Partial<ShipmentData>) => {
    setShipments(prev => {
      const next = prev.map((s, i) => i === index ? { ...s, ...fields } : s);
      persistShipments(next);
      return next;
    });
  };

  const addShipment = () => {
    setShipments(prev => {
      const lastShipment = prev[prev.length - 1];
      const match = lastShipment ? lastShipment.shipmentNumber.match(/(\d+)/) : null;
      const lastNum = match ? parseInt(match[1], 10) : 172;
      const nextNum = lastNum + 1;
      
      const lastDate = lastShipment ? new Date(lastShipment.arrivalDate) : new Date(serverTimeService.getServerEpochMs());
      lastDate.setDate(lastDate.getDate() + 19);
      const nextArrivalDate = lastDate.toISOString().split('T')[0];

      const next: ShipmentData[] = [
        ...prev,
        {
          id: String(nextNum),
          shipmentNumber: `${nextNum} Delivery`,
          shipmentNoCode: `NS/SHIP-JET A-1/${nextNum}`,
          vessel: lastShipment ? lastShipment.vessel : 'MT.NEON',
          arrivalDate: nextArrivalDate,
          isConfirmed: false,
          isCancelled: false,
          orderQtyMt: lastShipment ? lastShipment.orderQtyMt : 10000,
          averageSales: lastShipment ? lastShipment.averageSales : 700000,
          deadStock: 2500000,
          status: 'PLANNED'
        }
      ];
      persistShipments(next);
      return next;
    });
  };

  const removeShipment = () => {
    setShipments(prev => {
      if (prev.length <= 1) return prev;
      const next = prev.slice(0, -1);
      persistShipments(next);
      return next;
    });
  };

  useEffect(() => {
    localStorage.setItem('fms_equipment', JSON.stringify(equipment));
  }, [equipment]);

  useEffect(() => {
    localStorage.setItem('fms_tanks', JSON.stringify(tanks));
  }, [tanks]);

  useEffect(() => {
    localStorage.setItem('fms_flight_jobs', JSON.stringify(flightJobs));
  }, [flightJobs]);

  useEffect(() => {
    localStorage.setItem('fms_domestic_flights', JSON.stringify(domesticFlights));
  }, [domesticFlights]);

  useEffect(() => {
    localStorage.setItem(`fms_briefing_info_${selectedBriefingDate}_${selectedBriefingShift}`, JSON.stringify(briefingInfo));
  }, [briefingInfo, selectedBriefingDate, selectedBriefingShift]);
  
  useEffect(() => {
    localStorage.setItem('fms_selected_shift', selectedBriefingShift);
  }, [selectedBriefingShift]);

  useEffect(() => {
    localStorage.setItem('fms_selected_briefing_date', selectedBriefingDate);
  }, [selectedBriefingDate]);

  useEffect(() => {
    localStorage.setItem('fms_service_tank', serviceTankId);
  }, [serviceTankId]);

  useEffect(() => {
    const saved = localStorage.getItem(`fms_briefing_info_${selectedBriefingDate}_${selectedBriefingShift}`);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed.staffAssignments && parsed.staffAssignments.adhocFlights === undefined) {
          parsed.staffAssignments.adhocFlights = [];
        }
        setBriefingInfo(parsed);
      } catch (e) {
        // fallback
      }
    } else {
      setBriefingInfo({
        info: [
          { text: 'Ready before 15 mins/PPE/360 Walkaround check/Following speed limits/Marshaling when required', type: 'critical', isHighAlert: true },
          { text: 'Officers should NOT stay inside the Bowser while refuelling is in progress', type: 'standard' },
          { text: 'The officer and operator have the responsibility to check and complete the daily refueller check', type: 'standard' },
          { text: 'All hose related issues must be reported with specific hose identification number clearly stated', type: 'standard' },
          { text: 'Rf 16 & 17 check if gear changed to NEUTRAL after parking', type: 'standard' },
        ],
        dieselNeeds: [],
        staffAssignments: {
          activeOperators: [],
          activeOfficers: [],
          hydrantOpsOfficers: [],
          dutySupervisor: '',
          shiftInCharge: '',
          adhocFlights: []
        }
      });
    }
  }, [selectedBriefingDate, selectedBriefingShift]);


  const refreshData = useCallback(async () => {
    if (!appUser) return;

    try {
      setIsLoading(true);
      setIsAlertsLoading(true);
      
      // Fetch external flights in parallel without blocking
      refreshExternalFlights();

      const [fetchedTanks, fetchedJobs, fetchedBriefing, fetchedAlerts, fetchedEq, fetchedLogs, fetchedStaff, fetchedDomAssign, fetchedDelays, fetchedQcEq, fetchedQcSampling, fetchedSchedules] = await Promise.all([
        supabaseService.getTanks(),
        supabaseService.getFlightJobs(),
        supabaseService.getShiftBriefingInfo(selectedBriefingDate, selectedBriefingShift),
        supabaseService.getAlerts(),
        supabaseService.getEquipment(),
        supabaseService.getFlightLogs({ limit: 500 }),
        supabaseService.getStaff(),
        supabaseService.getDomesticAssignments(selectedBriefingDate),
        supabaseService.getDelayLogs(),
        qcService.getEquipmentChecks(45),
        qcService.getSamplingLogs(65),
        supabaseService.getInternationalSchedules().catch(() => null),
      ]);
      if (fetchedQcEq) setQcEquipmentChecks(fetchedQcEq);
      if (fetchedQcSampling) setQcSamplingLogs(fetchedQcSampling);
      if (Array.isArray(fetchedSchedules)) setInternationalSchedules(fetchedSchedules);

      if (fetchedTanks && fetchedTanks.length > 0) {
        setTanks(prev => {
          const liveIds = new Set(fetchedTanks.map(t => t.id));
          const mappedLive = fetchedTanks.map(live => {
            const mock = TANKS.find(t => t.id === live.id);
            return mock ? { ...mock, ...live } : live;
          });
          const fallbackMocks = TANKS.filter(mock => !liveIds.has(mock.id));
          return [...mappedLive, ...fallbackMocks];
        });
      }
      if (fetchedJobs) setFlightJobs(fetchedJobs);
      if (fetchedBriefing && typeof fetchedBriefing === 'object') {
         // Merge with default staff if missing
          const staff = (fetchedBriefing as any).staffAssignments || {
            activeOperators: [],
            activeOfficers: [],
            hydrantOpsOfficers: [],
            dutySupervisor: '',
            shiftInCharge: ''
          };
         if (staff.adhocFlights === undefined) {
           staff.adhocFlights = [];
         }
         setBriefingInfo({ ...(fetchedBriefing as any), staffAssignments: staff });
      }
      if (fetchedEq && fetchedEq.length > 0) {
        setEquipment(prev => {
          const liveIds = new Set(fetchedEq.map(e => e.id));
          const mappedLive = fetchedEq.map(live => {
            const mock = EQUIPMENT.find(m => m.id === live.id);
            return mock ? { ...mock, ...live } : live;
          });
          const fallbackMocks = EQUIPMENT.filter(mock => !liveIds.has(mock.id));
          return [...mappedLive, ...fallbackMocks];
        });
      }
      if (fetchedAlerts && Array.isArray(fetchedAlerts)) {
        const { uniqueAlerts, duplicateIds } = deduplicateAlerts(fetchedAlerts);
        if (duplicateIds.length > 0) {
          console.log(`[Alert Cleanup] Purging ${duplicateIds.length} duplicate alerts from Supabase...`);
          supabaseService.deleteAlerts(duplicateIds).catch(err => console.warn('[Alert Cleanup] Error deleting duplicate alerts:', err));
        }
        setAlerts(uniqueAlerts);
      }
      if (fetchedLogs) {
        let logsList: FlightLog[] = [];
        if (Array.isArray(fetchedLogs)) {
          logsList = fetchedLogs;
        } else if (fetchedLogs.logs && Array.isArray(fetchedLogs.logs)) {
          logsList = fetchedLogs.logs;
        }

        // Merge ONLY very recently created logs (< 90s) from local cache that may not have committed to BigQuery SELECT query yet.
        // Older entries are pruned so logs deleted on another device are NEVER resurrected from localStorage.
        try {
          const cached = localStorage.getItem('fms_recent_flight_logs');
          if (cached) {
            const recentLogs: Array<FlightLog & { _cachedAt?: number }> = JSON.parse(cached);
            if (Array.isArray(recentLogs) && recentLogs.length > 0) {
              const nowMs = Date.now();
              const RECENT_TTL_MS = 90_000;
              const fetchedIds = new Set(logsList.map(l => l.id));
              const fetchedDelivs = new Set(logsList.filter(l => l.deliveryNumber).map(l => l.deliveryNumber));
              const stillFresh = recentLogs.filter(l => typeof l._cachedAt === 'number' && (nowMs - l._cachedAt) < RECENT_TTL_MS);
              const missingRecent = stillFresh.filter(l => 
                !fetchedIds.has(l.id) && 
                (!l.deliveryNumber || !fetchedDelivs.has(l.deliveryNumber))
              );
              if (missingRecent.length > 0) {
                logsList = [...missingRecent, ...logsList];
              }
              if (stillFresh.length !== recentLogs.length) {
                localStorage.setItem('fms_recent_flight_logs', JSON.stringify(stillFresh));
              }
            }
          }
        } catch (e) {
          console.warn('[OperationalData] Error merging cached flight logs:', e);
        }

        // Filter out any locally blacklisted deleted log IDs so stale server responses don't resurrect them
        try {
          const rawDel = localStorage.getItem('fms_deleted_log_ids');
          if (rawDel) {
            const delIds: string[] = JSON.parse(rawDel);
            if (Array.isArray(delIds) && delIds.length > 0) {
              const delSet = new Set(delIds);
              logsList = logsList.filter(l => !delSet.has(l.id) && (!l.deliveryNumber || !delSet.has(l.deliveryNumber)));
            }
          }
        } catch (e) {}

        setFlightLogs(logsList);
      }
      if (fetchedStaff && fetchedStaff.length > 0) setStaff(fetchedStaff);
      if (fetchedDelays && Array.isArray(fetchedDelays)) setDelayLogs(fetchedDelays);
      // Fetch service tank & shipments pipeline settings
      try {
        const [savedServiceTank, savedShipments] = await Promise.all([
          supabaseService.getServiceTank(),
          supabaseService.getShipmentsPipeline()
        ]);
        if (savedServiceTank) {
          setServiceTankIdState(savedServiceTank);
          localStorage.setItem('fms_service_tank', savedServiceTank);
        }
        if (savedShipments && savedShipments.length > 0) {
          setShipments(savedShipments);
          localStorage.setItem('fms_shipments', JSON.stringify(savedShipments));
        }
      } catch (e) {
        console.warn('Failed to fetch app settings:', e);
      }
      // Load today's filling station & bridging logs non-blocking for real-time Forecast telemetry
      void refreshSupplementaryLogs();
      markTelemetrySync();
      let finalDomAssign = fetchedDomAssign;
      if (!finalDomAssign || finalDomAssign.length === 0) {
        const todayStr = serverTimeService.getServerDate();
        if (todayStr !== selectedBriefingDate) {
          try {
            const todayAssign = await supabaseService.getDomesticAssignments(todayStr);
            if (todayAssign && todayAssign.length > 0) {
              finalDomAssign = todayAssign;
            }
          } catch (e) {}
        }
      }
      if (finalDomAssign && Array.isArray(finalDomAssign) && finalDomAssign.length > 0) {
        const mapped = mapDomesticAssignments(finalDomAssign);
        setDomesticAssignments(mapped);
        localStorage.setItem('fms_domestic_assignments', JSON.stringify(mapped));
      }
      
    } catch (error) {
      console.error('Error refreshing operational data:', error);
    } finally {
      setIsLoading(false);
      setIsAlertsLoading(false);
    }
  }, [selectedBriefingDate, selectedBriefingShift, refreshExternalFlights]);

  // Sync with Supabase when user logs in, selected shift or date changes
  useEffect(() => {
    if (appUser) {
      refreshData();
    }
  }, [appUser, selectedBriefingShift, selectedBriefingDate, refreshData]);

  // Listen to Supabase auth changes to trigger a refresh of external flights when session is loaded
  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (session) {
        refreshExternalFlights();
      }
    });
    return () => {
      subscription.unsubscribe();
    };
  }, [refreshExternalFlights]);

  // Dedicated Real-time Listeners Effect
  useEffect(() => {
    if (!appUser) {
      // Clear alerts when signed out (never inject placeholder/mock alerts)
      setEquipment(EQUIPMENT);
      setAlerts([]);
      initialAlertsLoadedRef.current = false;
      loadedAlertIdsRef.current.clear();
      return;
    }

    console.log("PROVIDER: Initializing live listeners for user:", appUser.id, appUser.role);
    setIsAlertsLoading(true);

    const unsubscribeAppSettings = supabaseService.subscribeToAppSettings((key, value) => {
      if (key === 'service_tank' && value?.tankId) {
        setServiceTankIdState(value.tankId);
        markTelemetrySync();
      }
      if (key === 'master_schedules' && value && Array.isArray(value.schedules)) {
        const normalized = supabaseService.normalizeInternationalSchedulesList(value.schedules);
        console.log("SYNC: Master schedules received from Supabase across devices. Count:", normalized.length);
        setInternationalSchedules(normalized);
        void supabaseService.cacheInternationalSchedulesLocally(normalized);
        markTelemetrySync();
      }
      if (key === 'schedules_version') {
        supabaseService.getInternationalSchedules().then(data => {
          if (Array.isArray(data)) setInternationalSchedules(data);
          markTelemetrySync();
        }).catch(() => {});
      }
      if (key === 'tanker_shipments_pipeline' && value) {
        const incoming = Array.isArray(value.shipments) ? value.shipments : (Array.isArray(value) ? value : null);
        if (incoming && incoming.length > 0) {
          setShipments(incoming);
          try { localStorage.setItem('fms_shipments', JSON.stringify(incoming)); } catch {}
          markTelemetrySync();
        }
      }
    });

    const unsubscribeAlerts = supabaseService.subscribeToAlerts((updatedAlerts) => {
      console.log("SYNC: Alerts received from Supabase. Count:", updatedAlerts.length);
      
      const { uniqueAlerts, duplicateIds } = deduplicateAlerts(updatedAlerts);

      if (duplicateIds.length > 0) {
        console.log(`[Alert Cleanup] Purging ${duplicateIds.length} duplicate alerts from Supabase:`, duplicateIds);
        supabaseService.deleteAlerts(duplicateIds).catch(err => {
          console.warn('[Alert Cleanup] Error deleting duplicate alerts:', err);
        });
      }

      if (!initialAlertsLoadedRef.current) {
        // Record existing alert IDs on startup to avoid spamming the user
        const existingIds = new Set(uniqueAlerts.map(a => a.id));
        loadedAlertIdsRef.current = existingIds;
        initialAlertsLoadedRef.current = true;
      } else {
        // Record newly observed alert IDs (native OS push fallback is handled with deep-links in useDeviceNotifications)
        uniqueAlerts.forEach((alert) => {
          if (!loadedAlertIdsRef.current.has(alert.id)) {
            loadedAlertIdsRef.current.add(alert.id);
          }
        });
      }

      setAlerts(uniqueAlerts);
      setIsAlertsLoading(false);
    });

    const unsubscribeEquipment = supabaseService.subscribeToEquipment((updatedEq) => {
      console.log("SYNC: Equipment received from Supabase. Count:", updatedEq.length);
      if (updatedEq && updatedEq.length > 0) {
        setEquipment(prev => {
          const liveIds = new Set(updatedEq.map(e => e.id));
          const mappedLive = updatedEq.map(live => {
            const mock = EQUIPMENT.find(m => m.id === live.id);
            return mock ? { ...mock, ...live } : live;
          });
          const fallbackMocks = EQUIPMENT.filter(mock => !liveIds.has(mock.id));
          return [...mappedLive, ...fallbackMocks];
        });
      }
    });

    const unsubscribeTanks = supabaseService.subscribeToTanks((updatedTanks) => {
      console.log("SYNC: Tanks received from Supabase. Count:", updatedTanks.length);
      if (updatedTanks && updatedTanks.length > 0) {
        setTanks(prev => {
          const liveIds = new Set(updatedTanks.map(t => t.id));
          const mappedLive = updatedTanks.map(live => {
            const mock = TANKS.find(t => t.id === live.id);
            return mock ? { ...mock, ...live } : live;
          });
          const fallbackMocks = TANKS.filter(mock => !liveIds.has(mock.id));
          return [...mappedLive, ...fallbackMocks];
        });
        markTelemetrySync();
      }
    });

    const unsubscribeStaff = supabaseService.subscribeToStaff((updatedStaff) => {
      console.log("SYNC: Staff received from Supabase. Count:", updatedStaff.length);
      if (updatedStaff && updatedStaff.length > 0) {
        setStaff(updatedStaff);
      }
    });

    const unsubscribeFlightJobs = supabaseService.subscribeToFlightJobs((updatedJobs) => {
      console.log("SYNC: Flight jobs received from Supabase. Count:", updatedJobs.length);
      if (updatedJobs) {
        setFlightJobs(updatedJobs);
        markTelemetrySync();
      }
    });

    const unsubscribeVessels = supabaseService.subscribeToVessels((updatedVessels) => {
      console.log("SYNC: Vessels received from Supabase. Count:", updatedVessels.length);
      if (updatedVessels) {
        setVessels(updatedVessels);
      }
    });

    const channelDomAssign = supabase
      .channel('public:domestic_assignments')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'domestic_assignments' }, () => {
        console.log("SYNC: postgres change on domestic_assignments for date:", selectedBriefingDate);
        supabaseService.getDomesticAssignments(selectedBriefingDate).then(data => {
          if (data) setDomesticAssignments(mapDomesticAssignments(data));
        });
      })
      .subscribe();

    const channelBriefing = supabase
      .channel('public:shift_briefing_info')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shift_briefing_info' }, () => {
        console.log("SYNC: postgres change on shift_briefing_info for date & shift:", selectedBriefingDate, selectedBriefingShift);
        supabaseService.getShiftBriefingInfo(selectedBriefingDate, selectedBriefingShift).then(data => {
          if (data && typeof data === 'object') {
            const staff = (data as any).staffAssignments || {
              activeOperators: [],
              activeOfficers: [],
              hydrantOpsOfficers: [],
              dutySupervisors: [],
              shiftInCharges: []
            };
            if (staff.adhocFlights === undefined) {
              staff.adhocFlights = [];
            }
            setBriefingInfo({ ...(data as any), staffAssignments: staff });
          }
        });
      })
      .subscribe();

    const scheduleDebouncedBqRefresh = () => {
      if (bqPulseTimerRef.current) clearTimeout(bqPulseTimerRef.current);
      bqPulseTimerRef.current = setTimeout(() => {
        supabaseService.getFlightLogs({ limit: 500 }).then((res: any) => {
          let logsList: FlightLog[] = Array.isArray(res) ? res : (res?.logs || []);
          try {
            const rawDel = localStorage.getItem('fms_deleted_log_ids');
            if (rawDel) {
              const delIds: string[] = JSON.parse(rawDel);
              if (Array.isArray(delIds) && delIds.length > 0) {
                const delSet = new Set(delIds);
                logsList = logsList.filter(l => !delSet.has(l.id) && (!l.deliveryNumber || !delSet.has(l.deliveryNumber)));
              }
            }
          } catch {}
          setFlightLogs(logsList);
          markTelemetrySync();
        }).catch(() => {});
        void refreshSupplementaryLogs();
      }, 2000);
    };

    const channelDelayLogs = supabase
      .channel('public:delay_logs')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'delay_logs' }, () => {
        supabaseService.getDelayLogs().then(data => {
          if (data) setDelayLogs(data);
          markTelemetrySync();
        });
      })
      .subscribe();

    let scheduleSyncTimer: ReturnType<typeof setTimeout> | null = null;
    const debouncedScheduleRefresh = () => {
      if (scheduleSyncTimer) clearTimeout(scheduleSyncTimer);
      scheduleSyncTimer = setTimeout(() => {
        supabaseService.getInternationalSchedules().then(data => {
          if (Array.isArray(data)) setInternationalSchedules(data);
          markTelemetrySync();
        }).catch(() => {});
      }, 600);
    };

    const channelSchedules = supabase
      .channel('public:international_schedules')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'international_schedules' }, () => {
        debouncedScheduleRefresh();
      })
      .subscribe();

    // Refresh shared schedules when mobile/desktop tab wakes back up from sleep
    const handleVisibilityScheduleSync = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        debouncedScheduleRefresh();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityScheduleSync);
    }

    const unsubscribeQc = qcService.subscribeToQcChanges(
      () => {
        qcService.getEquipmentChecks(45).then(data => {
          if (data) setQcEquipmentChecks(data);
          markTelemetrySync();
        });
      },
      () => {
        qcService.getSamplingLogs(65).then(data => {
          if (data) setQcSamplingLogs(data);
          markTelemetrySync();
        });
      }
    );

    // Cross-device real-time telemetry broadcast for BigQuery mutations & tanker discharge pulses
    const channelTelemetryPulse = supabase
      .channel('fms-telemetry-pulse', { config: { broadcast: { self: false } } })
      .on('broadcast', { event: 'telemetry_pulse' }, () => {
        scheduleDebouncedBqRefresh();
      })
      .on('broadcast', { event: 'flight_log_deleted' }, ({ payload }: any) => {
        if (payload && (payload.id || payload.deliveryNumber || payload.flightNumber)) {
          window.dispatchEvent(new CustomEvent('fms:remote-flight-log-deleted', {
            detail: {
              id: payload.id || '',
              flightNumber: payload.flightNumber,
              deliveryNumber: payload.deliveryNumber,
              operationalDate: payload.operationalDate
            }
          }));
        }
        scheduleDebouncedBqRefresh();
      })
      .subscribe();
    telemetryChannelRef.current = channelTelemetryPulse;

    // Visibility-aware 60-second live FIDS flight telemetry auto-refresh
    const fidsPollTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void refreshExternalFlights();
    }, 60_000);

    return () => {
      console.log("PROVIDER: Tearing down listeners for user:", appUser.id);
      clearInterval(fidsPollTimer);
      if (scheduleSyncTimer) clearTimeout(scheduleSyncTimer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityScheduleSync);
      }
      if (bqPulseTimerRef.current) clearTimeout(bqPulseTimerRef.current);
      telemetryChannelRef.current = null;
      if (unsubscribeAppSettings) unsubscribeAppSettings();
      if (unsubscribeAlerts) unsubscribeAlerts();
      if (unsubscribeEquipment) unsubscribeEquipment();
      if (unsubscribeTanks) unsubscribeTanks();
      if (unsubscribeStaff) unsubscribeStaff();
      if (unsubscribeFlightJobs) unsubscribeFlightJobs();
      if (unsubscribeVessels) unsubscribeVessels();
      if (channelDomAssign) channelDomAssign.unsubscribe();
      if (channelBriefing) channelBriefing.unsubscribe();
      if (channelDelayLogs) channelDelayLogs.unsubscribe();
      if (channelSchedules) channelSchedules.unsubscribe();
      if (unsubscribeQc) unsubscribeQc();
      if (channelTelemetryPulse) supabase.removeChannel(channelTelemetryPulse);
    };
  }, [appUser, selectedBriefingDate, selectedBriefingShift]);

  const updateEquipmentStatus = async (id: string, status: EqStatus) => {
    setEquipment(prev => prev.map(eq => 
      eq.id === id ? { ...eq, status, lastUpdated: serverTimeService.getServerIso() } : eq
    ));

    if (appUser) {
      try {
        await supabaseService.updateEquipmentStatus(id, status);
      } catch (error) {
        console.error('Failed to sync equipment status to Supabase:', error);
      }
    }
  };

  const updateEquipment = async (id: string, updates: Partial<Equipment>) => {
    setEquipment(prev => prev.map(eq => 
      eq.id === id ? { ...eq, ...updates, lastUpdated: serverTimeService.getServerIso() } : eq
    ));

    if (appUser) {
      try {
        await supabaseService.updateEquipment(id, updates);
      } catch (error) {
        console.error('Failed to sync equipment update to Supabase:', error);
      }
    }
  };

  const updateTankLevel = async (id: string, newLevel: number) => {
    setTanks(prev => prev.map(t => 
      t.id === id ? { ...t, currentLevel: newLevel, lastUpdated: serverTimeService.getServerIso() } : t
    ));

    if (appUser) {
      try {
        await supabaseService.updateTankLevel(id, newLevel);
      } catch (error) {
        console.error('Failed to sync tank update to Supabase:', error);
      }
    }
  };

  const updateBriefingInfo = async (info: any[], dieselNeeds: string[], staffAssignments?: any) => {
    let finalStaff = staffAssignments;
    setBriefingInfo(prev => {
      if (staffAssignments === undefined) {
        finalStaff = prev?.staffAssignments;
      }
      return { info, dieselNeeds, staffAssignments: finalStaff };
    });

    if (appUser) {
      try {
        await supabaseService.upsertShiftBriefingInfo(selectedBriefingDate, selectedBriefingShift, info, dieselNeeds, finalStaff !== undefined ? finalStaff : null);
      } catch (error) {
        console.error('Failed to sync briefing update to Supabase:', error);
      }
    }
  };

  const updateFlightJob = async (id: string, updates: Partial<FlightJob>) => {
    let targetFlightNo = updates.flightNumber || '';

    // If flightNumber was not explicitly provided in updates, look it up by ID
    if (!targetFlightNo) {
      const foundInDb = flightJobs.find(j => j.id === id);
      const foundInVirtual = (mergedFlightJobs || []).find(j => j.id === id)
        || (mergedDomesticFlights || []).find(j => j.id === id)
        || (externalFlights || []).find((j: any) => j.id === id)
        || (briefingInfo?.staffAssignments?.frozenFlights?.intl || []).find((j: any) => j.id === id)
        || (briefingInfo?.staffAssignments?.frozenFlights?.domestic || []).find((j: any) => j.id === id)
        || (briefingInfo?.staffAssignments?.adhocFlights || []).find((j: any) => j.id === id);
      targetFlightNo = foundInDb?.flightNumber || foundInVirtual?.flightNumber || '';

      if (!targetFlightNo && typeof id === 'string' && id.includes('-')) {
        const parts = id.split('-');
        if ((parts[0] === 'departure' || parts[0] === 'arrival' || parts[0] === 'fj') && parts[1]) {
          targetFlightNo = parts[1];
        }
      }
    }

    const cleanUpdatesFlight = (targetFlightNo || '').replace(/\s+/g, '').toLowerCase();

    const updatesDate = updates.date ? updates.date.split('T')[0] : '';
    const targetDate = updatesDate || selectedBriefingDate;

    if (updates.aircraftType) {
      updates.userEditedAircraftType = true;
    }

    if (updates.assignedOfficer && /^u\d+b?$/i.test(updates.assignedOfficer)) {
      updates.assignedOfficer = '';
    }

    const existingJob = flightJobs.find(j => {
      if (j.id === id) return true;
      const jDate = j.date ? j.date.split('T')[0] : '';
      if (jDate && targetDate && jDate !== targetDate) return false;
      if (!cleanUpdatesFlight) return false;
      const jFlight = (j.flightNumber || '').replace(/\s+/g, '').toLowerCase();
      if (jFlight !== cleanUpdatesFlight) return false;
      return true;
    });

    if (existingJob) {
      targetFlightNo = existingJob.flightNumber || targetFlightNo;
    }
    const isDbJob = !!existingJob;

    if (!isDbJob) {
      const matchByFlightOrId = (j: any) => {
        if (!j) return false;
        if (j.id === id) return true;
        const jDate = j.date ? j.date.split('T')[0] : '';
        if (jDate && targetDate && jDate !== targetDate) return false;
        if (cleanUpdatesFlight && (j.flightNumber || '').replace(/\s+/g, '').toLowerCase() === cleanUpdatesFlight) {
          return true;
        }
        return false;
      };

      const virtualJob = (mergedFlightJobs || []).find(matchByFlightOrId) 
        || (mergedDomesticFlights || []).find(matchByFlightOrId)
        || (briefingInfo?.staffAssignments?.adhocFlights || []).find(matchByFlightOrId);

      const finalFlightNum = updates.flightNumber || virtualJob?.flightNumber || targetFlightNo;
      if (!finalFlightNum) {
        console.warn('Cannot create flight job without flightNumber for id:', id);
        return;
      }

      const resolvedDate = virtualJob?.date ? virtualJob.date.split('T')[0] : targetDate;
      const isDom = isDomesticFlight(virtualJob || {}) || isDomesticFlight(updates) || isDomesticFlight({ flightNumber: finalFlightNum });
      const isAdhoc = !!(virtualJob?.isAdhoc || updates.isAdhoc || (virtualJob?.id && String(virtualJob.id).startsWith('ah-')));

      const fallbackId = cleanUpdatesFlight ? `fj-${cleanUpdatesFlight}-${targetDate}` : `fj-${serverTimeService.getServerEpochMs()}`;
      const safeJobId = (virtualJob?.id && !flightJobs.some(fj => fj.id === virtualJob.id && fj.date && fj.date.split('T')[0] !== targetDate))
        ? virtualJob.id
        : (id || fallbackId);

      const finalEqUsage = updates.equipmentUsage || virtualJob?.equipmentUsage || (isDom ? 'REFUELLER' : 'HYDRANT');
      const resolvedOfficer = updates.assignedOfficer !== undefined
        ? updates.assignedOfficer
        : (virtualJob?.assignedOfficer && !/^u\d+b?$/i.test(virtualJob.assignedOfficer) ? virtualJob.assignedOfficer : '');

      const fullJob: FlightJob = {
        ...virtualJob,
        ...updates,
        id: safeJobId,
        flightNumber: finalFlightNum,
        aircraftReg: updates.aircraftReg !== undefined ? updates.aircraftReg : ((virtualJob?.aircraftReg && virtualJob.aircraftReg !== '8Q-TBA' && !virtualJob.aircraftReg.startsWith('8Q-DOM')) ? virtualJob.aircraftReg : ''),
        aircraftType: cleanAircraftTypeName(updates.aircraftType || virtualJob?.aircraftType || (isDom ? 'ATR' : 'A320')),
        userEditedAircraftType: updates.userEditedAircraftType ?? (updates.aircraftType ? true : virtualJob?.userEditedAircraftType),
        stand: updates.stand || virtualJob?.stand || '---',
        sta: updates.sta || virtualJob?.sta || (virtualJob?.type === 'arrival' ? (virtualJob as any)?.scheduledTime : '') || '',
        eta: updates.eta || virtualJob?.eta || '',
        std: updates.std || virtualJob?.std || (virtualJob?.type === 'departure' ? (virtualJob as any)?.scheduledTime : '') || (virtualJob as any)?.scheduledTime || '',
        status: updates.status || virtualJob?.status || 'PENDING',
        equipmentUsage: finalEqUsage,
        assignedOfficer: resolvedOfficer,
        isDomestic: isDom,
        isAdhoc: isAdhoc,
        co: updates.co !== undefined ? updates.co : (virtualJob?.co || ''),
        operatorName: updates.operatorName !== undefined ? updates.operatorName : (virtualJob?.operatorName || ''),
        date: resolvedDate,
        isVirtual: undefined
      };

      setFlightJobs(prev => {
        const normNo = (fullJob.flightNumber || '').replace(/\s+/g, '').toLowerCase();
        const jobDate = (fullJob.date || '').split('T')[0];
        const existsIdx = prev.findIndex(j => 
          j.id === fullJob.id || 
          ((j.flightNumber || '').replace(/\s+/g, '').toLowerCase() === normNo && (!jobDate || !j.date || j.date.split('T')[0] === jobDate))
        );
        if (existsIdx !== -1) {
          const next = [...prev];
          next[existsIdx] = { ...next[existsIdx], ...fullJob };
          return next;
        }
        return [...prev, fullJob];
      });

      try {
        await supabaseService.addFlightJob(fullJob);
      } catch (error) {
        console.error('Failed to create flight job in Supabase from virtual:', error);
      }
    } else {
      const cleanTarget = (targetFlightNo || '').replace(/\s+/g, '').toLowerCase();
      setFlightJobs(prev => prev.map(job => {
        const matchesId = job.id === id || (existingJob && job.id === existingJob.id);
        if (matchesId) {
          return { ...job, ...updates };
        }
        const jDate = job.date ? job.date.split('T')[0] : '';
        if (jDate && targetDate && jDate !== targetDate) return job;
        const matchesFlightNo = cleanTarget && (job.flightNumber || '').replace(/\s+/g, '').toLowerCase() === cleanTarget;
        if (matchesFlightNo) {
          return { ...job, ...updates };
        }
        return job;
      }));
    }

    // Also update frozenFlights in briefingInfo state if it exists
    let updatedBriefing = false;
    let newBriefingInfo = briefingInfo;

    if (briefingInfo?.staffAssignments?.frozenFlights) {
      const frozen = briefingInfo.staffAssignments.frozenFlights;
      const normTarget = (targetFlightNo || '').replace(/\s+/g, '').toLowerCase();
      const matchFlight = (f: any) => {
        if (f.id === id) return true;
        if (!normTarget) return false;
        const fNorm = (f.flightNumber || '').replace(/\s+/g, '').toLowerCase();
        if (fNorm !== normTarget) return false;
        const fDate = f.date ? f.date.split('T')[0] : '';
        return !fDate || !targetDate || fDate === targetDate;
      };

      let updatedIntl = frozen.intl;
      let updatedDomestic = frozen.domestic;
      let updatedAdhoc = frozen.adhoc;

      if (frozen.intl && frozen.intl.some(matchFlight)) {
        updatedIntl = frozen.intl.map((f: any) => matchFlight(f) ? { ...f, ...updates } : f);
        updatedBriefing = true;
      }
      if (frozen.domestic && frozen.domestic.some(matchFlight)) {
        updatedDomestic = frozen.domestic.map((f: any) => matchFlight(f) ? { ...f, ...updates } : f);
        updatedBriefing = true;
      }
      if (frozen.adhoc && frozen.adhoc.some(matchFlight)) {
        updatedAdhoc = frozen.adhoc.map((f: any) => matchFlight(f) ? { ...f, ...updates } : f);
        updatedBriefing = true;
      }

      if (updatedBriefing) {
        newBriefingInfo = {
          ...briefingInfo,
          staffAssignments: {
            ...briefingInfo.staffAssignments,
            frozenFlights: {
              ...frozen,
              intl: updatedIntl,
              domestic: updatedDomestic,
              adhoc: updatedAdhoc
            }
          }
        };
        setBriefingInfo(newBriefingInfo);
      }
    }

    if (briefingInfo?.staffAssignments?.adhocFlights) {
      const normTarget = (targetFlightNo || '').replace(/\s+/g, '').toLowerCase();
      const matchFlight = (f: any) => {
        if (f.id === id) return true;
        if (!normTarget) return false;
        const fNorm = (f.flightNumber || '').replace(/\s+/g, '').toLowerCase();
        if (fNorm !== normTarget) return false;
        const fDate = f.date ? f.date.split('T')[0] : '';
        return !fDate || !targetDate || fDate === targetDate;
      };

      if (briefingInfo.staffAssignments.adhocFlights.some(matchFlight)) {
        const updatedAdhocList = briefingInfo.staffAssignments.adhocFlights.map((f: any) => matchFlight(f) ? { ...f, ...updates } : f);
        updatedBriefing = true;
        newBriefingInfo = {
          ...(newBriefingInfo || briefingInfo),
          staffAssignments: {
            ...(newBriefingInfo?.staffAssignments || briefingInfo.staffAssignments),
            adhocFlights: updatedAdhocList
          }
        };
        setBriefingInfo(newBriefingInfo);
      }
    }

    try {
      if (isDbJob) {
        await supabaseService.updateFlightJob(existingJob?.id || id, updates);
      }
      if (updatedBriefing && newBriefingInfo && newBriefingInfo.staffAssignments) {
        await supabaseService.upsertShiftBriefingInfo(
          selectedBriefingDate,
          selectedBriefingShift,
          newBriefingInfo.info,
          newBriefingInfo.dieselNeeds,
          newBriefingInfo.staffAssignments
        );
      }
    } catch (error) {
      console.error('Failed to sync flight job update to Supabase:', error);
    }
  };

  const addFlightJob = async (job: FlightJob) => {
    setFlightJobs(prev => {
      if (prev.some(j => j.id === job.id)) return prev;
      return [...prev, job];
    });

    if (appUser) {
      try {
        await supabaseService.addFlightJob(job);
      } catch (error) {
        console.error('Failed to add flight job to Supabase:', error);
      }
    }
  };

  const updateFlightLog = useCallback(async (id: string, updates: Partial<FlightLog>) => {
    setFlightLogs(prev => prev.map(l => l.id === id ? { ...l, ...updates } : l));
    try {
      await supabaseService.updateFlightLog(id, updates);
    } catch (error) {
      console.error('Failed to update flight log in BigQuery:', error);
      throw error;
    }
  }, []);

  const addFlightLogEntry = useCallback((log: FlightLog) => {
    setFlightLogs(prev => {
      const idx = prev.findIndex(l => 
        l.id === log.id || 
        (log.deliveryNumber && l.deliveryNumber === log.deliveryNumber) ||
        (log.flightNumber && log.operationalDate && l.flightNumber === log.flightNumber && l.operationalDate === log.operationalDate)
      );
      if (idx !== -1) {
        const next = [...prev];
        next[idx] = { ...next[idx], ...log };
        return next;
      }
      return [log, ...prev];
    });

    // Also persist in fms_recent_flight_logs (with _cachedAt timestamp so stale entries never resurrect deleted logs)
    try {
      const raw = localStorage.getItem('fms_recent_flight_logs');
      const recent: Array<FlightLog & { _cachedAt?: number }> = raw ? JSON.parse(raw) : [];
      const deduped = recent.filter(l => 
        l.id !== log.id && 
        (!log.deliveryNumber || l.deliveryNumber !== log.deliveryNumber)
      );
      deduped.unshift({ ...log, _cachedAt: Date.now() });
      localStorage.setItem('fms_recent_flight_logs', JSON.stringify(deduped.slice(0, 100)));
    } catch (e) {}
    emitTelemetryPulse('flight-log');
  }, [emitTelemetryPulse]);

  const applyFlightLogDeletion = useCallback((
    id: string,
    fallbackFlightNumber?: string,
    fallbackDeliveryNumber?: string,
    operationalDate?: string,
    options: { broadcast?: boolean; syncRemote?: boolean } = {}
  ) => {
    const { broadcast = true, syncRemote = true } = options;
    let fn = fallbackFlightNumber || '';
    let dn = fallbackDeliveryNumber || '';
    let targetDate = operationalDate ? operationalDate.split('T')[0] : '';
    if (!fn || !dn || !targetDate) {
      const found = flightLogsRef.current.find(l => l.id === id || (dn && l.deliveryNumber === dn));
      if (found) {
        if (!fn) fn = found.flightNumber || '';
        if (!dn) dn = found.deliveryNumber || '';
        if (!targetDate && found.operationalDate) targetDate = found.operationalDate.split('T')[0];
      }
    }
    const cleanTargetNo = fn ? fn.replace(/[^A-Z0-9]/gi, '').toUpperCase() : '';
    const cleanTargetCompact = cleanTargetNo.replace(/([A-Z]+)0+([0-9]+)/, '$1$2');

    const matchesTargetFlight = (testFn?: string) => {
      if (!cleanTargetNo || !testFn) return false;
      const norm = testFn.replace(/[^A-Z0-9]/gi, '').toUpperCase();
      if (!norm) return false;
      if (norm === cleanTargetNo || norm.replace(/([A-Z]+)0+([0-9]+)/, '$1$2') === cleanTargetCompact) return true;
      return false;
    };

    const matchesTargetDate = (itemDate?: string) => {
      if (!targetDate || !itemDate) return true;
      return itemDate.split('T')[0] === targetDate;
    };

    // 0. Blacklist in fms_deleted_log_ids
    try {
      const rawDel = localStorage.getItem('fms_deleted_log_ids');
      const delIds: string[] = rawDel ? JSON.parse(rawDel) : [];
      if (id && !delIds.includes(id)) delIds.push(id);
      if (dn && !delIds.includes(dn)) delIds.push(dn);
      localStorage.setItem('fms_deleted_log_ids', JSON.stringify(delIds.slice(-500)));
    } catch {}

    // 1. Remove deleted log from flightLogs state
    setFlightLogs(prev => prev.filter(l => {
      if (id && l.id === id) return false;
      if (dn && l.deliveryNumber && l.deliveryNumber === dn) return false;
      if (cleanTargetNo && matchesTargetFlight(l.flightNumber) && matchesTargetDate(l.operationalDate)) return false;
      return true;
    }));

    // Only dispatch local window event & cross-device Supabase broadcast when initiated locally (prevents infinite loop!)
    if (broadcast) {
      if (typeof window !== 'undefined') {
        setTimeout(() => {
          window.dispatchEvent(new CustomEvent('fms:flight-log-deleted', {
            detail: { id, flightNumber: fn, deliveryNumber: dn, operationalDate: targetDate }
          }));
        }, 0);
      }
      try {
        if (telemetryChannelRef.current) {
          telemetryChannelRef.current.send({
            type: 'broadcast',
            event: 'flight_log_deleted',
            payload: {
              id,
              flightNumber: fn,
              deliveryNumber: dn,
              operationalDate: targetDate,
              at: serverTimeService.getServerIso(),
              by: appUser?.id || 'system'
            }
          });
        }
      } catch {}
      emitTelemetryPulse('flight-log-delete');
    }

    // 2. Reset flightJobs in state (and update Supabase flight_jobs table if initiated locally)
    if (cleanTargetNo || dn) {
      setFlightJobs(fjPrev => fjPrev.map(j => {
        const matchDeliv = Boolean(dn && j.deliveryNumber === dn);
        const matchFn = matchesTargetFlight(j.flightNumber) && matchesTargetDate(j.date);
        if (matchFn || matchDeliv) {
          if (syncRemote && j.id) {
            supabaseService.updateFlightJob(j.id, {
              flightNumber: j.flightNumber || fn || undefined,
              status: 'PENDING',
              vehicleId: null as any,
              deliveryNumber: null as any,
              timestampClearance: null as any
            }).catch(e => console.warn('[deleteFlightLogEntry] Error resetting flight job in Supabase:', e));
          }
          return {
            ...j,
            status: 'PENDING',
            vehicleId: undefined,
            deliveryNumber: undefined,
            timestampClearance: undefined
          };
        }
        return j;
      }));

      // 3. Reset in briefingInfo state AND briefingInfo.staffAssignments.adhocFlights (sync to Supabase only if initiated locally)
      setBriefingInfo(biPrev => {
        if (!biPrev?.staffAssignments) return biPrev;
        const frozen = biPrev.staffAssignments.frozenFlights;
        const adhoc = biPrev.staffAssignments.adhocFlights;
        const matchF = (f: any) => (matchesTargetFlight(f.flightNumber) && matchesTargetDate(f.date)) || (dn && f.deliveryNumber === dn);
        const resetFlight = (f: any) => matchF(f) ? { ...f, status: 'PENDING', vehicleId: undefined, deliveryNumber: undefined, timestampClearance: undefined } : f;

        const updatedFrozen = frozen ? {
          ...frozen,
          intl: (frozen.intl || []).map(resetFlight),
          domestic: (frozen.domestic || []).map(resetFlight),
          adhoc: (frozen.adhoc || []).map(resetFlight)
        } : undefined;

        const updatedAdhoc = (adhoc || []).map(resetFlight);

        const newBriefing: BriefingInfo = {
          ...biPrev,
          staffAssignments: {
            ...biPrev.staffAssignments,
            ...(updatedFrozen ? { frozenFlights: updatedFrozen } : {}),
            adhocFlights: updatedAdhoc
          }
        };

        // Persist synchronously to localStorage so reloads keep it reset
        try {
          localStorage.setItem(`fms_briefing_info_${selectedBriefingDate}_${selectedBriefingShift}`, JSON.stringify(newBriefing));
        } catch (e) {}

        // Persist to Supabase shift_briefing_info only on the initiating device
        if (syncRemote) {
          supabaseService.upsertShiftBriefingInfo(
            selectedBriefingDate,
            selectedBriefingShift,
            newBriefing.info,
            newBriefing.dieselNeeds,
            newBriefing.staffAssignments
          ).catch(e => console.warn('[deleteFlightLogEntry] Error updating briefing in Supabase:', e));
        }

        return newBriefing;
      });
    }

    // 4. Remove from fms_recent_flight_logs in localStorage
    try {
      const raw = localStorage.getItem('fms_recent_flight_logs');
      if (raw) {
        const recent: FlightLog[] = JSON.parse(raw);
        const cleanFallback = cleanTargetNo;
        const filtered = recent.filter(l => {
          if (id && l.id === id) return false;
          if (dn && l.deliveryNumber && l.deliveryNumber === dn) return false;
          if (cleanFallback && l.flightNumber && matchesTargetDate(l.operationalDate)) {
            const lNo = (l.flightNumber || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
            if (lNo === cleanFallback || lNo.replace(/([A-Z]+)0+([0-9]+)/, '$1$2') === cleanTargetCompact) {
              return false;
            }
          }
          return true;
        });
        localStorage.setItem('fms_recent_flight_logs', JSON.stringify(filtered));
      }
    } catch (e) {}
  }, [selectedBriefingDate, selectedBriefingShift, appUser?.id, emitTelemetryPulse]);

  const deleteFlightLogEntry = useCallback((id: string, fallbackFlightNumber?: string, fallbackDeliveryNumber?: string, operationalDate?: string) => {
    applyFlightLogDeletion(id, fallbackFlightNumber, fallbackDeliveryNumber, operationalDate, { broadcast: true, syncRemote: true });
  }, [applyFlightLogDeletion]);

  // Real-time listener for newly created, updated & deleted flight logs across components and remote devices
  useEffect(() => {
    const handleNewLog = (e: Event) => {
      const customEvent = e as CustomEvent<FlightLog>;
      if (customEvent && customEvent.detail) {
        addFlightLogEntry(customEvent.detail);
      }
    };
    const handleUpdatedLog = (e: Event) => {
      const customEvent = e as CustomEvent<{ id: string; updates: Partial<FlightLog> }>;
      if (customEvent && customEvent.detail?.id) {
        updateFlightLog(customEvent.detail.id, customEvent.detail.updates);
      }
    };
    const handleDeletedLog = (e: Event) => {
      const customEvent = e as CustomEvent<{ id: string; flightNumber?: string; deliveryNumber?: string; operationalDate?: string }>;
      if (customEvent && customEvent.detail && (customEvent.detail.id || customEvent.detail.deliveryNumber || customEvent.detail.flightNumber)) {
        applyFlightLogDeletion(
          customEvent.detail.id || '',
          customEvent.detail.flightNumber,
          customEvent.detail.deliveryNumber,
          customEvent.detail.operationalDate,
          { broadcast: false, syncRemote: false }
        );
      }
    };
    window.addEventListener('fms:flight-log-created', handleNewLog);
    window.addEventListener('fms:flight-log-updated', handleUpdatedLog);
    window.addEventListener('fms:flight-log-deleted', handleDeletedLog);
    window.addEventListener('fms:remote-flight-log-deleted', handleDeletedLog);
    return () => {
      window.removeEventListener('fms:flight-log-created', handleNewLog);
      window.removeEventListener('fms:flight-log-updated', handleUpdatedLog);
      window.removeEventListener('fms:flight-log-deleted', handleDeletedLog);
      window.removeEventListener('fms:remote-flight-log-deleted', handleDeletedLog);
    };
  }, [addFlightLogEntry, updateFlightLog, applyFlightLogDeletion]);

  const deleteFlightJob = async (id: string) => {
    const jobToDelete = flightJobs.find(j => j.id === id);
    setFlightJobs(prev => prev.filter(j => j.id !== id));

    if (jobToDelete && briefingInfo?.staffAssignments?.frozenFlights) {
      const cleanNo = (jobToDelete.flightNumber || '').replace(/\s+/g, '').toLowerCase();
      const existingFrozen = briefingInfo.staffAssignments.frozenFlights;
      let changed = false;

      const newIntl = (existingFrozen.intl || []).filter((f: any) => {
        const match = (f.flightNumber || '').replace(/\s+/g, '').toLowerCase() === cleanNo;
        if (match) changed = true;
        return !match;
      });
      const newDomestic = (existingFrozen.domestic || []).filter((f: any) => {
        const match = (f.flightNumber || '').replace(/\s+/g, '').toLowerCase() === cleanNo;
        if (match) changed = true;
        return !match;
      });
      const newAdhoc = (existingFrozen.adhoc || []).filter((f: any) => {
        const match = (f.flightNumber || '').replace(/\s+/g, '').toLowerCase() === cleanNo;
        if (match) changed = true;
        return !match;
      });

      if (changed) {
        const updatedStaffAssignments = {
          ...briefingInfo.staffAssignments,
          frozenFlights: {
            ...existingFrozen,
            intl: newIntl,
            domestic: newDomestic,
            adhoc: newAdhoc
          }
        };
        await updateBriefingInfo(briefingInfo.info || [], briefingInfo.dieselNeeds || [], updatedStaffAssignments);
      }
    }

    if (appUser) {
      try {
        await supabaseService.deleteFlightJob(id);
      } catch (error) {
        console.error('Failed to sync delete flight job to Supabase:', error);
      }
    }
  };

  const createAlert = async (alertData: Omit<Alert, 'id'>): Promise<boolean> => {
    // ROLE AUTHORIZATION GUARD: Only ITP Manager and Admin can dispatch or cancel crew fuel alerts
    if (alertData.alertType && ['REQUEST_FUELING', 'NO_FUEL', 'ALERT_CANCELLED'].includes(alertData.alertType)) {
      const callerRole = appUser?.role;
      if (callerRole !== UserRole.ITP_MANAGER && callerRole !== UserRole.ADMIN) {
        console.warn(`[Security] Blocked unauthorized attempt to create ${alertData.alertType} by user with role: ${callerRole}`);
        return false;
      }
    }

    // Generate a unique hash for general duplicate prevention
    const alertHash = `${alertData.message}-${alertData.targetRole || ''}-${alertData.assignedStaffId || ''}`;
    
    // REPLENISHMENT LOCK: Specific guard for vehicle requests
    const replenishmentMatch = alertData.message.match(/unit (RF-\d+)/);
    const vehicleId = replenishmentMatch ? replenishmentMatch[1] : null;

    if (vehicleId) {
      // Only apply the request lock for REQUEST-type alerts (not completion alerts)
      const isRequestAlert = alertData.message.toLowerCase().includes('requested');
      
      if (isRequestAlert) {
        const now = serverTimeService.getServerEpochMs();
        const lastRequest = replenishmentLocks.current[vehicleId] || 0;
        const COOLDOWN = 5000; // 5 seconds

        // Block if requested in the last 5 seconds (frontend cooldown)
        if (now - lastRequest < COOLDOWN) {
          console.warn(`Replenishment lock active for ${vehicleId}. Blocking duplicate.`);
          return false;
        }
        
        // Also check existing unacknowledged REQUEST alerts (not completion alerts)
        const alreadyRequested = (alerts || []).some(a => 
          !a.acknowledged && 
          a.message.toLowerCase().includes('requested') &&
          a.message.includes(`unit ${vehicleId}`)
        );
        
        if (alreadyRequested) {
          console.warn(`Alert already exists for ${vehicleId}. Blocking.`);
          return false;
        }

        replenishmentLocks.current[vehicleId] = now;
      }
    }

    // TACTICAL FLIGHT ALERTS DUPLICATE GUARD
    const targetAlertDate = alertData.flightDate || (alertData.timestamp && alertData.timestamp.length > 10 ? alertData.timestamp.split('T')[0] : null) || serverTimeService.getServerDate();

    if (alertData.alertType && ['LANDED', 'ETA_15MIN', 'ETA_5MIN', 'REQUEST_FUELING', 'NO_FUEL'].includes(alertData.alertType)) {
      const cleanFlt = (alertData.flightNumber || '').replace(/\s+/g, '').toUpperCase();
      const duplicateExists = (alerts || []).some(a => {
        if (a.acknowledged) return false; // Acknowledged or past alerts must NEVER block new requests!
        if (a.alertType !== alertData.alertType) return false;
        // Date check: previous days' unacknowledged alerts must NEVER block today's requests!
        const aDate = a.flightDate || (a.timestamp && a.timestamp.length > 10 ? a.timestamp.split('T')[0] : null);
        if (aDate && targetAlertDate && aDate !== targetAlertDate) return false;

        const aFlt = (a.flightNumber || a.metadata?.flightNumber || '').replace(/\s+/g, '').toUpperCase();
        if (cleanFlt && aFlt && cleanFlt !== aFlt) return false;
        if (cleanFlt && !aFlt) return false;
        if (alertData.assignedStaffId && a.assignedStaffId === alertData.assignedStaffId) return true;
        if (alertData.targetRole && a.targetRole === alertData.targetRole) return true;
        return a.message === alertData.message;
      });

      if (duplicateExists || pendingAlertHashes.current.has(alertHash)) {
        console.warn(`[Duplicate Blocked] Active unacknowledged ${alertData.alertType} alert already exists for ${alertData.flightNumber}`);
        return false;
      }
    }

    // CREW ASSIGNMENT / UNASSIGNMENT / CANCELLATION: Never block legitimate unassign -> re-assign cycles!
    // Instead, supersede (acknowledge) any older unacknowledged CREW_ASSIGNED / CREW_UNASSIGNED alert for the same flight & staff.
    const isCrewStateChange = Boolean(
      alertData.alertType && ['CREW_ASSIGNED', 'CREW_UNASSIGNED', 'ALERT_CANCELLED'].includes(alertData.alertType)
    );

    if (isCrewStateChange) {
      if (pendingAlertHashes.current.has(alertHash)) {
        return false;
      }
      const cleanFlt = (alertData.flightNumber || '').replace(/\s+/g, '').toUpperCase();
      if (cleanFlt && alertData.assignedStaffId) {
        const supersededIds = (alerts || [])
          .filter(a => {
            if (!a || a.acknowledged) return false;
            if (!['CREW_ASSIGNED', 'CREW_UNASSIGNED'].includes(a.alertType || '')) return false;
            const aFlt = (a.flightNumber || a.metadata?.flightNumber || '').replace(/\s+/g, '').toUpperCase();
            return aFlt === cleanFlt && a.assignedStaffId === alertData.assignedStaffId;
          })
          .map(a => a.id);

        if (supersededIds.length > 0) {
          supabaseService.acknowledgeAllAlerts(supersededIds).catch(() => {});
          setAlerts(prev => prev.map(a => supersededIds.includes(a.id) ? { ...a, acknowledged: true } : a));
        }
      }
    } else {
      // GENERAL DUPLICATE GUARD: Check current state + pending Ref
      const isDuplicate = (alerts || []).some(a => {
        if (a.acknowledged) return false;
        // Date check: previous days' alerts must never block current day alerts
        const aDate = a.flightDate || (a.timestamp && a.timestamp.length > 10 ? a.timestamp.split('T')[0] : null);
        if (aDate && targetAlertDate && aDate !== targetAlertDate) return false;

        return a.message === alertData.message && a.targetRole === alertData.targetRole;
      }) || pendingAlertHashes.current.has(alertHash);

      if (isDuplicate) {
        console.warn('Duplicate alert blocked in context:', alertData.message);
        return false;
      }
    }

    pendingAlertHashes.current.add(alertHash);

    try {
      await supabaseService.createAlert(alertData);
      // Immediately refresh alerts for local consistency
      const rawUpdatedAlerts = await supabaseService.getAlerts();
      const { uniqueAlerts, duplicateIds } = deduplicateAlerts(rawUpdatedAlerts || []);
      if (duplicateIds.length > 0) {
        supabaseService.deleteAlerts(duplicateIds).catch(console.warn);
      }
      setAlerts(uniqueAlerts);
      return true;
    } catch (error) {
      console.warn('Failed to create alert (non-blocking):', error);
      if (vehicleId) delete replenishmentLocks.current[vehicleId];
      return false;
    } finally {
      pendingAlertHashes.current.delete(alertHash);
    }
  };

  // ── Auto-Detect Flight Status Transitions to LANDED / ARRIVED ───────────────
  useEffect(() => {
    if (!mergedFlightJobs || mergedFlightJobs.length === 0) return;

    const todayDate = serverTimeService.getServerDate();

    mergedFlightJobs.forEach(job => {
      if (!job.flightNumber) return;
      const cleanNo = job.flightNumber.replace(/\s+/g, '').toUpperCase();
      const currentStatus = (job.fidsStatus || job.status || '').toUpperCase();
      const jobKey = job.id || `${cleanNo}-${job.type || 'flt'}`;

      const hasObservedBefore = prevFlightStatusesRef.current.has(jobKey);
      const prevStatus = prevFlightStatusesRef.current.get(jobKey);
      prevFlightStatusesRef.current.set(jobKey, currentStatus);

      // Guard 1: If this flight was not previously observed in this session,
      // record its status and do NOT fire a landed alert on initial load or refresh!
      if (!hasObservedBefore) {
        return;
      }

      // Check if newly transitioned to LANDED / ARRIVED
      const isLanded = currentStatus.includes('LAND') || currentStatus.includes('ARRIV');
      const wasLanded = prevStatus ? (prevStatus.includes('LAND') || prevStatus.includes('ARRIV')) : false;

      const jobDate = (job.date ? job.date.split('T')[0] : '') || todayDate;
      const alertKey = `${cleanNo}-${jobDate}-LANDED`;

      // Guard 2: Persistent memory + localStorage cache
      if (landedAlertsSentRef.current.has(alertKey)) {
        return;
      }

      // Guard 3: Database flight_jobs column flag
      if (job.landed_alert_sent) {
        landedAlertsSentRef.current.add(alertKey);
        persistSentAlertToCache('landed', todayDate, alertKey);
        return;
      }

      // Guard 4: Check if an alert for this flight with alertType === 'LANDED' already exists
      const alreadyInAlerts = alerts.some(a => 
        a.alertType === 'LANDED' && 
        ((a.flightNumber && a.flightNumber.replace(/\s+/g, '').toUpperCase() === cleanNo) || 
         (a.message && a.message.replace(/\s+/g, '').toUpperCase().includes(cleanNo)))
      );
      if (alreadyInAlerts) {
        landedAlertsSentRef.current.add(alertKey);
        persistSentAlertToCache('landed', todayDate, alertKey);
        return;
      }

      if (isLanded && !wasLanded) {
        // Only trigger if flight has assigned staff
        if (job.assignedTo || job.assignedOfficer) {
          landedAlertsSentRef.current.add(alertKey);
          persistSentAlertToCache('landed', todayDate, alertKey);

          // Mark job in database so no other client or session triggers it
          if (job.id && flightJobs.some(fj => fj.id === job.id)) {
            updateFlightJob(job.id, { landed_alert_sent: true } as any).catch(console.warn);
          }

          const alertMeta = {
            stand: job.stand || 'TBA',
            aircraftReg: job.aircraftReg || '',
            eta: job.eta || job.sta || '',
            flightNumber: job.flightNumber
          };

          // Send to assigned operator
          if (job.assignedTo) {
            createAlert({
              alertType: 'LANDED',
              severity: 'medium',
              flightNumber: job.flightNumber,
              message: `✈️ LANDED: Flight ${job.flightNumber} has landed at Stand ${job.stand || 'TBA'}.`,
              timestamp: serverTimeService.getServerIso(),
              acknowledged: false,
              targetRole: UserRole.ITP_OPERATOR,
              assignedStaffId: job.assignedTo,
              metadata: alertMeta
            }).catch(err => console.warn('[LANDED Alert] Failed to send to operator:', err));
          }

          // Send to assigned officer if different from operator
          if (job.assignedOfficer && job.assignedOfficer !== job.assignedTo) {
            createAlert({
              alertType: 'LANDED',
              severity: 'medium',
              flightNumber: job.flightNumber,
              message: `✈️ LANDED: Flight ${job.flightNumber} has landed at Stand ${job.stand || 'TBA'}.`,
              timestamp: serverTimeService.getServerIso(),
              acknowledged: false,
              targetRole: UserRole.ITP_OFFICER,
              assignedStaffId: job.assignedOfficer,
              metadata: alertMeta
            }).catch(err => console.warn('[LANDED Alert] Failed to send to officer:', err));
          }
        }
      }
    });
  }, [mergedFlightJobs, alerts, flightJobs]);

  const acknowledgeAlert = async (id: string, staffName?: string) => {
    try {
      const nowIso = serverTimeService.getServerIso();
      const nowTime = serverTimeService.getServerTimeString();
      const targetAlert = (alerts || []).find(a => a.id === id);
      const cleanFlt = (targetAlert?.flightNumber || targetAlert?.metadata?.flightNumber || '').replace(/\s+/g, '').toUpperCase();
      
      const ackMeta = {
        acknowledgedAt: nowIso,
        acknowledgedTime: nowTime,
        acknowledgedBy: staffName || appUser?.name || 'Staff'
      };

      // Batch acknowledge all matching tactical alerts for this flight on the same operational date
      const targetDate = targetAlert?.flightDate || (targetAlert?.timestamp && targetAlert.timestamp.length > 10 ? targetAlert.timestamp.split('T')[0] : null);

      const matchingIds = (alerts || [])
        .filter(a => {
          if (a.id === id) return true;
          if (targetAlert?.alertType && ['LANDED', 'ETA_15MIN', 'ETA_5MIN', 'REQUEST_FUELING', 'NO_FUEL', 'ALERT_CANCELLED', 'CREW_ASSIGNED', 'CREW_UNASSIGNED'].includes(targetAlert.alertType)) {
            const aDate = a.flightDate || (a.timestamp && a.timestamp.length > 10 ? a.timestamp.split('T')[0] : null);
            if (aDate && targetDate && aDate !== targetDate) return false;
            const aFlt = (a.flightNumber || a.metadata?.flightNumber || '').replace(/\s+/g, '').toUpperCase();
            return a.alertType === targetAlert.alertType && (!cleanFlt || !aFlt || aFlt === cleanFlt);
          }
          return false;
        })
        .map(a => a.id);

      // Guarantee the target alert ID is always acknowledged in Supabase even if alerts state hasn't hydrated yet (cold start)
      if (id && !id.startsWith('push-') && !matchingIds.includes(id)) {
        matchingIds.push(id);
      }

      if (matchingIds.length > 0) {
        await supabaseService.acknowledgeAllAlerts(matchingIds, ackMeta);
      }
      setAlerts(prev => prev.map(a => {
        if (!matchingIds.includes(a.id)) return a;
        return { 
          ...a, 
          acknowledged: true,
          acknowledgedAt: nowIso,
          acknowledged_at: nowIso,
          acknowledgedBy: ackMeta.acknowledgedBy,
          metadata: {
            ...(a.metadata || {}),
            ...ackMeta
          }
        };
      }));

      // Also update local storage dispatch cache if it matches a flight
      if (cleanFlt) {
        try {
          const raw = localStorage.getItem('fms_flight_fuel_dispatches');
          const cache = raw ? JSON.parse(raw) : {};
          if (cache[cleanFlt]) {
            cache[cleanFlt] = {
              ...(typeof cache[cleanFlt] === 'object' ? cache[cleanFlt] : { type: cache[cleanFlt] }),
              acknowledged: true,
              acknowledgedTime: nowTime,
              acknowledgedAt: nowIso,
              acknowledgedBy: staffName || appUser?.name || 'Staff'
            };
            localStorage.setItem('fms_flight_fuel_dispatches', JSON.stringify(cache));
          }
        } catch {}
      }
    } catch (error) {
      console.error('Failed to acknowledge alert:', error);
      throw error;
    }
  };

  const acknowledgeAllAlerts = async (ids: string[]) => {
    try {
      const nowIso = serverTimeService.getServerIso();
      const nowTime = serverTimeService.getServerTimeString();
      await supabaseService.acknowledgeAllAlerts(ids, { acknowledgedAt: nowIso, acknowledgedTime: nowTime });
      setAlerts(prev => prev.map(a => ids.includes(a.id) ? { ...a, acknowledged: true, acknowledgedAt: nowIso, acknowledged_at: nowIso } : a));
    } catch (error) {
      console.error('Failed to acknowledge all alerts:', error);
      throw error;
    }
  };

  const clearAllAlerts = async () => {
    try {
      const allIds = (alerts || []).map(a => a.id);
      if (allIds.length === 0) return;
      // Delete all alerts from Supabase, then wipe local state
      await supabaseService.deleteAlerts(allIds);
      setAlerts([]);
      localStorage.setItem('fms_alerts', JSON.stringify([]));
    } catch (error) {
      console.error('Failed to clear all alerts:', error);
      // Fallback: clear locally anyway
      setAlerts([]);
      localStorage.setItem('fms_alerts', JSON.stringify([]));
    }
  };

  const deleteAlerts = async (ids: string[]) => {
    try {
      await supabaseService.deleteAlerts(ids);
      setAlerts(prev => prev.filter(a => !ids.includes(a.id)));
    } catch (error) {
      console.error('Failed to delete alerts:', error);
      throw error;
    }
  };

  const addStaff = async (member: Omit<StaffMember, 'id'>) => {
    await supabaseService.addStaff(member);
  };

  const updateStaff = async (id: string, updates: Partial<Omit<StaffMember, 'id'>>) => {
    await supabaseService.updateStaff(id, updates);
  };

  const deleteStaff = async (id: string) => {
    await supabaseService.deleteStaff(id);
  };

  const updateDomesticAssignment = async (teamName: string, op1: string, op2: string) => {
    setDomesticAssignments(prev => {
      let updated: any[];
      const existingIdx = prev.findIndex(da => da.team_name === teamName);
      if (existingIdx >= 0) {
        const copy = [...prev];
        copy[existingIdx] = { 
          ...copy[existingIdx], 
          op1, 
          op2, 
          operator1_id: op1, 
          operator2_id: op2 
        };
        updated = copy;
      } else {
        updated = [...prev, { 
          date: selectedBriefingDate, 
          assignment_date: selectedBriefingDate,
          team_name: teamName, 
          op1, 
          op2, 
          operator1_id: op1, 
          operator2_id: op2 
        }];
      }
      localStorage.setItem('fms_domestic_assignments', JSON.stringify(updated));
      return updated;
    });

    if (appUser) {
      try {
        await supabaseService.upsertDomesticAssignment(selectedBriefingDate, teamName, op1, op2);
      } catch (error) {
        console.error('Failed to sync domestic assignment to Supabase:', error);
      }
    }
  };

  const addEquipment = async (eq: Omit<Equipment, 'id' | 'lastUpdated'>) => {
    await supabaseService.addEquipment(eq);
  };

  const deleteEquipment = async (id: string) => {
    await supabaseService.deleteEquipment(id);
  };

  const addTank = async (tank: Omit<Tank, 'id' | 'lastUpdated'>) => {
    await supabaseService.addTank(tank);
  };

  const updateTank = async (id: string, updates: Partial<Omit<Tank, 'id'>>) => {
    await supabaseService.updateTank(id, updates);
  };

  const deleteTank = async (id: string) => {
    await supabaseService.deleteTank(id);
  };

  const addVessel = async (vessel: Omit<Vessel, 'id' | 'created_at'>) => {
    await supabaseService.addVessel(vessel);
  };

  const updateVessel = async (id: string, updates: Partial<Omit<Vessel, 'id'>>) => {
    await supabaseService.updateVessel(id, updates);
  };

  const deleteVessel = async (id: string) => {
    await supabaseService.deleteVessel(id);
  };

  const importInternationalSchedules = async (schedules: InternationalSchedule[]) => {
    await supabaseService.bulkSaveInternationalSchedules(schedules);
    const updated = await supabaseService.getInternationalSchedules();
    setInternationalSchedules(updated);
  };

  const saveInternationalSchedule = async (schedule: InternationalSchedule) => {
    await supabaseService.saveInternationalSchedule(schedule);
    const updated = await supabaseService.getInternationalSchedules();
    setInternationalSchedules(updated);
  };

  const deleteInternationalSchedule = async (id: string) => {
    await supabaseService.deleteInternationalSchedule(id);
    const updated = await supabaseService.getInternationalSchedules();
    setInternationalSchedules(updated);
  };

  const deleteAllInternationalSchedules = async () => {
    await supabaseService.deleteAllInternationalSchedules();
    setInternationalSchedules([]);
  };

  const toggleInternationalScheduleActive = async (id: string, isActive: boolean) => {
    await supabaseService.toggleInternationalScheduleActive(id, isActive);
    const updated = await supabaseService.getInternationalSchedules();
    setInternationalSchedules(updated);
  };

  const crossCheckDailyFlights = (dateStr?: string): ScheduleCrossCheckResult[] => {
    const targetDate = dateStr || selectedBriefingDate || serverTimeService.getServerDate();
    return scheduleImportService.crossCheckDailyFlights(
      targetDate,
      mergedFlightJobs || [],
      internationalSchedules || []
    );
  };

  const getPredictiveUpliftForecast = (startDateStr?: string, daysCount: number = 14, categoryFilter: 'ALL' | 'INT' | 'DOM' = 'ALL', liveBigQueryFlightAvgs?: Record<string, number>): PredictiveUpliftForecast[] => {
    const targetDate = startDateStr || serverTimeService.getServerDate();
    return scheduleImportService.generatePredictiveUpliftForecast(
      targetDate,
      daysCount,
      internationalSchedules || [],
      flightLogs || [],
      categoryFilter,
      liveBigQueryFlightAvgs
    );
  };

  const createDelayLog = async (log: Omit<DelayLog, 'id'>) => {
    const created = await supabaseService.createDelayLog(log);
    setDelayLogs(prev => [created, ...prev.filter(r => r.id !== created.id)]);
    return created;
  };

  const updateDelayLog = async (id: string, updates: Partial<DelayLog>) => {
    await supabaseService.updateDelayLog(id, updates);
    setDelayLogs(prev => prev.map(r => r.id === id ? { ...r, ...updates, updatedAt: serverTimeService.getServerIso() } : r));
  };

  const deleteDelayLog = async (id: string) => {
    await supabaseService.deleteDelayLog(id);
    setDelayLogs(prev => prev.filter(r => r.id !== id));
  };

  // ── Ticket Delivery Number Generator State & Operations ──
  const [ticketSequences, setTicketSequences] = useState<Record<TicketCategory, TicketSequenceConfig>>(
    () => DEFAULT_TICKET_SEQUENCES
  );

  useEffect(() => {
    ticketGeneratorService.getSequences().then(seqs => {
      setTicketSequences(seqs);
    });

    const unsubscribe = ticketGeneratorService.subscribe(newSeqs => {
      setTicketSequences(newSeqs);
    });

    return () => unsubscribe();
  }, []);

  const isTicketAutoEnabled = useCallback((category: TicketCategory) => {
    return !!ticketSequences[category]?.isAutoEnabled;
  }, [ticketSequences]);

  const refreshTicketSequences = useCallback(async () => {
    const updated = await ticketGeneratorService.getSequences(true);
    setTicketSequences(updated);
  }, []);

  const generateTicketNumber = useCallback(async (category: TicketCategory, operatorId?: string, forceAuto?: boolean) => {
    return await ticketGeneratorService.generateNextTicket(category, operatorId, forceAuto);
  }, []);

  const updateTicketSequence = useCallback(async (category: TicketCategory, updates: Partial<TicketSequenceConfig>, currentUser?: any) => {
    const updated = await ticketGeneratorService.updateSequence(category, updates, currentUser);
    setTicketSequences(prev => ({ ...prev, [category]: updated }));
  }, []);

  const previewNextTicketNumber = useCallback((category: TicketCategory) => {
    return ticketGeneratorService.previewNextTicket(category);
  }, []);

  // ─── Aviation Quality Control (QC) Actions & Auto-Completion Sync ──────────
  const refreshQcData = useCallback(async () => {
    const [eqChecks, sampLogs] = await Promise.all([
      qcService.getEquipmentChecks(45),
      qcService.getSamplingLogs(65),
    ]);
    setQcEquipmentChecks(eqChecks);
    setQcSamplingLogs(sampLogs);
  }, []);

  const syncDailyCompletedToBriefing = useCallback(
    async (
      equipmentId: string,
      operationalDate: string,
      shift: BriefingShift,
      nextEqChecks: QcEquipmentCheck[],
      nextSamplingLogs: QcSamplingLog[]
    ) => {
      try {
        const summary = evaluateDailyVehicleQcStatus(equipmentId, operationalDate, nextEqChecks, nextSamplingLogs);
        const shouldBeCompleted = summary.isFullyCompleted;

        // Sync across the active shift AND Morning shift (daily checks are carried forward from Night -> Morning)
        const shiftsToSync: BriefingShift[] = Array.from(new Set<BriefingShift>([shift, 'Morning']));
        for (const targetShift of shiftsToSync) {
          const existing = await supabaseService.getShiftBriefingInfo(operationalDate, targetShift);
          const existingSa = existing?.staffAssignments || {
            activeOperators: [],
            activeOfficers: [],
            hydrantOpsOfficers: [],
            dutySupervisors: [],
            shiftInCharges: [],
            dailyCompleted: [],
          };
          const prevCompleted: string[] = Array.isArray(existingSa.dailyCompleted) ? existingSa.dailyCompleted : [];
          const hasEq = prevCompleted.some((id) => id.toUpperCase() === equipmentId.toUpperCase());

          if (shouldBeCompleted && !hasEq) {
            const updatedSa = {
              ...existingSa,
              dailyCompleted: [...prevCompleted, equipmentId],
            };
            await supabaseService.upsertShiftBriefingInfo(
              operationalDate,
              targetShift,
              existing?.info || [],
              existing?.dieselNeeds || [],
              updatedSa
            );
            if (operationalDate === selectedBriefingDate && targetShift === selectedBriefingShift) {
              setBriefingInfo((prev) => ({
                ...prev,
                staffAssignments: {
                  ...(prev?.staffAssignments || updatedSa),
                  dailyCompleted: Array.from(new Set([...(prev?.staffAssignments?.dailyCompleted || []), equipmentId])),
                },
              }));
            }
          } else if (!shouldBeCompleted && hasEq) {
            const nextCompleted = prevCompleted.filter((id) => id.toUpperCase() !== equipmentId.toUpperCase());
            const updatedSa = {
              ...existingSa,
              dailyCompleted: nextCompleted,
            };
            await supabaseService.upsertShiftBriefingInfo(
              operationalDate,
              targetShift,
              existing?.info || [],
              existing?.dieselNeeds || [],
              updatedSa
            );
            if (operationalDate === selectedBriefingDate && targetShift === selectedBriefingShift) {
              setBriefingInfo((prev) => ({
                ...prev,
                staffAssignments: {
                  ...(prev?.staffAssignments || updatedSa),
                  dailyCompleted: (prev?.staffAssignments?.dailyCompleted || []).filter(
                    (id) => id.toUpperCase() !== equipmentId.toUpperCase()
                  ),
                },
              }));
            }
          }
        }
      } catch (err) {
        console.warn('[OperationalDataContext] Auto-sync dailyCompleted warning:', err);
      }
    },
    [selectedBriefingDate, selectedBriefingShift]
  );

  const saveQcEquipmentCheck = useCallback(
    async (check: QcEquipmentCheck): Promise<QcEquipmentCheck> => {
      const saved = await qcService.saveEquipmentCheck(check);
      let nextChecks: QcEquipmentCheck[] = [];
      setQcEquipmentChecks((prev) => {
        nextChecks = [saved, ...prev.filter((c) => c.id !== saved.id)];
        return nextChecks;
      });
      await syncDailyCompletedToBriefing(
        saved.equipmentId,
        saved.operationalDate,
        saved.shift,
        nextChecks.length > 0 ? nextChecks : [saved, ...qcEquipmentChecks.filter((c) => c.id !== saved.id)],
        qcSamplingLogs
      );
      return saved;
    },
    [qcEquipmentChecks, qcSamplingLogs, syncDailyCompletedToBriefing]
  );

  const saveQcSamplingLog = useCallback(
    async (log: QcSamplingLog): Promise<QcSamplingLog> => {
      const saved = await qcService.saveSamplingLog(log);
      let nextLogs: QcSamplingLog[] = [];
      setQcSamplingLogs((prev) => {
        nextLogs = [saved, ...prev.filter((l) => l.id !== saved.id)];
        return nextLogs;
      });
      await syncDailyCompletedToBriefing(
        saved.equipmentId,
        saved.operationalDate,
        saved.shift,
        qcEquipmentChecks,
        nextLogs.length > 0 ? nextLogs : [saved, ...qcSamplingLogs.filter((l) => l.id !== saved.id)]
      );
      return saved;
    },
    [qcEquipmentChecks, qcSamplingLogs, syncDailyCompletedToBriefing]
  );

  const deleteQcEquipmentCheck = useCallback(
    async (id: string) => {
      const target = qcEquipmentChecks.find((c) => c.id === id);
      await qcService.deleteEquipmentCheck(id);
      const nextChecks = qcEquipmentChecks.filter((c) => c.id !== id);
      setQcEquipmentChecks((prev) => prev.filter((c) => c.id !== id));
      if (target) {
        await syncDailyCompletedToBriefing(
          target.equipmentId,
          target.operationalDate,
          target.shift,
          nextChecks,
          qcSamplingLogs
        );
      }
    },
    [qcEquipmentChecks, qcSamplingLogs, syncDailyCompletedToBriefing]
  );

  const deleteQcSamplingLog = useCallback(
    async (id: string) => {
      const target = qcSamplingLogs.find((l) => l.id === id);
      await qcService.deleteSamplingLog(id);
      const nextLogs = qcSamplingLogs.filter((l) => l.id !== id);
      setQcSamplingLogs((prev) => prev.filter((l) => l.id !== id));
      if (target) {
        await syncDailyCompletedToBriefing(
          target.equipmentId,
          target.operationalDate,
          target.shift,
          qcEquipmentChecks,
          nextLogs
        );
      }
    },
    [qcEquipmentChecks, qcSamplingLogs, syncDailyCompletedToBriefing]
  );

  const getDailyQcStatus = useCallback(
    (equipmentId: string, operationalDate?: string): DailyVehicleQcSummary => {
      const targetDate = operationalDate || selectedBriefingDate || serverTimeService.getServerDate();
      return evaluateDailyVehicleQcStatus(equipmentId, targetDate, qcEquipmentChecks, qcSamplingLogs);
    },
    [qcEquipmentChecks, qcSamplingLogs, selectedBriefingDate]
  );

  // Keep latest action references in a ref so contextValue memo only recalculates when DATA changes,
  // eliminating unnecessary re-render cascades across all subscribed modules.
  const actionsRef = useRef({
    setSelectedBriefingShift,
    setSelectedBriefingDate,
    updateEquipmentStatus,
    updateEquipment,
    updateTankLevel,
    updateBriefingInfo,
    updateFlightJob,
    addFlightJob,
    deleteFlightJob,
    updateFlightLog,
    addFlightLogEntry,
    deleteFlightLogEntry,
    createAlert,
    acknowledgeAlert,
    acknowledgeAllAlerts,
    clearAllAlerts,
    deleteAlerts,
    refreshData,
    refreshExternalFlights,
    refreshSupplementaryLogs,
    emitTelemetryPulse,
    updateDomesticAssignment,
    addStaff,
    updateStaff,
    deleteStaff,
    addEquipment,
    deleteEquipment,
    addTank,
    updateTank,
    deleteTank,
    addVessel,
    updateVessel,
    deleteVessel,
    updateShipment,
    addShipment,
    removeShipment,
    setServiceTankId,
    importInternationalSchedules,
    saveInternationalSchedule,
    deleteInternationalSchedule,
    deleteAllInternationalSchedules,
    toggleInternationalScheduleActive,
    crossCheckDailyFlights,
    getPredictiveUpliftForecast,
    createDelayLog,
    updateDelayLog,
    deleteDelayLog,
    isTicketAutoEnabled,
    refreshTicketSequences,
    generateTicketNumber,
    updateTicketSequence,
    previewNextTicketNumber,
    refreshQcData,
    saveQcEquipmentCheck,
    saveQcSamplingLog,
    deleteQcEquipmentCheck,
    deleteQcSamplingLog,
    getDailyQcStatus
  });
  actionsRef.current = {
    setSelectedBriefingShift,
    setSelectedBriefingDate,
    updateEquipmentStatus,
    updateEquipment,
    updateTankLevel,
    updateBriefingInfo,
    updateFlightJob,
    addFlightJob,
    deleteFlightJob,
    updateFlightLog,
    addFlightLogEntry,
    deleteFlightLogEntry,
    createAlert,
    acknowledgeAlert,
    acknowledgeAllAlerts,
    clearAllAlerts,
    deleteAlerts,
    refreshData,
    refreshExternalFlights,
    refreshSupplementaryLogs,
    emitTelemetryPulse,
    updateDomesticAssignment,
    addStaff,
    updateStaff,
    deleteStaff,
    addEquipment,
    deleteEquipment,
    addTank,
    updateTank,
    deleteTank,
    addVessel,
    updateVessel,
    deleteVessel,
    updateShipment,
    addShipment,
    removeShipment,
    setServiceTankId,
    importInternationalSchedules,
    saveInternationalSchedule,
    deleteInternationalSchedule,
    deleteAllInternationalSchedules,
    toggleInternationalScheduleActive,
    crossCheckDailyFlights,
    getPredictiveUpliftForecast,
    createDelayLog,
    updateDelayLog,
    deleteDelayLog,
    isTicketAutoEnabled,
    refreshTicketSequences,
    generateTicketNumber,
    updateTicketSequence,
    previewNextTicketNumber,
    refreshQcData,
    saveQcEquipmentCheck,
    saveQcSamplingLog,
    deleteQcEquipmentCheck,
    deleteQcSamplingLog,
    getDailyQcStatus
  };

  const stableActions = useMemo(() => ({
    setSelectedBriefingShift: ((...a: Parameters<typeof setSelectedBriefingShift>) => actionsRef.current.setSelectedBriefingShift(...a)),
    setSelectedBriefingDate: ((...a: Parameters<typeof setSelectedBriefingDate>) => actionsRef.current.setSelectedBriefingDate(...a)),
    updateEquipmentStatus: ((...a: Parameters<typeof updateEquipmentStatus>) => actionsRef.current.updateEquipmentStatus(...a)),
    updateEquipment: ((...a: Parameters<typeof updateEquipment>) => actionsRef.current.updateEquipment(...a)),
    updateTankLevel: ((...a: Parameters<typeof updateTankLevel>) => actionsRef.current.updateTankLevel(...a)),
    updateBriefingInfo: ((...a: Parameters<typeof updateBriefingInfo>) => actionsRef.current.updateBriefingInfo(...a)),
    updateFlightJob: ((...a: Parameters<typeof updateFlightJob>) => actionsRef.current.updateFlightJob(...a)),
    addFlightJob: ((...a: Parameters<typeof addFlightJob>) => actionsRef.current.addFlightJob(...a)),
    deleteFlightJob: ((...a: Parameters<typeof deleteFlightJob>) => actionsRef.current.deleteFlightJob(...a)),
    updateFlightLog: ((...a: Parameters<typeof updateFlightLog>) => actionsRef.current.updateFlightLog(...a)),
    addFlightLogEntry: ((...a: Parameters<typeof addFlightLogEntry>) => actionsRef.current.addFlightLogEntry(...a)),
    deleteFlightLogEntry: ((...a: Parameters<typeof deleteFlightLogEntry>) => actionsRef.current.deleteFlightLogEntry(...a)),
    createAlert: ((...a: Parameters<typeof createAlert>) => actionsRef.current.createAlert(...a)),
    acknowledgeAlert: ((...a: Parameters<typeof acknowledgeAlert>) => actionsRef.current.acknowledgeAlert(...a)),
    acknowledgeAllAlerts: ((...a: Parameters<typeof acknowledgeAllAlerts>) => actionsRef.current.acknowledgeAllAlerts(...a)),
    clearAllAlerts: (() => actionsRef.current.clearAllAlerts()),
    deleteAlerts: ((...a: Parameters<typeof deleteAlerts>) => actionsRef.current.deleteAlerts(...a)),
    refreshData: (() => actionsRef.current.refreshData()),
    refreshExternalFlights: (() => actionsRef.current.refreshExternalFlights()),
    refreshSupplementaryLogs: (() => actionsRef.current.refreshSupplementaryLogs()),
    emitTelemetryPulse: ((...a: Parameters<typeof emitTelemetryPulse>) => actionsRef.current.emitTelemetryPulse(...a)),
    updateDomesticAssignment: ((...a: Parameters<typeof updateDomesticAssignment>) => actionsRef.current.updateDomesticAssignment(...a)),
    addStaff: ((...a: Parameters<typeof addStaff>) => actionsRef.current.addStaff(...a)),
    updateStaff: ((...a: Parameters<typeof updateStaff>) => actionsRef.current.updateStaff(...a)),
    deleteStaff: ((...a: Parameters<typeof deleteStaff>) => actionsRef.current.deleteStaff(...a)),
    addEquipment: ((...a: Parameters<typeof addEquipment>) => actionsRef.current.addEquipment(...a)),
    deleteEquipment: ((...a: Parameters<typeof deleteEquipment>) => actionsRef.current.deleteEquipment(...a)),
    addTank: ((...a: Parameters<typeof addTank>) => actionsRef.current.addTank(...a)),
    updateTank: ((...a: Parameters<typeof updateTank>) => actionsRef.current.updateTank(...a)),
    deleteTank: ((...a: Parameters<typeof deleteTank>) => actionsRef.current.deleteTank(...a)),
    addVessel: ((...a: Parameters<typeof addVessel>) => actionsRef.current.addVessel(...a)),
    updateVessel: ((...a: Parameters<typeof updateVessel>) => actionsRef.current.updateVessel(...a)),
    deleteVessel: ((...a: Parameters<typeof deleteVessel>) => actionsRef.current.deleteVessel(...a)),
    updateShipment: ((...a: Parameters<typeof updateShipment>) => actionsRef.current.updateShipment(...a)),
    addShipment: (() => actionsRef.current.addShipment()),
    removeShipment: (() => actionsRef.current.removeShipment()),
    setServiceTankId: ((...a: Parameters<typeof setServiceTankId>) => actionsRef.current.setServiceTankId(...a)),
    importInternationalSchedules: ((...a: Parameters<typeof importInternationalSchedules>) => actionsRef.current.importInternationalSchedules(...a)),
    saveInternationalSchedule: ((...a: Parameters<typeof saveInternationalSchedule>) => actionsRef.current.saveInternationalSchedule(...a)),
    deleteInternationalSchedule: ((...a: Parameters<typeof deleteInternationalSchedule>) => actionsRef.current.deleteInternationalSchedule(...a)),
    deleteAllInternationalSchedules: (() => actionsRef.current.deleteAllInternationalSchedules()),
    toggleInternationalScheduleActive: ((...a: Parameters<typeof toggleInternationalScheduleActive>) => actionsRef.current.toggleInternationalScheduleActive(...a)),
    crossCheckDailyFlights: ((...a: Parameters<typeof crossCheckDailyFlights>) => actionsRef.current.crossCheckDailyFlights(...a)),
    getPredictiveUpliftForecast: ((...a: Parameters<typeof getPredictiveUpliftForecast>) => actionsRef.current.getPredictiveUpliftForecast(...a)),
    createDelayLog: ((...a: Parameters<typeof createDelayLog>) => actionsRef.current.createDelayLog(...a)),
    updateDelayLog: ((...a: Parameters<typeof updateDelayLog>) => actionsRef.current.updateDelayLog(...a)),
    deleteDelayLog: ((...a: Parameters<typeof deleteDelayLog>) => actionsRef.current.deleteDelayLog(...a)),
    isTicketAutoEnabled: ((...a: Parameters<typeof isTicketAutoEnabled>) => actionsRef.current.isTicketAutoEnabled(...a)),
    refreshTicketSequences: (() => actionsRef.current.refreshTicketSequences()),
    generateTicketNumber: ((...a: Parameters<typeof generateTicketNumber>) => actionsRef.current.generateTicketNumber(...a)),
    updateTicketSequence: ((...a: Parameters<typeof updateTicketSequence>) => actionsRef.current.updateTicketSequence(...a)),
    previewNextTicketNumber: ((...a: Parameters<typeof previewNextTicketNumber>) => actionsRef.current.previewNextTicketNumber(...a)),
    refreshQcData: (() => actionsRef.current.refreshQcData()),
    saveQcEquipmentCheck: ((...a: Parameters<typeof saveQcEquipmentCheck>) => actionsRef.current.saveQcEquipmentCheck(...a)),
    saveQcSamplingLog: ((...a: Parameters<typeof saveQcSamplingLog>) => actionsRef.current.saveQcSamplingLog(...a)),
    deleteQcEquipmentCheck: ((...a: Parameters<typeof deleteQcEquipmentCheck>) => actionsRef.current.deleteQcEquipmentCheck(...a)),
    deleteQcSamplingLog: ((...a: Parameters<typeof deleteQcSamplingLog>) => actionsRef.current.deleteQcSamplingLog(...a)),
    getDailyQcStatus: ((...a: Parameters<typeof getDailyQcStatus>) => actionsRef.current.getDailyQcStatus(...a))
  }), []);

  const contextValue = useMemo(() => ({
    equipment: equipment || [],
    tanks: tanks || [],
    flightJobs: mergedFlightJobs || [],
    rawFlightJobs: flightJobs || [],
    domesticFlights: mergedDomesticFlights || [],
    externalFlights: externalFlights || [],
    isExternalFlightsLoading,
    briefingInfo: briefingInfo || { info: [], dieselNeeds: [], staffAssignments: undefined },
    selectedBriefingShift,
    selectedBriefingDate,
    isLoading,
    alerts: alerts || [],
    domesticAssignments: domesticAssignments || [],
    flightLogs: flightLogs || [],
    fillingStationLogs: fillingStationLogs || [],
    bridgingLogs: bridgingLogs || [],
    lastTelemetrySyncAt,
    isAlertsLoading,
    staff: staff || [],
    vessels: vessels || [],
    shipments: shipments || [],
    serviceTankId,
    internationalSchedules: internationalSchedules || [],
    delayLogs: delayLogs || [],
    ticketSequences,
    qcEquipmentChecks: qcEquipmentChecks || [],
    qcSamplingLogs: qcSamplingLogs || [],
    ...stableActions
  }), [
    equipment,
    tanks,
    mergedFlightJobs,
    flightJobs,
    mergedDomesticFlights,
    externalFlights,
    isExternalFlightsLoading,
    briefingInfo,
    selectedBriefingShift,
    selectedBriefingDate,
    isLoading,
    alerts,
    domesticAssignments,
    flightLogs,
    fillingStationLogs,
    bridgingLogs,
    lastTelemetrySyncAt,
    isAlertsLoading,
    staff,
    vessels,
    shipments,
    serviceTankId,
    internationalSchedules,
    delayLogs,
    ticketSequences,
    qcEquipmentChecks,
    qcSamplingLogs,
    stableActions
  ]);

  return (
    <OperationalDataContext.Provider value={contextValue}>
      {children}
    </OperationalDataContext.Provider>
  );
};

export const useOperationalData = () => {
  const context = useContext(OperationalDataContext);
  if (context === undefined) {
    throw new Error('useOperationalData must be used within an OperationalDataProvider');
  }
  return context;
};
