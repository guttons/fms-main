import { supabase } from '../supabase';
import { serverTimeService } from './serverTimeService';
import { Tank, FlightJob, Equipment, StaffMember, Alert, Vessel, AirlineMaster, FlightMaster, AircraftMaster, AirlineHierarchyNode, InternationalSchedule, DelayLog } from '../types';
import { CustomerAccount, UpcomingPayment, Invoice, Receipt, ProformaRecord, FuelRequest, MonthEndVariance, ProcurementPR, SurchargeRecord, MpdSale, CustomsShipment } from '../context/FinanceDataContext';

// Deduplication map for concurrent GET requests
const inFlightRequests = new Map<string, Promise<any>>();

// Signed Staff JWT storage (in-memory + sessionStorage)
let currentStaffToken: string | null = null;
const STAFF_JWT_STORAGE_KEY = 'fms_staff_jwt';

export function setStaffAuthToken(token: string | null): void {
  currentStaffToken = token;
  if (typeof window !== 'undefined') {
    try {
      if (token) {
        sessionStorage.setItem(STAFF_JWT_STORAGE_KEY, token);
      } else {
        sessionStorage.removeItem(STAFF_JWT_STORAGE_KEY);
      }
    } catch (_) {}
  }
}

export function getStaffAuthToken(): string | null {
  if (currentStaffToken) return currentStaffToken;
  if (typeof window !== 'undefined') {
    try {
      const stored = sessionStorage.getItem(STAFF_JWT_STORAGE_KEY);
      if (stored) {
        currentStaffToken = stored;
        return stored;
      }
    } catch (_) {}
  }
  return null;
}

// Circuit breaker state for external Cloud Run BigQuery API
let isApiOffline = false;
let apiOfflineUntil = 0;
let consecutiveNetworkFailures = 0;
const CIRCUIT_BREAKER_THRESHOLD = 2; // Require 2 consecutive failures before tripping
const CIRCUIT_BREAKER_COOLDOWN_MS = 20 * 1000; // 20s cooldown if offline

export function isBigQueryApiAvailable(): boolean {
  if (isApiOffline && serverTimeService.getServerEpochMs() < apiOfflineUntil) {
    return false;
  }
  return true;
}

export function resetApiCircuitBreaker(): void {
  isApiOffline = false;
  apiOfflineUntil = 0;
  consecutiveNetworkFailures = 0;
}

export function getApiBaseUrl(): string {
  const envUrl = import.meta.env.VITE_BIGQUERY_API_URL;
  const isLocalhost = typeof window !== 'undefined' && 
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

  if (isLocalhost && envUrl && envUrl.includes('localhost')) {
    return envUrl;
  }
  return (envUrl && !envUrl.includes('localhost')) 
    ? envUrl 
    : 'https://fms-bigquery-api-808402455416.us-central1.run.app';
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  };

  // 1. Prefer signed MACL FMS Staff JWT or active Staff Session Token (sb.…)
  const staffToken = getStaffAuthToken() || (typeof window !== 'undefined' ? localStorage.getItem('fms_session_token') : null);
  if (staffToken) {
    headers['Authorization'] = `Bearer ${staffToken}`;
    return headers;
  }

  // 2. Fall back only to a verified (non-anonymous) Supabase Auth session
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const isAnonSession = Boolean((session?.user as any)?.is_anonymous);
    if (session?.access_token && !isAnonSession) {
      headers['Authorization'] = `Bearer ${session.access_token}`;
    }
  } catch {
    // Do not escalate to anonymous or hardcoded keys
  }

  return headers;
}

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  // Fast fail when circuit breaker is active to eliminate console network spam
  if (isApiOffline && serverTimeService.getServerEpochMs() < apiOfflineUntil) {
    throw new Error('BigQuery API is currently offline (circuit breaker active)');
  }

  const method = (options.method || 'GET').toUpperCase();
  const url = `${getApiBaseUrl()}${path.startsWith('/') ? path : '/' + path}`;

  // Deduplicate concurrent GET requests
  const cacheKey = `${method}:${url}`;
  if (method === 'GET' && inFlightRequests.has(cacheKey)) {
    return inFlightRequests.get(cacheKey) as Promise<T>;
  }

  const exec = async (): Promise<T> => {
    const authHeaders = await getAuthHeaders();
    const headers = {
      ...authHeaders,
      ...(options.headers || {})
    };

    const controller = new AbortController();
    const isAnalyticsOrSync = path.includes('/analytics/') || path.includes('/external-flights') || path.includes('/operations-log');
    const timeoutMs = isAnalyticsOrSync ? 30000 : (method === 'GET' ? 15000 : 12000);
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    const reqStartMs = Date.now();

    try {
      const res = await fetch(url, {
        ...options,
        headers,
        signal: options.signal || controller.signal
      });
      clearTimeout(timeoutId);

      // Passive authoritative clock alignment from X-Server-Time-Ms response header
      const serverTimeHeader = res.headers.get('X-Server-Time-Ms');
      if (serverTimeHeader) {
        const parsedMs = Number(serverTimeHeader);
        if (Number.isFinite(parsedMs)) {
          serverTimeService.syncFromResponseHeader(parsedMs, Math.max(0, Date.now() - reqStartMs));
        }
      }

      // Any HTTP response proves connectivity; reset circuit breaker
      isApiOffline = false;
      apiOfflineUntil = 0;
      consecutiveNetworkFailures = 0;

      if (!res.ok) {
        const errorBody = await res.json().catch(() => ({ error: res.statusText }));
        throw new Error(errorBody.error || `HTTP error ${res.status}`);
      }

      return res.json() as Promise<T>;
    } catch (err: any) {
      clearTimeout(timeoutId);
      // Only trip circuit breaker on genuine network outage after consecutive failures (never single slow abort)
      const isHardNetworkOutage =
        err?.message?.includes('Failed to fetch') ||
        err?.message?.includes('NetworkError') ||
        err?.message?.includes('ERR_CONNECTION_CLOSED') ||
        err?.message?.includes('ERR_NETWORK');
      if (isHardNetworkOutage) {
        consecutiveNetworkFailures += 1;
        if (consecutiveNetworkFailures >= CIRCUIT_BREAKER_THRESHOLD) {
          isApiOffline = true;
          apiOfflineUntil = serverTimeService.getServerEpochMs() + CIRCUIT_BREAKER_COOLDOWN_MS;
        }
      }
      throw err;
    }
  };

  if (method === 'GET') {
    const promise = exec().finally(() => inFlightRequests.delete(cacheKey));
    inFlightRequests.set(cacheKey, promise);
    return promise;
  }

  return exec();
}

export const api = {
  // ── Tanks ──────────────────────────────────────────────────────────────────
  tanks: {
    getAll: async () => {
      const data = await apiFetch<{ tanks: Tank[] }>('/tanks');
      return data.tanks || [];
    },
    getById: async (id: string) => {
      const data = await apiFetch<{ tank: Tank }>(`/tanks/${encodeURIComponent(id)}`);
      return data.tank;
    },
    create: (tank: Partial<Tank>) => apiFetch<{ tank: Tank }>('/tanks', {
      method: 'POST',
      body: JSON.stringify(tank)
    }),
    update: (id: string, updates: Partial<Tank>) => apiFetch<{ success: boolean }>(`/tanks/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(updates)
    }),
    delete: (id: string) => apiFetch<{ success: boolean }>(`/tanks/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    }),
    getCalibration: async (tankId: string) => {
      const data = await apiFetch<{ points: Array<{ id: string; tankId: string; heightCm: number; volumeLiters: number }> }>(`/tanks/${encodeURIComponent(tankId)}/calibration`);
      return data.points || [];
    },
    addCalibration: (tankId: string, heightCm: number, volumeLiters: number) => apiFetch(`/tanks/${encodeURIComponent(tankId)}/calibration`, {
      method: 'POST',
      body: JSON.stringify({ heightCm, volumeLiters })
    }),
    deleteCalibration: (tankId: string, pointId: string) => apiFetch(`/tanks/${encodeURIComponent(tankId)}/calibration/${encodeURIComponent(pointId)}`, {
      method: 'DELETE'
    })
  },

  // ── Flight Jobs ────────────────────────────────────────────────────────────
  flightJobs: {
    getAll: async (filters?: { status?: string; flightNumber?: string }) => {
      const params = new URLSearchParams();
      if (filters?.status) params.append('status', filters.status);
      if (filters?.flightNumber) params.append('flightNumber', filters.flightNumber);
      const query = params.toString() ? `?${params.toString()}` : '';
      const data = await apiFetch<{ jobs: FlightJob[] }>(`/flight-jobs${query}`);
      return data.jobs || [];
    },
    create: (job: FlightJob) => apiFetch<{ job: FlightJob }>('/flight-jobs', {
      method: 'POST',
      body: JSON.stringify(job)
    }),
    update: (id: string, updates: Partial<FlightJob>) => apiFetch<{ success: boolean; matched?: boolean; job: FlightJob }>(`/flight-jobs/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(updates)
    }),
    delete: (id: string) => apiFetch<{ success: boolean }>(`/flight-jobs/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    }),
    clearAll: () => apiFetch<{ success: boolean }>('/flight-jobs', {
      method: 'DELETE'
    })
  },

  // ── Equipment ──────────────────────────────────────────────────────────────
  equipment: {
    getAll: async () => {
      const data = await apiFetch<{ equipment: Equipment[] }>('/equipment');
      return data.equipment || [];
    },
    create: (eq: Partial<Equipment>) => apiFetch<{ equipment: Equipment }>('/equipment', {
      method: 'POST',
      body: JSON.stringify(eq)
    }),
    update: (id: string, updates: Partial<Equipment>) => apiFetch<{ success: boolean; equipment: Equipment }>(`/equipment/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(updates)
    }),
    updateStatus: (id: string, status: string) => apiFetch<{ success: boolean }>(`/equipment/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status })
    }),
    delete: (id: string) => apiFetch<{ success: boolean }>(`/equipment/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    })
  },

  // ── Staff ──────────────────────────────────────────────────────────────────
  staff: {
    getAll: async () => {
      const data = await apiFetch<{ staff: StaffMember[] }>('/staff');
      return data.staff || [];
    },
    find: async (identifier: string) => {
      const data = await apiFetch<{ staff: StaffMember }>(`/staff/find?identifier=${encodeURIComponent(identifier)}`);
      return data.staff;
    },
    create: (member: Partial<StaffMember>) => apiFetch<{ staff: StaffMember }>('/staff', {
      method: 'POST',
      body: JSON.stringify(member)
    }),
    update: (id: string, updates: Partial<StaffMember>) => apiFetch<{ success: boolean; staff: StaffMember }>(`/staff/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(updates)
    }),
    delete: (id: string) => apiFetch<{ success: boolean }>(`/staff/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    })
  },

  // ── Alerts ─────────────────────────────────────────────────────────────────
  alerts: {
    getAll: async (unacknowledgedOnly = false) => {
      const query = unacknowledgedOnly ? '?unacknowledgedOnly=true' : '';
      const data = await apiFetch<{ alerts: Alert[] }>(`/alerts${query}`);
      return data.alerts || [];
    },
    create: (alert: Partial<Alert>) => apiFetch<{ alert: Alert }>('/alerts', {
      method: 'POST',
      body: JSON.stringify(alert)
    }),
    acknowledge: (id: string, ackData?: { acknowledgedAt?: string; acknowledgedBy?: string }) => apiFetch<{ success: boolean }>(`/alerts/${encodeURIComponent(id)}/acknowledge`, {
      method: 'PATCH',
      body: JSON.stringify(ackData || {})
    }),
    acknowledgeBulk: (ids: string[], ackData?: { acknowledgedAt?: string; acknowledgedBy?: string }) => apiFetch<{ success: boolean }>('/alerts/acknowledge-bulk', {
      method: 'POST',
      body: JSON.stringify({ ids, ...ackData })
    }),
    deleteBulk: (ids: string[]) => apiFetch<{ success: boolean }>('/alerts/delete-bulk', {
      method: 'POST',
      body: JSON.stringify({ ids })
    })
  },

  // ── Vessels ────────────────────────────────────────────────────────────────
  vessels: {
    getAll: async () => {
      const data = await apiFetch<{ vessels: Vessel[] }>('/vessels');
      return data.vessels || [];
    },
    create: (vessel: Partial<Vessel>) => apiFetch<{ vessel: Vessel }>('/vessels', {
      method: 'POST',
      body: JSON.stringify(vessel)
    }),
    update: (id: string, updates: Partial<Vessel>) => apiFetch<{ success: boolean; vessel: Vessel }>(`/vessels/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(updates)
    }),
    delete: (id: string) => apiFetch<{ success: boolean }>(`/vessels/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    })
  },

  // ── Master Data ────────────────────────────────────────────────────────────
  master: {
    getAirlines: async () => {
      const data = await apiFetch<{ airlines: AirlineMaster[] }>('/master/airlines');
      return data.airlines || [];
    },
    createAirline: (airline: Partial<AirlineMaster>) => apiFetch<{ airline: AirlineMaster }>('/master/airlines', {
      method: 'POST',
      body: JSON.stringify(airline)
    }),
    updateAirline: (id: string, updates: Partial<AirlineMaster>) => apiFetch<{ success: boolean; airline: AirlineMaster }>(`/master/airlines/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(updates)
    }),
    deleteAirline: (id: string) => apiFetch<{ success: boolean }>(`/master/airlines/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    }),
    getFlights: async (airlineId?: string) => {
      const query = airlineId ? `?airlineId=${encodeURIComponent(airlineId)}` : '';
      const data = await apiFetch<{ flights: FlightMaster[] }>(`/master/flights${query}`);
      return data.flights || [];
    },
    createFlight: (flight: Partial<FlightMaster>) => apiFetch<{ flight: FlightMaster }>('/master/flights', {
      method: 'POST',
      body: JSON.stringify(flight)
    }),
    updateFlight: (id: string, updates: Partial<FlightMaster>) => apiFetch<{ success: boolean; flight: FlightMaster }>(`/master/flights/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(updates)
    }),
    deleteFlight: (id: string) => apiFetch<{ success: boolean }>(`/master/flights/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    }),
    getAircraft: async (airlineId?: string) => {
      const query = airlineId ? `?airlineId=${encodeURIComponent(airlineId)}` : '';
      const data = await apiFetch<{ aircraft: AircraftMaster[] }>(`/master/aircraft${query}`);
      return data.aircraft || [];
    },
    createAircraft: (aircraft: Partial<AircraftMaster>) => apiFetch<{ aircraft: AircraftMaster }>('/master/aircraft', {
      method: 'POST',
      body: JSON.stringify(aircraft)
    }),
    updateAircraft: (id: string, updates: Partial<AircraftMaster>) => apiFetch<{ success: boolean; aircraft: AircraftMaster }>(`/master/aircraft/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(updates)
    }),
    deleteAircraft: (id: string) => apiFetch<{ success: boolean }>(`/master/aircraft/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    }),
    getHierarchy: async () => {
      const data = await apiFetch<{ hierarchy: AirlineHierarchyNode[] }>('/master/hierarchy');
      return data.hierarchy || [];
    },
    seed: (data: { airlines?: any[]; flights?: any[]; aircraft?: any[] }) => apiFetch<{ success: boolean }>('/master/seed', {
      method: 'POST',
      body: JSON.stringify(data)
    }),
    getBigQueryMasterSummary: async (force = false, startDate = '2025-01-01'): Promise<{
      totalFlightRows: number;
      totalLogRecords: number;
      intLogRecords?: number;
      domLogRecords?: number;
      startDate?: string;
    }> => {
      const qs = `?summaryOnly=true&startDate=${encodeURIComponent(startDate)}${force ? '&force=true' : ''}`;
      const data = await apiFetch<any>(`/master-db-records${qs}`);
      if (data?.startDate === startDate && typeof data?.totalLogRecords === 'number' && data.totalLogRecords > 0) {
        return {
          startDate: data.startDate,
          totalFlightRows: Number(data.totalFlightRows || data.totalLogRecords),
          totalLogRecords: Number(data.totalLogRecords),
          intLogRecords: typeof data.intLogRecords === 'number' ? data.intLogRecords : undefined,
          domLogRecords: typeof data.domLogRecords === 'number' ? data.domLogRecords : undefined,
        };
      }
      // Fallback for older deployed API that doesn't filter /master-db-records by startDate yet
      const logMeta = await apiFetch<{ totalCount?: number }>(
        `/operations-log?logType=FLIGHT&startDate=${encodeURIComponent(startDate)}&limit=1`
      );
      const total = Number(logMeta?.totalCount || 0);
      return {
        startDate,
        totalFlightRows: total,
        totalLogRecords: total,
      };
    },
    getBigQueryMasterRecords: async (force = true, startDate = '2025-01-01'): Promise<{
      startDate?: string;
      count: number;
      totalFlightRows?: number;
      totalLogRecords?: number;
      intLogRecords?: number;
      domLogRecords?: number;
      records: Array<{
        airline_name?: string;
        flight_number?: string;
        aircraft_reg?: string;
        aircraft_type?: string;
        int_dom?: string;
        is_domestic?: boolean;
        record_count?: number;
      }>;
    }> => {
      const qs = `?startDate=${encodeURIComponent(startDate)}${force ? '&force=true' : ''}`;
      return apiFetch<any>(`/master-db-records${qs}`);
    }
  },

  // ── International Schedules ────────────────────────────────────────────────
  schedules: {
    getAll: async (filters?: { flightNumber?: string; airlineName?: string; isActive?: boolean }) => {
      const params = new URLSearchParams();
      if (filters?.flightNumber) params.append('flightNumber', filters.flightNumber);
      if (filters?.airlineName) params.append('airlineName', filters.airlineName);
      if (filters?.isActive !== undefined) params.append('isActive', String(filters.isActive));
      const query = params.toString() ? `?${params.toString()}` : '';
      const data = await apiFetch<{ schedules: InternationalSchedule[] }>(`/schedules${query}`);
      return data.schedules || [];
    },
    save: (schedule: InternationalSchedule) => apiFetch<{ schedule: InternationalSchedule }>('/schedules', {
      method: 'POST',
      body: JSON.stringify(schedule)
    }),
    bulkSave: (schedules: InternationalSchedule[]) => apiFetch<{ success: boolean; count: number }>('/schedules/bulk', {
      method: 'POST',
      body: JSON.stringify({ schedules })
    }),
    toggleActive: (id: string, isActive: boolean) => apiFetch<{ success: boolean }>(`/schedules/${encodeURIComponent(id)}/toggle`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive })
    }),
    delete: (id: string) => apiFetch<{ success: boolean }>(`/schedules/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    }),
    clearAll: () => apiFetch<{ success: boolean }>('/schedules', {
      method: 'DELETE'
    })
  },

  // ── Shift Briefing & Assignments ───────────────────────────────────────────
  shiftBriefing: {
    get: async (date: string, shift: string) => {
      const data = await apiFetch<{ briefing: { info: any[]; dieselNeeds: string[]; staffAssignments: any } }>(`/shift-briefing?date=${encodeURIComponent(date)}&shift=${encodeURIComponent(shift)}`);
      return data.briefing;
    },
    save: (date: string, shift: string, info: any[], dieselNeeds: string[], staffAssignments: any) => apiFetch<{ success: boolean }>('/shift-briefing', {
      method: 'POST',
      body: JSON.stringify({ date, shift, info, dieselNeeds, staffAssignments })
    }),
    clearAll: () => apiFetch<{ success: boolean }>('/shift-briefing', {
      method: 'DELETE'
    }),
    getDomesticAssignments: async (date: string) => {
      const data = await apiFetch<{ assignments: any[] }>(`/shift-briefing/assignments/domestic?date=${encodeURIComponent(date)}`);
      return data.assignments || [];
    },
    saveDomesticAssignment: (date: string, teamName: string, op1: string, op2: string) => apiFetch<{ success: boolean }>('/shift-briefing/assignments/domestic', {
      method: 'POST',
      body: JSON.stringify({ date, teamName, op1, op2 })
    }),
    getEquipmentAssignments: async (date: string, shiftType?: string) => {
      const query = shiftType ? `&shiftType=${encodeURIComponent(shiftType)}` : '';
      const data = await apiFetch<{ assignments: any[] }>(`/shift-briefing/assignments/equipment?date=${encodeURIComponent(date)}${query}`);
      return data.assignments || [];
    },
    saveEquipmentAssignment: (date: string, eqId: string, shiftType: string, op1: string, op2: string) => apiFetch<{ success: boolean }>('/shift-briefing/assignments/equipment', {
      method: 'POST',
      body: JSON.stringify({ date, eqId, shiftType, op1, op2 })
    }),
    getHandover: async (id: string) => {
      const data = await apiFetch<{ handover: any | null }>(`/shift-briefing/handovers/${encodeURIComponent(id)}`);
      return data.handover;
    },
    listHandovers: async (limit = 50, shift?: string) => {
      const shiftParam = shift ? `&shift=${encodeURIComponent(shift)}` : '';
      const data = await apiFetch<{ handovers: any[] }>(`/shift-briefing/handovers?limit=${encodeURIComponent(String(limit))}${shiftParam}`);
      return data.handovers || [];
    },
    saveHandover: (payload: any) => apiFetch<{ success: boolean; id: string }>('/shift-briefing/handovers', {
      method: 'POST',
      body: JSON.stringify(payload)
    })
  },

  // ── Delay Logs ─────────────────────────────────────────────────────────────
  delayLogs: {
    getAll: async (filters?: { startDate?: string; endDate?: string; status?: string }) => {
      const params = new URLSearchParams();
      if (filters?.startDate) params.append('startDate', filters.startDate);
      if (filters?.endDate) params.append('endDate', filters.endDate);
      if (filters?.status) params.append('status', filters.status);
      const query = params.toString() ? `?${params.toString()}` : '';
      const data = await apiFetch<{ logs: DelayLog[] }>(`/delay-logs${query}`);
      return data.logs || [];
    },
    create: async (log: Omit<DelayLog, 'id'>) => {
      const data = await apiFetch<{ log: DelayLog }>('/delay-logs', {
        method: 'POST',
        body: JSON.stringify(log)
      });
      return data.log;
    },
    update: (id: string, updates: Partial<DelayLog>) => apiFetch<{ success: boolean; log: DelayLog }>(`/delay-logs/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(updates)
    }),
    delete: (id: string) => apiFetch<{ success: boolean }>(`/delay-logs/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    })
  },

  // ── Finance Collections ────────────────────────────────────────────────────
  finance: {
    getCustomers: async () => {
      const data = await apiFetch<{ customers: CustomerAccount[] }>('/finance/customers');
      return data.customers || [];
    },
    upsertCustomers: (customers: CustomerAccount[]) => apiFetch<{ success: boolean }>('/finance/customers/upsert', {
      method: 'POST',
      body: JSON.stringify({ customers })
    }),
    getUpcomingPayments: async () => {
      const data = await apiFetch<{ payments: UpcomingPayment[] }>('/finance/upcoming-payments');
      return data.payments || [];
    },
    createUpcomingPayment: (payment: UpcomingPayment) => apiFetch<{ success: boolean }>('/finance/upcoming-payments', {
      method: 'POST',
      body: JSON.stringify(payment)
    }),
    updateUpcomingPayment: (id: string, updates: Partial<UpcomingPayment>) => apiFetch<{ success: boolean }>(`/finance/upcoming-payments/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(updates)
    }),
    getInvoices: async () => {
      const data = await apiFetch<{ invoices: Invoice[] }>('/finance/invoices');
      return data.invoices || [];
    },
    createInvoice: (invoice: Invoice) => apiFetch<{ success: boolean }>('/finance/invoices', {
      method: 'POST',
      body: JSON.stringify(invoice)
    }),
    upsertInvoices: (invoices: Invoice[]) => apiFetch<{ success: boolean }>('/finance/invoices/upsert-bulk', {
      method: 'POST',
      body: JSON.stringify({ invoices })
    }),
    getReceipts: async () => {
      const data = await apiFetch<{ receipts: Receipt[] }>('/finance/receipts');
      return data.receipts || [];
    },
    createReceipt: (receipt: Receipt) => apiFetch<{ success: boolean }>('/finance/receipts', {
      method: 'POST',
      body: JSON.stringify(receipt)
    }),
    upsertReceipts: (receipts: Receipt[]) => apiFetch<{ success: boolean }>('/finance/receipts/upsert-bulk', {
      method: 'POST',
      body: JSON.stringify({ receipts })
    }),
    getProforma: async () => {
      const data = await apiFetch<{ records: ProformaRecord[] }>('/finance/proforma');
      return data.records || [];
    },
    createProforma: (record: ProformaRecord) => apiFetch<{ success: boolean }>('/finance/proforma', {
      method: 'POST',
      body: JSON.stringify(record)
    }),
    getFuelRequests: async () => {
      const data = await apiFetch<{ requests: FuelRequest[] }>('/finance/fuel-requests');
      return data.requests || [];
    },
    createFuelRequest: (request: FuelRequest) => apiFetch<{ success: boolean }>('/finance/fuel-requests', {
      method: 'POST',
      body: JSON.stringify(request)
    }),
    updateFuelRequest: (id: string, updates: Partial<FuelRequest>) => apiFetch<{ success: boolean }>(`/finance/fuel-requests/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(updates)
    }),
    getVariances: async () => {
      const data = await apiFetch<{ logs: MonthEndVariance[] }>('/finance/variances');
      return data.logs || [];
    },
    createVariance: (log: MonthEndVariance) => apiFetch<{ success: boolean }>('/finance/variances', {
      method: 'POST',
      body: JSON.stringify(log)
    }),
    updateVariance: (id: string, updates: Partial<MonthEndVariance>) => apiFetch<{ success: boolean }>(`/finance/variances/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(updates)
    }),
    getProcurement: async () => {
      const data = await apiFetch<{ prs: ProcurementPR[] }>('/finance/procurement');
      return data.prs || [];
    },
    createProcurement: (pr: ProcurementPR) => apiFetch<{ success: boolean }>('/finance/procurement', {
      method: 'POST',
      body: JSON.stringify(pr)
    }),
    updateProcurement: (id: string, updates: Partial<ProcurementPR>) => apiFetch<{ success: boolean }>(`/finance/procurement/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(updates)
    }),
    deleteProcurement: (id: string) => apiFetch<{ success: boolean }>(`/finance/procurement/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    }),
    getSurcharges: async () => {
      const data = await apiFetch<{ surcharges: SurchargeRecord[] }>('/finance/surcharges');
      return data.surcharges || [];
    },
    createSurcharge: (surcharge: SurchargeRecord) => apiFetch<{ success: boolean }>('/finance/surcharges', {
      method: 'POST',
      body: JSON.stringify(surcharge)
    }),
    getMpdSales: async () => {
      const data = await apiFetch<{ sales: MpdSale[] }>('/finance/mpd-sales');
      return data.sales || [];
    },
    createMpdSale: (sale: MpdSale) => apiFetch<{ success: boolean }>('/finance/mpd-sales', {
      method: 'POST',
      body: JSON.stringify(sale)
    }),
    getCustoms: async () => {
      const data = await apiFetch<{ shipments: CustomsShipment[] }>('/finance/customs');
      return data.shipments || [];
    },
    createCustoms: (shipment: CustomsShipment) => apiFetch<{ success: boolean }>('/finance/customs', {
      method: 'POST',
      body: JSON.stringify(shipment)
    })
  },

  // ── Settings ───────────────────────────────────────────────────────────────
  settings: {
    getServiceTank: async () => {
      const data = await apiFetch<{ tankId: string | null }>('/settings/service-tank');
      return data.tankId;
    },
    setServiceTank: (tankId: string) => apiFetch<{ success: boolean }>('/settings/service-tank', {
      method: 'POST',
      body: JSON.stringify({ tankId })
    })
  },

  // ── Activity Logs ──────────────────────────────────────────────────────────
  activityLogs: {
    getAll: async (filters?: { module?: string; action?: string; userId?: string; limit?: number }) => {
      const params = new URLSearchParams();
      if (filters?.module) params.append('module', filters.module);
      if (filters?.action) params.append('action', filters.action);
      if (filters?.userId) params.append('userId', filters.userId);
      if (filters?.limit) params.append('limit', String(filters.limit));
      const query = params.toString() ? `?${params.toString()}` : '';
      const data = await apiFetch<{ logs: any[] }>(`/activity-logs${query}`);
      return data.logs || [];
    },
    log: (logData: any) => apiFetch<{ success: boolean }>('/activity-logs', {
      method: 'POST',
      body: JSON.stringify(logData)
    })
  },

  // ── Forecast & Historical BigQuery Analytics ──────────────────────────────
  analytics: {
    getForecastBaseline: async (days = 30, force = false) => {
      const params = new URLSearchParams({ days: String(days) });
      if (force) params.append('force', 'true');
      const raw = await apiFetch<any>(`/analytics/forecast-baseline?${params.toString()}`);

      // Normalize BOTH legacy backend schema (avg30d/activeDays30d/hourlyProfileJetA1)
      // and upgraded aviation schema so live BigQuery analytics always connects seamlessly
      const jetRaw = raw?.jetA1 || {};
      const dieselRaw = raw?.diesel || {};
      const petrolRaw = raw?.petrol || {};
      const activeJetDays = Number(jetRaw.daysObserved ?? jetRaw.activeDays30d ?? 0);
      const jetDailyAvg = Number(jetRaw.dailyAverage ?? jetRaw.avg30d ?? jetRaw.avgWindow ?? 0);
      const jetAvg7d = Number(jetRaw.avg7d ?? jetDailyAvg);
      const jetAvg30d = Number(jetRaw.avg30d ?? jetDailyAvg);

      const hourlyProfile: number[] = Array.isArray(jetRaw.hourlyProfile) && jetRaw.hourlyProfile.length === 24
        ? jetRaw.hourlyProfile.map((v: any) => Number(v || 0))
        : Array.isArray(raw?.hourlyProfileJetA1) && raw.hourlyProfileJetA1.length === 24
        ? raw.hourlyProfileJetA1.map((h: any) => Number(h?.avgLiters || 0))
        : [];

      const chTotals = raw?.channelTotals30d || {};
      const denomDays = Math.max(1, activeJetDays || 30);
      const channelDailyAvg30d = raw?.channelDailyAvg30d || {
        INT: Math.round(Number(chTotals.INT || 0) / denomDays),
        DOM: Math.round(Number(chTotals.DOM || 0) / denomDays),
        SEAPLANE: Math.round(Number(chTotals.SEAPLANE || 0) / denomDays),
        MARINE: Math.round(Number(chTotals.MARINE || 0) / denomDays),
        ADHOC: Math.round(Number(chTotals.ADHOC || 0) / denomDays),
        BRIDGING: Math.round(Number(chTotals.BRIDGING || 0) / denomDays),
        DIESEL_STATION: Number(dieselRaw.dailyAverage ?? dieselRaw.avg30d ?? 0),
        PETROL_STATION: Number(petrolRaw.dailyAverage ?? petrolRaw.avg30d ?? 0),
      };

      return {
        windowDays: Number(raw?.windowDays || days),
        generatedAt: String(raw?.generatedAt || new Date().toISOString()),
        flightAverages180d: (raw?.flightAverages180d && typeof raw.flightAverages180d === 'object') ? raw.flightAverages180d as Record<string, number> : {},
        jetA1: {
          dailyAverage: jetDailyAvg,
          avg7d: jetAvg7d,
          avg30d: jetAvg30d,
          daysObserved: activeJetDays,
          stdDev30d: Number(jetRaw.stdDev30d ?? Math.round(jetDailyAvg * 0.11)),
          dowFactors: Array.isArray(jetRaw.dowFactors) && jetRaw.dowFactors.length === 7
            ? jetRaw.dowFactors.map((v: any) => Number(v || 1))
            : [1, 1, 1, 1, 1, 1, 1],
          hourlyProfile,
          byDay: Array.isArray(jetRaw.byDay) ? jetRaw.byDay : [],
        },
        diesel: {
          dailyAverage: Number(dieselRaw.dailyAverage ?? dieselRaw.avg30d ?? 0),
          daysObserved: Number(dieselRaw.daysObserved ?? dieselRaw.activeDays30d ?? 0),
          byDay: Array.isArray(dieselRaw.byDay) ? dieselRaw.byDay : [],
        },
        petrol: {
          dailyAverage: Number(petrolRaw.dailyAverage ?? petrolRaw.avg30d ?? 0),
          daysObserved: Number(petrolRaw.daysObserved ?? petrolRaw.activeDays30d ?? 0),
          byDay: Array.isArray(petrolRaw.byDay) ? petrolRaw.byDay : [],
        },
        bridging: {
          dailyAverage: Number(raw?.bridging?.dailyAverage ?? channelDailyAvg30d.BRIDGING ?? 0),
          avgDailyTrips: Number(raw?.bridging?.avgDailyTrips ?? 0),
        },
        channelDailyAvg30d,
      };
    }
  }
};
