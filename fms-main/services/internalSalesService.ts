import { supabase } from '../supabase';
import {
  FlightLog,
  InternalFuelSale,
  InternalFuelType,
  InternalSaleMethod,
  InternalSaleService,
  InternalSaleSourceStation,
  User,
  UserRole,
} from '../types';
import { normalizeMaclDepartment } from '../constants/maclDepartments';
import { supabaseService } from './supabaseService';
import { serverTimeService } from './serverTimeService';
import { activityLogService, LogAction, LogModule } from './activityLogService';

const LS_KEY = 'fms_internal_fuel_sales_v1';
const UPDATED_EVENT = 'fms:internal-sales-updated';
let tableUnavailable = false;

export const INTERNAL_SALES_UPDATED_EVENT = UPDATED_EVENT;

function isMissingTableError(err: any): boolean {
  const msg = String(err?.message || '').toLowerCase();
  const code = String(err?.code || '');
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    code === 'PGRST204' ||
    msg.includes('could not find the table') ||
    msg.includes('does not exist') ||
    msg.includes('schema cache')
  );
}

function readLocal(): InternalFuelSale[] {
  try {
    const raw = localStorage.getItem(LS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocal(rows: InternalFuelSale[]): void {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(rows.slice(0, 1000)));
  } catch {
    // ignore storage quota errors
  }
}

function emitUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(UPDATED_EVENT));
  }
}

// ─── Role-based access helpers ──────────────────────────────────────────────

export function getAllowedInternalFuelTypes(role?: UserRole | string): InternalFuelType[] {
  if (!role) return [];
  switch (role) {
    case UserRole.ADMIN:
      return ['JET_A1', 'DIESEL', 'PETROL'];
    case UserRole.ITP_MANAGER:
      return ['JET_A1'];
    case UserRole.DEPOT_OPERATOR:
    case UserRole.DEPOT_MANAGER:
      return ['DIESEL', 'PETROL'];
    default:
      return [];
  }
}

export function canCreateInternalSale(
  role: UserRole | string | undefined,
  fuelType: InternalFuelType
): boolean {
  return getAllowedInternalFuelTypes(role).includes(fuelType);
}

export function canEditInternalSale(
  role: UserRole | string | undefined,
  fuelType: InternalFuelType
): boolean {
  if (!role) return false;
  if (role === UserRole.ADMIN) return true;
  if (fuelType === 'JET_A1') return role === UserRole.ITP_MANAGER;
  return role === UserRole.DEPOT_MANAGER;
}

export function formatFuelTypeLabel(fuelType: InternalFuelType): string {
  switch (fuelType) {
    case 'JET_A1':
      return 'Jet A-1';
    case 'DIESEL':
      return 'Diesel';
    case 'PETROL':
      return 'Petrol';
  }
}

// ─── Remarks Builder / Parser ───────────────────────────────────────────────

export function buildInternalSaleRemarks(sale: {
  fuelType: InternalFuelType;
  department: string;
  equipmentId?: string;
  eqOperator?: string;
  officer: string;
  method: InternalSaleMethod;
  service: InternalSaleService;
  remarks?: string;
}): string {
  const dept = normalizeMaclDepartment(sale.department) || '-';
  const eq = (sale.equipmentId || '').trim().toUpperCase() || '-';
  const eqOp = (sale.eqOperator || '').trim().toUpperCase() || '-';
  const officer = (sale.officer || '').trim().toUpperCase() || '-';
  const note = (sale.remarks || '')
    .replace(/\[INTERNAL_SALE:[^\]]+\]\s*/gi, '')
    .trim();

  const parts = [
    `[INTERNAL_SALE:${sale.fuelType}] Dept: ${dept}`,
    `EQ: ${eq}`,
    `EQ Operator: ${eqOp}`,
    `Officer: ${officer}`,
    `Method: ${sale.method}`,
    `Service: ${sale.service}`,
  ];
  if (note) {
    parts.push(`Note: ${note}`);
  }
  return parts.join(' | ');
}

function extractUserNoteFromRemarks(raw?: string): string {
  if (!raw) return '';
  const noteMatch = raw.match(/\|\s*Note:\s*(.+)$/i);
  if (noteMatch) return noteMatch[1].trim();
  if (raw.includes('[INTERNAL_SALE:')) return '';
  return raw.trim();
}

function canonicalTicketKey(ticket?: string): string {
  return String(ticket || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

// ─── Row mappers (Supabase snake_case <-> InternalFuelSale) ─────────────────

function mapDbToSale(row: any): InternalFuelSale {
  return {
    id: String(row.id),
    deliveryNumber: String(row.delivery_number || ''),
    operationalDate: String(row.operational_date || '').split('T')[0],
    customerName: String(row.customer_name || 'MACL').toUpperCase(),
    department: normalizeMaclDepartment(row.department) || String(row.department || '-').toUpperCase(),
    fuelType: (row.fuel_type || 'JET_A1') as InternalFuelType,
    sourceStation: (row.source_station || 'ITP') as InternalSaleSourceStation,
    equipmentId: String(row.equipment_id || '-').trim().toUpperCase() || '-',
    method: (row.method || 'CREDIT') as InternalSaleMethod,
    service: (row.service || 'DOM') as InternalSaleService,
    volume: Number(row.volume) || 0,
    eqOperator: String(row.eq_operator || '-').trim().toUpperCase() || '-',
    officer: String(row.officer || '-').trim().toUpperCase(),
    remarks: row.remarks || undefined,
    externalLogId: row.external_log_id || undefined,
    externalLogSource: row.external_log_source || undefined,
    createdById: row.created_by_id || undefined,
    createdByName: row.created_by_name || undefined,
    createdByRole: row.created_by_role || undefined,
    createdAt: row.created_at || undefined,
    updatedAt: row.updated_at || undefined,
  };
}

function mapSaleToDb(sale: InternalFuelSale): Record<string, any> {
  const nowIso = serverTimeService.getServerIso();
  return {
    id: sale.id,
    delivery_number: sale.deliveryNumber,
    operational_date: sale.operationalDate,
    customer_name: (sale.customerName || 'MACL').toUpperCase(),
    department: normalizeMaclDepartment(sale.department),
    fuel_type: sale.fuelType,
    source_station: sale.sourceStation || (sale.fuelType === 'JET_A1' ? 'ITP' : 'LFS'),
    equipment_id: (sale.equipmentId || '-').trim().toUpperCase() || '-',
    method: sale.method || 'CREDIT',
    service: sale.service || 'DOM',
    volume: Number(sale.volume) || 0,
    eq_operator: (sale.eqOperator || '-').trim().toUpperCase() || '-',
    officer: (sale.officer || '').trim().toUpperCase(),
    remarks: sale.remarks || null,
    external_log_id: sale.externalLogId || null,
    external_log_source: sale.externalLogSource || 'SUPABASE_ONLY',
    created_by_id: sale.createdById || null,
    created_by_name: sale.createdByName || null,
    created_by_role: sale.createdByRole || null,
    is_deleted: false,
    created_at: sale.createdAt || nowIso,
    updated_at: nowIso,
  };
}

// ─── Historical / BigQuery FlightLog recognition & conversion ───────────────

const LEGACY_INTERNAL_CUSTOMERS = new Set(['POWER HOUSE', 'POWER HOUSE (MACL)', 'HVAC', 'ELECTRICAL & MOTOR CONTROLS']);

export function isInternalMaclFlightLog(log?: FlightLog | null): boolean {
  if (!log) return false;
  const remarks = String(log.remarks || '');
  if (remarks.includes('[INTERNAL_SALE:')) return true;
  if (log.logType === 'INTERNAL') return true;

  const airline = String(log.airline || '').trim().toUpperCase();
  const co = String(log.co || '').trim().toUpperCase();
  if (airline === 'MACL' || co === 'MACL') return true;
  if (airline.includes('MALDIVES AIRPORTS COMPANY') || co.includes('MALDIVES AIRPORTS COMPANY')) {
    return true;
  }

  const fn = String(log.flightNumber || '').trim().toUpperCase();
  const isNoFlight = !fn || fn === '-' || fn === 'N/A';
  if (isNoFlight && (LEGACY_INTERNAL_CUSTOMERS.has(airline) || LEGACY_INTERNAL_CUSTOMERS.has(co))) {
    return true;
  }

  return false;
}

export function flightLogToInternalSale(log: FlightLog): InternalFuelSale {
  const remarks = String(log.remarks || '');
  const fn = String(log.flightNumber || '').toUpperCase();
  const tagMatch = remarks.match(/\[INTERNAL_SALE:(JET_A1|DIESEL|PETROL)\]/i);
  const productField = String((log as any).product || '').toUpperCase();

  let fuelType: InternalFuelType = 'JET_A1';
  if (tagMatch) {
    fuelType = tagMatch[1].toUpperCase() as InternalFuelType;
  } else if (fn.includes('PETROL') || productField.includes('PETROL')) {
    fuelType = 'PETROL';
  } else if (fn.includes('DIESEL') || productField.includes('DIESEL')) {
    fuelType = 'DIESEL';
  } else if (log.logType === 'FILLING_STATION') {
    fuelType = 'DIESEL';
  }

  const deptMatch = remarks.match(/Dept:\s*([^|\n]+)/i);
  const eqMatch = remarks.match(/EQ:\s*([^|\n]+)/i);
  const eqOpMatch = remarks.match(/EQ Operator:\s*([^|\n]+)/i);
  const methodMatch = remarks.match(/Method:\s*(CREDIT|INTERNAL)/i);
  const serviceMatch = remarks.match(/Service:\s*(DOM|INTERNAL)/i);

  const rawAirline = String(log.airline || log.co || '').trim().toUpperCase();
  const isLegacyDeptAirline =
    rawAirline &&
    rawAirline !== 'MACL' &&
    !rawAirline.includes('MALDIVES AIRPORTS COMPANY');

  const department = normalizeMaclDepartment(
    deptMatch?.[1] ||
      log.operatorName ||
      (isLegacyDeptAirline ? rawAirline : '') ||
      '-'
  ) || '-';

  const rawEq = (eqMatch?.[1] || log.vehicleId || '').trim().toUpperCase();
  const equipmentId = !rawEq || rawEq === 'N/A' || rawEq === 'INTERNAL' ? '-' : rawEq;

  const rawEqOp = (eqOpMatch?.[1] || log.tacticalOperator || '').trim().toUpperCase();
  const eqOperator = !rawEqOp || rawEqOp === 'N/A' ? '-' : rawEqOp;

  const rawMethod = (methodMatch?.[1] || log.paymentType || 'CREDIT').toUpperCase();
  const method: InternalSaleMethod = rawMethod === 'INTERNAL' ? 'INTERNAL' : 'CREDIT';

  const rawService = (serviceMatch?.[1] || log.intDom || 'DOM').toUpperCase();
  const service: InternalSaleService = rawService === 'INTERNAL' ? 'INTERNAL' : 'DOM';

  let sourceStation: InternalSaleSourceStation = fuelType === 'JET_A1' ? 'ITP' : 'LFS';
  const standUpper = String(log.stand || '').toUpperCase();
  if (standUpper.includes('AFS') || standUpper.includes('AIRSIDE') || fn.includes('-AFS-')) {
    sourceStation = 'AFS';
  } else if (standUpper.includes('DEPOT') || standUpper.includes('FARM') || fn.includes('-DEPOT-')) {
    sourceStation = 'DEPOT';
  } else if (standUpper.includes('LFS') || standUpper.includes('LANDSIDE') || fn.includes('-LFS-')) {
    sourceStation = 'LFS';
  }

  const operationalDate = (log.operationalDate || log.timestampStart || log.created_at || serverTimeService.getServerDate()).slice(0, 10);
  const officer = String(log.officer || log.operatorId || '-').trim().toUpperCase() || '-';

  const externalLogSource: InternalFuelSale['externalLogSource'] =
    log.logType === 'FILLING_STATION' || fn.startsWith('GROUND-')
      ? 'FILLING_STATION_LOG'
      : 'OPERATIONS_LOG';

  return {
    id: `bq-${log.id}`,
    deliveryNumber: String(log.deliveryNumber || '-').trim().toUpperCase(),
    operationalDate,
    customerName: 'MACL',
    department,
    fuelType,
    sourceStation,
    equipmentId,
    method,
    service,
    volume: Number(log.volume) || 0,
    eqOperator,
    officer,
    remarks: extractUserNoteFromRemarks(remarks) || undefined,
    externalLogId: log.id,
    externalLogSource,
    createdAt: log.created_at || log.timestampClearance || log.timestampStart || undefined,
  };
}

export function internalSaleToFlightLog(sale: InternalFuelSale): FlightLog & { product?: string } {
  const isJet = sale.fuelType === 'JET_A1';
  const station = sale.sourceStation || (isJet ? 'ITP' : 'LFS');
  const eq = (sale.equipmentId || '').trim().toUpperCase() || '-';
  const eqOp = (sale.eqOperator || '').trim().toUpperCase() || '-';
  const dept = normalizeMaclDepartment(sale.department);
  const remarks = buildInternalSaleRemarks({
    fuelType: sale.fuelType,
    department: dept,
    equipmentId: eq,
    eqOperator: eqOp,
    officer: sale.officer,
    method: sale.method,
    service: sale.service,
    remarks: sale.remarks,
  });

  return {
    id: sale.externalLogId || sale.id,
    flightNumber: isJet ? '-' : `GROUND-${station}-${sale.fuelType}`,
    aircraftReg: isJet ? '-' : eq,
    aircraftType: '-',
    stand: isJet
      ? 'INTERNAL'
      : station === 'AFS'
      ? 'AIRSIDE STATION'
      : station === 'DEPOT'
      ? 'DEPOT / FUEL FARM'
      : 'LANDSIDE STATION',
    operatorId: sale.createdById || sale.officer,
    vehicleId: eq,
    status: 'COMPLETED',
    logType: isJet ? 'FLIGHT' : 'FILLING_STATION',
    product: isJet ? 'JET A-1' : sale.fuelType,
    airline: 'MACL',
    co: 'MACL',
    operatorName: dept,
    tacticalOperator: eqOp,
    officer: sale.officer,
    paymentType: sale.method,
    isDomestic: true,
    intDom: sale.service,
    deliveryNumber: sale.deliveryNumber || undefined,
    operationalDate: sale.operationalDate,
    timestampStart: `${sale.operationalDate}T00:00:00.000Z`,
    timestampFinalEnd: `${sale.operationalDate}T00:00:00.000Z`,
    timestampClearance: sale.createdAt || serverTimeService.getServerIso(),
    volume: Number(sale.volume) || 0,
    panelCheck: true,
    walkAroundCheck: true,
    appearanceCheck: true,
    waterCheck: true,
    remarks,
    created_at: sale.createdAt,
  };
}

// ─── Deduplication & Sorting ────────────────────────────────────────────────

function dedupeAndSortSales(sales: InternalFuelSale[]): InternalFuelSale[] {
  const byKey = new Map<string, InternalFuelSale>();
  const extIdSeen = new Set<string>();
  const ticketSeen = new Set<string>();

  // Prioritize records backed by Supabase / localStorage over reconstructed BigQuery rows
  const ordered = [...sales].sort((a, b) => {
    const aScore = a.id.startsWith('bq-') ? 0 : 1;
    const bScore = b.id.startsWith('bq-') ? 0 : 1;
    return bScore - aScore;
  });

  for (const s of ordered) {
    if (!s) continue;
    const extKey = s.externalLogId ? `${s.externalLogSource || 'EXT'}:${s.externalLogId}` : '';
    const canonTicket = canonicalTicketKey(s.deliveryNumber);
    const tktKey = canonTicket && canonTicket !== '-' ? `${s.fuelType}:${canonTicket}` : '';

    if (extKey && extIdSeen.has(extKey)) continue;
    if (tktKey && ticketSeen.has(tktKey)) continue;
    if (byKey.has(s.id)) continue;

    byKey.set(s.id, s);
    if (extKey) extIdSeen.add(extKey);
    if (tktKey) ticketSeen.add(tktKey);
  }

  return Array.from(byKey.values()).sort((a, b) => {
    const dateCmp = (b.operationalDate || '').localeCompare(a.operationalDate || '');
    if (dateCmp !== 0) return dateCmp;
    const aTime = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const bTime = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    if (aTime !== bTime) return bTime - aTime;
    const aNum = parseInt((a.deliveryNumber || '').replace(/\D/g, ''), 10) || 0;
    const bNum = parseInt((b.deliveryNumber || '').replace(/\D/g, ''), 10) || 0;
    return bNum - aNum;
  });
}

// ─── CRUD Operations ────────────────────────────────────────────────────────

export interface FetchInternalSalesOptions {
  startDate?: string;
  endDate?: string;
  contextFlightLogs?: FlightLog[];
  contextFillingLogs?: FlightLog[];
}

export async function fetchInternalSales(
  options: FetchInternalSalesOptions = {}
): Promise<InternalFuelSale[]> {
  const collected: InternalFuelSale[] = [];

  // 1. Local cache
  collected.push(...readLocal());

  // 2. Supabase internal_fuel_sales table (if available)
  if (!tableUnavailable) {
    try {
      let query = supabase
        .from('internal_fuel_sales')
        .select('*')
        .eq('is_deleted', false)
        .order('operational_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(500);

      if (options.startDate) {
        query = query.gte('operational_date', options.startDate);
      }
      if (options.endDate) {
        query = query.lte('operational_date', options.endDate);
      }

      const { data, error } = await query;
      if (error) {
        if (isMissingTableError(error)) {
          tableUnavailable = true;
        } else {
          console.warn('[InternalSales] Supabase fetch warning:', error.message);
        }
      } else if (Array.isArray(data)) {
        const mapped = data.map(mapDbToSale);
        collected.push(...mapped);
        if (!options.startDate && !options.endDate && mapped.length > 0) {
          writeLocal(dedupeAndSortSales([...mapped, ...readLocal()]));
        }
      }
    } catch (err) {
      console.warn('[InternalSales] Supabase fetch failed, using fallback:', err);
    }
  }

  // 3. BigQuery operations_log & filling_station_log filtered by MACL
  const bqFilter = {
    searchTerm: 'MACL',
    startDate: options.startDate || undefined,
    endDate: options.endDate || undefined,
    limit: 250,
  };

  try {
    const [jetRes, groundRes] = await Promise.allSettled([
      supabaseService.getFlightLogs(bqFilter),
      supabaseService.getFillingStationLogs(bqFilter),
    ]);

    if (jetRes.status === 'fulfilled' && Array.isArray(jetRes.value?.logs)) {
      for (const l of jetRes.value.logs) {
        if (isInternalMaclFlightLog(l)) {
          collected.push(flightLogToInternalSale(l));
        }
      }
    }
    if (groundRes.status === 'fulfilled' && Array.isArray(groundRes.value?.logs)) {
      for (const l of groundRes.value.logs) {
        if (isInternalMaclFlightLog(l)) {
          collected.push(flightLogToInternalSale(l));
        }
      }
    }
  } catch (err) {
    console.warn('[InternalSales] BigQuery fetch warning:', err);
  }

  // 4. Context logs (in-memory recent entries)
  for (const l of options.contextFlightLogs || []) {
    if (isInternalMaclFlightLog(l)) collected.push(flightLogToInternalSale(l));
  }
  for (const l of options.contextFillingLogs || []) {
    if (isInternalMaclFlightLog(l)) collected.push(flightLogToInternalSale(l));
  }

  // Filter by date range if provided (ensures localStorage/context items respect filters)
  let result = dedupeAndSortSales(collected);
  if (options.startDate) {
    result = result.filter(s => !s.operationalDate || s.operationalDate >= options.startDate!);
  }
  if (options.endDate) {
    result = result.filter(s => !s.operationalDate || s.operationalDate <= options.endDate!);
  }
  return result;
}

export async function createInternalSale(
  input: Omit<InternalFuelSale, 'id' | 'createdAt' | 'updatedAt'>,
  user?: User | null
): Promise<{ sale: InternalFuelSale; flightLog: FlightLog }> {
  if (!canCreateInternalSale(user?.role, input.fuelType)) {
    throw new Error(
      input.fuelType === 'JET_A1'
        ? 'Only ITP Managers and System Administrators can log Jet A-1 internal sales.'
        : 'Only Depot Operators, Depot Managers, and System Administrators can log Diesel & Petrol internal sales.'
    );
  }

  const department = normalizeMaclDepartment(input.department);
  if (!department) {
    throw new Error('MACL Department is required.');
  }
  const volume = Number(input.volume);
  if (!Number.isFinite(volume) || volume <= 0) {
    throw new Error('Volume must be greater than 0 liters.');
  }
  const officer = (input.officer || user?.name || '').trim().toUpperCase();
  if (!officer) {
    throw new Error('Officer name is required.');
  }
  const deliveryNumber = (input.deliveryNumber || '').trim().toUpperCase();
  if (!deliveryNumber) {
    throw new Error('Delivery / Ticket number is required.');
  }

  const nowIso = serverTimeService.getServerIso();
  const id = `int-${serverTimeService.getServerEpochMs()}-${Math.random().toString(36).slice(2, 7)}`;
  const equipmentId = (input.equipmentId || '').trim().toUpperCase() || '-';
  const eqOperator = (input.eqOperator || '').trim().toUpperCase() || '-';
  const method: InternalSaleMethod = input.method || 'CREDIT';
  const service: InternalSaleService = input.service || 'DOM';
  const sourceStation: InternalSaleSourceStation =
    input.sourceStation || (input.fuelType === 'JET_A1' ? 'ITP' : 'LFS');
  const structuredRemarks = buildInternalSaleRemarks({
    fuelType: input.fuelType,
    department,
    equipmentId,
    eqOperator,
    officer,
    method,
    service,
    remarks: input.remarks,
  });

  let externalLogId: string | undefined;
  let externalLogSource: InternalFuelSale['externalLogSource'] = 'SUPABASE_ONLY';
  let syncedFlightLog: FlightLog | null = null;

  // 1. Dual-sync to BigQuery
  if (input.fuelType === 'JET_A1') {
    const saved = await supabaseService.createFlightLog({
      flightNumber: '-',
      aircraftReg: '-',
      aircraftType: '-',
      stand: 'INTERNAL',
      operatorId: user?.id || officer,
      vehicleId: equipmentId,
      status: 'COMPLETED',
      deliveryNumber,
      operationalDate: input.operationalDate,
      logType: 'FLIGHT',
      timestampStart: `${input.operationalDate}T00:00:00.000Z`,
      timestampFinalEnd: `${input.operationalDate}T00:00:00.000Z`,
      timestampClearance: nowIso,
      volume,
      panelCheck: true,
      walkAroundCheck: true,
      appearanceCheck: true,
      waterCheck: true,
      remarks: structuredRemarks,
      co: 'MACL',
      airline: 'MACL',
      isDomestic: true,
      intDom: service,
      officer,
      operatorName: department,
      tacticalOperator: eqOperator,
      paymentType: method,
    });
    externalLogId = saved?.id;
    externalLogSource = 'OPERATIONS_LOG';
    syncedFlightLog = saved;
  } else {
    const fuelLabel = input.fuelType === 'DIESEL' ? 'Diesel' : 'Petrol';
    const cleanInvoice = deliveryNumber.replace(/^MLE-/i, '');
    const bqRes = await supabaseService.createFillingStationLog({
      station: sourceStation === 'ITP' ? 'LFS' : sourceStation,
      fuelType: fuelLabel,
      date: input.operationalDate,
      invoiceNumber: cleanInvoice,
      vehicleReg: equipmentId,
      driverName: 'MACL',
      volume,
      paymentMode: method,
      receivedBy: department,
      equipmentName: equipmentId,
      operatorId: officer,
      remarks: structuredRemarks,
    });
    externalLogId = bqRes?.id;
    externalLogSource = 'FILLING_STATION_LOG';
  }

  const sale: InternalFuelSale = {
    id,
    deliveryNumber,
    operationalDate: input.operationalDate,
    customerName: 'MACL',
    department,
    fuelType: input.fuelType,
    sourceStation,
    equipmentId,
    method,
    service,
    volume,
    eqOperator,
    officer,
    remarks: extractUserNoteFromRemarks(input.remarks) || undefined,
    externalLogId,
    externalLogSource,
    createdById: user?.id,
    createdByName: user?.name,
    createdByRole: user?.role,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  // 2. Save to Supabase (graceful fallback if migration not yet run)
  if (!tableUnavailable) {
    try {
      const { error } = await supabase
        .from('internal_fuel_sales')
        .insert([mapSaleToDb(sale)]);
      if (error) {
        if (isMissingTableError(error)) {
          tableUnavailable = true;
        } else {
          console.warn('[InternalSales] Supabase insert warning:', error.message);
        }
      }
    } catch (err) {
      console.warn('[InternalSales] Supabase insert fallback:', err);
    }
  }

  // 3. Persist local cache & broadcast
  const updatedLocal = dedupeAndSortSales([sale, ...readLocal()]);
  writeLocal(updatedLocal);
  emitUpdated();

  // 4. Audit trail
  activityLogService.logAction(user || null, {
    module: LogModule.INTERNAL_SALES,
    action: LogAction.CREATE,
    entity_type: 'internal_fuel_sale',
    entity_id: sale.id,
    entity_label: `${sale.deliveryNumber} (${formatFuelTypeLabel(sale.fuelType)})`,
    description: `Logged MACL internal ${formatFuelTypeLabel(sale.fuelType)} sale: ${sale.volume.toLocaleString()} L to ${sale.department} (EQ: ${sale.equipmentId})`,
    after_state: sale,
  });

  const flightLog = syncedFlightLog
    ? { ...internalSaleToFlightLog(sale), ...syncedFlightLog, operatorName: department }
    : internalSaleToFlightLog(sale);

  return { sale, flightLog };
}

export async function updateInternalSale(
  sale: InternalFuelSale,
  updates: Partial<InternalFuelSale>,
  user?: User | null
): Promise<InternalFuelSale> {
  if (!canEditInternalSale(user?.role, sale.fuelType)) {
    throw new Error('You do not have permission to edit this internal fuel sale record.');
  }

  const department = normalizeMaclDepartment(updates.department ?? sale.department);
  const equipmentId = ((updates.equipmentId ?? sale.equipmentId) || '').trim().toUpperCase() || '-';
  const eqOperator = ((updates.eqOperator ?? sale.eqOperator) || '').trim().toUpperCase() || '-';
  const officer = ((updates.officer ?? sale.officer) || '').trim().toUpperCase() || '-';
  const method: InternalSaleMethod = updates.method ?? sale.method;
  const service: InternalSaleService = updates.service ?? sale.service;
  const volume = Number(updates.volume ?? sale.volume) || 0;
  const operationalDate = updates.operationalDate ?? sale.operationalDate;
  const deliveryNumber = ((updates.deliveryNumber ?? sale.deliveryNumber) || '').trim().toUpperCase();
  const sourceStation: InternalSaleSourceStation = updates.sourceStation ?? sale.sourceStation ?? (sale.fuelType === 'JET_A1' ? 'ITP' : 'LFS');
  const note = updates.remarks !== undefined ? updates.remarks : sale.remarks;

  if (volume <= 0) {
    throw new Error('Volume must be greater than 0 liters.');
  }

  const structuredRemarks = buildInternalSaleRemarks({
    fuelType: sale.fuelType,
    department,
    equipmentId,
    eqOperator,
    officer,
    method,
    service,
    remarks: note,
  });

  const updatedSale: InternalFuelSale = {
    ...sale,
    deliveryNumber,
    operationalDate,
    department,
    equipmentId,
    eqOperator,
    officer,
    method,
    service,
    volume,
    sourceStation,
    remarks: extractUserNoteFromRemarks(note) || undefined,
    updatedAt: serverTimeService.getServerIso(),
  };

  // 1. Update BigQuery if linked
  if (sale.externalLogId) {
    try {
      if (sale.externalLogSource === 'FILLING_STATION_LOG' || sale.fuelType !== 'JET_A1') {
        await supabaseService.updateFillingStationLog(sale.externalLogId, {
          station: sourceStation === 'ITP' ? 'LFS' : sourceStation,
          fuelType: sale.fuelType === 'DIESEL' ? 'Diesel' : 'Petrol',
          date: operationalDate,
          invoiceNumber: deliveryNumber.replace(/^MLE-/i, ''),
          vehicleReg: equipmentId,
          driverName: 'MACL',
          volume,
          paymentMode: method,
          receivedBy: department,
          equipmentName: equipmentId,
          operatorId: officer,
          remarks: structuredRemarks,
        });
      } else {
        await supabaseService.updateFlightLog(
          sale.externalLogId,
          {
            deliveryNumber,
            operationalDate,
            vehicleId: equipmentId,
            operatorName: department,
            tacticalOperator: eqOperator,
            officer,
            paymentType: method,
            intDom: service,
            volume,
            remarks: structuredRemarks,
            airline: 'MACL',
            co: 'MACL',
            flightNumber: '-',
            aircraftReg: '-',
            aircraftType: '-',
          },
          sale.deliveryNumber
        );
      }
    } catch (err) {
      console.warn('[InternalSales] BigQuery update warning:', err);
    }
  }

  // 2. Update Supabase
  if (!tableUnavailable && !sale.id.startsWith('bq-')) {
    try {
      const { error } = await supabase
        .from('internal_fuel_sales')
        .update(mapSaleToDb(updatedSale))
        .eq('id', sale.id);
      if (error && isMissingTableError(error)) {
        tableUnavailable = true;
      }
    } catch (err) {
      console.warn('[InternalSales] Supabase update warning:', err);
    }
  }

  // 3. Update local cache
  const local = readLocal();
  const idx = local.findIndex(r => r.id === sale.id || (sale.externalLogId && r.externalLogId === sale.externalLogId));
  if (idx !== -1) {
    local[idx] = updatedSale;
    writeLocal(local);
  } else {
    writeLocal([updatedSale, ...local]);
  }
  emitUpdated();

  activityLogService.logAction(user || null, {
    module: LogModule.INTERNAL_SALES,
    action: LogAction.UPDATE,
    entity_type: 'internal_fuel_sale',
    entity_id: sale.id,
    entity_label: `${updatedSale.deliveryNumber} (${formatFuelTypeLabel(updatedSale.fuelType)})`,
    description: `Updated MACL internal ${formatFuelTypeLabel(updatedSale.fuelType)} sale for ${updatedSale.department}`,
    before_state: sale,
    after_state: updatedSale,
  });

  return updatedSale;
}

export async function deleteInternalSale(
  sale: InternalFuelSale,
  user?: User | null
): Promise<void> {
  if (!canEditInternalSale(user?.role, sale.fuelType)) {
    throw new Error('You do not have permission to delete this internal fuel sale record.');
  }

  // 1. Delete from BigQuery if linked
  if (sale.externalLogId) {
    try {
      if (sale.externalLogSource === 'FILLING_STATION_LOG' || sale.fuelType !== 'JET_A1') {
        await supabaseService.deleteFillingStationLog(sale.externalLogId);
      } else {
        await supabaseService.deleteFlightLog(sale.externalLogId, '-', sale.deliveryNumber);
      }
    } catch (err) {
      console.warn('[InternalSales] BigQuery delete warning:', err);
    }
  }

  // 2. Soft delete in Supabase
  if (!tableUnavailable && !sale.id.startsWith('bq-')) {
    try {
      const { error } = await supabase
        .from('internal_fuel_sales')
        .update({ is_deleted: true, updated_at: serverTimeService.getServerIso() })
        .eq('id', sale.id);
      if (error && isMissingTableError(error)) {
        tableUnavailable = true;
      }
    } catch (err) {
      console.warn('[InternalSales] Supabase delete warning:', err);
    }
  }

  // 3. Remove from local cache & track deleted ID so refresh doesn't resurrect
  writeLocal(readLocal().filter(r => r.id !== sale.id && (!sale.externalLogId || r.externalLogId !== sale.externalLogId)));
  try {
    const rawDel = localStorage.getItem('fms_deleted_log_ids');
    const deletedIds: string[] = rawDel ? JSON.parse(rawDel) : [];
    if (sale.externalLogId && !deletedIds.includes(sale.externalLogId)) deletedIds.push(sale.externalLogId);
    if (sale.deliveryNumber && sale.deliveryNumber !== '-' && !deletedIds.includes(sale.deliveryNumber)) deletedIds.push(sale.deliveryNumber);
    localStorage.setItem('fms_deleted_log_ids', JSON.stringify(deletedIds.slice(-200)));
  } catch {}
  emitUpdated();

  activityLogService.logAction(user || null, {
    module: LogModule.INTERNAL_SALES,
    action: LogAction.DELETE,
    entity_type: 'internal_fuel_sale',
    entity_id: sale.id,
    entity_label: `${sale.deliveryNumber} (${formatFuelTypeLabel(sale.fuelType)})`,
    description: `Deleted MACL internal ${formatFuelTypeLabel(sale.fuelType)} sale for ${sale.department} (${sale.volume.toLocaleString()} L)`,
    before_state: sale,
  });
}
