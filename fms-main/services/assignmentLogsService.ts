import { supabase } from '../supabase';
import { supabaseService } from './supabaseService';
import { MOCK_USERS } from '../constants';
import { resolveStaffDesignation } from '../constants/itpDesignations';
import { FlightLog, StaffMember, UserRole } from '../types';

export type AssignmentShift = 'Morning' | 'Evening' | 'Night';
export type AssignmentCategory = 'DOM' | 'DAILY' | 'DIESEL' | 'JET' | 'STOCK';

export const ASSIGNMENT_SHIFTS: AssignmentShift[] = ['Morning', 'Evening', 'Night'];

export interface DomesticAssignmentRecord {
  id: string;
  date: string;
  day: string;
  shift: AssignmentShift;
  teamId: string;
  teamName: string;
  op1Id: string;
  op2Id: string;
  source: 'briefing' | 'legacy';
}

export interface EquipmentAssignmentRecord {
  id: string;
  date: string;
  day: string;
  shift: AssignmentShift;
  shiftType: 'DAILY' | 'DIESEL';
  equipmentId: string;
  op1Id: string;
  op2Id: string;
  completed: boolean;
  source: 'briefing' | 'legacy';
}

export interface JetTransferRecord {
  id: string;
  date: string;
  day: string;
  shift: AssignmentShift;
  op1Id: string;
  op2Id: string;
  enabled: boolean;
}

export interface StockAssignmentRecord {
  id: string;
  date: string;
  day: string;
  shift: AssignmentShift;
  staffId: string;
}

export interface StaffAssignmentEvent {
  id: string;
  date: string;
  day: string;
  shift: AssignmentShift;
  category: AssignmentCategory;
  detail: string;
  partnerName?: string;
  roleSlot?: string;
}

export interface StaffRotationSummary {
  staffId: string;
  rcNo: string;
  name: string;
  role: string;
  designation: string;
  lastDom?: string;
  lastStock?: string;
  lastDaily?: string;
  lastDiesel?: string;
  lastJet?: string;
  counts: {
    dom: number;
    stock: number;
    daily: number;
    diesel: number;
    jet: number;
    total: number;
  };
  events: StaffAssignmentEvent[];
}

export interface InchargeRefuelingRecord {
  id: string;
  log: FlightLog;
  date: string;
  day: string;
  rcNo: string;
  managerId: string;
  managerName: string;
  airline: string;
  flightNumber: string;
  aircraftType: string;
  equipment: string;
  operatorName: string;
  stand: string;
  quantity: number;
  remarks: string;
}

export interface AssignmentDataset {
  domestic: DomesticAssignmentRecord[];
  daily: EquipmentAssignmentRecord[];
  diesel: EquipmentAssignmentRecord[];
  jetTransfer: JetTransferRecord[];
  stock: StockAssignmentRecord[];
  rawBriefingCount: number;
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Normalize any ISO date or timestamp string to YYYY-MM-DD */
export function normalizeDateStr(val?: string | null): string {
  if (!val) return '';
  const trimmed = String(val).trim();
  const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
}

/** Timezone-safe day-of-week helper (Maldives UTC+5 safe) */
export function formatDayShort(isoDate?: string | null): string {
  const clean = normalizeDateStr(isoDate);
  if (!clean) return '-';
  const d = new Date(`${clean}T00:00:00`);
  if (Number.isNaN(d.getTime())) return '-';
  return DAY_NAMES[d.getDay()] || '-';
}

/** Format YYYY-MM-DD -> 19-Dec or 01-Feb-26 */
export function formatDateDDMMM(isoDate?: string | null, includeYear = false): string {
  const clean = normalizeDateStr(isoDate);
  if (!clean) return '';
  const d = new Date(`${clean}T00:00:00`);
  if (Number.isNaN(d.getTime())) return clean;
  const dd = String(d.getDate()).padStart(2, '0');
  const mmm = MONTH_NAMES[d.getMonth()] || '';
  if (!includeYear) return `${dd}-${mmm}`;
  const yy = String(d.getFullYear()).slice(-2);
  return `${dd}-${mmm}-${yy}`;
}

/** Days between isoDate and today (0 = today, positive = past days) */
export function daysAgoFromToday(isoDate?: string | null): number | null {
  const clean = normalizeDateStr(isoDate);
  if (!clean) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const target = new Date(`${clean}T00:00:00`).getTime();
  if (Number.isNaN(target)) return null;
  return Math.max(0, Math.round((today - target) / 86400000));
}

/** Local YYYY-MM-DD date offset from today */
export function getLocalIsoDate(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Match staff by id, employeeId (RC No), or case-insensitive name (with MOCK_USERS fallback for legacy IDs like u7) */
export function resolveStaff(idOrName: string | undefined | null, staffList: StaffMember[]): StaffMember | undefined {
  if (!idOrName) return undefined;
  const raw = String(idOrName).trim();
  if (!raw) return undefined;
  const lower = raw.toLowerCase();

  const findIn = (list: any[]) =>
    list.find((s) => s.id === raw) ||
    list.find((s) => s.employeeId && String(s.employeeId).trim().toLowerCase() === lower) ||
    list.find((s) => s.name && String(s.name).trim().toLowerCase() === lower);

  const direct = findIn(staffList);
  if (direct) return direct;

  const mockMatch = findIn(MOCK_USERS as any[]);
  if (mockMatch) {
    // Try mapping the mock user back to a live staffList record by name or employeeId
    const byLive =
      (mockMatch.employeeId &&
        staffList.find(
          (s) => s.employeeId && s.employeeId.trim().toLowerCase() === String(mockMatch.employeeId).trim().toLowerCase()
        )) ||
      (mockMatch.name &&
        staffList.find((s) => s.name && s.name.trim().toLowerCase() === String(mockMatch.name).trim().toLowerCase()));
    if (byLive) return byLive;
    return {
      id: String(mockMatch.id),
      name: String(mockMatch.name || raw),
      role: (mockMatch.role as UserRole) || UserRole.ITP_OPERATOR,
      employeeId: String(mockMatch.employeeId || '-'),
      status: 'active',
      joinDate: '',
    };
  }
  return undefined;
}

/** Authoritative 75-staff short-name registry keyed by RC number (normalized uppercase) */
const STAFF_SHORT_NAME_BY_RC: Record<string, string> = {
  'A-7000': 'ALAF',
  'A-5438': 'A.ASHFAQ',
  'A-10607': 'A.SHAHEEN',
  'A-9117': 'A.THOLAAL',
  'A-6980': 'ABDULLA AH.',
  'A-6155': 'AFSAH',
  'A-6836': 'AH.ABDULLA',
  'A-1361': 'AH.ADAM',
  'A-8369': 'AHMED IB.',
  'A-7282': 'AHUSAN',
  'A-8724': 'ALEEF',
  'A-3047': 'ALI IBRAHIM',
  'A-6746': 'ALI RASHAADH',
  'A-3292': 'ALI SHIHAAN',
  'A-5701': 'AMEEN',
  'A-2708': 'AMEEZ',
  'A-7271': 'ANOOF',
  'A-3639': 'ASIR',
  'A-5055': 'ASLAM',
  'A-6606': 'AZHAN',
  'A-9116': 'EEJAZ',
  'A-9012': 'FAATHIH',
  'A-6133': 'FAYAZ',
  'A-8276': 'H.ASHFAG',
  'A-6252': 'H.SHAHUM',
  'A-6600': 'HAMDHAN',
  '1972': 'HANEEF',
  'A-6780': 'HASSAN AB.',
  'A-7881': 'HUMAAM',
  'A-5728': 'IKLEEL',
  'A-3052': 'IMAAD',
  'A-8387': 'IS.ADAM',
  'A-8633': 'IS.WAHEED',
  'A-2662': 'ISMAIL ALI',
  'A-2709': 'JAMEEL',
  'A-5384': 'JAZLEEN',
  'A-5989': 'JINAAN',
  'A-8026': 'JUMAAN',
  'A-3036': 'JUMAIL',
  'A-10608': 'M.AIMAN',
  'A-8810': 'M.SHAHUM',
  'A-5811': 'MAADHIH',
  'A-7483': 'MAUMAN',
  'A-4716': 'MUNAWWARU',
  'A-3038': 'MUNAZ',
  'A-8581': 'MUNEEF',
  'A-5582': 'MUSHFIQ',
  'A-6422': 'NAAJEE',
  'A-3287': 'NAFIU',
  'A-4718': 'NASEEM',
  'A-7523': 'NAUSHAD',
  'A-4707': 'NAVEEZ',
  'A-9043': 'NISHAN',
  'A-7323': 'QADIR',
  'A-3054': 'A.RAHMAN',
  'A-7265': 'RAJWAN',
  'A-8027': 'RAZZAN',
  'A-3968': 'REEHAN',
  'A-7708': 'RISAAL',
  'A-3162': 'SAM AAN',
  'A-8288': 'SHAIKHAN',
  'A-10609': 'SHAMIKH',
  'A-1159': 'SHAREEF IB.',
  'A-6102': 'SHINAAN',
  'A-9168': 'SINAAN',
  'A-3166': 'THOLAL',
  'A-7449': 'ZABEEH',
  '472': 'ZAREER',
  'A-10721': 'A.QADIR',
  'A-10740': 'M.SHAREEF',
  'A-10739': 'NASIH',
  'A-10785': 'H.SAMMAH',
  'A-10984': "IZ'AAN",
  'A-10985': 'SABOOH',
  'A-11072': 'M.ISMAIL',
};

const SHORT_NAME_BY_RC_COMPACT: Record<string, string> = {};
Object.entries(STAFF_SHORT_NAME_BY_RC).forEach(([rc, shortName]) => {
  SHORT_NAME_BY_RC_COMPACT[rc.toUpperCase()] = shortName;
  SHORT_NAME_BY_RC_COMPACT[rc.toUpperCase().replace(/-/g, '')] = shortName;
});

/** Return official short designation without text after first comma */
export function formatShortDesignation(staff?: {
  employeeId?: string | null;
  designation?: string | null;
  role?: UserRole;
}): string {
  if (!staff) return 'Staff';
  const resolved =
    resolveStaffDesignation(staff) ||
    staff.designation ||
    (staff.role ? staff.role.replace(/^ITP_/, '').replace(/_/g, ' ') : 'Staff');
  return String(resolved).split(',')[0].trim() || 'Staff';
}

/** Concise uppercase short form for assignment tables (uses official RC registry first) */
export function formatShortStaffName(staff?: StaffMember, fallback?: string): string {
  if (staff?.employeeId) {
    const rcKey = staff.employeeId.trim().toUpperCase();
    const mapped =
      SHORT_NAME_BY_RC_COMPACT[rcKey] ||
      SHORT_NAME_BY_RC_COMPACT[rcKey.replace(/-/g, '')];
    if (mapped) return mapped;
  }

  const full = (staff?.name || fallback || '').trim();
  if (!full) return '';

  // Also check if fallback itself is a known short form or RC number
  const upperFull = full.toUpperCase();
  const mappedFallback =
    SHORT_NAME_BY_RC_COMPACT[upperFull] ||
    SHORT_NAME_BY_RC_COMPACT[upperFull.replace(/-/g, '')];
  if (mappedFallback) return mappedFallback;

  const parts = full.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].toUpperCase();
  if (parts.length === 2) {
    return `${parts[0][0]}.${parts[1]}`.toUpperCase();
  }
  return `${parts[0][0]}.${parts[parts.length - 1]}`.toUpperCase();
}

/** Natural sort: RF-02..RF-17 first, then HD-01..HD-09, then any others */
export function sortEquipmentIds(ids: string[]): string[] {
  const rank = (id: string) => {
    const u = id.toUpperCase();
    if (u.startsWith('RF')) return 0;
    if (u.startsWith('HD')) return 1;
    return 2;
  };
  const num = (id: string) => {
    const m = id.match(/(\d+)/);
    return m ? parseInt(m[1], 10) : 9999;
  };
  return Array.from(new Set(ids.filter(Boolean))).sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    const na = num(a);
    const nb = num(b);
    if (na !== nb) return na - nb;
    return a.localeCompare(b);
  });
}

function normalizeShift(raw?: string | null): AssignmentShift {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'evening') return 'Evening';
  if (s === 'night') return 'Night';
  return 'Morning';
}

const shiftOrder: Record<AssignmentShift, number> = {
  Morning: 0,
  Evening: 1,
  Night: 2,
};

/**
 * Fetch historical Domestic, Daily, Diesel, Jet Transfer & Stock assignments
 * from `shift_briefing_info` merged with legacy `domestic_assignments` and
 * `equipment_assignments` tables.
 */
export async function fetchAssignmentDataset(
  startDate: string,
  endDate: string
): Promise<AssignmentDataset> {
  const [briefingRes, legacyDomRes, legacyEqRes] = await Promise.allSettled([
    supabase
      .from('shift_briefing_info')
      .select('id, date, shift, diesel_needs, staff_assignments')
      .gte('date', startDate)
      .lte('date', endDate)
      .order('date', { ascending: false }),
    supabase
      .from('domestic_assignments')
      .select('*')
      .gte('assignment_date', startDate)
      .lte('assignment_date', endDate),
    supabase
      .from('equipment_assignments')
      .select('*')
      .gte('assignment_date', startDate)
      .lte('assignment_date', endDate),
  ]);

  const domestic: DomesticAssignmentRecord[] = [];
  const daily: EquipmentAssignmentRecord[] = [];
  const diesel: EquipmentAssignmentRecord[] = [];
  const jetTransfer: JetTransferRecord[] = [];
  const stock: StockAssignmentRecord[] = [];

  const seenDomByDateTeam = new Set<string>();
  const seenEqByDateUnitType = new Set<string>();
  let rawBriefingCount = 0;

  if (briefingRes.status === 'fulfilled' && !briefingRes.value.error && Array.isArray(briefingRes.value.data)) {
    const rows = briefingRes.value.data;
    rawBriefingCount = rows.length;

    for (const row of rows) {
      const date = normalizeDateStr(row.date);
      if (!date) continue;
      const day = formatDayShort(date);
      const shift = normalizeShift(row.shift);
      const sa = row.staff_assignments || {};
      const dailyCompleted = new Set<string>(
        Array.isArray(sa.dailyCompleted) ? sa.dailyCompleted.map((v: any) => String(v)) : []
      );

      // Domestic Teams
      if (Array.isArray(sa.domesticTeams)) {
        sa.domesticTeams.forEach((team: any, idx: number) => {
          const op1Id = String(team?.op1 || '').trim();
          const op2Id = String(team?.op2 || '').trim();
          if (!op1Id && !op2Id) return;
          const teamName = String(team?.name || `Team ${idx + 1}`).trim();
          const teamId = String(team?.id || `t${idx + 1}`).trim();
          seenDomByDateTeam.add(`${date}__${teamName.toLowerCase()}`);
          domestic.push({
            id: `${date}_${shift}_${teamId}`,
            date,
            day,
            shift,
            teamId,
            teamName,
            op1Id,
            op2Id,
            source: 'briefing',
          });
        });
      }

      // Daily Equipment Checks
      if (sa.equipmentAssignments && typeof sa.equipmentAssignments === 'object') {
        Object.entries(sa.equipmentAssignments).forEach(([eqId, val]: [string, any]) => {
          const op1Id = String(val?.op1 || '').trim();
          const op2Id = String(val?.op2 || '').trim();
          if (!op1Id && !op2Id) return;
          const cleanEq = eqId.trim();
          seenEqByDateUnitType.add(`${date}__${cleanEq.toLowerCase()}__DAILY`);
          daily.push({
            id: `${date}_${shift}_DAILY_${cleanEq}`,
            date,
            day,
            shift,
            shiftType: 'DAILY',
            equipmentId: cleanEq,
            op1Id,
            op2Id,
            completed: dailyCompleted.has(cleanEq),
            source: 'briefing',
          });
        });
      }

      // Diesel Assignments
      if (sa.dieselAssignments && typeof sa.dieselAssignments === 'object') {
        Object.entries(sa.dieselAssignments).forEach(([eqId, val]: [string, any]) => {
          const op1Id = String(val?.op1 || '').trim();
          const op2Id = String(val?.op2 || '').trim();
          if (!op1Id && !op2Id) return;
          const cleanEq = eqId.trim();
          seenEqByDateUnitType.add(`${date}__${cleanEq.toLowerCase()}__DIESEL`);
          diesel.push({
            id: `${date}_${shift}_DIESEL_${cleanEq}`,
            date,
            day,
            shift,
            shiftType: 'DIESEL',
            equipmentId: cleanEq,
            op1Id,
            op2Id,
            completed: false,
            source: 'briefing',
          });
        });
      }

      // Jet Transfer
      if (sa.jetTransfer && typeof sa.jetTransfer === 'object') {
        const op1Id = String(sa.jetTransfer.op1 || '').trim();
        const op2Id = String(sa.jetTransfer.op2 || '').trim();
        const enabled = Boolean(sa.jetTransfer.enabled);
        if (enabled || op1Id || op2Id) {
          jetTransfer.push({
            id: `${date}_${shift}_JET`,
            date,
            day,
            shift,
            op1Id,
            op2Id,
            enabled: enabled || Boolean(op1Id || op2Id),
          });
        }
      }

      // Stock Assignment
      if (sa.stockAssignment && typeof sa.stockAssignment === 'object') {
        const staffId = String(sa.stockAssignment.staffId || '').trim();
        if (staffId) {
          stock.push({
            id: `${date}_${shift}_STOCK`,
            date,
            day,
            shift,
            staffId,
          });
        }
      }
    }
  } else if (briefingRes.status === 'fulfilled' && briefingRes.value.error) {
    console.warn('[assignmentLogsService] shift_briefing_info query failed:', briefingRes.value.error);
  }

  // Merge legacy domestic_assignments if not already covered
  if (legacyDomRes.status === 'fulfilled' && !legacyDomRes.value.error && Array.isArray(legacyDomRes.value.data)) {
    for (const row of legacyDomRes.value.data) {
      const date = normalizeDateStr(row.assignment_date);
      if (!date) continue;
      const teamName = String(row.team_name || 'Team 1').trim();
      const key = `${date}__${teamName.toLowerCase()}`;
      if (seenDomByDateTeam.has(key)) continue;
      const op1Id = String(row.operator1_id || '').trim();
      const op2Id = String(row.operator2_id || '').trim();
      if (!op1Id && !op2Id) continue;
      domestic.push({
        id: `legacy_dom_${row.id || `${date}_${teamName}`}`,
        date,
        day: formatDayShort(date),
        shift: 'Morning',
        teamId: teamName.toLowerCase().replace(/\s+/g, '-'),
        teamName,
        op1Id,
        op2Id,
        source: 'legacy',
      });
    }
  }

  // Merge legacy equipment_assignments if not already covered
  if (legacyEqRes.status === 'fulfilled' && !legacyEqRes.value.error && Array.isArray(legacyEqRes.value.data)) {
    for (const row of legacyEqRes.value.data) {
      const date = normalizeDateStr(row.assignment_date);
      if (!date) continue;
      const eqId = String(row.equipment_id || '').trim();
      const shiftType = String(row.shift_type || 'DAILY').toUpperCase() === 'DIESEL' ? 'DIESEL' : 'DAILY';
      const key = `${date}__${eqId.toLowerCase()}__${shiftType}`;
      if (seenEqByDateUnitType.has(key)) continue;
      const op1Id = String(row.operator1_id || '').trim();
      const op2Id = String(row.operator2_id || '').trim();
      if (!op1Id && !op2Id) continue;
      const rec: EquipmentAssignmentRecord = {
        id: `legacy_eq_${row.id || `${date}_${eqId}_${shiftType}`}`,
        date,
        day: formatDayShort(date),
        shift: 'Morning',
        shiftType,
        equipmentId: eqId,
        op1Id,
        op2Id,
        completed: false,
        source: 'legacy',
      };
      if (shiftType === 'DIESEL') diesel.push(rec);
      else daily.push(rec);
    }
  }

  const byDateDescShift = (a: { date: string; shift: AssignmentShift }, b: { date: string; shift: AssignmentShift }) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return shiftOrder[a.shift] - shiftOrder[b.shift];
  };

  domestic.sort((a, b) => byDateDescShift(a, b) || a.teamName.localeCompare(b.teamName));
  daily.sort((a, b) => byDateDescShift(a, b) || a.equipmentId.localeCompare(b.equipmentId));
  diesel.sort((a, b) => byDateDescShift(a, b) || a.equipmentId.localeCompare(b.equipmentId));
  jetTransfer.sort(byDateDescShift);
  stock.sort(byDateDescShift);

  return { domestic, daily, diesel, jetTransfer, stock, rawBriefingCount };
}

/** Build Staff Rotation / Last-Assigned Summary Matrix (Reference SS 1) */
export function buildStaffRotationMatrix(
  dataset: AssignmentDataset,
  staffList: StaffMember[]
): StaffRotationSummary[] {
  const map = new Map<string, StaffRotationSummary>();

  const getOrCreate = (rawId: string): StaffRotationSummary | null => {
    if (!rawId || !rawId.trim()) return null;
    const matched = resolveStaff(rawId, staffList);
    const key = matched ? matched.id : `unknown:${rawId.trim().toLowerCase()}`;
    const existing = map.get(key);
    if (existing) return existing;
    const entry: StaffRotationSummary = {
      staffId: matched ? matched.id : rawId.trim(),
      rcNo: matched?.employeeId || '-',
      name: matched?.name || rawId.trim(),
      role: matched?.role || 'STAFF',
      designation: formatShortDesignation(matched),
      counts: { dom: 0, stock: 0, daily: 0, diesel: 0, jet: 0, total: 0 },
      events: [],
    };
    map.set(key, entry);
    return entry;
  };

  // Seed all active ITP staff so members with zero assignments still appear
  for (const member of staffList) {
    if (member.status === 'inactive') continue;
    const isItp =
      member.role === UserRole.ITP_OFFICER ||
      member.role === UserRole.ITP_OPERATOR ||
      member.role === UserRole.ITP_HD_OPERATOR ||
      member.role === UserRole.ITP_SUPERVISOR ||
      member.role === UserRole.ITP_MANAGER;
    if (isItp) {
      getOrCreate(member.id);
    }
  }

  const updateMax = (curr: string | undefined, next: string) => (!curr || next > curr ? next : curr);

  const staffName = (id: string) => resolveStaff(id, staffList)?.name || id || undefined;

  for (const r of dataset.domestic) {
    if (r.op1Id) {
      const s = getOrCreate(r.op1Id);
      if (s) {
        s.lastDom = updateMax(s.lastDom, r.date);
        s.counts.dom += 1;
        s.counts.total += 1;
        s.events.push({
          id: `${r.id}_op1`,
          date: r.date,
          day: r.day,
          shift: r.shift,
          category: 'DOM',
          detail: r.teamName,
          partnerName: r.op2Id ? staffName(r.op2Id) : undefined,
          roleSlot: 'Operator',
        });
      }
    }
    if (r.op2Id) {
      const s = getOrCreate(r.op2Id);
      if (s) {
        s.lastDom = updateMax(s.lastDom, r.date);
        s.counts.dom += 1;
        s.counts.total += 1;
        s.events.push({
          id: `${r.id}_op2`,
          date: r.date,
          day: r.day,
          shift: r.shift,
          category: 'DOM',
          detail: r.teamName,
          partnerName: r.op1Id ? staffName(r.op1Id) : undefined,
          roleSlot: 'Officer',
        });
      }
    }
  }

  for (const r of dataset.daily) {
    if (r.op1Id) {
      const s = getOrCreate(r.op1Id);
      if (s) {
        s.lastDaily = updateMax(s.lastDaily, r.date);
        s.counts.daily += 1;
        s.counts.total += 1;
        s.events.push({
          id: `${r.id}_op1`,
          date: r.date,
          day: r.day,
          shift: r.shift,
          category: 'DAILY',
          detail: r.equipmentId,
          partnerName: r.op2Id ? staffName(r.op2Id) : undefined,
          roleSlot: 'Operator',
        });
      }
    }
    if (r.op2Id) {
      const s = getOrCreate(r.op2Id);
      if (s) {
        s.lastDaily = updateMax(s.lastDaily, r.date);
        s.counts.daily += 1;
        s.counts.total += 1;
        s.events.push({
          id: `${r.id}_op2`,
          date: r.date,
          day: r.day,
          shift: r.shift,
          category: 'DAILY',
          detail: r.equipmentId,
          partnerName: r.op1Id ? staffName(r.op1Id) : undefined,
          roleSlot: 'Officer',
        });
      }
    }
  }

  for (const r of dataset.diesel) {
    if (r.op1Id) {
      const s = getOrCreate(r.op1Id);
      if (s) {
        s.lastDiesel = updateMax(s.lastDiesel, r.date);
        s.counts.diesel += 1;
        s.counts.total += 1;
        s.events.push({
          id: `${r.id}_op1`,
          date: r.date,
          day: r.day,
          shift: r.shift,
          category: 'DIESEL',
          detail: r.equipmentId,
          partnerName: r.op2Id ? staffName(r.op2Id) : undefined,
          roleSlot: 'Operator',
        });
      }
    }
    if (r.op2Id) {
      const s = getOrCreate(r.op2Id);
      if (s) {
        s.lastDiesel = updateMax(s.lastDiesel, r.date);
        s.counts.diesel += 1;
        s.counts.total += 1;
        s.events.push({
          id: `${r.id}_op2`,
          date: r.date,
          day: r.day,
          shift: r.shift,
          category: 'DIESEL',
          detail: r.equipmentId,
          partnerName: r.op1Id ? staffName(r.op1Id) : undefined,
          roleSlot: 'Officer',
        });
      }
    }
  }

  for (const r of dataset.jetTransfer) {
    if (r.op1Id) {
      const s = getOrCreate(r.op1Id);
      if (s) {
        s.lastJet = updateMax(s.lastJet, r.date);
        s.counts.jet += 1;
        s.counts.total += 1;
        s.events.push({
          id: `${r.id}_op1`,
          date: r.date,
          day: r.day,
          shift: r.shift,
          category: 'JET',
          detail: 'Jet Transfer',
          partnerName: r.op2Id ? staffName(r.op2Id) : undefined,
          roleSlot: 'Jet Operator',
        });
      }
    }
    if (r.op2Id) {
      const s = getOrCreate(r.op2Id);
      if (s) {
        s.lastJet = updateMax(s.lastJet, r.date);
        s.counts.jet += 1;
        s.counts.total += 1;
        s.events.push({
          id: `${r.id}_op2`,
          date: r.date,
          day: r.day,
          shift: r.shift,
          category: 'JET',
          detail: 'Jet Transfer',
          partnerName: r.op1Id ? staffName(r.op1Id) : undefined,
          roleSlot: 'Jet Officer',
        });
      }
    }
  }

  for (const r of dataset.stock) {
    const s = getOrCreate(r.staffId);
    if (s) {
      s.lastStock = updateMax(s.lastStock, r.date);
      s.counts.stock += 1;
      s.counts.total += 1;
      s.events.push({
        id: r.id,
        date: r.date,
        day: r.day,
        shift: r.shift,
        category: 'STOCK',
        detail: 'Tank Stock Check',
        roleSlot: 'Assigned',
      });
    }
  }

  return Array.from(map.values())
    .map((entry) => ({
      ...entry,
      events: entry.events.sort((a, b) => b.date.localeCompare(a.date) || shiftOrder[a.shift] - shiftOrder[b.shift]),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ── Admin Safe-Merge Persistence Helpers ─────────────────────────────────────

async function loadBriefingForMerge(date: string, shift: AssignmentShift) {
  const existing = await supabaseService.getShiftBriefingInfo(date, shift);
  return {
    info: Array.isArray(existing?.info) ? existing.info : [],
    dieselNeeds: Array.isArray(existing?.dieselNeeds) ? existing.dieselNeeds : [],
    staffAssignments: existing?.staffAssignments ? { ...existing.staffAssignments } : {},
  };
}

export async function saveDomesticEntry(
  date: string,
  shift: AssignmentShift,
  teamName: string,
  op1Id: string,
  op2Id: string,
  existingTeamId?: string
): Promise<void> {
  const current = await loadBriefingForMerge(date, shift);
  const teams = Array.isArray(current.staffAssignments.domesticTeams)
    ? [...current.staffAssignments.domesticTeams]
    : [];

  const targetIdx = teams.findIndex(
    (t: any) =>
      (existingTeamId && t?.id === existingTeamId) ||
      String(t?.name || '').trim().toLowerCase() === teamName.trim().toLowerCase()
  );

  const teamNumMatch = teamName.match(/(\d+)/);
  const generatedId = existingTeamId || (teamNumMatch ? `t${teamNumMatch[1]}` : `t_${Date.now()}`);

  if (targetIdx >= 0) {
    teams[targetIdx] = { ...teams[targetIdx], name: teamName, op1: op1Id, op2: op2Id };
  } else {
    teams.push({ id: generatedId, name: teamName, op1: op1Id, op2: op2Id });
  }

  current.staffAssignments.domesticTeams = teams;
  await supabaseService.upsertShiftBriefingInfo(date, shift, current.info, current.dieselNeeds, current.staffAssignments);
  await supabaseService.upsertDomesticAssignment(date, teamName, op1Id, op2Id).catch(() => {});
}

export async function deleteDomesticEntry(
  date: string,
  shift: AssignmentShift,
  teamId: string,
  teamName: string
): Promise<void> {
  const current = await loadBriefingForMerge(date, shift);
  const teams = Array.isArray(current.staffAssignments.domesticTeams)
    ? current.staffAssignments.domesticTeams.filter(
        (t: any) => t?.id !== teamId && String(t?.name || '').trim().toLowerCase() !== teamName.trim().toLowerCase()
      )
    : [];
  current.staffAssignments.domesticTeams = teams;
  await supabaseService.upsertShiftBriefingInfo(date, shift, current.info, current.dieselNeeds, current.staffAssignments);
  // Clear legacy table row if present
  try {
    await supabase.from('domestic_assignments').delete().eq('id', `${date}_${teamName}`);
  } catch {}
}

export async function saveEquipmentEntry(
  date: string,
  shift: AssignmentShift,
  shiftType: 'DAILY' | 'DIESEL',
  equipmentId: string,
  op1Id: string,
  op2Id: string
): Promise<void> {
  const current = await loadBriefingForMerge(date, shift);
  const mapKey = shiftType === 'DIESEL' ? 'dieselAssignments' : 'equipmentAssignments';
  const existingMap =
    current.staffAssignments[mapKey] && typeof current.staffAssignments[mapKey] === 'object'
      ? { ...current.staffAssignments[mapKey] }
      : {};
  existingMap[equipmentId] = { op1: op1Id, op2: op2Id };
  current.staffAssignments[mapKey] = existingMap;

  await supabaseService.upsertShiftBriefingInfo(date, shift, current.info, current.dieselNeeds, current.staffAssignments);
  await supabaseService.upsertEquipmentAssignment(date, equipmentId, shiftType, op1Id, op2Id).catch(() => {});
}

export async function deleteEquipmentEntry(
  date: string,
  shift: AssignmentShift,
  shiftType: 'DAILY' | 'DIESEL',
  equipmentId: string
): Promise<void> {
  const current = await loadBriefingForMerge(date, shift);
  const mapKey = shiftType === 'DIESEL' ? 'dieselAssignments' : 'equipmentAssignments';
  const existingMap =
    current.staffAssignments[mapKey] && typeof current.staffAssignments[mapKey] === 'object'
      ? { ...current.staffAssignments[mapKey] }
      : {};
  delete existingMap[equipmentId];
  current.staffAssignments[mapKey] = existingMap;

  await supabaseService.upsertShiftBriefingInfo(date, shift, current.info, current.dieselNeeds, current.staffAssignments);
  try {
    await supabase.from('equipment_assignments').delete().eq('id', `${date}_${equipmentId}_${shiftType}`);
  } catch {}
}

export async function saveJetTransferEntry(
  date: string,
  shift: AssignmentShift,
  op1Id: string,
  op2Id: string,
  enabled: boolean
): Promise<void> {
  const current = await loadBriefingForMerge(date, shift);
  current.staffAssignments.jetTransfer = { op1: op1Id, op2: op2Id, enabled };
  await supabaseService.upsertShiftBriefingInfo(date, shift, current.info, current.dieselNeeds, current.staffAssignments);
}

export async function deleteJetTransferEntry(date: string, shift: AssignmentShift): Promise<void> {
  await saveJetTransferEntry(date, shift, '', '', false);
}

export async function saveStockEntry(date: string, shift: AssignmentShift, staffId: string): Promise<void> {
  const current = await loadBriefingForMerge(date, shift);
  current.staffAssignments.stockAssignment = { staffId };
  await supabaseService.upsertShiftBriefingInfo(date, shift, current.info, current.dieselNeeds, current.staffAssignments);
}

export async function deleteStockEntry(date: string, shift: AssignmentShift): Promise<void> {
  await saveStockEntry(date, shift, '');
}

// ── Duty In-Charges (ITP Managers) Refuelling Done Log ──────────────────────

interface DutyInchargeAliasEntry {
  rcNo: string;
  name: string;
  aliases: string[];
}

const DUTY_INCHARGE_ALIAS_DIR: DutyInchargeAliasEntry[] = [
  { rcNo: 'A-2708', name: 'Mohamed Ameez', aliases: ['AMEEZ', 'M.AMEEZ', 'M AMEEZ', 'MOHAMED AMEEZ'] },
  {
    rcNo: 'A-3162',
    name: 'Sam aan Moosa',
    aliases: ['SAM AAN', 'SAMAAN', "SAM'AAN", 'SAM-AAN', 'SAM AAN MOOSA', 'SAMAAN MOOSA'],
  },
  { rcNo: 'A-3968', name: 'Moosa Reehan', aliases: ['REEHAN', 'M.REEHAN', 'M REEHAN', 'MOOSA REEHAN'] },
  { rcNo: 'A-3639', name: 'Hussain Asir', aliases: ['ASIR', 'H.ASIR', 'H ASIR', 'HUSSAIN ASIR'] },
  { rcNo: 'A-6102', name: 'Hussain Shinaan', aliases: ['SHINAAN', 'H.SHINAAN', 'H SHINAAN', 'HUSSAIN SHINAAN'] },
  { rcNo: 'A-5384', name: 'Jazleen Jaufar', aliases: ['JAZLEEN', 'JAZLEEN JAUFAR'] },
  { rcNo: 'A-8026', name: 'Mohamed Jumaan', aliases: ['JUMAAN', 'M.JUMAAN', 'M JUMAAN', 'MOHAMED JUMAAN'] },
];

const COMMON_NAME_TOKENS = new Set([
  'MOHAMED',
  'AHMED',
  'HUSSAIN',
  'IBRAHIM',
  'ALI',
  'HASSAN',
  'ABDULLA',
  'MOOSA',
  'ISMAIL',
  'ADAM',
  'SOLIH',
  'AISHATH',
  'FATHIMATH',
  'MARIYAM',
]);

function normKey(s: string): string {
  return String(s || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
}

function compactKey(s: string): string {
  return String(s || '')
    .trim()
    .toUpperCase()
    .replace(/[\s.'’-]+/g, '');
}

/** Combine all live ITP Managers plus the 7 named Duty In-Charges (matched to live staffList when available). */
export function getDutyInchargeDirectory(staffList: StaffMember[]): StaffMember[] {
  const result: StaffMember[] = [];
  const seenIds = new Set<string>();
  const seenRcs = new Set<string>();

  const pushUnique = (member: StaffMember) => {
    const rc = normKey(member.employeeId || '');
    if (seenIds.has(member.id)) return;
    if (rc && rc !== '-' && seenRcs.has(rc)) return;
    seenIds.add(member.id);
    if (rc && rc !== '-') seenRcs.add(rc);
    result.push(member);
  };

  for (const s of staffList) {
    if (s.role === UserRole.ITP_MANAGER) {
      pushUnique(s);
    }
  }

  for (const entry of DUTY_INCHARGE_ALIAS_DIR) {
    const rcLower = entry.rcNo.toLowerCase();
    const nameCompact = compactKey(entry.name);
    const live =
      staffList.find((s) => s.employeeId && s.employeeId.trim().toLowerCase() === rcLower) ||
      staffList.find((s) => s.name && compactKey(s.name) === nameCompact);
    if (live) {
      pushUnique(live);
    } else {
      pushUnique({
        id: `dic-${entry.rcNo.toLowerCase()}`,
        employeeId: entry.rcNo,
        name: entry.name,
        role: UserRole.ITP_MANAGER,
        status: 'active',
        joinDate: '',
      });
    }
  }

  return result.sort((a, b) => a.name.localeCompare(b.name));
}

export function matchInchargeRefuelingRecords(
  logs: FlightLog[],
  staffList: StaffMember[],
  startDate: string,
  endDate: string
): InchargeRefuelingRecord[] {
  const managers = getDutyInchargeDirectory(staffList);
  if (managers.length === 0) return [];

  // Precompute lookup maps for fast alias + exact + distinctive-token matching
  const byExactId = new Map<string, StaffMember>();
  const byNormOrCompact = new Map<string, StaffMember>();
  const tokenToManagers = new Map<string, StaffMember[]>();

  for (const m of managers) {
    byExactId.set(m.id, m);
    if (m.employeeId && m.employeeId !== '-') {
      byNormOrCompact.set(normKey(m.employeeId), m);
      byNormOrCompact.set(compactKey(m.employeeId), m);
    }
    if (m.name) {
      byNormOrCompact.set(normKey(m.name), m);
      byNormOrCompact.set(compactKey(m.name), m);

      const tokens = normKey(m.name)
        .split(' ')
        .filter((t) => t.length >= 4 && !COMMON_NAME_TOKENS.has(t));
      for (const tok of tokens) {
        const list = tokenToManagers.get(tok) || [];
        if (!list.some((x) => x.id === m.id)) list.push(m);
        tokenToManagers.set(tok, list);
      }
    }
  }

  for (const entry of DUTY_INCHARGE_ALIAS_DIR) {
    const matched =
      byNormOrCompact.get(normKey(entry.rcNo)) ||
      byNormOrCompact.get(compactKey(entry.name));
    if (!matched) continue;
    for (const alias of entry.aliases) {
      byNormOrCompact.set(normKey(alias), matched);
      byNormOrCompact.set(compactKey(alias), matched);
    }
  }

  const matchManager = (val?: string | null): StaffMember | undefined => {
    if (!val) return undefined;
    const raw = String(val).trim();
    if (!raw || raw === '-' || raw.toUpperCase() === 'N/A') return undefined;

    const exact = byExactId.get(raw);
    if (exact) return exact;

    const nk = normKey(raw);
    const ck = compactKey(raw);
    const direct = byNormOrCompact.get(nk) || byNormOrCompact.get(ck);
    if (direct) return direct;

    // Fallback: match unique distinctive surname/name token against backlog short names
    const parts = nk.split(/[\s./,-]+/).filter((t) => t.length >= 4 && !COMMON_NAME_TOKENS.has(t));
    for (const p of parts) {
      const candidates = tokenToManagers.get(p);
      if (candidates && candidates.length === 1) return candidates[0];
    }
    return undefined;
  };

  const results: InchargeRefuelingRecord[] = [];

  for (const log of logs) {
    if (log.logType && log.logType !== 'FLIGHT') continue;
    // Exclude VOID and CANCELLED DELIVERY records from Duty Manager Refuellings
    if (String(log.intDom || '').trim().toUpperCase() === 'VOID') continue;
    if (
      [log.airline, log.co, log.flightNumber, log.remarks].some((v) =>
        String(v || '').toUpperCase().includes('CANCELLED')
      )
    ) {
      continue;
    }
    if (
      Number(log.volume || 0) <= 0 &&
      (!log.flightNumber || log.flightNumber.trim().toUpperCase() === 'N/A')
    ) {
      continue;
    }
    const date =
      normalizeDateStr(log.operationalDate) ||
      normalizeDateStr(log.timestampStart) ||
      normalizeDateStr(log.created_at);
    if (!date) continue;
    if (date < startDate || date > endDate) continue;

    // Prioritize officer / operatorId / tacticalOperator / operatorName
    const manager =
      matchManager(log.officer) ||
      matchManager(log.operatorId) ||
      matchManager(log.tacticalOperator) ||
      matchManager(log.operatorName);
    if (!manager) continue;

    // Resolve partner operator (skip any candidate that resolves to the same Duty In-Charge)
    const candidateOps = [log.tacticalOperator, log.operatorName, log.operatorId].filter(Boolean) as string[];
    let partnerLabel = '-';
    for (const cand of candidateOps) {
      const trimmed = cand.trim();
      if (!trimmed || trimmed === '-' || trimmed.toUpperCase() === 'N/A') continue;
      const candMgr = matchManager(trimmed);
      if (candMgr && candMgr.id === manager.id) continue;
      const resolved = resolveStaff(trimmed, staffList);
      if (resolved && resolved.id === manager.id) continue;
      partnerLabel = resolved ? formatShortStaffName(resolved) : trimmed.toUpperCase();
      break;
    }

    results.push({
      id: log.id,
      log,
      date,
      day: formatDayShort(date),
      rcNo: manager.employeeId || '-',
      managerId: manager.id,
      managerName: manager.name,
      airline: log.airline || log.co || '-',
      flightNumber: log.flightNumber || '-',
      aircraftType: log.aircraftType || '-',
      equipment: log.vehicleId || '-',
      operatorName: partnerLabel,
      stand: log.stand || '-',
      quantity: Number(log.volume || 0),
      remarks: log.remarks || '',
    });
  }

  return results.sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return a.managerName.localeCompare(b.managerName) || a.flightNumber.localeCompare(b.flightNumber);
  });
}

export async function fetchInchargeRefuelingLogs(
  startDate: string,
  endDate: string,
  staffList: StaffMember[],
  fallbackLogs: FlightLog[] = []
): Promise<InchargeRefuelingRecord[]> {
  const PAGE_SIZE = 500;
  const MAX_PAGES = 25;
  const BATCH_SIZE = 4;
  const remoteLogs: FlightLog[] = [];

  try {
    const firstPage = await supabaseService.getFlightLogs({
      startDate,
      endDate,
      logType: 'FLIGHT',
      page: 1,
      limit: PAGE_SIZE,
    });
    if (Array.isArray(firstPage?.logs)) {
      remoteLogs.push(...firstPage.logs);
    }

    const totalCount = Number(firstPage?.totalCount || 0);
    const totalPages = Math.min(MAX_PAGES, Math.ceil(totalCount / PAGE_SIZE));

    if (totalPages > 1) {
      const remainingPages: number[] = [];
      for (let p = 2; p <= totalPages; p++) remainingPages.push(p);

      for (let i = 0; i < remainingPages.length; i += BATCH_SIZE) {
        const batch = remainingPages.slice(i, i + BATCH_SIZE);
        const results = await Promise.allSettled(
          batch.map((page) =>
            supabaseService.getFlightLogs({
              startDate,
              endDate,
              logType: 'FLIGHT',
              page,
              limit: PAGE_SIZE,
            })
          )
        );
        for (const res of results) {
          if (res.status === 'fulfilled' && Array.isArray(res.value?.logs)) {
            remoteLogs.push(...res.value.logs);
          }
        }
      }
    }
  } catch (err) {
    console.warn('[assignmentLogsService] Remote getFlightLogs failed, using fallback logs:', err);
  }

  // Merge remote + fallback deduplicated by id
  const byId = new Map<string, FlightLog>();
  for (const l of fallbackLogs) {
    if (l?.id) byId.set(l.id, l);
  }
  for (const l of remoteLogs) {
    if (l?.id) byId.set(l.id, l);
  }

  return matchInchargeRefuelingRecords(Array.from(byId.values()), staffList, startDate, endDate);
}
