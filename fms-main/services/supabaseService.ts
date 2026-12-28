import { supabase } from '../supabase';
import { User, Tank, FlightLog, BridgingLog, Alert, FlightJob, Equipment, StaffMember, UserRole, EquipmentStatus, Vessel, ShipmentData, AirlineMaster, FlightMaster, AircraftMaster, AirlineHierarchyNode, InternationalSchedule, DelayLog } from '../types';
import { CustomerAccount, UpcomingPayment, Invoice, Receipt, ProformaRecord, FuelRequest, MonthEndVariance, ProcurementPR, SurchargeRecord, MpdSale, CustomsShipment } from '../context/FinanceDataContext';
import { TANKS, MOCK_USERS, EQUIPMENT } from '../constants';
import { INITIAL_STAFF_LIST } from '../constants/staffList';
import { getItpDesignationByRc, resolveStaffDesignation } from '../constants/itpDesignations';
import { fmsDb } from './db';
import { syncEngine } from './syncEngine';
import { INITIAL_MOCK_SCHEDULES, scheduleImportService } from './scheduleImportService';
import { isRouteDomestic, extractIataAirlineCode, isScheduleExpired } from '../utils/airportClassification';
import { lookupHistoricalBacklogUplift } from './historicalUpliftBaselines';
import { activityLogService, LogModule, LogAction } from './activityLogService';
import { api, getStaffAuthToken, isBigQueryApiAvailable } from './apiClient';
import { serverTimeService } from './serverTimeService';
import { resolveAlertRoute } from '../utils/notificationRouting';
import { buildMasterAirlinesFromBigQueryRecords, MASTER_DB_START_DATE, MasterSeedAirline } from '../utils/masterDbNormalizer';

const localBridgingLogs: BridgingLog[] = [
  {
    id: 'mock-bl-1',
    sourceTankId: 'tk101',
    vehicleId: 'RF-02',
    volume: 15000,
    startTime: '08:30',
    endTime: '09:00',
    visualCheckPassed: true,
    cwdCheckPassed: true,
    density: 0.8005,
    temperature: 24.5,
    operatorId: 'System Admin',
    date: serverTimeService.getServerDate()
  },
  {
    id: 'mock-bl-2',
    sourceTankId: 'tk102',
    vehicleId: 'RF-04',
    volume: 18000,
    startTime: '09:45',
    endTime: '10:15',
    visualCheckPassed: true,
    cwdCheckPassed: true,
    density: 0.7998,
    temperature: 25.1,
    operatorId: 'System Admin',
    date: serverTimeService.getServerDate()
  }
];

let localStaff: StaffMember[] = [];
let localEquipment: Equipment[] = [];
let localTanks: Tank[] = [];
let localVessels: Vessel[] = [];

const staffCallbacks = new Set<(staff: StaffMember[]) => void>();
const equipmentCallbacks = new Set<(eq: Equipment[]) => void>();
const tanksCallbacks = new Set<(tanks: Tank[]) => void>();
const vesselCallbacks = new Set<(vessels: Vessel[]) => void>();

const triggerVesselCallbacks = () => {
  const list = [...localVessels];
  vesselCallbacks.forEach(cb => {
    try { cb(list); } catch (e) { console.error('Error in vessel callback:', e); }
  });
};

const triggerStaffCallbacks = () => {
  const list = [...localStaff];
  staffCallbacks.forEach(cb => {
    try { cb(list); } catch (e) { console.error('Error in staff callback:', e); }
  });
};

const triggerEquipmentCallbacks = () => {
  const list = [...localEquipment];
  equipmentCallbacks.forEach(cb => {
    try { cb(list); } catch (e) { console.error('Error in equipment callback:', e); }
  });
};

const triggerTanksCallbacks = () => {
  const list = [...localTanks];
  tanksCallbacks.forEach(cb => {
    try { cb(list); } catch (e) { console.error('Error in tank callback:', e); }
  });
};

// Persistent storage helpers for User UI Staff Edits (ensures manual UI edits are NEVER reverted)
function getUserEdits(): Record<string, Partial<StaffMember>> {
  try {
    const raw = localStorage.getItem('fms_staff_user_edits');
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    return {};
  }
}

function saveUserEdit(id: string, updates: Partial<StaffMember>) {
  try {
    const edits = getUserEdits();
    edits[id] = { ...(edits[id] || {}), ...updates };
    localStorage.setItem('fms_staff_user_edits', JSON.stringify(edits));
  } catch (e) {
    console.warn('[Supabase] Failed to save user staff edit:', e);
  }
}

function removeUserEdit(id: string) {
  try {
    const edits = getUserEdits();
    delete edits[id];
    localStorage.setItem('fms_staff_user_edits', JSON.stringify(edits));
  } catch (e) {}
}

// Flag to track whether the 'alerts' table has extended columns (alert_type, metadata, etc.)
// Default to false so it does not send failing HTTP requests with non-existent columns.
let alertsExtendedSupported: boolean = false;

// ── international_schedules row <-> model mapping (used for direct-Supabase fallback) ──
function scheduleModelToRow(sch: InternationalSchedule) {
  return {
    id: sch.id || `sch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    flight_number: sch.flightNumber,
    airline_code: sch.airlineCode || null,
    airline_name: sch.airlineName,
    origin: sch.origin,
    destination: sch.destination,
    sta: sch.sta,
    std: sch.std,
    days_of_week: sch.daysOfWeek,
    aircraft_type: sch.aircraftType,
    estimated_uplift_liters: sch.estimatedUpliftLiters,
    effective_from: sch.effectiveFrom,
    effective_to: sch.effectiveTo,
    is_active: sch.isActive ?? true,
    is_domestic: sch.isDomestic ?? false,
    season: sch.season || null,
    uploaded_at: sch.uploadedAt || new Date().toISOString(),
    uploaded_by: sch.uploadedBy || null,
    source_filename: sch.sourceFilename || null
  };
}

function scheduleRowToModel(row: any): InternationalSchedule {
  return {
    id: row.id,
    flightNumber: row.flight_number,
    airlineCode: row.airline_code || undefined,
    airlineName: row.airline_name,
    origin: row.origin || 'MLE',
    destination: row.destination || 'MLE',
    sta: row.sta || '00:00',
    std: row.std || '00:00',
    daysOfWeek: Array.isArray(row.days_of_week) ? row.days_of_week : [1, 2, 3, 4, 5, 6, 7],
    aircraftType: row.aircraft_type || 'A320',
    estimatedUpliftLiters: Number(row.estimated_uplift_liters) || 0,
    effectiveFrom: row.effective_from || '2026-03-29',
    effectiveTo: row.effective_to || '2026-10-24',
    isActive: row.is_active ?? true,
    isDomestic: !!row.is_domestic,
    season: row.season || undefined,
    uploadedAt: row.uploaded_at || row.created_at || new Date().toISOString(),
    uploadedBy: row.uploaded_by || undefined,
    sourceFilename: row.source_filename || undefined
  };
}

export const supabaseService = {
  // ── Auth & Users ────────────────────────────────────────────────────────────
  async getUsers(): Promise<User[]> {
    const { data, error } = await supabase.from('profiles').select('*');
    if (error) {
      console.warn('[Supabase] getUsers failed, falling back to mocks:', error);
      return MOCK_USERS;
    }
    if (!data || data.length === 0) return MOCK_USERS;
    return data.map(row => ({
      id: row.id,
      name: row.name,
      role: row.role as UserRole,
      avatar: row.avatar
    }));
  },

  // ── Tanks ───────────────────────────────────────────────────────────────────
  async getTanks(): Promise<Tank[]> {
    try {
      const apiTanks = await api.tanks.getAll();
      if (apiTanks && apiTanks.length > 0) {
        localTanks = apiTanks;
        await fmsDb.bulkPut('tanks', localTanks);
        return localTanks;
      }
    } catch (apiErr) {
      console.warn('[API] api.tanks.getAll failed, checking direct query/cache:', apiErr);
      try {
        const { data, error } = await supabase.from('tanks').select('*').order('name');
        if (!error && data && data.length > 0) {
          localTanks = data.map(row => ({
            id: row.id,
            name: row.name,
            type: row.type,
            capacity: Number(row.capacity),
            currentLevel: Number(row.current_level),
            safeMinLevel: Number(row.safe_min_level),
            lastUpdated: row.last_updated
          } as Tank));
          // Cache to IndexedDB
          await fmsDb.bulkPut('tanks', localTanks);
          return localTanks;
        }
      } catch (e) {
        console.warn('[Supabase] Network query failed for getTanks, checking IndexedDB cache:', e);
      }
    }

    // Fallback to IndexedDB
    const cached = await fmsDb.getAll<Tank>('tanks');
    if (cached && cached.length > 0) {
      localTanks = cached;
      return localTanks;
    }

    if (localTanks.length === 0) localTanks = TANKS;
    await fmsDb.bulkPut('tanks', localTanks);
    return localTanks;
  },

  async updateTankLevel(id: string, newLevel: number): Promise<void> {
    const index = localTanks.findIndex(t => t.id === id);
    const lastUpdated = serverTimeService.getServerIso();
    if (index !== -1) {
      localTanks[index] = { ...localTanks[index], currentLevel: newLevel, lastUpdated };
      triggerTanksCallbacks();
      await fmsDb.put('tanks', localTanks[index]);
    }

    const payload = { current_level: newLevel, last_updated: lastUpdated };

    try {
      await api.tanks.update(id, { currentLevel: newLevel });
    } catch (apiErr) {
      // Enqueue mutation to IndexedDB Outbox
      await fmsDb.enqueueOutbox({
        action: 'UPDATE',
        entityType: 'tank',
        entityId: id,
        payload,
        idempotencyKey: `tank-lvl-${id}-${serverTimeService.getServerEpochMs()}`
      });
      syncEngine.flushOutbox().catch(err => console.warn('[Outbox] Background sync queued offline:', err));
    }
  },

  subscribeToTanks(callback: (tanks: Tank[]) => void) {
    const channel = supabase
      .channel('tanks-changes-' + serverTimeService.getServerEpochMs() + '-' + Math.floor(Math.random() * 1000))
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tanks' },
        async () => {
          const tanks = await supabaseService.getTanks();
          callback(tanks);
        }
      )
      .subscribe();

    supabaseService.getTanks().then(callback);
    tanksCallbacks.add(callback);

    return () => {
      supabase.removeChannel(channel);
      tanksCallbacks.delete(callback);
    };
  },

  async addTank(tank: Omit<Tank, 'id' | 'lastUpdated'>): Promise<void> {
    const cleanId = tank.name.toUpperCase().trim();
    const newTank: Tank = {
      id: cleanId,
      ...tank,
      name: cleanId,
      lastUpdated: serverTimeService.getServerIso()
    };
    localTanks.push(newTank);
    triggerTanksCallbacks();

    try {
      await api.tanks.create(newTank);
    } catch (apiErr) {
      console.warn('[API] api.tanks.create failed, falling back to direct:', apiErr);
      const row = {
        id: cleanId,
        name: cleanId,
        type: tank.type,
        capacity: tank.capacity,
        current_level: tank.currentLevel,
        safe_min_level: tank.safeMinLevel,
      };
      const { error } = await supabase.from('tanks').insert([row]);
      if (error) {
        localTanks = localTanks.filter(t => t.id !== cleanId);
        triggerTanksCallbacks();
        console.error('[Supabase] addTank failed:', error);
        throw error;
      }
    }
  },

  async updateTank(id: string, updates: Partial<Omit<Tank, 'id'>>): Promise<void> {
    const index = localTanks.findIndex(t => t.id === id);
    let original: Tank | null = null;
    if (index !== -1) {
      original = { ...localTanks[index] };
      localTanks[index] = { ...localTanks[index], ...updates, lastUpdated: serverTimeService.getServerIso() };
      triggerTanksCallbacks();
    }

    try {
      await api.tanks.update(id, updates);
    } catch (apiErr) {
      console.warn('[API] api.tanks.update failed, falling back to direct:', apiErr);
      const row: Record<string, any> = {
        last_updated: serverTimeService.getServerIso()
      };
      if ('name' in updates) row.name = updates.name;
      if ('type' in updates) row.type = updates.type;
      if ('capacity' in updates) row.capacity = updates.capacity;
      if ('currentLevel' in updates) row.current_level = updates.currentLevel;
      if ('safeMinLevel' in updates) row.safe_min_level = updates.safeMinLevel;

      const { error } = await supabase.from('tanks').update(row).eq('id', id);
      if (error) {
        if (index !== -1 && original) {
          localTanks[index] = original;
          triggerTanksCallbacks();
        }
        console.error('[Supabase] updateTank failed:', error);
        throw error;
      }
    }
  },

  async deleteTank(id: string): Promise<void> {
    const index = localTanks.findIndex(t => t.id === id);
    let original: Tank | null = null;
    if (index !== -1) {
      original = { ...localTanks[index] };
      localTanks.splice(index, 1);
      triggerTanksCallbacks();
    }

    try {
      await api.tanks.delete(id);
    } catch (apiErr) {
      console.warn('[API] api.tanks.delete failed, falling back to direct:', apiErr);
      const { error } = await supabase.from('tanks').delete().eq('id', id);
      if (error) {
        if (index !== -1 && original) {
          localTanks.splice(index, 0, original);
          triggerTanksCallbacks();
        }
        console.error('[Supabase] deleteTank failed:', error);
        throw error;
      }
    }
  },

  // ── Flight Jobs ─────────────────────────────────────────────────────────────
  async getFlightJobs(): Promise<FlightJob[]> {
    try {
      const apiJobs = await api.flightJobs.getAll();
      if (apiJobs && apiJobs.length > 0) {
        await fmsDb.bulkPut('flight_jobs', apiJobs);
        return apiJobs;
      }
    } catch (apiErr) {
      console.warn('[API] api.flightJobs.getAll failed, checking direct query/cache:', apiErr);
      try {
        const { data, error } = await supabase.from('flight_jobs').select('*');
        if (!error && data && data.length > 0) {
          const jobs = data.map(row => {
            let dateVal: string | undefined = undefined;
            let routeVal: string | undefined = undefined;
            let isDomesticVal: boolean | undefined = undefined;
            let isAdhocVal: boolean | undefined = undefined;
            let typeVal: 'arrival' | 'departure' | undefined = undefined;
            let remarksVal = row.remarks || '';
            let metaTObt: string | undefined = undefined;
            let metaFrtAirline: string | undefined = undefined;
            let metaFrtAocc: string | undefined = undefined;
            let metaFrtFor: string | undefined = undefined;
            let metaClearance: string | undefined = undefined;

            if (row.remarks && row.remarks.startsWith('{"_fms_meta":')) {
              try {
                const meta = JSON.parse(row.remarks);
                dateVal = meta.date;
                routeVal = meta.route;
                isDomesticVal = meta.isDomestic;
                isAdhocVal = meta.isAdhoc;
                typeVal = meta.type;
                remarksVal = meta.remarks || '';
                metaTObt = meta.tobt;
                metaFrtAirline = meta.frtAirline;
                metaFrtAocc = meta.frtAocc;
                metaFrtFor = meta.frtFor;
                metaClearance = meta.timestampClearance;
              } catch (e) {}
            }

            return {
              id: row.id,
              flightNumber: row.flight_number,
              aircraftReg: row.aircraft_reg,
              aircraftType: row.aircraft_type,
              stand: row.stand,
              sta: row.sta,
              eta: row.eta,
              std: row.std,
              assignedTo: row.assigned_to,
              assignedOfficer: row.assigned_officer,
              equipmentUsage: row.equipment_usage,
              status: row.status,
              vehicleId: row.vehicle_id,
              remarks: remarksVal,
              deliveryNumber: row.delivery_number,
              pitNumber: row.pit_number,
              date: dateVal || (row.id ? row.id.match(/\d{4}-\d{2}-\d{2}/)?.[0] : undefined),
              route: routeVal,
              isDomestic: isDomesticVal,
              isAdhoc: isAdhocVal,
              type: typeVal,
              landed_alert_sent: !!row.landed_alert_sent,
              eta_alert_15_sent: !!row.eta_alert_15_sent,
              eta_alert_5_sent: !!row.eta_alert_5_sent,
              tobt: row.tobt || metaTObt,
              frtAirline: row.frt_airline || metaFrtAirline,
              frtAocc: row.frt_aocc || metaFrtAocc,
              frtFor: row.frt_for || metaFrtFor,
              timestampClearance: row.timestamp_clearance || metaClearance
            } as FlightJob;
          });

          // Cache in IndexedDB
          await fmsDb.bulkPut('flight_jobs', jobs);
          return jobs;
        }
      } catch (e) {
        console.warn('[Supabase] getFlightJobs network query failed, falling back to IndexedDB:', e);
      }
    }

    // Offline fallback from IndexedDB
    const cachedJobs = await fmsDb.getAll<FlightJob>('flight_jobs');
    return cachedJobs || [];
  },

  async addFlightJob(job: FlightJob): Promise<void> {
    if (!job.flightNumber) {
      console.warn('[Supabase] addFlightJob skipped: flightNumber is required', job);
      return;
    }

    // 1. Write to local IndexedDB immediately
    await fmsDb.put('flight_jobs', job);

    const metaString = JSON.stringify({
      _fms_meta: true,
      date: job.date,
      route: job.route,
      isDomestic: job.isDomestic,
      isAdhoc: job.isAdhoc,
      type: job.type,
      tobt: job.tobt,
      frtAirline: job.frtAirline,
      frtAocc: job.frtAocc,
      frtFor: job.frtFor,
      timestampClearance: job.timestampClearance,
      remarks: job.remarks || ''
    });

    const row = {
      id: job.id,
      flight_number: job.flightNumber,
      aircraft_reg: job.aircraftReg,
      aircraft_type: job.aircraftType,
      stand: job.stand,
      sta: job.sta || null,
      eta: job.eta || null,
      std: job.std || null,
      assigned_to: job.assignedTo || null,
      assigned_officer: job.assignedOfficer || null,
      equipment_usage: job.equipmentUsage || null,
      status: job.status,
      vehicle_id: job.vehicleId || null,
      remarks: metaString,
      delivery_number: job.deliveryNumber || null,
      pit_number: job.pitNumber || null,
      landed_alert_sent: job.landed_alert_sent || false,
      eta_alert_15_sent: job.eta_alert_15_sent || false,
      eta_alert_5_sent: job.eta_alert_5_sent || false,
      tobt: job.tobt || null,
      frt_airline: job.frtAirline || null,
      frt_aocc: job.frtAocc || null,
      frt_for: job.frtFor || null,
      timestamp_clearance: job.timestampClearance || null
    };

    // 2. Route via API with direct fallback
    try {
      await api.flightJobs.create(job);
      activityLogService.logAction(null, {
        module: LogModule.FLIGHT_JOBS,
        action: LogAction.CREATE,
        entity_type: 'flight_job',
        entity_id: job.id,
        entity_label: job.flightNumber,
        description: `Created flight turnaround job for ${job.flightNumber} (${job.aircraftReg || job.aircraftType || 'A/C'}) at Stand ${job.stand}`,
        after_state: row
      });
    } catch (apiErr) {
      console.warn('[API] api.flightJobs.create failed, falling back to direct/outbox:', apiErr);
      try {
        const { error } = await supabase.from('flight_jobs').upsert([row]);
        if (error) throw error;
      } catch (e) {
        await fmsDb.enqueueOutbox({
          action: 'INSERT',
          entityType: 'flight_job',
          entityId: job.id,
          payload: row,
          idempotencyKey: `fj-ins-${job.id}-${serverTimeService.getServerEpochMs()}`
        });
        syncEngine.flushOutbox().catch(err => console.warn('[Outbox] Background sync queued offline:', err));
      }
    }
  },

  async updateFlightJob(id: string, updates: Partial<FlightJob>): Promise<void> {
    // 1. Update local IndexedDB
    const existing = await fmsDb.get<FlightJob>('flight_jobs', id);
    if (existing) {
      await fmsDb.put('flight_jobs', { ...existing, ...updates });
    }

    const row: Record<string, any> = {};
    if ('flightNumber' in updates) row.flight_number = updates.flightNumber;
    if ('aircraftReg' in updates) row.aircraft_reg = updates.aircraftReg;
    if ('aircraftType' in updates) row.aircraft_type = updates.aircraftType;
    if ('stand' in updates) row.stand = updates.stand;
    if ('sta' in updates) row.sta = updates.sta === undefined ? null : updates.sta;
    if ('eta' in updates) row.eta = updates.eta === undefined ? null : updates.eta;
    if ('std' in updates) row.std = updates.std ? updates.std : null;
    if ('assignedTo' in updates) row.assigned_to = updates.assignedTo ? updates.assignedTo : null;
    if ('assignedOfficer' in updates) row.assigned_officer = updates.assignedOfficer ? updates.assignedOfficer : null;
    if ('equipmentUsage' in updates) row.equipment_usage = updates.equipmentUsage;
    if ('status' in updates) row.status = updates.status;
    if ('vehicleId' in updates) row.vehicle_id = !updates.vehicleId ? null : updates.vehicleId;
    if ('landed_alert_sent' in updates) row.landed_alert_sent = updates.landed_alert_sent;
    if ('eta_alert_15_sent' in updates) row.eta_alert_15_sent = updates.eta_alert_15_sent;
    if ('eta_alert_5_sent' in updates) row.eta_alert_5_sent = updates.eta_alert_5_sent;
    if ('tobt' in updates) row.tobt = updates.tobt ? updates.tobt : null;
    if ('frtAirline' in updates) row.frt_airline = updates.frtAirline ? updates.frtAirline : null;
    if ('frtAocc' in updates) row.frt_aocc = updates.frtAocc ? updates.frtAocc : null;
    if ('frtFor' in updates) row.frt_for = updates.frtFor ? updates.frtFor : null;
    if ('timestampClearance' in updates) row.timestamp_clearance = updates.timestampClearance === undefined ? null : updates.timestampClearance;

    if ('remarks' in updates || 'date' in updates || 'route' in updates || 'isDomestic' in updates || 'isAdhoc' in updates || 'type' in updates || 'tobt' in updates || 'frtAirline' in updates || 'frtAocc' in updates || 'frtFor' in updates || 'timestampClearance' in updates) {
      const merged = { ...existing, ...updates };
      const metaString = JSON.stringify({
        _fms_meta: true,
        date: merged?.date,
        route: merged?.route,
        isDomestic: merged?.isDomestic,
        isAdhoc: merged?.isAdhoc,
        type: merged?.type,
        tobt: merged?.tobt,
        frtAirline: merged?.frtAirline,
        frtAocc: merged?.frtAocc,
        frtFor: merged?.frtFor,
        timestampClearance: merged?.timestampClearance,
        remarks: merged?.remarks || ''
      });
      row.remarks = metaString;
    }
    if ('deliveryNumber' in updates) row.delivery_number = updates.deliveryNumber === undefined ? null : updates.deliveryNumber;
    if ('pitNumber' in updates) row.pit_number = updates.pitNumber === undefined ? null : updates.pitNumber;

    // 2. Route via API with direct fallback
    try {
      const apiRes = await api.flightJobs.update(id, updates);
      if (apiRes && apiRes.matched === false) {
        throw new Error(`API update matched 0 rows for flight_job ${id}`);
      }
      activityLogService.logAction(null, {
        module: LogModule.FLIGHT_JOBS,
        action: updates.assignedTo ? LogAction.ASSIGN : updates.status ? LogAction.STATUS_CHANGE : LogAction.UPDATE,
        entity_type: 'flight_job',
        entity_id: id,
        entity_label: existing?.flightNumber || id,
        description: updates.status
          ? `Flight job ${existing?.flightNumber || id} status changed to ${updates.status}`
          : updates.assignedTo
          ? `Assigned personnel ${updates.assignedTo} to flight ${existing?.flightNumber || id}`
          : `Updated flight turnaround job ${existing?.flightNumber || id}`,
        before_state: existing ? { status: existing.status, assignedTo: existing.assignedTo, vehicleId: existing.vehicleId } : null,
        after_state: updates
      });
    } catch (apiErr) {
      console.warn('[API] api.flightJobs.update failed, falling back to direct/outbox:', apiErr);
      try {
        const { data } = await supabase.from('flight_jobs').update(row).eq('id', id).select('id');
        if (!data || data.length === 0) {
          const flightNum = row.flight_number || existing?.flightNumber;
          if (flightNum) {
            let { data: byFlight } = await supabase.from('flight_jobs').update(row).ilike('flight_number', flightNum).select('id');
            if (!byFlight || byFlight.length === 0) {
              const cleanFn = String(flightNum).replace(/[^A-Z0-9]/gi, '').toUpperCase();
              const spacedWildcard = cleanFn.replace(/^([A-Z]+)(\d+)$/, '$1%$2');
              if (spacedWildcard) {
                const resWild = await supabase.from('flight_jobs').update(row).ilike('flight_number', `%${spacedWildcard}%`).select('id');
                byFlight = resWild.data;
              }
            }
            if (!byFlight || byFlight.length === 0) {
              const fullPayload = { id, flight_number: flightNum, ...row };
              await supabase.from('flight_jobs').upsert([fullPayload]);
            }
          }
        }
      } catch (e) {
        await fmsDb.enqueueOutbox({
          action: 'UPDATE',
          entityType: 'flight_job',
          entityId: id,
          payload: row,
          idempotencyKey: `fj-upd-${id}-${serverTimeService.getServerEpochMs()}`
        });
        syncEngine.flushOutbox().catch(err => console.warn('[Outbox] Background sync queued offline:', err));
      }
    }
  },

  async deleteFlightJob(id: string): Promise<void> {
    await fmsDb.delete('flight_jobs', id);
    activityLogService.logAction(null, {
      module: LogModule.FLIGHT_JOBS,
      action: LogAction.DELETE,
      entity_type: 'flight_job',
      entity_id: id,
      entity_label: id,
      description: `Deleted flight job record ${id}`
    });

    try {
      await api.flightJobs.delete(id);
    } catch (apiErr) {
      console.warn('[API] api.flightJobs.delete failed, falling back to outbox:', apiErr);
      await fmsDb.enqueueOutbox({
        action: 'DELETE',
        entityType: 'flight_job',
        entityId: id,
        payload: null,
        idempotencyKey: `fj-del-${id}-${serverTimeService.getServerEpochMs()}`
      });
      syncEngine.flushOutbox().catch(e => console.warn('[Outbox] Background sync queued offline:', e));
    }
  },

  async clearAllFlightJobs(): Promise<void> {
    try {
      await api.flightJobs.clearAll();
    } catch (apiErr) {
      console.warn('[API] api.flightJobs.clearAll failed, falling back to direct:', apiErr);
      const { error } = await supabase.from('flight_jobs').delete().neq('id', '');
      if (error) {
        console.error('[Supabase] clearAllFlightJobs failed:', error);
        throw error;
      }
    }
    activityLogService.logAction(null, {
      module: LogModule.FLIGHT_JOBS,
      action: LogAction.DELETE,
      entity_type: 'flight_job',
      description: 'Cleared all active flight jobs from system'
    });
  },

  async clearAllBriefingInfo(): Promise<void> {
    const { error } = await supabase.from('shift_briefing_info').delete().neq('id', '');
    if (error) {
      console.error('[Supabase] clearAllBriefingInfo failed:', error);
      throw error;
    }
  },

  subscribeToFlightJobs(callback: (jobs: FlightJob[]) => void) {
    const channel = supabase
      .channel('flight_jobs-changes-' + serverTimeService.getServerEpochMs() + '-' + Math.floor(Math.random() * 1000))
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'flight_jobs' },
        async () => {
          const jobs = await supabaseService.getFlightJobs();
          callback(jobs);
        }
      )
      .subscribe();

    supabaseService.getFlightJobs().then(callback);

    return () => {
      supabase.removeChannel(channel);
    };
  },


  // ── BigQuery Cloud Run API Helper & Operations Logs ────────────────────────
  _bqBase(): string {
    const envUrl = import.meta.env.VITE_BIGQUERY_API_URL;
    const isLocalhost = typeof window !== 'undefined' && 
      (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

    if (isLocalhost && envUrl && envUrl.includes('localhost')) {
      return envUrl;
    }
    return (envUrl && !envUrl.includes('localhost')) 
      ? envUrl 
      : 'https://fms-bigquery-api-808402455416.us-central1.run.app';
  },

  async _bqAuthHeaders(): Promise<Record<string, string>> {
    const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB6eXJzdGVob2VzbWh3a2h0b3hkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzkzMzc3NzUsImV4cCI6MjA5NDkxMzc3NX0.itHESCbXktM7ZVUuB4BhI_UB7qH8IGVM1ZYnml8pxBk';
    const headers: Record<string, string> = { 
      'Content-Type': 'application/json'
    };

    // 1. Prefer signed MACL FMS Staff JWT or active Staff Session Token (sb.…)
    const staffToken = getStaffAuthToken() || (typeof window !== 'undefined' ? localStorage.getItem('fms_session_token') : null);
    if (staffToken) {
      headers['Authorization'] = `Bearer ${staffToken}`;
      return headers;
    }

    // 2. Fallback to verified Supabase Auth session
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const isAnonSession = Boolean((session?.user as any)?.is_anonymous);
      if (session?.access_token && !isAnonSession) {
        headers['Authorization'] = `Bearer ${session.access_token}`;
        return headers;
      }
      if (session?.access_token) {
        headers['Authorization'] = `Bearer ${session.access_token}`;
      } else {
        headers['Authorization'] = `Bearer ${anonKey}`;
      }
    } catch (e) {
      headers['Authorization'] = `Bearer ${anonKey}`;
    }
    return headers;
  },

  async getFlightLogs(filters?: { 
    startDate?: string; 
    endDate?: string; 
    searchTerm?: string;
    logType?: string;
    flightCategory?: string;
    equipmentId?: string;
    page?: number;
    limit?: number;
    sortField?: string;
    sortOrder?: string;
  }): Promise<{ logs: FlightLog[]; totalCount: number; totalVolume: number; searchEngineVersion?: string }> {
    console.log('[BigQuery API] GET /operations-log');
    try {
      const headers = await this._bqAuthHeaders();
      const queryParams = new URLSearchParams();
      if (filters) {
        Object.entries(filters).forEach(([key, val]) => {
          if (val !== undefined && val !== null) {
            queryParams.append(key, String(val));
          }
        });
      }
      
      const queryString = queryParams.toString();
      const url = `${this._bqBase()}/operations-log${queryString ? `?${queryString}` : ''}`;

      const res = await fetch(url, { headers, cache: 'no-store' });
      if (!res.ok) throw new Error(`BigQuery GET failed: ${res.status}`);
      const searchEngineVersion = res.headers.get('X-Search-Engine') || undefined;
      const data = await res.json();
      let logs = (data.logs || []) as FlightLog[];

      // Filter out any locally blacklisted deleted log IDs
      try {
        const rawDel = typeof window !== 'undefined' ? localStorage.getItem('fms_deleted_log_ids') : null;
        if (rawDel) {
          const delIds: string[] = JSON.parse(rawDel);
          if (Array.isArray(delIds) && delIds.length > 0) {
            const delSet = new Set(delIds);
            logs = logs.filter(l => !delSet.has(l.id) && (!l.deliveryNumber || !delSet.has(l.deliveryNumber)));
          }
        }
      } catch {}

      return {
        logs,
        totalCount: data.totalCount || 0,
        totalVolume: data.totalVolume || 0,
        searchEngineVersion,
      };
    } catch (error) {
      console.warn('[BigQuery] getFlightLogs unavailable – returning cached/empty data.', (error as Error)?.message || '');
      return { logs: [], totalCount: 0, totalVolume: 0 };
    }
  },

  _aiAggUnavailableUntil: 0,
  _aiAskUnavailableUntil: 0,

  async aiAggregate<T = any>(payload: Record<string, any>): Promise<T | null> {
    if (Date.now() < this._aiAggUnavailableUntil) return null;
    try {
      const headers = await this._bqAuthHeaders();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 16000);
      const res = await fetch(`${this._bqBase()}/ai/aggregate`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.status === 404 || res.status === 501) {
        this._aiAggUnavailableUntil = Date.now() + 15 * 60 * 1000;
        return null;
      }
      if (!res.ok) return null;
      return (await res.json()) as T;
    } catch {
      return null;
    }
  },

  async aiSynthesize(payload: { question: string; structuredFacts: Record<string, any> }): Promise<{ llmAvailable: boolean; answer?: string; provider?: string }> {
    if (Date.now() < this._aiAskUnavailableUntil) return { llmAvailable: false };
    try {
      const headers = await this._bqAuthHeaders();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 13000);
      const res = await fetch(`${this._bqBase()}/ai/ask`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.status === 404 || res.status === 501) {
        this._aiAskUnavailableUntil = Date.now() + 15 * 60 * 1000;
        return { llmAvailable: false };
      }
      if (!res.ok) return { llmAvailable: false };
      return await res.json();
    } catch {
      return { llmAvailable: false };
    }
  },

  _dailyJetSalesCache: new Map<string, { volume: number; count: number; fetchedAt: number }>(),

  async getDailyJetSalesForDates(dates: string[]): Promise<{
    dailyTotals: Record<string, number>;
    dailyCounts: Record<string, number>;
  }> {
    const todayMvt = serverTimeService.getServerDate();
    const validDates = Array.from(
      new Set(dates.filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= todayMvt))
    ).sort();

    const dailyTotals: Record<string, number> = {};
    const dailyCounts: Record<string, number> = {};
    if (validDates.length === 0) return { dailyTotals, dailyCounts };

    const now = Date.now();
    const uncached: string[] = [];
    for (const d of validDates) {
      const hit = this._dailyJetSalesCache.get(d);
      // Cache closed past days for 30 min; refresh today every 60s
      const ttl = d === todayMvt ? 60_000 : 30 * 60_000;
      if (hit && now - hit.fetchedAt < ttl) {
        if (hit.volume > 0) dailyTotals[d] = hit.volume;
        if (hit.count > 0) dailyCounts[d] = hit.count;
      } else {
        uncached.push(d);
      }
    }

    if (uncached.length === 0) return { dailyTotals, dailyCounts };

    try {
      const headers = await this._bqAuthHeaders();

      // 1. Try fast batch endpoint GET /analytics/daily-jet-sales (1 single BigQuery query)
      const batchUrl = `${this._bqBase()}/analytics/daily-jet-sales?dates=${encodeURIComponent(uncached.join(','))}`;
      const batchRes = await fetch(batchUrl, { headers, cache: 'no-store' });
      if (batchRes.ok) {
        const data = await batchRes.json();
        const totals = (data?.dailyTotals || {}) as Record<string, number>;
        const counts = (data?.dailyCounts || {}) as Record<string, number>;
        if (Object.keys(totals).length > 0) {
          for (const d of uncached) {
            const vol = Math.round(Number(totals[d] || 0));
            const cnt = Math.round(Number(counts[d] || 0));
            this._dailyJetSalesCache.set(d, { volume: vol, count: cnt, fetchedAt: now });
            if (vol > 0) dailyTotals[d] = vol;
            if (cnt > 0) dailyCounts[d] = cnt;
          }
          return { dailyTotals, dailyCounts };
        }
        // If deployed Cloud Run returns empty {}, fall through without caching zeros
      }

      // 2. Fallback for deployed Cloud Run server without working /analytics/daily-jet-sales:
      //    Pull recent days via /analytics/forecast-baseline?days=365 (note: backend returns last 30 days in byDay)
      const remaining = new Set<string>(uncached);
      try {
        const fbRes = await fetch(`${this._bqBase()}/analytics/forecast-baseline?days=365`, {
          headers,
          cache: 'no-store',
        });
        if (fbRes.ok) {
          const fbData = await fbRes.json();
          const byDay: Array<{ date: string; liters: number }> = fbData?.jetA1?.byDay || [];
          const fbMap = new Map<string, number>();
          for (const row of byDay) {
            if (row?.date) fbMap.set(row.date, Math.round(Number(row.liters || 0)));
          }
          // Only satisfy dates actually returned with > 0 liters; leave all others for Step 3
          for (const d of Array.from(remaining)) {
            if (fbMap.has(d)) {
              const vol = fbMap.get(d) || 0;
              if (vol > 0) {
                this._dailyJetSalesCache.set(d, { volume: vol, count: 0, fetchedAt: now });
                dailyTotals[d] = vol;
                remaining.delete(d);
              }
            }
          }
        }
      } catch {
        // continue to per-date fallback
      }

      // 3. For older historical dates (>365d), fetch exact server-side SUM(volume) per date in parallel chunks
      const olderList = Array.from(remaining);
      const CHUNK_SIZE = 10;
      for (let i = 0; i < olderList.length; i += CHUNK_SIZE) {
        const chunk = olderList.slice(i, i + CHUNK_SIZE);
        await Promise.all(
          chunk.map(async (d) => {
            try {
              const url = `${this._bqBase()}/operations-log?startDate=${d}&endDate=${d}&limit=1`;
              const r = await fetch(url, { headers, cache: 'no-store' });
              if (r.ok) {
                const json = await r.json();
                const vol = Math.round(Number(json?.totalVolume || 0));
                const cnt = Math.round(Number(json?.totalCount || 0));
                this._dailyJetSalesCache.set(d, { volume: vol, count: cnt, fetchedAt: now });
                if (vol > 0) dailyTotals[d] = vol;
                if (cnt > 0) dailyCounts[d] = cnt;
              }
            } catch {
              // ignore transient date failure
            }
          })
        );
      }
    } catch (err) {
      console.warn('[BigQuery] getDailyJetSalesForDates failed:', (err as Error)?.message || '');
    }

    return { dailyTotals, dailyCounts };
  },

  async _compactSignatureIfNeeded(dataUrl?: string): Promise<string | undefined> {
    if (!dataUrl || dataUrl.length <= 35000 || typeof document === 'undefined') {
      return dataUrl;
    }
    return new Promise((resolve) => {
      try {
        const img = new Image();
        img.onload = () => {
          try {
            const canvas = document.createElement('canvas');
            const targetWidth = 420;
            const targetHeight = Math.round((img.height / (img.width || 420)) * targetWidth) || 105;
            canvas.width = targetWidth;
            canvas.height = targetHeight;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
              resolve(canvas.toDataURL('image/png'));
              return;
            }
          } catch {}
          resolve(dataUrl);
        };
        img.onerror = () => resolve(dataUrl);
        img.src = dataUrl;
      } catch {
        resolve(dataUrl);
      }
    });
  },

  async createFlightLog(log: Omit<FlightLog, 'id'> & { id?: string }): Promise<FlightLog> {
    console.log('[BigQuery API] POST /operations-log');
    const generatedId = log.id || `op-${serverTimeService.getServerEpochMs()}-${Math.random().toString(36).slice(2, 7)}`;
    const compactedSig = await this._compactSignatureIfNeeded(log.signatureDataUrl);
    const fullLog: FlightLog = { ...log, id: generatedId, signatureDataUrl: compactedSig };

    // Strip invoiceHtml from network/storage payload (it embeds ~80KB base64 logos & is generated on-demand)
    const networkPayload: Record<string, any> = { ...fullLog };
    delete networkPayload.invoiceHtml;

    try {
      const headers = await this._bqAuthHeaders();
      let res = await fetch(`${this._bqBase()}/operations-log`, {
        method: 'POST',
        headers,
        body: JSON.stringify(networkPayload),
      });

      if (!res.ok) {
        const errText = await res.text();
        if (res.status === 413) {
          console.warn('[BigQuery] Payload hit 413 limit, retrying without inline signatureDataUrl (cached locally)...');
          const slimPayload = { ...networkPayload };
          delete slimPayload.signatureDataUrl;
          res = await fetch(`${this._bqBase()}/operations-log`, {
            method: 'POST',
            headers,
            body: JSON.stringify(slimPayload),
          });
        } else if (errText.includes('is not present in table') || errText.includes('Column std')) {
          console.warn('[BigQuery] Server missing optional columns, retrying without optional timing fields...');
          const stripped = { ...networkPayload };
          delete stripped.std;
          delete stripped.tobt;
          delete stripped.frtAirline;
          delete stripped.frtAocc;
          delete stripped.frtFor;
          res = await fetch(`${this._bqBase()}/operations-log`, {
            method: 'POST',
            headers,
            body: JSON.stringify(stripped),
          });
        }
        if (!res.ok) {
          throw new Error(`BigQuery POST failed: ${res.status} ${await res.text().catch(() => errText)}`);
        }
      }

      const data = await res.json().catch(() => ({}));
      if (data && data.id && data.id !== fullLog.id) {
        fullLog.id = data.id;
      }

      // Cache in localStorage (with _cachedAt timestamp so stale entries never resurrect deleted logs) & broadcast ONLY after save succeeds
      try {
        const storageEntry: any = { ...fullLog, _cachedAt: Date.now() };
        delete storageEntry.invoiceHtml;
        const raw = localStorage.getItem('fms_recent_flight_logs');
        const recent: FlightLog[] = raw ? JSON.parse(raw) : [];
        const deduped = recent.filter(l => l.id !== storageEntry.id && (!storageEntry.deliveryNumber || l.deliveryNumber !== storageEntry.deliveryNumber));
        deduped.unshift(storageEntry);
        localStorage.setItem('fms_recent_flight_logs', JSON.stringify(deduped.slice(0, 100)));
        if (typeof window !== 'undefined') {
          setTimeout(() => {
            window.dispatchEvent(new CustomEvent('fms:flight-log-created', { detail: fullLog }));
          }, 0);
        }
      } catch (storageErr) {
        console.warn('[Storage] Failed to cache recent flight log:', storageErr);
      }

      const auditState: Record<string, any> = { ...networkPayload };
      delete auditState.signatureDataUrl;
      activityLogService.logAction(null, {
        module: LogModule.FLIGHT_LOG,
        action: LogAction.CREATE,
        entity_type: 'operations_log',
        entity_id: fullLog.id,
        entity_label: `${fullLog.flightNumber || 'FLIGHT'} (TKT: ${fullLog.deliveryNumber || 'N/A'})`,
        description: `Logged refueling operation: flight ${fullLog.flightNumber}, volume ${fullLog.volume}L by ${fullLog.operatorName || 'Operator'}`,
        after_state: auditState
      });
      return fullLog;
    } catch (error) {
      console.error('[BigQuery] createFlightLog error:', error);
      // Clean up any stale optimistic cache entry if present
      try {
        const raw = localStorage.getItem('fms_recent_flight_logs');
        if (raw) {
          const recent: FlightLog[] = JSON.parse(raw);
          const cleaned = recent.filter(l => l.id !== fullLog.id && (!fullLog.deliveryNumber || l.deliveryNumber !== fullLog.deliveryNumber));
          localStorage.setItem('fms_recent_flight_logs', JSON.stringify(cleaned));
        }
      } catch {}
      throw error;
    }
  },

  async updateFlightLog(id: string, updates: Partial<FlightLog>, existingDeliveryNumber?: string): Promise<void> {
    console.log(`[BigQuery API] PATCH /operations-log/${id}`);

    const cleanUpdates: Partial<FlightLog> = { ...updates };
    delete (cleanUpdates as any).invoiceHtml;
    if (cleanUpdates.signatureDataUrl) {
      cleanUpdates.signatureDataUrl = await this._compactSignatureIfNeeded(cleanUpdates.signatureDataUrl);
    }

    // Instantly update localStorage cache so changes persist and don't get reverted on refresh
    try {
      const raw = localStorage.getItem('fms_recent_flight_logs');
      if (raw) {
        const recent: FlightLog[] = JSON.parse(raw);
        const idx = recent.findIndex(l => l.id === id);
        if (idx > -1) {
          recent[idx] = { ...recent[idx], ...cleanUpdates };
          localStorage.setItem('fms_recent_flight_logs', JSON.stringify(recent));
        }
      }
      if (typeof window !== 'undefined') {
        setTimeout(() => {
          window.dispatchEvent(new CustomEvent('fms:flight-log-updated', { detail: { id, updates: cleanUpdates } }));
        }, 0);
      }
    } catch (e) {}

    try {
      const headers = await this._bqAuthHeaders();
      // Include _existingDeliveryNumber so the API can skip the duplicate-check
      // SELECT query when the ticket number hasn't changed (prevents BQ DML rate limits).
      const body: Record<string, any> = { ...cleanUpdates };
      if (existingDeliveryNumber !== undefined) {
        body._existingDeliveryNumber = existingDeliveryNumber;
      }
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);
      try {
        const res = await fetch(`${this._bqBase()}/operations-log/${id}`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify(body),
          signal: controller.signal
        });
        clearTimeout(timeoutId);
        if (!res.ok) {
          const errText = await res.text();
          let errMsg = errText;
          try {
            const parsed = JSON.parse(errText);
            if (parsed.error) errMsg = parsed.error;
          } catch {}
          throw new Error(errMsg);
        }
      } catch (fetchErr: any) {
        clearTimeout(timeoutId);
        if (fetchErr.name === 'AbortError') {
          console.warn('[BigQuery] updateFlightLog network call timed out after 8s; changes are already saved locally.');
        } else {
          throw fetchErr;
        }
      }
      const auditUpdates: Record<string, any> = { ...cleanUpdates };
      delete auditUpdates.signatureDataUrl;
      activityLogService.logAction(null, {
        module: LogModule.FLIGHT_LOG,
        action: LogAction.UPDATE,
        entity_type: 'operations_log',
        entity_id: id,
        entity_label: cleanUpdates.flightNumber || id,
        description: `Updated refueling log record ${id} (volume: ${cleanUpdates.volume !== undefined ? cleanUpdates.volume + 'L' : 'unchanged'})`,
        after_state: auditUpdates
      });
    } catch (error) {
      console.error('[BigQuery] updateFlightLog error:', error);
      throw error;
    }
  },

  async deleteFlightLog(id: string, fallbackFlightNumber?: string, fallbackDeliveryNumber?: string): Promise<void> {
    console.log(`[BigQuery API] DELETE /operations-log/${id}`);
    
    // Check if it's a local/mock bridging log first
    const localIdx = localBridgingLogs.findIndex(log => log.id === id);
    if (localIdx > -1) {
      localBridgingLogs.splice(localIdx, 1);
      console.log(`[Local] Deleted local bridging log: ${id}`);
      return;
    }

    // Immediately remove from localStorage cache so it doesn't resurrect on refresh
    try {
      // 1. Blacklist in fms_deleted_log_ids
      const rawDel = localStorage.getItem('fms_deleted_log_ids');
      const delIds: string[] = rawDel ? JSON.parse(rawDel) : [];
      if (id && !delIds.includes(id)) delIds.push(id);
      if (fallbackDeliveryNumber && !delIds.includes(fallbackDeliveryNumber)) delIds.push(fallbackDeliveryNumber);
      localStorage.setItem('fms_deleted_log_ids', JSON.stringify(delIds.slice(-500)));

      // 2. Remove from recent cache
      const raw = localStorage.getItem('fms_recent_flight_logs');
      if (raw) {
        const recent: FlightLog[] = JSON.parse(raw);
        const cleanFn = fallbackFlightNumber ? fallbackFlightNumber.replace(/[^A-Z0-9]/gi, '').toUpperCase() : '';
        const filtered = recent.filter(l => {
          if (l.id === id) return false;
          if (fallbackDeliveryNumber && l.deliveryNumber && l.deliveryNumber === fallbackDeliveryNumber) return false;
          if (cleanFn) {
            const lNo = (l.flightNumber || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
            if (lNo === cleanFn || lNo.replace(/([A-Z]+)0+([0-9]+)/, '$1$2') === cleanFn.replace(/([A-Z]+)0+([0-9]+)/, '$1$2')) {
              return false;
            }
          }
          return true;
        });
        localStorage.setItem('fms_recent_flight_logs', JSON.stringify(filtered));
      }
      if (typeof window !== 'undefined') {
        setTimeout(() => {
          window.dispatchEvent(new CustomEvent('fms:flight-log-deleted', { 
            detail: { id, flightNumber: fallbackFlightNumber, deliveryNumber: fallbackDeliveryNumber } 
          }));
        }, 0);
      }
    } catch (e) {
      console.warn('[Storage] Failed to remove deleted flight log from cache:', e);
    }

    try {
      const headers = await this._bqAuthHeaders();
      const res = await fetch(`${this._bqBase()}/operations-log/${id}`, {
        method: 'DELETE',
        headers,
      });
      if (!res.ok) throw new Error(`BigQuery DELETE failed: ${res.status} ${await res.text()}`);
      activityLogService.logAction(null, {
        module: LogModule.FLIGHT_LOG,
        action: LogAction.DELETE,
        entity_type: 'operations_log',
        entity_id: id,
        entity_label: fallbackFlightNumber || id,
        description: `Deleted fueling operations record ${id}${fallbackDeliveryNumber ? ` (Ticket: ${fallbackDeliveryNumber})` : ''}`
      });
    } catch (error) {
      console.error('[BigQuery] deleteFlightLog error:', error);
      throw error;
    }
  },

  async getBridgingLogs(filters?: { 
    startDate?: string; 
    endDate?: string; 
    searchTerm?: string;
    page?: number;
    limit?: number;
  }): Promise<{ logs: BridgingLog[]; totalCount: number; totalVolume: number; searchEngineVersion?: string }> {
    console.log('[BigQuery API] GET /refueler-loading-log');
    try {
      const headers = await this._bqAuthHeaders();
      const queryParams = new URLSearchParams();
      if (filters) {
        Object.entries(filters).forEach(([key, val]) => {
          if (val !== undefined && val !== null) {
            queryParams.append(key, String(val));
          }
        });
      }

      const queryString = queryParams.toString();
      const url = `${this._bqBase()}/refueler-loading-log${queryString ? `?${queryString}` : ''}`;

      const res = await fetch(url, { headers, cache: 'no-store' });
      if (!res.ok) throw new Error(`BigQuery GET refueler-loading-log failed: ${res.status}`);
      const searchEngineVersion = res.headers.get('X-Search-Engine') || undefined;
      const data = await res.json();
      const logs = (data.logs || []).map((row: any) => {
        const clean = (val: any) => (val && typeof val === 'object' && 'value' in val) ? val.value : val;
        return {
          id: row.id,
          sourceTankId: row.source_tank_id,
          vehicleId: row.vehicle_id,
          volume: Number(row.volume),
          startTime: clean(row.start_time) || '',
          endTime: clean(row.end_time) || '',
          date: clean(row.date),
          visualCheckPassed: !!row.visual_check_passed,
          cwdCheckPassed: !!row.cwd_check_passed,
          density: row.density ? Number(row.density) : undefined,
          temperature: row.temperature ? Number(row.temperature) : undefined,
          operatorId: row.operator_name || '',
          supervisorId: row.supervisor_name || '',
          remarks: row.remarks || '',
          isDeleted: !!row.is_deleted,
          co: row.co || ''
        };
      });
      const localBridgingVolume = localBridgingLogs.reduce((sum, l) => sum + (l.volume || 0), 0);
      return { 
        logs: [...logs, ...localBridgingLogs], 
        totalCount: (data.totalCount || 0) + localBridgingLogs.length,
        totalVolume: (data.totalVolume || 0) + localBridgingVolume,
        searchEngineVersion,
      };
    } catch (error) {
      console.warn('[BigQuery] getBridgingLogs failed, falling back to localBridgingLogs:', error);
      const localBridgingVolume = localBridgingLogs.reduce((sum, l) => sum + (l.volume || 0), 0);
      return { logs: localBridgingLogs, totalCount: localBridgingLogs.length, totalVolume: localBridgingVolume };
    }
  },

  async createBridgingLog(log: Omit<BridgingLog, 'id'>): Promise<void> {
    try {
      const headers = await this._bqAuthHeaders();
      const res = await fetch(`${this._bqBase()}/refueler-loading-log`, {
        method: 'POST',
        headers,
        body: JSON.stringify(log),
      });
      if (!res.ok) throw new Error(`BigQuery POST failed: ${res.status} ${await res.text()}`);
      console.log('[BigQuery] createBridgingLog saved successfully.');
    } catch (error) {
      console.error('[BigQuery] createBridgingLog failed:', error);
      throw error;
    }
  },

  async updateBridgingLog(id: string, updates: Partial<BridgingLog>): Promise<void> {
    try {
      const headers = await this._bqAuthHeaders();
      const res = await fetch(`${this._bqBase()}/refueler-loading-log/${id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify(updates),
      });
      if (!res.ok) throw new Error(`BigQuery PATCH failed: ${res.status} ${await res.text()}`);
      console.log('[BigQuery] updateBridgingLog saved successfully.');
    } catch (error) {
      console.error('[BigQuery] updateBridgingLog failed:', error);
      throw error;
    }
  },

  async deleteBridgingLog(id: string): Promise<void> {
    try {
      const headers = await this._bqAuthHeaders();
      const res = await fetch(`${this._bqBase()}/refueler-loading-log/${id}`, {
        method: 'DELETE',
        headers,
      });
      if (!res.ok) throw new Error(`BigQuery DELETE failed: ${res.status} ${await res.text()}`);
      console.log('[BigQuery] deleteBridgingLog completed.');
    } catch (error) {
      console.error('[BigQuery] deleteBridgingLog failed:', error);
      throw error;
    }
  },

  // ── Filling Station Logs ───────────────────────────────────────────────────
  async getFillingStationLogs(filters?: { 
    startDate?: string; 
    endDate?: string; 
    searchTerm?: string;
    page?: number;
    limit?: number;
  }): Promise<{ logs: FlightLog[]; totalCount: number; totalVolume: number; searchEngineVersion?: string }> {
    console.log('[BigQuery API] GET /filling-station-log');
    try {
      const headers = await this._bqAuthHeaders();
      const queryParams = new URLSearchParams();
      if (filters) {
        Object.entries(filters).forEach(([key, val]) => {
          if (val !== undefined && val !== null) {
            queryParams.append(key, String(val));
          }
        });
      }

      const queryString = queryParams.toString();
      const url = `${this._bqBase()}/filling-station-log${queryString ? `?${queryString}` : ''}`;

      const res = await fetch(url, { headers, cache: 'no-store' });
      if (!res.ok) throw new Error(`BigQuery GET filling-station-log failed: ${res.status}`);
      const searchEngineVersion = res.headers.get('X-Search-Engine') || undefined;
      const data = await res.json();
      const logs = (data.logs || []).map((row: any) => {
        const clean = (val: any) => (val && typeof val === 'object' && 'value' in val) ? val.value : val;
        const rowDate = clean(row.date);
        const rawRemarks = String(row.remarks || '');
        const stationCode = String(row.station || 'LFS').toUpperCase();
        const isInternal = rawRemarks.includes('[INTERNAL_SALE:') || String(row.driver_name || '').trim().toUpperCase() === 'MACL';
        const standLabel = stationCode === 'LFS' ? 'LANDSIDE STATION' : stationCode === 'AFS' ? 'AIRSIDE STATION' : 'DEPOT / FUEL FARM';
        const rawInvoice = String(row.invoice_number || '').trim();
        const deliveryNumber = rawInvoice
          ? (/^(?:LMPD|MPD|MLE)-/i.test(rawInvoice) ? rawInvoice.toUpperCase() : `MLE-${rawInvoice}`)
          : undefined;
        const eqOpMatch = rawRemarks.match(/EQ Operator:\s*([^|\n]+)/i);
        const parsedEqOp = eqOpMatch ? eqOpMatch[1].trim() : undefined;

        if (isInternal) {
          return {
            id: row.id,
            flightNumber: `GROUND-${stationCode}-${String(row.fuel_type || 'DIESEL').toUpperCase()}`,
            aircraftReg: String(row.vehicle_reg || '-').toUpperCase(),
            aircraftType: String(row.equipment_name || '-').toUpperCase(),
            stand: standLabel,
            operatorId: row.operator_id || 'System Admin',
            vehicleId: String(row.vehicle_reg || '-').toUpperCase(),
            status: 'COMPLETED',
            logType: 'FILLING_STATION' as any,
            operationalDate: rowDate,
            deliveryNumber,
            airline: 'MACL',
            co: 'MACL',
            operatorName: row.received_by || '',
            tacticalOperator: parsedEqOp || '-',
            officer: row.operator_id || '',
            paymentType: String(row.payment_mode || 'CREDIT').toUpperCase(),
            intDom: 'INTERNAL',
            isDomestic: true,
            timestampStart: `${rowDate}T08:00:00.000Z`,
            timestampFinalEnd: `${rowDate}T16:00:00.000Z`,
            timestampClearance: clean(row.created_at) || serverTimeService.getServerIso(),
            meterOpen: 0,
            meterClose: Number(row.volume),
            volume: Number(row.volume),
            panelCheck: true,
            walkAroundCheck: true,
            appearanceCheck: true,
            waterCheck: true,
            remarks: rawRemarks,
            product: String(row.fuel_type || 'DIESEL').toUpperCase(),
          };
        }

        return {
          id: row.id,
          flightNumber: `GROUND-${stationCode}-${String(row.fuel_type || 'DIESEL').toUpperCase()}`,
          aircraftReg: String(row.vehicle_reg || '-').toUpperCase(),
          aircraftType: 'GROUND VEHICLE',
          stand: standLabel,
          operatorId: row.operator_id || 'System Admin',
          vehicleId: String(row.vehicle_reg || '-').toUpperCase(),
          status: 'COMPLETED',
          logType: 'FILLING_STATION' as any,
          operationalDate: rowDate,
          deliveryNumber,
          timestampStart: `${rowDate}T08:00:00.000Z`,
          timestampFinalEnd: `${rowDate}T16:00:00.000Z`,
          timestampClearance: clean(row.created_at) || serverTimeService.getServerIso(),
          meterOpen: 0,
          meterClose: Number(row.volume),
          volume: Number(row.volume),
          panelCheck: true,
          walkAroundCheck: true,
          appearanceCheck: true,
          waterCheck: true,
          remarks: `Ground support refuel: ${row.vehicle_reg} loaded with ${row.volume}L ${row.fuel_type} (On account of: ${row.driver_name || 'N/A'}, Payment: ${row.payment_mode || 'Credit'}, Received by: ${row.received_by || 'N/A'}, Equipment: ${row.equipment_name || 'N/A'})`
        };
      });
      return { logs, totalCount: data.totalCount || 0, totalVolume: data.totalVolume || 0, searchEngineVersion };
    } catch (error) {
      console.warn('[BigQuery] getFillingStationLogs failed:', error);
      return { logs: [], totalCount: 0, totalVolume: 0 };
    }
  },

  async createFillingStationLog(log: any): Promise<{ id?: string }> {
    try {
      const headers = await this._bqAuthHeaders();
      const res = await fetch(`${this._bqBase()}/filling-station-log`, {
        method: 'POST',
        headers,
        body: JSON.stringify(log),
      });
      if (!res.ok) throw new Error(`BigQuery POST failed: ${res.status} ${await res.text()}`);
      const data = await res.json().catch(() => ({}));
      console.log('[BigQuery] createFillingStationLog saved successfully.');
      return data || {};
    } catch (error) {
      console.error('[BigQuery] createFillingStationLog failed:', error);
      throw error;
    }
  },

  async updateFillingStationLog(id: string, updates: any): Promise<void> {
    try {
      const headers = await this._bqAuthHeaders();
      const res = await fetch(`${this._bqBase()}/filling-station-log/${id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify(updates),
      });
      if (!res.ok) throw new Error(`BigQuery PATCH failed: ${res.status} ${await res.text()}`);
      console.log('[BigQuery] updateFillingStationLog saved successfully.');
    } catch (error) {
      console.error('[BigQuery] updateFillingStationLog failed:', error);
      throw error;
    }
  },

  async deleteFillingStationLog(id: string): Promise<void> {
    try {
      const headers = await this._bqAuthHeaders();
      const res = await fetch(`${this._bqBase()}/filling-station-log/${id}`, {
        method: 'DELETE',
        headers,
      });
      if (!res.ok) throw new Error(`BigQuery DELETE failed: ${res.status} ${await res.text()}`);
      console.log('[BigQuery] deleteFillingStationLog completed.');
    } catch (error) {
      console.error('[BigQuery] deleteFillingStationLog failed:', error);
      throw error;
    }
  },

  // ── Alerts ──────────────────────────────────────────────────────────────────
  async getAlerts(): Promise<Alert[]> {
    try {
      const apiAlerts = await api.alerts.getAll();
      if (apiAlerts && apiAlerts.length > 0) {
        return apiAlerts.map(row => ({
          ...row,
          timestamp: row.timestamp && !row.timestamp.includes(':') 
            ? new Date(row.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
            : row.timestamp,
          flightDate: row.flightDate || null
        }));
      }
    } catch (apiErr) {
      console.warn('[API] api.alerts.getAll failed, checking direct query:', apiErr);
      const { data, error } = await supabase.from('alerts').select('*').order('timestamp', { ascending: false });
      if (error) {
        console.error('[Supabase] getAlerts failed:', error);
        return [];
      }
      if (!data || data.length === 0) return [];

      if (data[0] && 'alert_type' in data[0]) {
        alertsExtendedSupported = true;
      }

      return data.map(row => ({
        id: row.id,
        severity: row.severity,
        message: row.message,
        timestamp: row.timestamp
          ? new Date(row.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
          : row.timestamp,
        acknowledged: row.acknowledged,
        acknowledgedAt: row.acknowledged_at || row.acknowledgedAt || null,
        acknowledged_at: row.acknowledged_at || row.acknowledgedAt || null,
        acknowledgedBy: row.acknowledged_by || row.acknowledgedBy || null,
        targetRole: row.target_role,
        alertType: row.alert_type || row.alertType || null,
        flightNumber: row.flight_number || row.flightNumber || null,
        flightDate: row.flight_date || row.flightDate || null,
        assignedStaffId: row.assigned_staff_id || row.assignedStaffId || null,
        metadata: row.metadata ? (typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata) : null,
        senderId: row.sender_id || row.senderId || null,
        senderName: row.sender_name || row.senderName || null
      } as Alert));
    }
    return [];
  },

  subscribeToAlerts(callback: (alerts: Alert[]) => void) {
    const channel = supabase
      .channel('alerts-changes-' + serverTimeService.getServerEpochMs() + '-' + Math.floor(Math.random() * 1000))
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'alerts' },
        async () => {
          const alerts = await supabaseService.getAlerts();
          callback(alerts);
        }
      )
      .subscribe();

    supabaseService.getAlerts().then(callback);

    return () => {
      supabase.removeChannel(channel);
    };
  },

  async acknowledgeAlert(id: string, ackData?: { acknowledgedAt?: string; acknowledgedBy?: string }): Promise<void> {
    if (!id) return;
    const updatePayload: any = {
      acknowledged: true,
      acknowledged_at: ackData?.acknowledgedAt || serverTimeService.getServerIso()
    };
    if (ackData?.acknowledgedBy) {
      updatePayload.acknowledged_by = ackData.acknowledgedBy;
    }
    const { error } = await supabase.from('alerts').update(updatePayload).eq('id', id);
    if (error) {
      if (error.message?.includes('acknowledged_at') || error.message?.includes('acknowledged_by') || error.code === 'PGRST204') {
        await supabase.from('alerts').update({ acknowledged: true }).eq('id', id);
      } else {
        console.warn('[Supabase] acknowledgeAlert error:', error.message);
      }
    }
  },

  async acknowledgeAllAlerts(ids: string[], ackData?: { acknowledgedAt?: string; acknowledgedTime?: string; acknowledgedBy?: string }): Promise<void> {
    const cleanIds = (ids || []).filter(Boolean);
    if (cleanIds.length === 0) return;

    const updatePayload: any = {
      acknowledged: true,
      acknowledged_at: ackData?.acknowledgedAt || serverTimeService.getServerIso()
    };
    if (ackData?.acknowledgedBy) {
      updatePayload.acknowledged_by = ackData.acknowledgedBy;
    }
    const { error } = await supabase.from('alerts').update(updatePayload).in('id', cleanIds);
    if (error) {
      if (error.message?.includes('acknowledged_at') || error.message?.includes('acknowledged_by') || error.code === 'PGRST204') {
        await supabase.from('alerts').update({ acknowledged: true }).in('id', cleanIds);
      } else {
        console.warn('[Supabase] acknowledgeAllAlerts error:', error.message);
      }
    }
  },

  async deleteAlerts(ids: string[]): Promise<void> {
    try {
      await api.alerts.deleteBulk(ids);
    } catch (apiErr) {
      console.warn('[API] api.alerts.deleteBulk failed, falling back to direct:', apiErr);
      const { error } = await supabase.from('alerts').delete().in('id', ids);
      if (error) {
        console.error('[Supabase] deleteAlerts failed:', error);
        throw error;
      }
    }
  },

  async createAlert(alert: Omit<Alert, 'id'>): Promise<void> {
    // Safely normalize alert timestamp to a valid ISO string
    let validTimestamp = serverTimeService.getServerIso();
    if (alert.timestamp) {
      const parsed = new Date(alert.timestamp);
      if (!isNaN(parsed.getTime())) {
        validTimestamp = parsed.toISOString();
      } else if (typeof alert.timestamp === 'string' && /^\d{1,2}:\d{2}/.test(alert.timestamp)) {
        const today = serverTimeService.getServerDate();
        const combined = new Date(`${today}T${alert.timestamp.padStart(5, '0')}:00+05:00`);
        if (!isNaN(combined.getTime())) {
          validTimestamp = combined.toISOString();
        }
      }
    }

    const safeAlert = {
      ...alert,
      timestamp: validTimestamp
    };

    const route = resolveAlertRoute(safeAlert);
    let createdAlertId: string | undefined;

    // Insert directly into Supabase public.alerts (authoritative source of truth, zero BigQuery API delay)
    {
      const baseRow = {
        severity: safeAlert.severity,
        message: safeAlert.message,
        timestamp: validTimestamp,
        acknowledged: safeAlert.acknowledged,
        target_role: safeAlert.targetRole || null
      };

      // Determine operational date
      const flightDate = safeAlert.flightDate
        || validTimestamp.split('T')[0]
        || serverTimeService.getServerDate();

      if (alertsExtendedSupported) {
        const extendedRow = {
          ...baseRow,
          alert_type: alert.alertType || null,
          flight_number: alert.flightNumber || null,
          flight_date: flightDate,
          assigned_staff_id: alert.assignedStaffId || null,
          metadata: alert.metadata ? JSON.stringify(alert.metadata) : null,
          sender_id: alert.senderId || null,
          sender_name: alert.senderName || null,
          deep_link: route.url,
          requires_fullscreen: route.requiresFullscreen,
        };

        const { data: inserted, error } = await supabase.from('alerts').insert([extendedRow]).select('id').maybeSingle();
        if (inserted?.id) {
          createdAlertId = inserted.id;
        } else if (error) {
          if (error.code === 'PGRST204' || error.message?.includes('schema cache') || error.message?.includes('deep_link') || error.message?.includes('alert_type') || error.message?.includes('flight_date')) {
            const { data: fallbackRow } = await supabase.from('alerts').insert([{
              ...baseRow,
              alert_type: alert.alertType || null,
              flight_number: alert.flightNumber || null,
              flight_date: flightDate,
              assigned_staff_id: alert.assignedStaffId || null,
              metadata: alert.metadata ? JSON.stringify(alert.metadata) : null,
              sender_id: alert.senderId || null,
              sender_name: alert.senderName || null,
            }]).select('id').maybeSingle();
            if (fallbackRow?.id) {
              createdAlertId = fallbackRow.id;
            } else {
              alertsExtendedSupported = false;
              const { data: minRow } = await supabase.from('alerts').insert([baseRow]).select('id').maybeSingle();
              createdAlertId = minRow?.id;
            }
          }
        }
      } else {
        const { data: minRow } = await supabase.from('alerts').insert([baseRow]).select('id').maybeSingle();
        createdAlertId = minRow?.id;
      }
    }

    // Dispatch Web Push via send-web-push Edge Function (atomic push_sent_at claim) with Cloud Run fallback
    supabaseService.dispatchPushForAlert(alert, createdAlertId).catch(e => {
      console.warn('[Supabase] Error in background dispatchPushForAlert:', e);
    });
  },

  // ── Push Subscriptions (SECURITY DEFINER RPCs with direct table fallback) ──
  async savePushSubscription(
    userId: string,
    userName: string,
    userRole: string,
    subscription: { endpoint: string; p256dh: string; auth: string },
    deviceInfo: string = navigator.userAgent
  ): Promise<boolean> {
    try {
      const { error: rpcError } = await supabase.rpc('fms_save_push_subscription', {
        p_user_id: userId,
        p_user_name: userName,
        p_user_role: userRole,
        p_endpoint: subscription.endpoint,
        p_p256dh: subscription.p256dh,
        p_auth: subscription.auth,
        p_device_info: deviceInfo,
      });
      if (!rpcError) return true;

      // Fallback if v3 SQL migration hasn't been applied yet
      const { error } = await supabase.from('push_subscriptions').upsert(
        {
          user_id: userId,
          user_name: userName,
          user_role: userRole,
          endpoint: subscription.endpoint,
          p256dh: subscription.p256dh,
          auth: subscription.auth,
          device_info: deviceInfo,
          updated_at: serverTimeService.getServerIso()
        },
        { onConflict: 'endpoint' }
      );
      if (error) {
        console.warn('[Supabase] Failed to save push subscription:', error);
        return false;
      }
      return true;
    } catch (err) {
      console.error('[Supabase] savePushSubscription exception:', err);
      return false;
    }
  },

  async deletePushSubscription(endpoint: string): Promise<boolean> {
    try {
      const { error: rpcError } = await supabase.rpc('fms_remove_push_subscription', {
        p_endpoint: endpoint,
      });
      if (!rpcError) return true;

      const { error } = await supabase.from('push_subscriptions').delete().eq('endpoint', endpoint);
      if (error) {
        console.warn('[Supabase] Failed to delete push subscription:', error);
        return false;
      }
      return true;
    } catch (err) {
      console.error('[Supabase] deletePushSubscription exception:', err);
      return false;
    }
  },

  async purgeUserPushSubscriptions(userId: string): Promise<void> {
    if (!userId) return;
    try {
      const { error } = await supabase.rpc('fms_purge_user_push_subscriptions', {
        p_user_id: userId,
      });
      if (error) {
        await supabase.from('push_subscriptions').delete().eq('user_id', userId);
      }
    } catch (err) {
      console.warn('[Supabase] purgeUserPushSubscriptions warning:', err);
    }
  },

  async getPushSubscriptionsForStaff(staffIds: string[]): Promise<any[]> {
    if (!staffIds || staffIds.length === 0) return [];
    try {
      const { data, error } = await supabase
        .from('push_subscriptions')
        .select('*')
        .in('user_id', staffIds);
      if (error) {
        console.warn('[Supabase] getPushSubscriptionsForStaff failed:', error);
        return [];
      }
      return data || [];
    } catch (err) {
      console.error('[Supabase] getPushSubscriptionsForStaff exception:', err);
      return [];
    }
  },

  async getVapidPublicKey(): Promise<string> {
    // 1. Primary: Frontend build-time VAPID public key (Netlify / Vite env)
    const envVapidKey = (import.meta.env.VITE_VAPID_PUBLIC_KEY || '').trim();
    if (envVapidKey) {
      return envVapidKey;
    }

    // 2. Secondary: Supabase app_settings public key
    try {
      const { data } = await supabase
        .from('app_settings')
        .select('value')
        .eq('key', 'vapid_keys')
        .maybeSingle();

      if (data && data.value && data.value.publicKey) {
        return data.value.publicKey;
      }
    } catch (err) {
      console.warn('[Supabase] Failed to fetch VAPID key from app_settings:', err);
    }
    return '';
  },

  async dispatchPushForAlert(alert: Omit<Alert, 'id'>, alertId?: string): Promise<void> {
    try {
      // 1. Primary: Invoke Supabase Edge Function `send-web-push` (atomically claims push_sent_at IS NULL,
      //    works for ALL staff roles, filters inactive users, and attaches deep-link + fullscreen metadata)
      try {
        const { data: fnData, error: fnError } = await supabase.functions.invoke('send-web-push', {
          body: alertId ? { alertId } : { flushAll: true },
        });
        if (!fnError && fnData?.success) {
          console.log(
            `[Push] Edge Function send-web-push dispatched. Claimed: ${fnData.claimed}, Sent: ${fnData.sent}, Pruned: ${fnData.pruned || 0}`
          );
          return;
        }
      } catch (edgeErr) {
        console.warn('[Push] send-web-push Edge Function unavailable, trying Cloud Run fallback:', edgeErr);
      }

      // 2. Secondary Fallback: Cloud Run Express `/api/push/send`
      const route = resolveAlertRoute({ ...alert, id: alertId });
      const targetUserIds: string[] = [];
      if (alert.assignedStaffId) {
        targetUserIds.push(alert.assignedStaffId);
      }

      const isPersonalAlert = alert.alertType === 'CREW_ASSIGNED' || alert.alertType === 'CREW_UNASSIGNED';
      if (alert.flightNumber && !isPersonalAlert) {
        try {
          const jobs = await supabaseService.getFlightJobs();
          const cleanFlt = alert.flightNumber.replace(/\s+/g, '').toUpperCase();
          const matchingJob = jobs.find(j => (j.flightNumber || '').replace(/\s+/g, '').toUpperCase() === cleanFlt);
          if (matchingJob) {
            if (matchingJob.assignedTo && !targetUserIds.includes(matchingJob.assignedTo)) {
              targetUserIds.push(matchingJob.assignedTo);
            }
            if (matchingJob.assignedOfficer && !targetUserIds.includes(matchingJob.assignedOfficer)) {
              targetUserIds.push(matchingJob.assignedOfficer);
            }
          }
        } catch (e) {
          console.warn('[Push] Error resolving flight assigned staff:', e);
        }
      }

      const apiBase = supabaseService._bqBase();
      const headers = await supabaseService._bqAuthHeaders();

      const pushPayload = {
        alertId,
        title: route.title,
        body: alert.message,
        alertType: alert.alertType,
        severity: alert.severity,
        flightNumber: route.flightNumber,
        vehicleId: route.vehicleId,
        targetView: route.targetView,
        requiresFullscreen: route.requiresFullscreen,
        metadata: alert.metadata,
        urgency: route.requiresFullscreen || alert.severity === 'critical' ? 'high' : 'normal',
        url: route.url,
        tag: alertId ? `fms-alert-${alertId}` : undefined,
      };

      // Fetch subscriptions for specific assigned staff first
      if (targetUserIds.length > 0) {
        const subscriptions = await supabaseService.getPushSubscriptionsForStaff(targetUserIds);
        if (subscriptions && subscriptions.length > 0) {
          const response = await fetch(`${apiBase}/api/push/send`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ subscriptions, payload: pushPayload })
          });
          if (response.ok) {
            const result = await response.json();
            console.log(`[Push] Push dispatch complete. Sent: ${result.sent}, Failed: ${result.failed}`);
            if (result.invalidEndpoints && result.invalidEndpoints.length > 0) {
              for (const ep of result.invalidEndpoints) {
                await supabaseService.deletePushSubscription(ep);
              }
            }
          }
          return; // Specific-staff push done — no need for role broadcast
        }
      }

      // Fallback: broadcast to all subscribed devices matching the targetRole
      // This covers unassigned flights where the ITP Manager sends to a role group
      if (alert.targetRole) {
        try {
          const { data: roleSubscriptions } = await supabase
            .from('push_subscriptions')
            .select('*')
            .eq('user_role', alert.targetRole);

          if (roleSubscriptions && roleSubscriptions.length > 0) {
            const response = await fetch(`${apiBase}/api/push/send`, {
              method: 'POST',
              headers,
              body: JSON.stringify({ subscriptions: roleSubscriptions, payload: pushPayload })
            });
            if (response.ok) {
              const result = await response.json();
              console.log(`[Push] Role-broadcast to ${alert.targetRole}: Sent: ${result.sent}, Failed: ${result.failed}`);
              if (result.invalidEndpoints && result.invalidEndpoints.length > 0) {
                for (const ep of result.invalidEndpoints) {
                  await supabaseService.deletePushSubscription(ep);
                }
              }
            }
          } else {
            console.log('[Push] No push subscriptions found for role:', alert.targetRole);
          }
        } catch (roleErr) {
          console.warn('[Push] Error during role-based push:', roleErr);
        }
      }
    } catch (pushErr) {
      console.warn('[Push] Failed to dispatch push notification:', pushErr);
    }
  },

  async checkActiveReplenishRequest(eqId: string): Promise<boolean> {
    const { data, error } = await supabase
      .from('alerts')
      .select('id')
      .eq('acknowledged', false)
      .eq('message', `Replenishment requested for unit ${eqId}`);

    if (error) {
      console.error('[Supabase] checkActiveReplenishRequest failed:', error);
      return false;
    }
    return (data || []).length > 0;
  },

  // ── Equipment ───────────────────────────────────────────────────────────────
  async getEquipment(): Promise<Equipment[]> {
    try {
      const apiEq = await api.equipment.getAll();
      if (apiEq && apiEq.length > 0) {
        localEquipment = apiEq;
        return localEquipment;
      }
    } catch (apiErr) {
      console.warn('[API] api.equipment.getAll failed, checking direct query:', apiErr);
      try {
        const { data, error } = await supabase.from('equipment').select('*').order('name');
        if (!error && data && data.length > 0) {
          localEquipment = data.map(row => ({
            id: row.id,
            name: row.name,
            type: row.type,
            status: row.status,
            currentVolume: Number(row.current_volume),
            maxCapacity: Number(row.max_capacity),
            lastUpdated: row.last_updated,
            maintenanceDetails: row.maintenance_details
          } as Equipment));
          return localEquipment;
        }
      } catch (e) {
        console.warn('[Supabase] getEquipment failed, falling back to static constants:', e);
      }
    }

    if (localEquipment.length === 0) localEquipment = EQUIPMENT;
    return localEquipment;
  },

  async updateEquipmentStatus(id: string, status: EquipmentStatus): Promise<void> {
    const index = localEquipment.findIndex(e => e.id === id);
    let original: Equipment | null = null;
    if (index !== -1) {
      original = { ...localEquipment[index] };
      localEquipment[index] = { ...localEquipment[index], status, lastUpdated: serverTimeService.getServerIso() };
      triggerEquipmentCallbacks();
    }

    try {
      await api.equipment.updateStatus(id, status);
    } catch (apiErr) {
      console.warn('[API] api.equipment.updateStatus failed, falling back to direct:', apiErr);
      const { error } = await supabase.from('equipment').update({
        status: status,
        last_updated: serverTimeService.getServerIso()
      }).eq('id', id);

      if (error) {
        if (index !== -1 && original) {
          localEquipment[index] = original;
          triggerEquipmentCallbacks();
        }
        console.error('[Supabase] updateEquipmentStatus failed:', error);
      }
    }
  },

  async updateEquipment(id: string, updates: Partial<Equipment>): Promise<void> {
    const index = localEquipment.findIndex(e => e.id === id);
    let original: Equipment | null = null;
    if (index !== -1) {
      original = { ...localEquipment[index] };
      localEquipment[index] = { ...localEquipment[index], ...updates, lastUpdated: serverTimeService.getServerIso() };
      triggerEquipmentCallbacks();
    }

    try {
      await api.equipment.update(id, updates);
    } catch (apiErr) {
      console.warn('[API] api.equipment.update failed, falling back to direct:', apiErr);
      const row: Record<string, any> = {
        last_updated: serverTimeService.getServerIso()
      };
      if ('name' in updates) row.name = updates.name;
      if ('type' in updates) row.type = updates.type;
      if ('status' in updates) row.status = updates.status;
      if ('currentVolume' in updates) row.current_volume = updates.currentVolume;
      if ('maxCapacity' in updates) row.max_capacity = updates.maxCapacity;
      if ('maintenanceDetails' in updates) row.maintenance_details = updates.maintenanceDetails;

      const { error } = await supabase.from('equipment').update(row).eq('id', id);
      if (error) {
        if (index !== -1 && original) {
          localEquipment[index] = original;
          triggerEquipmentCallbacks();
        }
        console.error('[Supabase] updateEquipment failed:', error);
      }
    }
  },

  subscribeToEquipment(callback: (equipment: Equipment[]) => void) {
    const channel = supabase
      .channel('equipment-changes-' + serverTimeService.getServerEpochMs() + '-' + Math.floor(Math.random() * 1000))
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'equipment' },
        async () => {
          const equipment = await supabaseService.getEquipment();
          callback(equipment);
        }
      )
      .subscribe();

    supabaseService.getEquipment().then(callback);
    equipmentCallbacks.add(callback);

    return () => {
      supabase.removeChannel(channel);
      equipmentCallbacks.delete(callback);
    };
  },

  async addEquipment(eq: Omit<Equipment, 'id' | 'lastUpdated'>): Promise<void> {
    const cleanId = eq.name.toUpperCase().trim();
    const newEq: Equipment = {
      id: cleanId,
      ...eq,
      name: cleanId,
      lastUpdated: serverTimeService.getServerIso()
    };
    localEquipment.push(newEq);
    triggerEquipmentCallbacks();

    try {
      await api.equipment.create(newEq);
    } catch (apiErr) {
      console.warn('[API] api.equipment.create failed, falling back to direct:', apiErr);
      const row = {
        id: cleanId,
        name: cleanId,
        type: eq.type,
        status: eq.status,
        current_volume: eq.currentVolume,
        max_capacity: eq.maxCapacity,
        maintenance_details: eq.maintenanceDetails || null
      };
      const { error } = await supabase.from('equipment').insert([row]);
      if (error) {
        localEquipment = localEquipment.filter(e => e.id !== cleanId);
        triggerEquipmentCallbacks();
        console.error('[Supabase] addEquipment failed:', error);
        throw error;
      }
    }
  },

  async deleteEquipment(id: string): Promise<void> {
    const index = localEquipment.findIndex(e => e.id === id);
    let original: Equipment | null = null;
    if (index !== -1) {
      original = { ...localEquipment[index] };
      localEquipment.splice(index, 1);
      triggerEquipmentCallbacks();
    }

    try {
      await api.equipment.delete(id);
    } catch (apiErr) {
      console.warn('[API] api.equipment.delete failed, falling back to direct:', apiErr);
      const { error } = await supabase.from('equipment').delete().eq('id', id);
      if (error) {
        if (index !== -1 && original) {
          localEquipment.splice(index, 0, original);
          triggerEquipmentCallbacks();
        }
        console.error('[Supabase] deleteEquipment failed:', error);
        throw error;
      }
    }
  },

  // ── Domestic & Equipment Assignments ────────────────────────────────────────
  async getDomesticAssignments(date: string) {
    try {
      const res = await api.shiftBriefing.getDomesticAssignments(date);
      if (res && res.length > 0) return res;
    } catch (e) {}

    const { data, error } = await supabase
      .from('domestic_assignments')
      .select('*')
      .eq('assignment_date', date);

    if (error) {
      console.error('[Supabase] getDomesticAssignments failed:', error);
      return null;
    }
    return data;
  },

  async upsertDomesticAssignment(date: string, teamName: string, op1: string, op2: string) {
    try {
      await api.shiftBriefing.saveDomesticAssignment(date, teamName, op1, op2);
      return;
    } catch (apiErr) {
      console.warn('[API] saveDomesticAssignment failed, falling back to direct:', apiErr);
    }

    const docId = `${date}_${teamName}`;
    const { error } = await supabase.from('domestic_assignments').upsert({
      id: docId,
      assignment_date: date,
      team_name: teamName,
      operator1_id: op1,
      operator2_id: op2
    });
    if (error) {
      console.error('[Supabase] upsertDomesticAssignment failed:', error);
    }
  },

  async getEquipmentAssignments(date: string, shiftType: string) {
    try {
      const res = await api.shiftBriefing.getEquipmentAssignments(date, shiftType);
      if (res && res.length > 0) return res;
    } catch (e) {}

    const { data, error } = await supabase
      .from('equipment_assignments')
      .select('*')
      .eq('assignment_date', date)
      .eq('shift_type', shiftType);

    if (error) {
      console.error('[Supabase] getEquipmentAssignments failed:', error);
      return null;
    }
    return data;
  },

  async upsertEquipmentAssignment(date: string, eqId: string, shiftType: string, op1: string, op2: string) {
    try {
      await api.shiftBriefing.saveEquipmentAssignment(date, eqId, shiftType, op1, op2);
      return;
    } catch (apiErr) {
      console.warn('[API] saveEquipmentAssignment failed, falling back to direct:', apiErr);
    }

    const docId = `${date}_${eqId}_${shiftType}`;
    const { error } = await supabase.from('equipment_assignments').upsert({
      id: docId,
      assignment_date: date,
      equipment_id: eqId,
      shift_type: shiftType,
      operator1_id: op1,
      operator2_id: op2
    });
    if (error) {
      console.error('[Supabase] upsertEquipmentAssignment failed:', error);
    }
  },

  // ── Shift Briefings ─────────────────────────────────────────────────────────
  async getShiftBriefingInfo(date: string, shift: string) {
    try {
      const briefing = await api.shiftBriefing.get(date, shift);
      if (briefing && (briefing.info?.length > 0 || briefing.dieselNeeds?.length > 0 || briefing.staffAssignments)) {
        return briefing;
      }
    } catch (e) {}

    const docId = `${date}_${shift}`;
    const { data, error } = await supabase
      .from('shift_briefing_info')
      .select('*')
      .eq('id', docId)
      .maybeSingle();

    if (error) {
      console.error('[Supabase] getShiftBriefingInfo failed:', error);
      return { info: [], dieselNeeds: [], staffAssignments: null };
    }
    if (data) {
      return {
        info: data.info || [],
        dieselNeeds: data.diesel_needs || [],
        staffAssignments: data.staff_assignments || null
      };
    }
    return { info: [], dieselNeeds: [], staffAssignments: null };
  },

  async upsertShiftBriefingInfo(date: string, shift: string, info: any[], dieselNeeds: string[], staffAssignments: any) {
    try {
      await api.shiftBriefing.save(date, shift, info, dieselNeeds, staffAssignments);
      return;
    } catch (apiErr) {
      console.warn('[API] saveShiftBriefing failed, falling back to direct:', apiErr);
    }

    const docId = `${date}_${shift}`;
    const { error } = await supabase.from('shift_briefing_info').upsert({
      id: docId,
      date: date,
      shift: shift,
      info: info,
      diesel_needs: dieselNeeds,
      staff_assignments: staffAssignments
    });
    if (error) {
      console.error('[Supabase] upsertShiftBriefingInfo failed:', error);
    }
  },

  // ── Staff (CRUD, Admin Panel) ───────────────────────────────────────────────
  subscribeToStaff(callback: (staff: StaffMember[]) => void) {
    const channel = supabase
      .channel('staff-changes-' + serverTimeService.getServerEpochMs() + '-' + Math.floor(Math.random() * 1000))
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'staff' },
        async () => {
          const staff = await supabaseService.getStaff(true);
          callback(staff);
        }
      )
      .subscribe();

    supabaseService.getStaff().then(callback);
    staffCallbacks.add(callback);

    return () => {
      supabase.removeChannel(channel);
      staffCallbacks.delete(callback);
    };
  },

  async getStaff(forceRefresh = false): Promise<StaffMember[]> {
    if (localStaff.length > 0 && !forceRefresh) {
      return localStaff;
    }

    const mergedMap = new Map<string, StaffMember>();

    // Step 1: Base map from code definitions (INITIAL_STAFF_LIST)
    INITIAL_STAFF_LIST.forEach(s => mergedMap.set(s.id, s));

    // Step 2: Fetch remote staff records directly from Supabase (no BigQuery API dependency)
      try {
        const { data, error } = await supabase.from('staff').select('*').order('name');
        if (!error && data && data.length > 0) {
          data.forEach(row => {
            const dbStaff: StaffMember = {
              id: row.id,
              name: row.name,
              role: row.role as UserRole,
              employeeId: row.employee_id,
              phone: row.phone,
              email: row.email,
              designation: resolveStaffDesignation({
                employeeId: row.employee_id,
                designation: row.designation,
                role: row.role as UserRole,
              }),
              status: row.status as 'active' | 'inactive',
              joinDate: row.join_date || serverTimeService.getServerIso(),
              avatar: row.avatar,
              currentStatus: (row.current_status as any) || 'OFFLINE',
              currentJobId: row.current_job_id || undefined,
              currentVehicleId: row.current_vehicle_id || undefined,
              lastActiveAt: row.last_active_at || undefined,
              currentLocation: row.current_location || undefined
            };
            const existing = mergedMap.get(dbStaff.id);
            if (existing) {
              mergedMap.set(dbStaff.id, { ...existing, ...dbStaff });
            } else {
              mergedMap.set(dbStaff.id, dbStaff);
            }
          });
        }
      } catch (e) {
        console.warn('[Supabase] Remote staff fetch warning:', e);
      }

    // Step 3: Merge non-security display edits from localStorage ONLY (NEVER override authoritative DB role/status)
    const userEdits = getUserEdits();
    Object.entries(userEdits).forEach(([id, edits]) => {
      const existing = mergedMap.get(id);
      if (existing && edits) {
        const { role: _blockedRole, status: _blockedStatus, ...safeEdits } = edits;
        mergedMap.set(id, { ...existing, ...safeEdits });
      }
    });

    // Step 4: Final designation hydration (strictly by RC number; never alters role or status)
    mergedMap.forEach((member, id) => {
      const resolved = resolveStaffDesignation(member);
      if (resolved && resolved !== member.designation) {
        mergedMap.set(id, { ...member, designation: resolved });
      }
    });

    localStaff = Array.from(mergedMap.values());
    await fmsDb.bulkPut('staff', localStaff);
    try { localStorage.setItem('fms_staff_list_v3', JSON.stringify(localStaff)); } catch (e) {}

    return localStaff;
  },

  async syncStaffWithCode(): Promise<StaffMember[]> {
    console.log('[Supabase] Synchronizing staff list with database and user edits...');
    return this.getStaff(true);
  },

  /**
   * Updates ONLY the `designation` field in Supabase `public.staff` for ITP personnel
   * matched strictly by normalized RC Number (`employee_id`).
   * NEVER modifies `role`, `status`, or any other staff column.
   */
  async syncItpDesignationsOnly(): Promise<{ updated: number; matched: number }> {
    let updated = 0;
    let matched = 0;

    try {
      const { data, error } = await supabase.from('staff').select('id, employee_id, designation');
      if (!error && data && data.length > 0) {
        for (const row of data) {
          const officialTitle = getItpDesignationByRc(row.employee_id);
          if (!officialTitle) continue;
          matched += 1;
          if ((row.designation || '').trim() !== officialTitle) {
            const { error: updErr } = await supabase
              .from('staff')
              .update({ designation: officialTitle })
              .eq('id', row.id);
            if (!updErr) {
              updated += 1;
              saveUserEdit(row.id, { designation: officialTitle });
            } else {
              console.warn(`[Supabase] Failed to update designation for ${row.employee_id}:`, updErr);
            }
          }
        }
      }
    } catch (e) {
      console.warn('[Supabase] syncItpDesignationsOnly error:', e);
    }

    await this.getStaff(true);
    triggerStaffCallbacks();
    return { updated, matched };
  },

  async findStaffByEmailOrRc(identifier: string): Promise<StaffMember | null> {
    if (!identifier) return null;

    const staffList = await this.getStaff();
    const clean = identifier.trim().toLowerCase();
    
    // Match exact RC Number / employeeId (e.g. "a-3046", "35075", "a-6600") OR Email (e.g. "mohamed.ashhad@macl.aero")
    const match = staffList.find(s => {
      const empId = (s.employeeId || '').trim().toLowerCase();
      const email = (s.email || '').trim().toLowerCase();
      return empId === clean || email === clean || empId.replace('-', '') === clean.replace('-', '');
    });

    return match || null;
  },

  async addStaff(member: Omit<StaffMember, 'id'>): Promise<void> {
    const newId = `st-${serverTimeService.getServerEpochMs()}`;
    const newMember: StaffMember = {
      id: newId,
      ...member,
      avatar: member.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(member.name)}`
    };
    localStaff.push(newMember);
    saveUserEdit(newId, newMember);
    try { localStorage.setItem('fms_staff_list_v3', JSON.stringify(localStaff)); } catch (e) {}
    triggerStaffCallbacks();

    await fmsDb.put('staff', newMember);

    const payload = {
      id: newId,
      name: member.name,
      role: member.role,
      employee_id: member.employeeId,
      phone: member.phone || null,
      email: member.email || null,
      designation: member.designation || null,
      status: member.status,
      avatar: newMember.avatar
    };

    try {
      await api.staff.create(newMember);
    } catch (apiErr) {
      console.warn('[API] api.staff.create failed, falling back to direct/outbox:', apiErr);
      try {
        const { error } = await supabase.from('staff').insert([payload]);
        if (error) console.warn('[Supabase] Direct addStaff error:', error);
      } catch (e) {
        console.warn('[Supabase] Direct addStaff failed:', e);
      }

      await fmsDb.enqueueOutbox({
        action: 'INSERT',
        entityType: 'staff',
        entityId: newId,
        payload,
        idempotencyKey: `staff-ins-${newId}-${serverTimeService.getServerEpochMs()}`
      });
      syncEngine.flushOutbox().catch(e => console.warn('[Outbox] Background sync queued offline:', e));
    }
  },

  async updateStaff(id: string, updates: Partial<Omit<StaffMember, 'id'>>): Promise<void> {
    const index = localStaff.findIndex(s => s.id === id);
    if (index !== -1) {
      localStaff[index] = { ...localStaff[index], ...updates };
      saveUserEdit(id, updates); // Save edit permanently in user edits map!
      try { localStorage.setItem('fms_staff_list_v3', JSON.stringify(localStaff)); } catch (e) {}
      triggerStaffCallbacks();
      await fmsDb.put('staff', localStaff[index]);
    }

    const row: Record<string, any> = {};
    if ('name' in updates) row.name = updates.name;
    if ('role' in updates) row.role = updates.role;
    if ('employeeId' in updates) row.employee_id = updates.employeeId;
    if ('phone' in updates) row.phone = updates.phone;
    if ('email' in updates) row.email = updates.email;
    if ('designation' in updates) row.designation = updates.designation;
    if ('status' in updates) row.status = updates.status;
    if ('avatar' in updates) row.avatar = updates.avatar;

    // Immediately purge push subscriptions when an Admin marks a staff account inactive
    if (updates.status === 'inactive') {
      void supabaseService.purgeUserPushSubscriptions(id);
    }

    try {
      await api.staff.update(id, updates);
    } catch (apiErr) {
      console.warn('[API] api.staff.update failed, falling back to direct/outbox:', apiErr);
      try {
        const { error } = await supabase.from('staff').update(row).eq('id', id);
        if (error) console.warn('[Supabase] Direct updateStaff error:', error);
      } catch (e) {
        console.warn('[Supabase] Direct updateStaff failed:', e);
      }

      await fmsDb.enqueueOutbox({
        action: 'UPDATE',
        entityType: 'staff',
        entityId: id,
        payload: row,
        idempotencyKey: `staff-upd-${id}-${serverTimeService.getServerEpochMs()}`
      });
      syncEngine.flushOutbox().catch(e => console.warn('[Outbox] Background sync queued offline:', e));
    }
  },

  async deleteStaff(id: string): Promise<void> {
    const index = localStaff.findIndex(s => s.id === id);
    if (index !== -1) {
      localStaff.splice(index, 1);
      removeUserEdit(id);
      try { localStorage.setItem('fms_staff_list_v3', JSON.stringify(localStaff)); } catch (e) {}
      triggerStaffCallbacks();
      await fmsDb.delete('staff', id);
    }

    try {
      await api.staff.delete(id);
    } catch (apiErr) {
      console.warn('[API] api.staff.delete failed, falling back to direct/outbox:', apiErr);
      try {
        const { error } = await supabase.from('staff').delete().eq('id', id);
        if (error) console.warn('[Supabase] Direct deleteStaff error:', error);
      } catch (e) {
        console.warn('[Supabase] Direct deleteStaff failed:', e);
      }

      await fmsDb.enqueueOutbox({
        action: 'DELETE',
        entityType: 'staff',
        entityId: id,
        payload: null,
        idempotencyKey: `staff-del-${id}-${serverTimeService.getServerEpochMs()}`
      });
      syncEngine.flushOutbox().catch(e => console.warn('[Outbox] Background sync queued offline:', e));
    }
  },

  // ── BigQuery Sync ──────────────────────────────────────────────────────────
  async syncToBigQuery(table: string, data: any): Promise<void> {
    console.log(`[BigQuery Sync] Syncing ${table} to BigQuery proxy...`);
    try {
      const headers = await this._bqAuthHeaders();
      const res = await fetch(`${this._bqBase()}/operations-log`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ ...data, _targetTable: table }),
      });
      if (!res.ok) {
        console.error(`[BigQuery Sync] Sync failed for table ${table}: ${res.status}`);
      }
    } catch (error) {
      console.error('[BigQuery Sync] Error:', error);
    }
  },

  // ── Finance & Billing Module ───────────────────────────────────────────────
  async getFinCustomers(): Promise<CustomerAccount[]> {
    try {
      const apiCusts = await api.finance.getCustomers();
      if (apiCusts && apiCusts.length > 0) return apiCusts;
    } catch (apiErr) {
      console.warn('[API] api.finance.getCustomers failed, falling back to direct:', apiErr);
    }

    const { data, error } = await supabase.from('fin_customers').select('*').order('name');
    if (error) {
      console.error('[Supabase] getFinCustomers failed:', error);
      return [];
    }
    return data.map(row => ({
      id: row.id,
      name: row.name,
      classification: row.classification,
      openingBalance: Number(row.opening_balance),
      paymentsReceived: Number(row.payments_received),
      advanceBalance: Number(row.advance_balance),
      creditLimit: Number(row.credit_limit),
      estimated5DaysSales: Number(row.estimated_5_days_sales),
      runningBalance: Number(row.running_balance),
      outstandingReceipts: Number(row.outstanding_receipts),
      openingBalanceLiters: row.opening_balance_liters ? Number(row.opening_balance_liters) : undefined,
      balanceLiters: row.balance_liters !== null && row.balance_liters !== undefined ? Number(row.balance_liters) : undefined,
      associatedAirlines: row.associated_airlines || [],
      associatedRegs: row.associated_regs || [],
      accountEmails: row.account_emails || [],
      airlineHoldings: Array.isArray(row.airline_holdings) ? row.airline_holdings : [],
      defaultPricePerLiter: row.default_price_per_liter ? Number(row.default_price_per_liter) : 1.19197,
      autoDeductOnUplift: row.auto_deduct_on_uplift !== undefined ? Boolean(row.auto_deduct_on_uplift) : true
    } as CustomerAccount));
  },

  async upsertFinCustomers(custs: CustomerAccount[]): Promise<void> {
    try {
      await api.finance.upsertCustomers(custs);
      return;
    } catch (apiErr) {
      console.warn('[API] api.finance.upsertCustomers failed, falling back to direct:', apiErr);
    }

    const baseRows = custs.map(c => ({
      id: c.id,
      name: c.name,
      classification: c.classification,
      opening_balance: c.openingBalance,
      payments_received: c.paymentsReceived,
      advance_balance: c.advanceBalance,
      credit_limit: c.creditLimit,
      estimated_5_days_sales: c.estimated5DaysSales,
      running_balance: c.runningBalance,
      outstanding_receipts: c.outstandingReceipts,
      opening_balance_liters: c.openingBalanceLiters ?? null,
      balance_liters: c.balanceLiters ?? null,
      associated_airlines: c.associatedAirlines || null
    }));

    const extendedRows = custs.map((c, idx) => ({
      ...baseRows[idx],
      associated_regs: c.associatedRegs || [],
      account_emails: c.accountEmails || [],
      airline_holdings: c.airlineHoldings || [],
      default_price_per_liter: c.defaultPricePerLiter ?? 1.19197,
      auto_deduct_on_uplift: c.autoDeductOnUplift ?? true
    }));

    let { error } = await supabase.from('fin_customers').upsert(extendedRows);
    if (error) {
      const fallback = await supabase.from('fin_customers').upsert(baseRows);
      error = fallback.error;
    }
    if (error) {
      console.error('[Supabase] upsertFinCustomers failed:', error);
      throw error;
    }
  },

  async deleteFinCustomer(id: string): Promise<void> {
    const { error } = await supabase.from('fin_customers').delete().eq('id', id);
    if (error) {
      console.error('[Supabase] deleteFinCustomer failed:', error);
      throw error;
    }
  },

  async getFinUpcomingPayments(): Promise<UpcomingPayment[]> {
    try {
      const apiPayments = await api.finance.getUpcomingPayments();
      if (apiPayments && apiPayments.length > 0) return apiPayments;
    } catch (apiErr) {
      console.warn('[API] api.finance.getUpcomingPayments failed, falling back to direct:', apiErr);
    }

    const { data, error } = await supabase.from('fin_upcoming_payments').select('*').order('upload_date', { ascending: false });
    if (error) {
      console.error('[Supabase] getFinUpcomingPayments failed:', error);
      return [];
    }
    return data.map(row => ({
      id: row.id,
      customerId: row.customer_id,
      customerName: row.customer_name,
      referenceNumber: row.reference_number,
      amount: Number(row.amount),
      uploadDate: row.upload_date,
      status: row.status,
      swiftCopyUrl: row.swift_copy_url
    } as UpcomingPayment));
  },

  async createFinUpcomingPayment(payment: UpcomingPayment): Promise<void> {
    try {
      await api.finance.createUpcomingPayment(payment);
      return;
    } catch (apiErr) {
      console.warn('[API] api.finance.createUpcomingPayment failed, falling back to direct:', apiErr);
    }

    const row = {
      id: payment.id,
      customer_id: payment.customerId,
      customer_name: payment.customerName,
      reference_number: payment.referenceNumber,
      amount: payment.amount,
      upload_date: payment.uploadDate,
      status: payment.status,
      swift_copy_url: payment.swiftCopyUrl || null
    };
    const { error } = await supabase.from('fin_upcoming_payments').insert([row]);
    if (error) {
      console.error('[Supabase] createFinUpcomingPayment failed:', error);
      throw error;
    }
  },

  async updateFinUpcomingPayment(id: string, updates: Partial<UpcomingPayment>): Promise<void> {
    try {
      await api.finance.updateUpcomingPayment(id, updates);
      return;
    } catch (apiErr) {
      console.warn('[API] api.finance.updateUpcomingPayment failed, falling back to direct:', apiErr);
    }

    const row: Record<string, any> = {};
    if ('status' in updates) row.status = updates.status;
    if ('swiftCopyUrl' in updates) row.swift_copy_url = updates.swiftCopyUrl;

    const { error } = await supabase.from('fin_upcoming_payments').update(row).eq('id', id);
    if (error) {
      console.error('[Supabase] updateFinUpcomingPayment failed:', error);
      throw error;
    }
  },

  async getFinInvoices(): Promise<Invoice[]> {
    try {
      const apiInvoices = await api.finance.getInvoices();
      if (apiInvoices && apiInvoices.length > 0) return apiInvoices;
    } catch (apiErr) {
      console.warn('[API] api.finance.getInvoices failed, falling back to direct:', apiErr);
    }

    const { data, error } = await supabase.from('fin_invoices').select('*').order('date', { ascending: false });
    if (error) {
      console.error('[Supabase] getFinInvoices failed:', error);
      return [];
    }
    return data.map(row => ({
      id: row.id,
      invoiceNumber: row.invoice_number,
      customerId: row.customer_id,
      customerName: row.customer_name,
      classification: row.classification,
      amount: Number(row.amount),
      period: row.period,
      date: row.date,
      status: row.status,
      remainingAmount: Number(row.remaining_amount)
    } as Invoice));
  },

  async createFinInvoice(invoice: Invoice): Promise<void> {
    try {
      await api.finance.createInvoice(invoice);
      return;
    } catch (apiErr) {
      console.warn('[API] api.finance.createInvoice failed, falling back to direct:', apiErr);
    }

    const row = {
      id: invoice.id,
      invoice_number: invoice.invoiceNumber,
      customer_id: invoice.customerId,
      customer_name: invoice.customerName,
      classification: invoice.classification,
      amount: invoice.amount,
      period: invoice.period,
      date: invoice.date,
      status: invoice.status,
      remaining_amount: invoice.remainingAmount
    };
    const { error } = await supabase.from('fin_invoices').insert([row]);
    if (error) {
      console.error('[Supabase] createFinInvoice failed:', error);
      throw error;
    }
  },

  async upsertFinInvoices(invoices: Invoice[]): Promise<void> {
    try {
      await api.finance.upsertInvoices(invoices);
      return;
    } catch (apiErr) {
      console.warn('[API] api.finance.upsertInvoices failed, falling back to direct:', apiErr);
    }

    const rows = invoices.map(i => ({
      id: i.id,
      invoice_number: i.invoiceNumber,
      customer_id: i.customerId,
      customer_name: i.customerName,
      classification: i.classification,
      amount: i.amount,
      period: i.period,
      date: i.date,
      status: i.status,
      remaining_amount: i.remainingAmount
    }));
    const { error } = await supabase.from('fin_invoices').upsert(rows);
    if (error) {
      console.error('[Supabase] upsertFinInvoices failed:', error);
      throw error;
    }
  },

  async getFinReceipts(): Promise<Receipt[]> {
    try {
      const apiReceipts = await api.finance.getReceipts();
      if (apiReceipts && apiReceipts.length > 0) return apiReceipts;
    } catch (apiErr) {
      console.warn('[API] api.finance.getReceipts failed, falling back to direct:', apiErr);
    }

    const { data, error } = await supabase.from('fin_receipts').select('*').order('date', { ascending: false });
    if (error) {
      console.error('[Supabase] getFinReceipts failed:', error);
      return [];
    }
    return data.map(row => ({
      id: row.id,
      receiptNumber: row.receipt_number,
      customerId: row.customer_id,
      customerName: row.customer_name,
      amount: Number(row.amount),
      date: row.date,
      status: row.status,
      remainingAmount: Number(row.remaining_amount)
    } as Receipt));
  },

  async createFinReceipt(receipt: Receipt): Promise<void> {
    try {
      await api.finance.createReceipt(receipt);
      return;
    } catch (apiErr) {
      console.warn('[API] api.finance.createReceipt failed, falling back to direct:', apiErr);
    }

    const row = {
      id: receipt.id,
      receipt_number: receipt.receiptNumber,
      customer_id: receipt.customerId,
      customer_name: receipt.customerName,
      amount: receipt.amount,
      date: receipt.date,
      status: receipt.status,
      remaining_amount: receipt.remainingAmount
    };
    const { error } = await supabase.from('fin_receipts').insert([row]);
    if (error) {
      console.error('[Supabase] createFinReceipt failed:', error);
      throw error;
    }
  },

  async upsertFinReceipts(receipts: Receipt[]): Promise<void> {
    try {
      await api.finance.upsertReceipts(receipts);
      return;
    } catch (apiErr) {
      console.warn('[API] api.finance.upsertReceipts failed, falling back to direct:', apiErr);
    }

    const rows = receipts.map(r => ({
      id: r.id,
      receipt_number: r.receiptNumber,
      customer_id: r.customerId,
      customer_name: r.customerName,
      amount: r.amount,
      date: r.date,
      status: r.status,
      remaining_amount: r.remainingAmount
    }));
    const { error } = await supabase.from('fin_receipts').upsert(rows);
    if (error) {
      console.error('[Supabase] upsertFinReceipts failed:', error);
      throw error;
    }
  },

  async getFinProformaRegister(): Promise<ProformaRecord[]> {
    try {
      const apiRecords = await api.finance.getProforma();
      if (apiRecords && apiRecords.length > 0) return apiRecords;
    } catch (apiErr) {
      console.warn('[API] api.finance.getProforma failed, falling back to direct:', apiErr);
    }

    const { data, error } = await supabase.from('fin_proforma_register').select('*').order('date', { ascending: false });
    if (error) {
      console.error('[Supabase] getFinProformaRegister failed:', error);
      return [];
    }
    return data.map(row => ({
      id: row.id,
      date: row.date,
      customerId: row.customer_id,
      customerName: row.customer_name,
      amount: Number(row.amount),
      period: row.period,
      invoiceNumber: row.invoice_number
    } as ProformaRecord));
  },

  async createFinProforma(record: ProformaRecord): Promise<void> {
    try {
      await api.finance.createProforma(record);
      return;
    } catch (apiErr) {
      console.warn('[API] api.finance.createProforma failed, falling back to direct:', apiErr);
    }

    const row = {
      id: record.id,
      date: record.date,
      customer_id: record.customerId,
      customer_name: record.customerName,
      amount: record.amount,
      period: record.period,
      invoice_number: record.invoiceNumber
    };
    const { error } = await supabase.from('fin_proforma_register').insert([row]);
    if (error) {
      console.error('[Supabase] createFinProforma failed:', error);
      throw error;
    }
  },

  async getFinFuelRequests(): Promise<FuelRequest[]> {
    try {
      const apiRequests = await api.finance.getFuelRequests();
      if (apiRequests && apiRequests.length > 0) return apiRequests;
    } catch (apiErr) {
      console.warn('[API] api.finance.getFuelRequests failed, falling back to direct:', apiErr);
    }

    const { data, error } = await supabase.from('fin_fuel_requests').select('*').order('date', { ascending: false });
    if (error) {
      console.error('[Supabase] getFinFuelRequests failed:', error);
      return [];
    }
    return data.map(row => ({
      id: row.id,
      deliveryNumber: row.delivery_number,
      customerId: row.customer_id,
      customerName: row.customer_name,
      date: row.date,
      quantityLiters: Number(row.quantity_liters),
      pricePerLiter: Number(row.price_per_liter),
      amount: Number(row.amount),
      aircraftReg: row.aircraft_reg,
      status: row.status,
      categorySector: row.category_sector,
      operator: row.operator,
      flightNumber: row.flight_number,
      aircraftType: row.aircraft_type,
      refuelTimePosition: row.refuel_time_position,
      refuelTimeCommence: row.refuel_time_commence,
      refuelTimeComplete: row.refuel_time_complete,
      memoLine: row.memo_line,
      currency: row.currency,
      circularRate: Number(row.circular_rate),
      discounts: Number(row.discounts),
      gst: Number(row.gst),
      transactionType: row.transaction_type,
      cogsAccount: row.cogs_account,
      invoiceNumber: row.invoice_number
    } as FuelRequest));
  },

  async createFinFuelRequest(request: FuelRequest): Promise<void> {
    try {
      await api.finance.createFuelRequest(request);
      return;
    } catch (apiErr) {
      console.warn('[API] api.finance.createFuelRequest failed, falling back to direct:', apiErr);
    }

    const row = {
      id: request.id,
      delivery_number: request.deliveryNumber,
      customer_id: request.customerId,
      customer_name: request.customerName,
      date: request.date,
      quantity_liters: request.quantityLiters,
      price_per_liter: request.pricePerLiter,
      amount: request.amount,
      aircraft_reg: request.aircraftReg,
      status: request.status,
      category_sector: request.categorySector,
      operator: request.operator,
      flight_number: request.flightNumber,
      aircraft_type: request.aircraftType,
      refuel_time_position: request.refuelTimePosition,
      refuel_time_commence: request.refuelTimeCommence,
      refuel_time_complete: request.refuelTimeComplete,
      memo_line: request.memoLine,
      currency: request.currency,
      circular_rate: request.circularRate,
      discounts: request.discounts,
      gst: request.gst,
      transaction_type: request.transactionType,
      cogs_account: request.cogsAccount,
      invoice_number: request.invoiceNumber || null
    };
    const { error } = await supabase.from('fin_fuel_requests').insert([row]);
    if (error) {
      console.error('[Supabase] createFinFuelRequest failed:', error);
      throw error;
    }
  },

  async updateFinFuelRequest(id: string, updates: Partial<FuelRequest>): Promise<void> {
    try {
      await api.finance.updateFuelRequest(id, updates);
      return;
    } catch (apiErr) {
      console.warn('[API] api.finance.updateFuelRequest failed, falling back to direct:', apiErr);
    }

    const row: Record<string, any> = {};
    if ('status' in updates) row.status = updates.status;
    if ('invoiceNumber' in updates) row.invoice_number = updates.invoiceNumber;

    const { error } = await supabase.from('fin_fuel_requests').update(row).eq('id', id);
    if (error) {
      console.error('[Supabase] updateFinFuelRequest failed:', error);
      throw error;
    }
  },

  async getFinVarianceLogs(): Promise<MonthEndVariance[]> {
    try {
      const apiVars = await api.finance.getVariances();
      if (apiVars && apiVars.length > 0) return apiVars;
    } catch (apiErr) {
      console.warn('[API] api.finance.getVariances failed, falling back to direct:', apiErr);
    }

    const { data, error } = await supabase.from('fin_variance_logs').select('*').order('month', { ascending: false });
    if (error) {
      console.error('[Supabase] getFinVarianceLogs failed:', error);
      return [];
    }
    return data.map(row => ({
      id: row.id,
      month: row.month,
      fuelType: row.fuel_type,
      fmsStockLiters: Number(row.fms_stock_liters),
      oracleStockLiters: Number(row.oracle_stock_liters),
      salesQuantityLiters: Number(row.sales_quantity_liters),
      variancePercentage: Number(row.variance_percentage),
      status: row.status,
      physicalCheckUploaded: row.physical_check_uploaded,
      notes: row.notes
    } as MonthEndVariance));
  },

  async createFinVarianceLog(log: MonthEndVariance): Promise<void> {
    try {
      await api.finance.createVariance(log);
      return;
    } catch (apiErr) {
      console.warn('[API] api.finance.createVariance failed, falling back to direct:', apiErr);
    }

    const row = {
      id: log.id,
      month: log.month,
      fuel_type: log.fuelType,
      fms_stock_liters: log.fmsStockLiters,
      oracle_stock_liters: log.oracleStockLiters,
      sales_quantity_liters: log.salesQuantityLiters,
      variance_percentage: log.variancePercentage,
      status: log.status,
      physical_check_uploaded: log.physicalCheckUploaded,
      notes: log.notes || null
    };
    const { error } = await supabase.from('fin_variance_logs').insert([row]);
    if (error) {
      console.error('[Supabase] createFinVarianceLog failed:', error);
      throw error;
    }
  },

  async updateFinVarianceLog(id: string, updates: Partial<MonthEndVariance>): Promise<void> {
    try {
      await api.finance.updateVariance(id, updates);
      return;
    } catch (apiErr) {
      console.warn('[API] api.finance.updateVariance failed, falling back to direct:', apiErr);
    }

    const row: Record<string, any> = {};
    if ('status' in updates) row.status = updates.status;
    if ('physicalCheckUploaded' in updates) row.physical_check_uploaded = updates.physicalCheckUploaded;
    if ('notes' in updates) row.notes = updates.notes;

    const { error } = await supabase.from('fin_variance_logs').update(row).eq('id', id);
    if (error) {
      console.error('[Supabase] updateFinVarianceLog failed:', error);
      throw error;
    }
  },

  async getFinProcurementPRs(): Promise<ProcurementPR[]> {
    try {
      const apiPRs = await api.finance.getProcurement();
      if (apiPRs && apiPRs.length > 0) return apiPRs;
    } catch (apiErr) {
      console.warn('[API] api.finance.getProcurement failed, falling back to direct:', apiErr);
    }

    const { data, error } = await supabase.from('fin_procurement_prs').select('*').order('date', { ascending: false });
    if (error) {
      console.error('[Supabase] getFinProcurementPRs failed:', error);
      return [];
    }
    return data.map(row => ({
      id: row.id,
      prNumber: row.pr_number,
      date: row.date,
      fuelType: row.fuel_type,
      quantityLiters: Number(row.quantity_liters),
      plattsRate: Number(row.platts_rate),
      fobValue: Number(row.fob_value),
      vendorInvoiceVerified: row.vendor_invoice_verified,
      poNumber: row.po_number,
      oracleInvoiceNumber: row.oracle_invoice_number,
      status: row.status
    } as ProcurementPR));
  },

  async createFinProcurementPR(pr: ProcurementPR): Promise<void> {
    try {
      await api.finance.createProcurement(pr);
      return;
    } catch (apiErr) {
      console.warn('[API] api.finance.createProcurement failed, falling back to direct:', apiErr);
    }

    const row = {
      id: pr.id,
      pr_number: pr.prNumber,
      date: pr.date,
      fuel_type: pr.fuelType,
      quantity_liters: pr.quantityLiters,
      platts_rate: pr.plattsRate,
      fob_value: pr.fobValue,
      vendor_invoice_verified: pr.vendorInvoiceVerified,
      po_number: pr.poNumber || null,
      oracle_invoice_number: pr.oracleInvoiceNumber || null,
      status: pr.status
    };
    const { error } = await supabase.from('fin_procurement_prs').insert([row]);
    if (error) {
      console.error('[Supabase] createFinProcurementPR failed:', error);
      throw error;
    }
  },

  async updateFinProcurementPR(id: string, updates: Partial<ProcurementPR>): Promise<void> {
    try {
      await api.finance.updateProcurement(id, updates);
      return;
    } catch (apiErr) {
      console.warn('[API] api.finance.updateProcurement failed, falling back to direct:', apiErr);
    }

    const row: Record<string, any> = {};
    if ('prNumber' in updates) row.pr_number = updates.prNumber;
    if ('date' in updates) row.date = updates.date;
    if ('fuelType' in updates) row.fuel_type = updates.fuelType;
    if ('quantityLiters' in updates) row.quantity_liters = updates.quantityLiters;
    if ('plattsRate' in updates) row.platts_rate = updates.plattsRate;
    if ('fobValue' in updates) row.fob_value = updates.fobValue;
    if ('status' in updates) row.status = updates.status;
    if ('vendorInvoiceVerified' in updates) row.vendor_invoice_verified = updates.vendorInvoiceVerified;
    if ('poNumber' in updates) row.po_number = updates.poNumber;
    if ('oracleInvoiceNumber' in updates) row.oracle_invoice_number = updates.oracleInvoiceNumber;

    const { error } = await supabase.from('fin_procurement_prs').update(row).eq('id', id);
    if (error) {
      console.error('[Supabase] updateFinProcurementPR failed:', error);
      throw error;
    }
  },

  async deleteFinProcurementPR(id: string): Promise<void> {
    try {
      await api.finance.deleteProcurement(id);
      return;
    } catch (apiErr) {
      console.warn('[API] api.finance.deleteProcurement failed, falling back to direct:', apiErr);
    }

    const { error } = await supabase.from('fin_procurement_prs').delete().eq('id', id);
    if (error) {
      console.error('[Supabase] deleteFinProcurementPR failed:', error);
      throw error;
    }
  },

  async getFinSurcharges(): Promise<SurchargeRecord[]> {
    try {
      const apiSur = await api.finance.getSurcharges();
      if (apiSur && apiSur.length > 0) return apiSur;
    } catch (apiErr) {
      console.warn('[API] api.finance.getSurcharges failed, falling back to direct:', apiErr);
    }

    const { data, error } = await supabase.from('fin_surcharges').select('*').order('date', { ascending: false });
    if (error) {
      console.error('[Supabase] getFinSurcharges failed:', error);
      return [];
    }
    return data.map(row => ({
      grnNumber: row.grn_number,
      originalValue: Number(row.original_value),
      surchargeAmount: Number(row.surcharge_amount),
      notes: row.notes,
      date: row.date
    } as SurchargeRecord));
  },

  async createFinSurcharge(surcharge: SurchargeRecord): Promise<void> {
    try {
      await api.finance.createSurcharge(surcharge);
      return;
    } catch (apiErr) {
      console.warn('[API] api.finance.createSurcharge failed, falling back to direct:', apiErr);
    }

    const row = {
      grn_number: surcharge.grnNumber,
      original_value: surcharge.originalValue,
      surcharge_amount: surcharge.surchargeAmount,
      notes: surcharge.notes,
      date: surcharge.date
    };
    const { error } = await supabase.from('fin_surcharges').insert([row]);
    if (error) {
      console.error('[Supabase] createFinSurcharge failed:', error);
      throw error;
    }
  },

  async getFinMpdSales(): Promise<MpdSale[]> {
    try {
      const apiSales = await api.finance.getMpdSales();
      if (apiSales && apiSales.length > 0) return apiSales;
    } catch (apiErr) {
      console.warn('[API] api.finance.getMpdSales failed, falling back to direct:', apiErr);
    }

    const { data, error } = await supabase.from('fin_mpd_sales').select('*').order('date', { ascending: false });
    if (error) {
      console.error('[Supabase] getFinMpdSales failed:', error);
      return [];
    }
    return data.map(row => ({
      id: row.id,
      deliveryNo: row.delivery_no,
      date: row.date,
      customerName: row.customer_name,
      operatorName: row.operator_name,
      regNo: row.reg_no,
      dieselLiters: Number(row.diesel_liters),
      petrolLiters: Number(row.petrol_liters),
      rateDiesel: Number(row.rate_diesel),
      ratePetrol: Number(row.rate_petrol),
      amountDiesel: Number(row.amount_diesel),
      amountPetrol: Number(row.amount_petrol),
      invoiceNumber: row.invoice_number,
      classification: row.classification,
      type: row.type,
      cogsAccount: row.cogs_account
    } as MpdSale));
  },

  async createFinMpdSale(sale: MpdSale): Promise<void> {
    try {
      await api.finance.createMpdSale(sale);
      return;
    } catch (apiErr) {
      console.warn('[API] api.finance.createMpdSale failed, falling back to direct:', apiErr);
    }

    const row = {
      id: sale.id,
      delivery_no: sale.deliveryNo,
      date: sale.date,
      customer_name: sale.customerName,
      operator_name: sale.operatorName,
      reg_no: sale.regNo,
      diesel_liters: sale.dieselLiters,
      petrol_liters: sale.petrolLiters,
      rate_diesel: sale.rateDiesel,
      rate_petrol: sale.ratePetrol,
      amount_diesel: sale.amountDiesel,
      amount_petrol: sale.amountPetrol,
      invoice_number: sale.invoiceNumber || null,
      classification: sale.classification,
      type: sale.type,
      cogs_account: sale.cogsAccount
    };
    const { error } = await supabase.from('fin_mpd_sales').insert([row]);
    if (error) {
      console.error('[Supabase] createFinMpdSale failed:', error);
      throw error;
    }
  },

  async getFinCustomsShipments(): Promise<CustomsShipment[]> {
    try {
      const apiCustoms = await api.finance.getCustoms();
      if (apiCustoms && apiCustoms.length > 0) return apiCustoms;
    } catch (apiErr) {
      console.warn('[API] api.finance.getCustoms failed, falling back to direct:', apiErr);
    }

    const { data, error } = await supabase.from('fin_customs_shipments').select('*').order('arrival_date', { ascending: false });
    if (error) {
      console.error('[Supabase] getFinCustomsShipments failed:', error);
      return [];
    }
    return data.map(row => ({
      id: row.id,
      shipmentNumber: row.shipment_number,
      bFormNumber: row.b_form_number,
      arrivalDate: row.arrival_date,
      quantityLiters: Number(row.quantity_liters),
      fobValue: Number(row.fob_value),
      conversionFactor: row.conversion_factor,
      metricTons: Number(row.metric_tons),
      dutyPaid: Number(row.duty_paid),
      royaltyRatePercent: Number(row.royalty_rate_percent),
      royaltyAmount: Number(row.royalty_amount)
    } as CustomsShipment));
  },

  async createFinCustomsShipment(shipment: CustomsShipment): Promise<void> {
    try {
      await api.finance.createCustoms(shipment);
      return;
    } catch (apiErr) {
      console.warn('[API] api.finance.createCustoms failed, falling back to direct:', apiErr);
    }

    const row = {
      id: shipment.id,
      shipment_number: shipment.shipmentNumber,
      b_form_number: shipment.bFormNumber,
      arrival_date: shipment.arrivalDate,
      quantity_liters: shipment.quantityLiters,
      fob_value: shipment.fobValue,
      conversion_factor: shipment.conversionFactor,
      metric_tons: shipment.metricTons,
      duty_paid: shipment.dutyPaid,
      royalty_rate_percent: shipment.royaltyRatePercent,
      royalty_amount: shipment.royaltyAmount
    };
    const { error } = await supabase.from('fin_customs_shipments').insert([row]);
    if (error) {
      console.error('[Supabase] createFinCustomsShipment failed:', error);
      throw error;
    }
  },

  async getExternalFlights(): Promise<any[]> {
    const CLOUD_RUN_URL = 'https://fms-bigquery-api-808402455416.us-central1.run.app';
    const CACHE_KEY = 'fms_external_flights_cache';
    
    const getCachedFlights = (): any[] => {
      try {
        const raw = localStorage.getItem(CACHE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
      } catch (e) {}
      return [];
    };

    const primaryUrl = `${this._bqBase()}/external-flights`;
    const fallbackUrl = `${CLOUD_RUN_URL}/external-flights`;

    const tryFetch = async (targetUrl: string): Promise<any[] | null> => {
      try {
        const headers = await this._bqAuthHeaders();
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 6000);
        const res = await fetch(targetUrl, { headers, cache: 'no-store', signal: controller.signal });
        clearTimeout(timeoutId);
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.flights) && data.flights.length > 0) {
            try {
              localStorage.setItem(CACHE_KEY, JSON.stringify(data.flights));
            } catch (err) {}
            return data.flights;
          }
        }
      } catch (err) {
        console.warn(`[BigQuery] Fetch from ${targetUrl} failed:`, (err as Error)?.message);
      }
      return null;
    };

    // 1. Try primary URL
    let flights = await tryFetch(primaryUrl);
    
    // 2. If primary failed and was not already CLOUD_RUN_URL, try direct Cloud Run
    if (!flights && primaryUrl !== fallbackUrl) {
      console.log('[BigQuery] Attempting fallback to Cloud Run external flights endpoint...');
      flights = await tryFetch(fallbackUrl);
    }

    // 3. If online fetches succeeded, return flights
    if (flights && flights.length > 0) {
      return flights;
    }

    // 4. If all network attempts failed, return cached flights
    const cached = getCachedFlights();
    if (cached.length > 0) {
      console.log(`[BigQuery] Returning ${cached.length} cached external flights.`);
      return cached;
    }

    return [];
  },

  // ── App Settings (Service Tank) ─────────────────────────────────────────────
  async getServiceTank(): Promise<string | null> {
    try {
      const tankId = await api.settings.getServiceTank();
      if (tankId !== undefined && tankId !== null) return tankId;
    } catch (e) {}

    const { data, error } = await supabase
      .from('app_settings')
      .select('value')
      .eq('key', 'service_tank')
      .maybeSingle();

    if (error) {
      console.warn('[Supabase] getServiceTank failed:', error);
      return null;
    }
    if (data && data.value && typeof data.value === 'object' && 'tankId' in data.value) {
      return (data.value as any).tankId;
    }
    return null;
  },

  async setServiceTank(tankId: string): Promise<void> {
    try {
      await api.settings.setServiceTank(tankId);
    } catch (apiErr) {
      console.warn('[API] api.settings.setServiceTank failed, falling back to direct:', apiErr);
      const { error } = await supabase.from('app_settings').upsert({
        key: 'service_tank',
        value: { tankId },
        updated_at: serverTimeService.getServerIso()
      });
      if (error) {
        console.error('[Supabase] setServiceTank failed:', error);
        throw error;
      }
    }
  },

  async getShipmentsPipeline(): Promise<ShipmentData[] | null> {
    try {
      const { data, error } = await supabase
        .from('app_settings')
        .select('value')
        .eq('key', 'tanker_shipments_pipeline')
        .maybeSingle();

      if (error) return null;
      if (data?.value && Array.isArray((data.value as any).shipments)) {
        return (data.value as any).shipments as ShipmentData[];
      }
      if (Array.isArray(data?.value)) {
        return data.value as ShipmentData[];
      }
      return null;
    } catch {
      return null;
    }
  },

  async saveShipmentsPipeline(shipments: ShipmentData[]): Promise<void> {
    try {
      const { error } = await supabase.from('app_settings').upsert({
        key: 'tanker_shipments_pipeline',
        value: { shipments, updatedAt: serverTimeService.getServerIso() },
        updated_at: serverTimeService.getServerIso()
      });
      if (error) {
        console.warn('[Supabase] saveShipmentsPipeline warning:', error.message);
      }
    } catch (e) {
      console.warn('[Supabase] saveShipmentsPipeline offline fallback:', e);
    }
  },

  async getForecastManualProjections(): Promise<any | null> {
    try {
      const { data, error } = await supabase
        .from('app_settings')
        .select('value')
        .eq('key', 'forecast_manual_projections')
        .maybeSingle();
      if (error || !data?.value) return null;
      return data.value;
    } catch {
      return null;
    }
  },

  async saveForecastManualProjections(config: any): Promise<void> {
    try {
      const { error } = await supabase.from('app_settings').upsert({
        key: 'forecast_manual_projections',
        value: { ...config, updatedAt: serverTimeService.getServerIso() },
        updated_at: serverTimeService.getServerIso()
      });
      if (error) {
        console.warn('[Supabase] saveForecastManualProjections warning:', error.message);
      }
    } catch (e) {
      console.warn('[Supabase] saveForecastManualProjections offline fallback:', e);
    }
  },

  subscribeToAppSettings(callback: (key: string, value: any) => void) {
    const channel = supabase
      .channel('app_settings-changes-' + serverTimeService.getServerEpochMs())
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'app_settings' },
        (payload: any) => {
          const row = payload.new;
          if (row && row.key) {
            callback(row.key, row.value);
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  },

  // ── Vessels (CRUD, Admin Panel) ──────────────────────────────────────────────
  subscribeToVessels(callback: (vessels: Vessel[]) => void) {
    const channel = supabase
      .channel('vessels-changes-' + serverTimeService.getServerEpochMs() + '-' + Math.floor(Math.random() * 1000))
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'vessels' },
        async () => {
          const vessels = await supabaseService.getVessels();
          callback(vessels);
        }
      )
      .subscribe();

    supabaseService.getVessels().then(callback);
    vesselCallbacks.add(callback);

    return () => {
      supabase.removeChannel(channel);
      vesselCallbacks.delete(callback);
    };
  },

  async getVessels(): Promise<Vessel[]> {
    try {
      const apiVessels = await api.vessels.getAll();
      if (apiVessels && apiVessels.length > 0) {
        localVessels = apiVessels;
        return localVessels;
      }
    } catch (apiErr) {
      console.warn('[API] api.vessels.getAll failed, checking direct query:', apiErr);
      const { data, error } = await supabase.from('vessels').select('*').order('name');
      if (error) {
        console.warn('[Supabase] getVessels failed:', error);
        return localVessels;
      }
      if (!data || data.length === 0) {
        return localVessels;
      }
      localVessels = data.map(row => ({
        id: row.id,
        name: row.name,
        imo: row.imo,
        flag: row.flag,
        status: row.status as 'active' | 'inactive',
        created_at: row.created_at
      }));
      return localVessels;
    }
    return localVessels;
  },

  async addVessel(vessel: Omit<Vessel, 'id' | 'created_at'>): Promise<void> {
    const newId = `vessel-${serverTimeService.getServerEpochMs()}`;
    const newVessel: Vessel = {
      id: newId,
      ...vessel,
    };
    localVessels.push(newVessel);
    triggerVesselCallbacks();

    try {
      await api.vessels.create(newVessel);
    } catch (apiErr) {
      console.warn('[API] api.vessels.create failed, falling back to direct:', apiErr);
      const row = {
        name: vessel.name,
        imo: vessel.imo || null,
        flag: vessel.flag || null,
        status: vessel.status,
      };
      const { error } = await supabase.from('vessels').insert([row]);
      if (error) {
        localVessels = localVessels.filter(v => v.id !== newId);
        triggerVesselCallbacks();
        console.error('[Supabase] addVessel failed:', error);
        throw error;
      }
    }
  },

  async updateVessel(id: string, updates: Partial<Omit<Vessel, 'id'>>): Promise<void> {
    const index = localVessels.findIndex(v => v.id === id);
    let original: Vessel | null = null;
    if (index !== -1) {
      original = { ...localVessels[index] };
      localVessels[index] = { ...localVessels[index], ...updates };
      triggerVesselCallbacks();
    }

    try {
      await api.vessels.update(id, updates);
    } catch (apiErr) {
      console.warn('[API] api.vessels.update failed, falling back to direct:', apiErr);
      const row: Record<string, any> = {};
      if ('name' in updates) row.name = updates.name;
      if ('imo' in updates) row.imo = updates.imo;
      if ('flag' in updates) row.flag = updates.flag;
      if ('status' in updates) row.status = updates.status;

      const { error } = await supabase.from('vessels').update(row).eq('id', id);
      if (error) {
        if (index !== -1 && original) {
          localVessels[index] = original;
          triggerVesselCallbacks();
        }
        console.error('[Supabase] updateVessel failed:', error);
        throw error;
      }
    }
  },

  async deleteVessel(id: string): Promise<void> {
    const index = localVessels.findIndex(v => v.id === id);
    let original: Vessel | null = null;
    if (index !== -1) {
      original = { ...localVessels[index] };
      localVessels.splice(index, 1);
      triggerVesselCallbacks();
    }

    try {
      await api.vessels.delete(id);
    } catch (apiErr) {
      console.warn('[API] api.vessels.delete failed, falling back to direct:', apiErr);
      const { error } = await supabase.from('vessels').delete().eq('id', id);
      if (error) {
        if (index !== -1 && original) {
          localVessels.splice(index, 0, original);
          triggerVesselCallbacks();
        }
        console.error('[Supabase] deleteVessel failed:', error);
        throw error;
      }
    }
  },

  // ── Airline & Aircraft Master DB ──────────────────────────────────────────────
  unmigratedTables: new Set<string>(['airlines', 'flight_master', 'aircraft_master']),

  async getAirlines(): Promise<AirlineMaster[]> {
    try {
      const apiAirlines = await api.master.getAirlines();
      if (apiAirlines && apiAirlines.length > 0) {
        await fmsDb.bulkPut('airlines', apiAirlines);
        return this.dedupeAirlines(apiAirlines);
      }
    } catch (apiErr) {
      console.warn('[API] api.master.getAirlines failed, checking direct Supabase/cache:', apiErr);
      if (!this.unmigratedTables.has('airlines')) {
        try {
          const { data, error } = await supabase.from('airlines').select('*').order('name');
          if (error) {
            if (error.code === 'PGRST205' || error.message?.includes('schema cache')) {
              this.unmigratedTables.add('airlines');
            }
          } else if (data && data.length > 0) {
            const result: AirlineMaster[] = data.map(row => ({
              id: row.id,
              name: row.name,
              iataCode: row.iata_code || undefined,
              icaoCode: row.icao_code || undefined,
              category: row.category || 'INT',
              isActive: row.is_active ?? true,
              createdAt: row.created_at,
              updatedAt: row.updated_at
            }));
            await fmsDb.bulkPut('airlines', result);
            return this.dedupeAirlines(result);
          }
        } catch (e) {
          this.unmigratedTables.add('airlines');
        }
      }
    }
    const cached = await fmsDb.getAll<AirlineMaster>('airlines');
    if (cached && cached.length > 0) return this.dedupeAirlines(cached);
    try {
      const raw = localStorage.getItem('fms_master_airlines');
      const parsed = raw ? JSON.parse(raw) : [];
      if (parsed && parsed.length > 0) return this.dedupeAirlines(parsed);
    } catch (e) {}

    // Auto-seed from bundled master dataset for initial cross-device load
    const masterDbData = (await import('./masterDbData.json')).default;
    await this.bulkSeedMasterDB(masterDbData as any[]);
    const freshlySeeded = await fmsDb.getAll<AirlineMaster>('airlines');
    return this.dedupeAirlines(freshlySeeded);
  },

  async clearMasterDB(): Promise<void> {
    try {
      localStorage.removeItem('fms_master_airlines');
      localStorage.removeItem('fms_master_flights');
      localStorage.removeItem('fms_master_aircrafts');
      const allA = await fmsDb.getAll<any>('airlines');
      for (const a of allA) await fmsDb.delete('airlines', a.id);
      const allF = await fmsDb.getAll<any>('flight_master');
      for (const f of allF) await fmsDb.delete('flight_master', f.id);
      const allAc = await fmsDb.getAll<any>('aircraft_master');
      for (const ac of allAc) await fmsDb.delete('aircraft_master', ac.id);
    } catch (e) {}
  },

  async bulkSeedMasterDB(airlineList: Array<MasterSeedAirline>): Promise<{ airlinesCount: number; flightsCount: number; aircraftsCount: number }> {
    await this.clearMasterDB();

    const airlinesToPut: AirlineMaster[] = [];
    const flightsToPut: FlightMaster[] = [];
    const aircraftsToPut: AircraftMaster[] = [];

    for (const item of airlineList) {
      const name = (item.airline_name || '').trim();
      if (!name) continue;
      const u = name.toUpperCase();

      // Rule 1: Exclude EXTRA / ADHOC, LOCAL SALES, OTHERS, MACL
      if (u.includes('EXTRA') || u.includes('ADHOC') || u.includes('LOCAL SALES') || u.includes('OTHERS') || u.includes('MALDIVES AIRPORTS') || u.includes('MACL')) continue;

      // Rule 2: Exclude anything with 0 Registered Aircrafts
      if (!item.aircrafts || item.aircrafts.length === 0) continue;

      const cat: 'INT' | 'DOM' = (item.category || 'INT').toUpperCase() === 'DOM' ? 'DOM' : 'INT';
      const cleanName = (u === 'MALDIVIAN DOMESTIC' || u.includes('ISLAND AVIATION') || u === 'IAS') ? 'Maldivian' : name;
      const airlineId = `airline-${cat.toLowerCase()}-${cleanName.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;

      airlinesToPut.push({
        id: airlineId,
        name: cleanName,
        iataCode: item.iata?.toUpperCase().trim() || undefined,
        icaoCode: item.icao?.toUpperCase().trim() || undefined,
        category: cat,
        isActive: true,
        createdAt: serverTimeService.getServerIso()
      });

      for (const fltNo of (item.flights || [])) {
        const cleanFlt = fltNo.trim().toUpperCase();
        if (!cleanFlt) continue;
        const flightId = `flt-${airlineId}-${cleanFlt}`;
        flightsToPut.push({
          id: flightId,
          airlineId,
          airlineName: cleanName,
          flightNumber: cleanFlt,
          isActive: true,
          createdAt: serverTimeService.getServerIso()
        });
      }

      for (const ac of (item.aircrafts || [])) {
        const reg = ac.aircraft_reg?.trim().toUpperCase();
        if (!reg) continue;
        const acId = `ac-${airlineId}-${reg.replace(/[^a-z0-9]/gi, '-')}`;
        aircraftsToPut.push({
          id: acId,
          airlineId,
          airlineName: cleanName,
          aircraftReg: reg,
          aircraftType: ac.aircraft_type || 'Unknown',
          isActive: true,
          createdAt: serverTimeService.getServerIso()
        });
      }
    }

    const dedupedAirlines = this.dedupeAirlines(airlinesToPut);
    const dedupedFlights = this.dedupeFlights(flightsToPut);
    const dedupedAircrafts = this.dedupeAircrafts(aircraftsToPut);

    await fmsDb.bulkPut('airlines', dedupedAirlines);
    await fmsDb.bulkPut('flight_master', dedupedFlights);
    await fmsDb.bulkPut('aircraft_master', dedupedAircrafts);

    try {
      localStorage.setItem('fms_master_airlines', JSON.stringify(dedupedAirlines));
      localStorage.setItem('fms_master_flights', JSON.stringify(dedupedFlights));
      localStorage.setItem('fms_master_aircrafts', JSON.stringify(dedupedAircrafts));
    } catch (e) {}

    // Attempt Supabase cloud batch upsert for central cross-device sync
    if (!this.unmigratedTables.has('airlines')) {
      try {
        const aRows = dedupedAirlines.map(a => ({
          id: a.id,
          name: a.name,
          iata_code: a.iataCode || null,
          icao_code: a.icaoCode || null,
          category: a.category || 'INT',
          is_active: a.isActive
        }));
        const { error: aErr } = await supabase.from('airlines').upsert(aRows);
        if (aErr && (aErr.code === 'PGRST205' || aErr.message?.includes('schema cache'))) {
          this.unmigratedTables.add('airlines');
        }
      } catch (e) {
        this.unmigratedTables.add('airlines');
      }
    }

    if (!this.unmigratedTables.has('flight_master')) {
      try {
        const fRows = dedupedFlights.map(f => ({
          id: f.id,
          airline_id: f.airlineId,
          airline_name: f.airlineName,
          flight_number: f.flightNumber,
          is_active: f.isActive
        }));
        const { error: fErr } = await supabase.from('flight_master').upsert(fRows);
        if (fErr && (fErr.code === 'PGRST205' || fErr.message?.includes('schema cache'))) {
          this.unmigratedTables.add('flight_master');
        }
      } catch (e) {
        this.unmigratedTables.add('flight_master');
      }
    }

    if (!this.unmigratedTables.has('aircraft_master')) {
      try {
        const acRows = dedupedAircrafts.map(ac => ({
          id: ac.id,
          airline_id: ac.airlineId,
          airline_name: ac.airlineName,
          aircraft_reg: ac.aircraftReg,
          aircraft_type: ac.aircraftType,
          is_active: ac.isActive
        }));
        const { error: acErr } = await supabase.from('aircraft_master').upsert(acRows);
        if (acErr && (acErr.code === 'PGRST205' || acErr.message?.includes('schema cache'))) {
          this.unmigratedTables.add('aircraft_master');
        }
      } catch (e) {
        this.unmigratedTables.add('aircraft_master');
      }
    }

    return {
      airlinesCount: dedupedAirlines.length,
      flightsCount: dedupedFlights.length,
      aircraftsCount: dedupedAircrafts.length
    };
  },

  async syncMasterDBFromBigQuery(force = true, startDate = MASTER_DB_START_DATE): Promise<{
    airlinesCount: number;
    flightsCount: number;
    aircraftsCount: number;
    scannedRecords: number;
    source: 'bigquery' | 'fallback';
  }> {
    let airlineList: MasterSeedAirline[] = [];
    let scannedRecords = 0;
    let source: 'bigquery' | 'fallback' = 'bigquery';

    try {
      const res = await api.master.getBigQueryMasterRecords(force, startDate);
      const records = Array.isArray(res?.records) ? res.records : [];
      // Only ingest live rows if the deployed API honored the requested startDate filter
      if (res?.startDate === startDate && records.length > 0) {
        airlineList = buildMasterAirlinesFromBigQueryRecords(records, {
          minRecordCount: 0
        });
        scannedRecords = Number(res.totalLogRecords || res.totalFlightRows || 0);
      }
    } catch (apiErr) {
      console.warn('[MasterDB] Live BigQuery sync failed, falling back to bundled 2025+ dataset:', apiErr);
    }

    if (airlineList.length === 0) {
      source = 'fallback';
      const masterDbData = (await import('./masterDbData.json')).default as MasterSeedAirline[];
      airlineList = masterDbData;
      try {
        const summary = await api.master.getBigQueryMasterSummary(false, startDate);
        scannedRecords = Number(summary.totalLogRecords || summary.totalFlightRows || 0);
      } catch (_) {}
      if (!scannedRecords) {
        scannedRecords = masterDbData.reduce((sum, a) => sum + Number(a.recordCount || 0), 0);
      }
    }

    const stats = await this.bulkSeedMasterDB(airlineList);
    return {
      ...stats,
      scannedRecords,
      source
    };
  },

  dedupeAirlines(list: AirlineMaster[]): AirlineMaster[] {
    const map = new Map<string, AirlineMaster>();
    for (const item of list) {
      let name = item.name.trim();
      const u = name.toUpperCase();
      if (u === 'MALDIVIAN DOMESTIC' || u.includes('ISLAND AVIATION') || u === 'IAS') name = 'Maldivian';
      if (u.includes('FLYME') || u.includes('VILLA AIR')) name = 'Villa Air';
      const cat = (item.category || 'INT').toUpperCase();
      const key = `${cat}|${name.toUpperCase()}`;
      if (!map.has(key)) {
        map.set(key, { ...item, name });
      }
    }
    return Array.from(map.values());
  },

  async addAirline(name: string, iataCode?: string, icaoCode?: string, category: 'INT' | 'DOM' = 'INT'): Promise<AirlineMaster> {
    const cleanName = name.trim();
    const existing = await this.getAirlines();
    const existingItem = existing.find(a => a.name.toUpperCase() === cleanName.toUpperCase());

    if (existingItem) {
      const updated = {
        ...existingItem,
        iataCode: iataCode?.toUpperCase().trim() || existingItem.iataCode,
        icaoCode: icaoCode?.toUpperCase().trim() || existingItem.icaoCode,
        category: category || existingItem.category || 'INT'
      };
      await this.updateAirline(existingItem.id, updated);
      return updated;
    }

    try {
      const { airline } = await api.master.createAirline({
        name: cleanName,
        iataCode: iataCode?.toUpperCase().trim(),
        icaoCode: icaoCode?.toUpperCase().trim(),
        category,
        isActive: true
      });
      await fmsDb.put('airlines', airline);
      const updatedList = this.dedupeAirlines([...existing, airline]);
      try { localStorage.setItem('fms_master_airlines', JSON.stringify(updatedList)); } catch (e) {}
      return airline;
    } catch (apiErr) {
      console.warn('[API] api.master.createAirline failed, falling back to direct:', apiErr);
      const row = {
        name: cleanName,
        iata_code: iataCode?.toUpperCase().trim() || null,
        icao_code: icaoCode?.toUpperCase().trim() || null,
        category: category,
        is_active: true
      };

      if (!this.unmigratedTables.has('airlines')) {
        try {
          const { data, error } = await supabase.from('airlines').insert([row]).select().single();
          if (error) {
            if (error.code === 'PGRST205' || error.message?.includes('schema cache')) {
              this.unmigratedTables.add('airlines');
            }
          } else if (data) {
            const created: AirlineMaster = {
              id: data.id,
              name: data.name,
              iataCode: data.iata_code || undefined,
              icaoCode: data.icao_code || undefined,
              category: data.category || category,
              isActive: data.is_active,
              createdAt: data.created_at,
              updatedAt: data.updated_at
            };
            await fmsDb.put('airlines', created);
            return created;
          }
        } catch (e) {
          this.unmigratedTables.add('airlines');
        }
      }

      // Local Fallback
      const created: AirlineMaster = {
        id: `airline-${cleanName.toLowerCase().replace(/[^a-z0-9]/g, '-')}`,
        name: cleanName,
        iataCode: iataCode?.toUpperCase().trim() || undefined,
        icaoCode: icaoCode?.toUpperCase().trim() || undefined,
        category: category,
        isActive: true,
        createdAt: serverTimeService.getServerIso()
      };
      await fmsDb.put('airlines', created);
      const updatedList = this.dedupeAirlines([...existing, created]);
      try { localStorage.setItem('fms_master_airlines', JSON.stringify(updatedList)); } catch (e) {}
      return created;
    }
  },

  async updateAirline(id: string, updates: Partial<AirlineMaster>): Promise<void> {
    try {
      await api.master.updateAirline(id, updates);
    } catch (apiErr) {
      console.warn('[API] api.master.updateAirline failed, falling back to direct:', apiErr);
      if (!this.unmigratedTables.has('airlines')) {
        const row: Record<string, any> = {};
        if ('name' in updates && updates.name) row.name = updates.name.trim();
        if ('iataCode' in updates) row.iata_code = updates.iataCode?.toUpperCase().trim() || null;
        if ('icaoCode' in updates) row.icao_code = updates.icaoCode?.toUpperCase().trim() || null;
        if ('category' in updates) row.category = updates.category;
        if ('isActive' in updates) row.is_active = updates.isActive;

        try {
          const { error } = await supabase.from('airlines').update(row).eq('id', id);
          if (error && (error.code === 'PGRST205' || error.message?.includes('schema cache'))) {
            this.unmigratedTables.add('airlines');
          }
        } catch (e) {
          this.unmigratedTables.add('airlines');
        }
      }
    }

    const existing = await this.getAirlines();
    const idx = existing.findIndex(a => a.id === id || a.name.toUpperCase() === (updates.name || '').toUpperCase());
    if (idx !== -1) {
      existing[idx] = { ...existing[idx], ...updates };
      await fmsDb.put('airlines', existing[idx]);
      try { localStorage.setItem('fms_master_airlines', JSON.stringify(existing)); } catch (e) {}
    }
  },

  async deleteAirline(id: string): Promise<void> {
    try {
      await api.master.deleteAirline(id);
    } catch (apiErr) {
      console.warn('[API] api.master.deleteAirline failed, falling back to direct:', apiErr);
      if (!this.unmigratedTables.has('airlines')) {
        try {
          await supabase.from('airlines').delete().eq('id', id);
        } catch (e) {}
      }
    }
    await fmsDb.delete('airlines', id);
    const existing = await this.getAirlines();
    const filtered = existing.filter(a => a.id !== id);
    try { localStorage.setItem('fms_master_airlines', JSON.stringify(filtered)); } catch (e) {}
  },

  async getFlightMaster(): Promise<FlightMaster[]> {
    try {
      const apiFlights = await api.master.getFlights();
      if (apiFlights && apiFlights.length > 0) {
        await fmsDb.bulkPut('flight_master', apiFlights);
        return this.dedupeFlights(apiFlights);
      }
    } catch (apiErr) {
      console.warn('[API] api.master.getFlights failed, checking direct query:', apiErr);
      if (!this.unmigratedTables.has('flight_master')) {
        try {
          const { data, error } = await supabase.from('flight_master').select('*').order('flight_number');
          if (error) {
            if (error.code === 'PGRST205' || error.message?.includes('schema cache')) {
              this.unmigratedTables.add('flight_master');
            }
          } else if (data && data.length > 0) {
            const result: FlightMaster[] = data.map(row => ({
              id: row.id,
              airlineId: row.airline_id,
              airlineName: row.airline_name,
              flightNumber: row.flight_number,
              route: row.route || undefined,
              isActive: row.is_active ?? true,
              createdAt: row.created_at,
              updatedAt: row.updated_at
            }));
            await fmsDb.bulkPut('flight_master', result);
            return this.dedupeFlights(result);
          }
        } catch (e) {
          this.unmigratedTables.add('flight_master');
        }
      }
    }
    const cached = await fmsDb.getAll<FlightMaster>('flight_master');
    if (cached && cached.length > 0) return this.dedupeFlights(cached);
    try {
      const raw = localStorage.getItem('fms_master_flights');
      return this.dedupeFlights(raw ? JSON.parse(raw) : []);
    } catch (e) {
      return [];
    }
  },

  dedupeFlights(list: FlightMaster[]): FlightMaster[] {
    const map = new Map<string, FlightMaster>();
    for (const item of list) {
      let airlineName = item.airlineName.trim();
      const u = airlineName.toUpperCase();
      if (u === 'MALDIVIAN DOMESTIC' || u.includes('ISLAND AVIATION') || u === 'IAS') airlineName = 'Maldivian';
      if (u.includes('FLYME') || u.includes('VILLA AIR')) airlineName = 'Villa Air';
      const key = `${item.airlineId || airlineName.toUpperCase()}|${item.flightNumber.trim().toUpperCase()}`;
      if (!map.has(key)) map.set(key, { ...item, airlineName });
    }
    return Array.from(map.values());
  },

  async addFlightMaster(airlineId: string, airlineName: string, flightNumber: string, route?: string): Promise<FlightMaster> {
    const cleanFlt = flightNumber.toUpperCase().trim();
    const cleanAirline = airlineName.trim();
    const existing = await this.getFlightMaster();
    const existingItem = existing.find(f => f.airlineName.toUpperCase() === cleanAirline.toUpperCase() && f.flightNumber.toUpperCase() === cleanFlt);

    if (existingItem) {
      const updated = {
        ...existingItem,
        route: route?.trim() || existingItem.route
      };
      await this.updateFlightMaster(existingItem.id, updated);
      return updated;
    }

    try {
      const { flight } = await api.master.createFlight({
        airlineId,
        airlineName: cleanAirline,
        flightNumber: cleanFlt,
        route: route?.trim(),
        isActive: true
      });
      await fmsDb.put('flight_master', flight);
      const updatedList = this.dedupeFlights([...existing, flight]);
      try { localStorage.setItem('fms_master_flights', JSON.stringify(updatedList)); } catch (e) {}
      return flight;
    } catch (apiErr) {
      console.warn('[API] api.master.createFlight failed, falling back to direct:', apiErr);
      const row = {
        airline_id: airlineId,
        airline_name: cleanAirline,
        flight_number: cleanFlt,
        route: route?.trim() || null,
        is_active: true
      };

      if (!this.unmigratedTables.has('flight_master')) {
        try {
          const { data, error } = await supabase.from('flight_master').insert([row]).select().single();
          if (error) {
            if (error.code === 'PGRST205' || error.message?.includes('schema cache')) {
              this.unmigratedTables.add('flight_master');
            }
          } else if (data) {
            const created: FlightMaster = {
              id: data.id,
              airlineId: data.airline_id,
              airlineName: data.airline_name,
              flightNumber: data.flight_number,
              route: data.route || undefined,
              isActive: data.is_active,
              createdAt: data.created_at,
              updatedAt: data.updated_at
            };
            await fmsDb.put('flight_master', created);
            return created;
          }
        } catch (e) {
          this.unmigratedTables.add('flight_master');
        }
      }

      // Local Fallback
      const created: FlightMaster = {
        id: `flt-${cleanAirline.toLowerCase().replace(/[^a-z0-9]/g, '-')}-${cleanFlt.toLowerCase()}`,
        airlineId,
        airlineName: cleanAirline,
        flightNumber: cleanFlt,
        route: route?.trim() || undefined,
        isActive: true,
        createdAt: serverTimeService.getServerIso()
      };
      await fmsDb.put('flight_master', created);
      const updatedList = this.dedupeFlights([...existing, created]);
      try { localStorage.setItem('fms_master_flights', JSON.stringify(updatedList)); } catch (e) {}
      return created;
    }
  },

  async updateFlightMaster(id: string, updates: Partial<FlightMaster>): Promise<void> {
    try {
      await api.master.updateFlight(id, updates);
    } catch (apiErr) {
      console.warn('[API] api.master.updateFlight failed, falling back to direct:', apiErr);
      if (!this.unmigratedTables.has('flight_master')) {
        const row: Record<string, any> = {};
        if ('flightNumber' in updates && updates.flightNumber) row.flight_number = updates.flightNumber.toUpperCase().trim();
        if ('route' in updates) row.route = updates.route?.trim() || null;
        if ('isActive' in updates) row.is_active = updates.isActive;

        try {
          const { error } = await supabase.from('flight_master').update(row).eq('id', id);
          if (error && (error.code === 'PGRST205' || error.message?.includes('schema cache'))) {
            this.unmigratedTables.add('flight_master');
          }
        } catch (e) {
          this.unmigratedTables.add('flight_master');
        }
      }
    }

    const existing = await this.getFlightMaster();
    const idx = existing.findIndex(f => f.id === id);
    if (idx !== -1) {
      existing[idx] = { ...existing[idx], ...updates };
      await fmsDb.put('flight_master', existing[idx]);
      try { localStorage.setItem('fms_master_flights', JSON.stringify(existing)); } catch (e) {}
    }
  },

  async deleteFlightMaster(id: string): Promise<void> {
    try {
      await api.master.deleteFlight(id);
    } catch (apiErr) {
      console.warn('[API] api.master.deleteFlight failed, falling back to direct:', apiErr);
      if (!this.unmigratedTables.has('flight_master')) {
        try {
          await supabase.from('flight_master').delete().eq('id', id);
        } catch (e) {}
      }
    }
    await fmsDb.delete('flight_master', id);
    const existing = await this.getFlightMaster();
    const filtered = existing.filter(f => f.id !== id);
    try { localStorage.setItem('fms_master_flights', JSON.stringify(filtered)); } catch (e) {}
  },

  async getAircraftMaster(): Promise<AircraftMaster[]> {
    try {
      const apiAircraft = await api.master.getAircraft();
      if (apiAircraft && apiAircraft.length > 0) {
        await fmsDb.bulkPut('aircraft_master', apiAircraft);
        return this.dedupeAircrafts(apiAircraft);
      }
    } catch (apiErr) {
      console.warn('[API] api.master.getAircraft failed, checking direct query:', apiErr);
      if (!this.unmigratedTables.has('aircraft_master')) {
        try {
          const { data, error } = await supabase.from('aircraft_master').select('*').order('aircraft_reg');
          if (error) {
            if (error.code === 'PGRST205' || error.message?.includes('schema cache')) {
              this.unmigratedTables.add('aircraft_master');
            }
          } else if (data && data.length > 0) {
            const result: AircraftMaster[] = data.map(row => ({
              id: row.id,
              airlineId: row.airline_id,
              airlineName: row.airline_name,
              aircraftReg: row.aircraft_reg,
              aircraftType: row.aircraft_type,
              isActive: row.is_active ?? true,
              createdAt: row.created_at,
              updatedAt: row.updated_at
            }));
            await fmsDb.bulkPut('aircraft_master', result);
            return this.dedupeAircrafts(result);
          }
        } catch (e) {
          this.unmigratedTables.add('aircraft_master');
        }
      }
    }
    const cached = await fmsDb.getAll<AircraftMaster>('aircraft_master');
    if (cached && cached.length > 0) return this.dedupeAircrafts(cached);
    try {
      const raw = localStorage.getItem('fms_master_aircrafts');
      return this.dedupeAircrafts(raw ? JSON.parse(raw) : []);
    } catch (e) {
      return [];
    }
  },

  dedupeAircrafts(list: AircraftMaster[]): AircraftMaster[] {
    const map = new Map<string, AircraftMaster>();
    for (const item of list) {
      let airlineName = item.airlineName.trim();
      const u = airlineName.toUpperCase();
      if (u === 'MALDIVIAN DOMESTIC' || u.includes('ISLAND AVIATION') || u === 'IAS') airlineName = 'Maldivian';
      if (u.includes('FLYME') || u.includes('VILLA AIR')) airlineName = 'Villa Air';
      const key = `${item.airlineId || airlineName.toUpperCase()}|${item.aircraftReg.trim().toUpperCase()}`;
      if (!map.has(key)) map.set(key, { ...item, airlineName });
    }
    return Array.from(map.values());
  },

  async addAircraftMaster(airlineId: string, airlineName: string, aircraftReg: string, aircraftType: string): Promise<AircraftMaster> {
    const cleanReg = aircraftReg.toUpperCase().trim();
    const cleanType = aircraftType.trim();
    const cleanAirline = airlineName.trim();
    const existing = await this.getAircraftMaster();
    const existingItem = existing.find(a => a.aircraftReg.toUpperCase() === cleanReg);

    if (existingItem) {
      const updated = {
        ...existingItem,
        aircraftType: cleanType,
        airlineName: cleanAirline
      };
      await this.updateAircraftMaster(existingItem.id, updated);
      return updated;
    }

    try {
      const { aircraft } = await api.master.createAircraft({
        airlineId,
        airlineName: cleanAirline,
        aircraftReg: cleanReg,
        aircraftType: cleanType,
        isActive: true
      });
      await fmsDb.put('aircraft_master', aircraft);
      const updatedList = this.dedupeAircrafts([...existing, aircraft]);
      try { localStorage.setItem('fms_master_aircrafts', JSON.stringify(updatedList)); } catch (e) {}
      return aircraft;
    } catch (apiErr) {
      console.warn('[API] api.master.createAircraft failed, falling back to direct:', apiErr);
      const row = {
        airline_id: airlineId,
        airline_name: cleanAirline,
        aircraft_reg: cleanReg,
        aircraft_type: cleanType,
        is_active: true
      };

      if (!this.unmigratedTables.has('aircraft_master')) {
        try {
          const { data, error } = await supabase.from('aircraft_master').insert([row]).select().single();
          if (error) {
            if (error.code === 'PGRST205' || error.message?.includes('schema cache')) {
              this.unmigratedTables.add('aircraft_master');
            }
          } else if (data) {
            const created: AircraftMaster = {
              id: data.id,
              airlineId: data.airline_id,
              airlineName: data.airline_name,
              aircraftReg: data.aircraft_reg,
              aircraftType: data.aircraft_type,
              isActive: data.is_active,
              createdAt: data.created_at,
              updatedAt: data.updated_at
            };
            await fmsDb.put('aircraft_master', created);
            return created;
          }
        } catch (e) {
          this.unmigratedTables.add('aircraft_master');
        }
      }

      // Local Fallback
      const created: AircraftMaster = {
        id: `ac-${cleanReg.toLowerCase().replace(/[^a-z0-9]/g, '-')}`,
        airlineId,
        airlineName: cleanAirline,
        aircraftReg: cleanReg,
        aircraftType: cleanType,
        isActive: true,
        createdAt: serverTimeService.getServerIso()
      };
      await fmsDb.put('aircraft_master', created);
      const updatedList = this.dedupeAircrafts([...existing, created]);
      try { localStorage.setItem('fms_master_aircrafts', JSON.stringify(updatedList)); } catch (e) {}
      return created;
    }
  },

  async updateAircraftMaster(id: string, updates: Partial<AircraftMaster>): Promise<void> {
    try {
      await api.master.updateAircraft(id, updates);
    } catch (apiErr) {
      console.warn('[API] api.master.updateAircraft failed, falling back to direct:', apiErr);
      if (!this.unmigratedTables.has('aircraft_master')) {
        const row: Record<string, any> = {};
        if ('aircraftReg' in updates && updates.aircraftReg) row.aircraft_reg = updates.aircraftReg.toUpperCase().trim();
        if ('aircraftType' in updates && updates.aircraftType) row.aircraft_type = updates.aircraftType.trim();
        if ('isActive' in updates) row.is_active = updates.isActive;

        try {
          const { error } = await supabase.from('aircraft_master').update(row).eq('id', id);
          if (error && (error.code === 'PGRST205' || error.message?.includes('schema cache'))) {
            this.unmigratedTables.add('aircraft_master');
          }
        } catch (e) {
          this.unmigratedTables.add('aircraft_master');
        }
      }
    }

    const existing = await this.getAircraftMaster();
    const idx = existing.findIndex(a => a.id === id);
    if (idx !== -1) {
      existing[idx] = { ...existing[idx], ...updates };
      await fmsDb.put('aircraft_master', existing[idx]);
      try { localStorage.setItem('fms_master_aircrafts', JSON.stringify(existing)); } catch (e) {}
    }
  },

  async deleteAircraftMaster(id: string): Promise<void> {
    try {
      await api.master.deleteAircraft(id);
    } catch (apiErr) {
      console.warn('[API] api.master.deleteAircraft failed, falling back to direct:', apiErr);
      if (!this.unmigratedTables.has('aircraft_master')) {
        try {
          await supabase.from('aircraft_master').delete().eq('id', id);
        } catch (e) {}
      }
    }
    await fmsDb.delete('aircraft_master', id);
    const existing = await this.getAircraftMaster();
    const filtered = existing.filter(a => a.id !== id);
    try { localStorage.setItem('fms_master_aircrafts', JSON.stringify(filtered)); } catch (e) {}
  },

  async getMasterDBHierarchy(): Promise<AirlineHierarchyNode[]> {
    try {
      const hierarchy = await api.master.getHierarchy();
      if (hierarchy && hierarchy.length > 0) {
        return hierarchy;
      }
    } catch (e) {}

    const [rawAirlines, rawFlights, rawAircrafts] = await Promise.all([
      this.getAirlines(),
      this.getFlightMaster(),
      this.getAircraftMaster()
    ]);

    const airlines = this.dedupeAirlines(rawAirlines);
    const flights = this.dedupeFlights(rawFlights);
    const aircrafts = this.dedupeAircrafts(rawAircrafts);

    const hierarchy: AirlineHierarchyNode[] = airlines.map(airline => {
      const airlineFlights = flights.filter(
        f => f.airlineId === airline.id || (!f.airlineId && f.airlineName.toLowerCase() === airline.name.toLowerCase())
      );
      const airlineAircrafts = aircrafts.filter(
        a => a.airlineId === airline.id || (!a.airlineId && a.airlineName.toLowerCase() === airline.name.toLowerCase())
      );

      return {
        airline,
        flights: this.dedupeFlights(airlineFlights),
        aircrafts: this.dedupeAircrafts(airlineAircrafts)
      };
    });

    return hierarchy;
  },

  // ── International Flight Schedules ──────────────────────────────────────────
  normalizeInternationalSchedulesList(list: InternationalSchedule[]): InternationalSchedule[] {
    const todayMvt = serverTimeService.getServerDate();

    const normalizeSchedule = (sch: InternationalSchedule): InternationalSchedule => {
      const depFlt = scheduleImportService.parseMaclDepartureFlightNo(sch.flightNumber);
      const normalizedAirline = scheduleImportService.normalizeAirlineName(sch.airlineName);
      const normalizedAc = scheduleImportService.normalizeAircraftType(sch.aircraftType);
      const normalizedCode = (sch.airlineCode && sch.airlineCode.trim().length >= 2)
        ? sch.airlineCode.trim().toUpperCase()
        : extractIataAirlineCode(depFlt);

      // Authoritative destination-first INT / DOM classification (overrides stale airline-based DB flags)
      const resolvedDomestic = isRouteDomestic({
        origin: sch.origin,
        destination: sch.destination,
        isDomestic: sch.isDomestic,
        flightNumber: depFlt,
        airlineName: normalizedAirline,
      });

      const routeStr = `${sch.origin || ''}-${sch.destination || ''}`;
      const backlogHist = lookupHistoricalBacklogUplift(depFlt, normalizedAc, normalizedCode);
      const estUplift = backlogHist && backlogHist.liters > 0
        ? backlogHist.liters
        : scheduleImportService.estimateUpliftByRouteAndAircraft(
            0,
            normalizedAc,
            routeStr,
            resolvedDomestic
          );

      const updatedUplift = backlogHist && backlogHist.liters > 0
        ? backlogHist.liters
        : (!sch.estimatedUpliftLiters || sch.estimatedUpliftLiters === 40000 || (Boolean(sch.isDomestic) && !resolvedDomestic))
        ? estUplift
        : sch.estimatedUpliftLiters;

      const normFrom = sch.effectiveFrom ? sch.effectiveFrom.split('T')[0] : '2026-03-29';
      let normTo = sch.effectiveTo ? sch.effectiveTo.split('T')[0] : '';
      // Preserve single-day slots (normTo === normFrom); only repair empty or inverted dates
      if (!normTo || normTo < normFrom) {
        normTo = normFrom >= '2026-10-25' ? '2027-03-27' : '2026-10-24';
      }

      // Automatically deactivate schedules whose validity period has expired as of today (MVT)
      const autoActive = isScheduleExpired({ effectiveTo: normTo }, todayMvt) ? false : sch.isActive;

      let daysOfWk: number[] = [1, 2, 3, 4, 5, 6, 7];
      if (Array.isArray(sch.daysOfWeek)) {
        const parsedNums = sch.daysOfWeek.map(d => Number(d)).filter(n => !isNaN(n) && n >= 1 && n <= 7);
        if (parsedNums.length > 0) daysOfWk = parsedNums;
      } else if (typeof sch.daysOfWeek === 'string' || typeof sch.daysOfWeek === 'number') {
        daysOfWk = scheduleImportService.parseDaysOfOps(sch.daysOfWeek);
      }

      return {
        ...sch,
        flightNumber: depFlt,
        airlineCode: normalizedCode,
        airlineName: normalizedAirline,
        aircraftType: normalizedAc,
        isDomestic: resolvedDomestic,
        isActive: autoActive,
        daysOfWeek: daysOfWk,
        estimatedUpliftLiters: updatedUplift,
        effectiveFrom: normFrom,
        effectiveTo: normTo
      };
    };

    // Drop only the legacy seeded mocks (intl-sch-101 / dom-sch-101 style), never real epoch-based ids
    const userSchedules = (list || [])
      .filter(s => s && !/^(intl|dom)-sch-1\d{2}$/.test(String(s.id || '')))
      .map(normalizeSchedule);

    const uniqueMap = new Map<string, InternationalSchedule>();
    for (const s of userSchedules) {
      const key = `${s.flightNumber}|${s.origin}|${s.destination}|${s.sta}|${s.std}|${s.daysOfWeek.join(',')}|${s.effectiveFrom}|${s.effectiveTo}`;
      if (!uniqueMap.has(key)) uniqueMap.set(key, s);
    }
    return Array.from(uniqueMap.values());
  },

  async cacheInternationalSchedulesLocally(list: InternationalSchedule[]): Promise<void> {
    try {
      localStorage.removeItem('fms_intl_schedules_cleared');
      await fmsDb.clear('international_schedules');
      if (list.length > 0) {
        await fmsDb.bulkPut('international_schedules', list);
      }
      localStorage.setItem('fms_intl_schedules', JSON.stringify(list));
    } catch (e) {}
  },

  /**
   * Persists the authoritative schedule snapshot to Supabase `app_settings` (`master_schedules`)
   * so EVERY connected device (desktop, tablet, mobile) receives instant realtime updates
   * even if the backend API is offline or `international_schedules` has restricted RLS/missing table.
   */
  async syncMasterSchedulesSnapshot(schedules: InternationalSchedule[], cleared = false): Promise<boolean> {
    try {
      const iso = serverTimeService.getServerIso();
      const version = serverTimeService.getServerEpochMs();
      const { error } = await supabase.from('app_settings').upsert({
        key: 'master_schedules',
        value: {
          schedules,
          cleared,
          version,
          updatedAt: iso,
        },
        updated_at: iso,
      });
      if (error) {
        console.warn('[Schedules] app_settings master_schedules upsert error:', error.message);
        return false;
      }
      return true;
    } catch (e) {
      console.warn('[Schedules] app_settings master_schedules sync failed:', e);
      return false;
    }
  },

  async getInternationalSchedules(): Promise<InternationalSchedule[]> {
    // ── 1. SERVER IS THE SOURCE OF TRUTH (shared by every device) ──
    let remoteList: InternationalSchedule[] | null = null;
    try {
      const fromApi = await api.schedules.getAll();
      if (Array.isArray(fromApi) && fromApi.length > 0) {
        remoteList = fromApi;
      }
    } catch (apiErr) {
      console.warn('[API] api.schedules.getAll failed, trying direct Supabase:', apiErr);
    }

    if (remoteList === null) {
      try {
        const { data, error } = await supabase.from('international_schedules').select('*');
        if (!error && Array.isArray(data) && data.length > 0) {
          remoteList = data.map(scheduleRowToModel);
        }
      } catch (e) {}
    }

    // Always check `app_settings` (`master_schedules`) if table was empty/unreachable OR to honor cross-device snapshot/clear
    try {
      const { data: settingsRow, error: settingsErr } = await supabase
        .from('app_settings')
        .select('value')
        .eq('key', 'master_schedules')
        .maybeSingle();

      if (!settingsErr && settingsRow?.value && Array.isArray(settingsRow.value.schedules)) {
        const snapSchedules: InternationalSchedule[] = settingsRow.value.schedules;
        if (settingsRow.value.cleared === true && snapSchedules.length === 0) {
          remoteList = [];
        } else if (snapSchedules.length > 0 && (remoteList === null || remoteList.length === 0)) {
          remoteList = snapSchedules;
        }
      }
    } catch (e) {}

    if (remoteList !== null) {
      const list = this.normalizeInternationalSchedulesList(remoteList);
      await this.cacheInternationalSchedulesLocally(list);
      return list;
    }

    // ── 2. OFFLINE FALLBACK ONLY (all cloud sources unreachable) ──
    try {
      const local = await fmsDb.getAll<InternationalSchedule>('international_schedules');
      if (local && local.length > 0) return this.normalizeInternationalSchedulesList(local);
    } catch (e) {}

    try {
      const stored = localStorage.getItem('fms_intl_schedules');
      if (stored) {
        const parsed: InternationalSchedule[] = JSON.parse(stored);
        return this.normalizeInternationalSchedulesList(parsed);
      }
    } catch (e) {}

    return [];
  },

  async saveInternationalSchedule(sch: InternationalSchedule): Promise<void> {
    let tableSaved = false;
    try {
      await api.schedules.save(sch);
      tableSaved = true;
    } catch (apiErr) {
      console.warn('[API] api.schedules.save failed, trying direct Supabase:', apiErr);
    }
    if (!tableSaved) {
      try {
        const { error } = await supabase.from('international_schedules').upsert([scheduleModelToRow(sch)]);
        if (!error) tableSaved = true;
      } catch (e) {}
    }

    const current = await this.getInternationalSchedules();
    const withoutDup = current.filter(s => s.id !== sch.id);
    const updated = this.normalizeInternationalSchedulesList([sch, ...withoutDup]);
    const snapshotSaved = await this.syncMasterSchedulesSnapshot(updated, false);

    if (!tableSaved && !snapshotSaved) {
      throw new Error('Schedule could not be saved to the shared cloud database. Please check connection and retry.');
    }
    await this.cacheInternationalSchedulesLocally(updated);
  },

  async bulkSaveInternationalSchedules(schedules: InternationalSchedule[]): Promise<void> {
    localStorage.removeItem('fms_intl_schedules_cleared');
    const CHUNK = 120;
    let tableSaved = true;

    for (let i = 0; i < schedules.length; i += CHUNK) {
      const chunk = schedules.slice(i, i + CHUNK);
      let chunkOk = false;
      try {
        await api.schedules.bulkSave(chunk);
        chunkOk = true;
      } catch (apiErr) {
        console.warn('[API] api.schedules.bulkSave chunk failed, trying direct Supabase:', apiErr);
      }
      if (!chunkOk) {
        try {
          const { error } = await supabase.from('international_schedules').upsert(chunk.map(scheduleModelToRow));
          if (!error) chunkOk = true;
        } catch (e) {}
      }
      if (!chunkOk) tableSaved = false;
    }

    // Merge incoming schedules with existing schedules by ID so edits/calibration update cleanly
    const existing = await this.getInternationalSchedules().catch(() => []);
    const incomingIds = new Set(schedules.map(s => s.id));
    const merged = this.normalizeInternationalSchedulesList([
      ...schedules,
      ...existing.filter(s => !incomingIds.has(s.id)),
    ]);

    const snapshotSaved = await this.syncMasterSchedulesSnapshot(merged, false);
    if (!tableSaved && !snapshotSaved) {
      throw new Error('Upload was NOT synced to the shared database for other devices. Please check connection and retry.');
    }
    await this.cacheInternationalSchedulesLocally(merged);
  },

  async deleteInternationalSchedule(id: string): Promise<void> {
    let tableDone = false;
    try {
      await api.schedules.delete(id);
      tableDone = true;
    } catch (apiErr) {
      console.warn('[API] api.schedules.delete failed, trying direct Supabase:', apiErr);
    }
    if (!tableDone) {
      try {
        const { error } = await supabase.from('international_schedules').delete().eq('id', id);
        if (!error) tableDone = true;
      } catch (e) {}
    }

    const current = await this.getInternationalSchedules().catch(() => []);
    const remaining = current.filter(s => s.id !== id);
    const snapshotSaved = await this.syncMasterSchedulesSnapshot(remaining, remaining.length === 0);
    if (!tableDone && !snapshotSaved) {
      throw new Error('Schedule could not be deleted from the shared cloud database.');
    }
    await this.cacheInternationalSchedulesLocally(remaining);
  },

  async deleteAllInternationalSchedules(): Promise<void> {
    let tableDone = false;
    try {
      await api.schedules.clearAll();
      tableDone = true;
    } catch (apiErr) {
      console.warn('[API] api.schedules.clearAll failed, trying direct Supabase:', apiErr);
    }
    if (!tableDone) {
      try {
        const { error } = await supabase.from('international_schedules').delete().neq('id', '');
        if (!error) tableDone = true;
      } catch (e) {}
    }

    const snapshotSaved = await this.syncMasterSchedulesSnapshot([], true);
    if (!tableDone && !snapshotSaved) {
      throw new Error('Schedules could not be cleared from the shared cloud database.');
    }
    await this.cacheInternationalSchedulesLocally([]);
  },

  async toggleInternationalScheduleActive(id: string, isActive: boolean): Promise<void> {
    let tableDone = false;
    try {
      await api.schedules.toggleActive(id, isActive);
      tableDone = true;
    } catch (apiErr) {
      console.warn('[API] api.schedules.toggleActive failed, trying direct Supabase:', apiErr);
    }
    if (!tableDone) {
      try {
        const { error } = await supabase.from('international_schedules').update({ is_active: !!isActive }).eq('id', id);
        if (!error) tableDone = true;
      } catch (e) {}
    }

    const current = await this.getInternationalSchedules().catch(() => []);
    const updated = current.map(s => (s.id === id ? { ...s, isActive } : s));
    const snapshotSaved = await this.syncMasterSchedulesSnapshot(updated, false);
    if (!tableDone && !snapshotSaved) {
      throw new Error('Schedule status could not be updated in the shared cloud database.');
    }
    await this.cacheInternationalSchedulesLocally(updated);
  },

  // ── AOCC Delay Records Log ───────────────────────────────────────────────
  async getDelayLogs(): Promise<DelayLog[]> {
    try {
      const apiLogs = await api.delayLogs.getAll();
      if (apiLogs && apiLogs.length > 0) {
        try {
          localStorage.setItem('fms_delay_logs', JSON.stringify(apiLogs));
        } catch (e) {}
        return apiLogs;
      }
    } catch (apiErr) {
      console.warn('[API] api.delayLogs.getAll failed, checking direct/cache:', apiErr);
    }

    if (!this.unmigratedTables.has('delay_logs')) {
      try {
        const { data, error } = await supabase
          .from('delay_logs')
          .select('*')
          .order('operational_date', { ascending: false })
          .order('created_at', { ascending: false });

        if (!error && data) {
          const mapped: DelayLog[] = data.map((row: any) => ({
            id: row.id,
            date: row.operational_date,
            delayFrom: row.delay_from,
            operator: row.operator,
            flightNumber: row.flight_number,
            delayCode: row.delay_code || '',
            delayReason: row.delay_reason || '',
            remarks: row.remarks || '',
            fuelTeam: row.fuel_team || '',
            fuelTeamComment: row.fuel_team_comment || '',
            dutyInCharge: row.duty_in_charge || '',
            status: row.status || 'PENDING',
            flightLogId: row.flight_log_id || undefined,
            createdAt: row.created_at,
            updatedAt: row.updated_at
          }));
          try {
            localStorage.setItem('fms_delay_logs', JSON.stringify(mapped));
          } catch (e) {}
          return mapped;
        } else if (error && (error.code === '42P01' || error.message?.includes('does not exist'))) {
          this.unmigratedTables.add('delay_logs');
        }
      } catch (e) {
        this.unmigratedTables.add('delay_logs');
      }
    }

    // Local / offline fallback
    try {
      const raw = localStorage.getItem('fms_delay_logs');
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return [];
  },

  async createDelayLog(log: Omit<DelayLog, 'id'>): Promise<DelayLog> {
    const id = `delay-${serverTimeService.getServerEpochMs()}-${Math.random().toString(36).substring(2, 7)}`;
    let newRecord: DelayLog = {
      ...log,
      id,
      createdAt: serverTimeService.getServerIso(),
      updatedAt: serverTimeService.getServerIso()
    };

    try {
      const apiCreated = await api.delayLogs.create(log);
      if (apiCreated && apiCreated.id) {
        newRecord = apiCreated;
        const existing = await this.getDelayLogs();
        const updated = [newRecord, ...existing.filter(r => r.id !== newRecord.id)];
        localStorage.setItem('fms_delay_logs', JSON.stringify(updated));
        return newRecord;
      }
    } catch (apiErr) {
      console.warn('[API] api.delayLogs.create failed, falling back to direct:', apiErr);
    }

    if (!this.unmigratedTables.has('delay_logs')) {
      try {
        const row = {
          operational_date: log.date,
          delay_from: log.delayFrom,
          operator: log.operator,
          flight_number: log.flightNumber,
          delay_code: log.delayCode,
          delay_reason: log.delayReason,
          remarks: log.remarks || null,
          fuel_team: log.fuelTeam || null,
          fuel_team_comment: log.fuelTeamComment || null,
          duty_in_charge: log.dutyInCharge || null,
          status: log.status || 'PENDING',
          flight_log_id: log.flightLogId || null
        };
        const { data, error } = await supabase.from('delay_logs').insert([row]).select('*').single();
        if (!error && data) {
          newRecord.id = data.id;
          newRecord.createdAt = data.created_at;
          newRecord.updatedAt = data.updated_at;
        } else if (error && (error.code === '42P01' || error.message?.includes('does not exist'))) {
          this.unmigratedTables.add('delay_logs');
        }
      } catch (e) {
        this.unmigratedTables.add('delay_logs');
      }
    }

    // Local update
    try {
      const existing = await this.getDelayLogs();
      const updated = [newRecord, ...existing.filter(r => r.id !== newRecord.id)];
      localStorage.setItem('fms_delay_logs', JSON.stringify(updated));
    } catch (e) {}

    return newRecord;
  },

  async updateDelayLog(id: string, updates: Partial<DelayLog>): Promise<void> {
    try {
      await api.delayLogs.update(id, updates);
    } catch (apiErr) {
      console.warn('[API] api.delayLogs.update failed, falling back to direct:', apiErr);
    }

    if (!this.unmigratedTables.has('delay_logs')) {
      try {
        const row: Record<string, any> = { updated_at: serverTimeService.getServerIso() };
        if ('date' in updates) row.operational_date = updates.date;
        if ('delayFrom' in updates) row.delay_from = updates.delayFrom;
        if ('operator' in updates) row.operator = updates.operator;
        if ('flightNumber' in updates) row.flight_number = updates.flightNumber;
        if ('delayCode' in updates) row.delay_code = updates.delayCode;
        if ('delayReason' in updates) row.delay_reason = updates.delayReason;
        if ('remarks' in updates) row.remarks = updates.remarks;
        if ('fuelTeam' in updates) row.fuel_team = updates.fuelTeam;
        if ('fuelTeamComment' in updates) row.fuel_team_comment = updates.fuelTeamComment;
        if ('dutyInCharge' in updates) row.duty_in_charge = updates.dutyInCharge;
        if ('status' in updates) row.status = updates.status;
        if ('flightLogId' in updates) row.flight_log_id = updates.flightLogId;

        const { error } = await supabase.from('delay_logs').update(row).eq('id', id);
        if (error && (error.code === '42P01' || error.message?.includes('does not exist'))) {
          this.unmigratedTables.add('delay_logs');
        }
      } catch (e) {
        this.unmigratedTables.add('delay_logs');
      }
    }

    // Local update
    try {
      const existing = await this.getDelayLogs();
      const updated = existing.map(r => r.id === id ? { ...r, ...updates, updatedAt: serverTimeService.getServerIso() } : r);
      localStorage.setItem('fms_delay_logs', JSON.stringify(updated));
    } catch (e) {}
  },

  async deleteDelayLog(id: string): Promise<void> {
    try {
      await api.delayLogs.delete(id);
    } catch (apiErr) {
      console.warn('[API] api.delayLogs.delete failed, falling back to direct:', apiErr);
    }

    if (!this.unmigratedTables.has('delay_logs')) {
      try {
        const { error } = await supabase.from('delay_logs').delete().eq('id', id);
        if (error && (error.code === '42P01' || error.message?.includes('does not exist'))) {
          this.unmigratedTables.add('delay_logs');
        }
      } catch (e) {
        this.unmigratedTables.add('delay_logs');
      }
    }

    // Local update
    try {
      const existing = await this.getDelayLogs();
      const updated = existing.filter(r => r.id !== id);
      localStorage.setItem('fms_delay_logs', JSON.stringify(updated));
    } catch (e) {}
  }
};


