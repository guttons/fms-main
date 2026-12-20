import { supabase } from '../supabase';
import {
  BriefingHandoverSigner,
  BriefingHandoverStatus,
  BriefingHandoverSummary,
  BriefingSnapshotData,
  CarriedForwardFlight,
  ShiftBriefingHandoverRecord,
  ShiftName,
  StaffMember,
  UserRole,
} from '../types';
import { staffAuthService } from './staffAuthService';
import { supabaseService } from './supabaseService';
import { serverTimeService } from './serverTimeService';
import { base64ToPdfBlob } from './briefingPdfService';

const LS_HANDOVER_META_KEY = 'fms_briefing_handovers_meta_v1';
const IDB_NAME = 'MACL_FMS_BRIEFING_PDFS_V1';
const IDB_STORE = 'pdfs';
const STORAGE_BUCKET = 'briefing-sheets';

const ELIGIBLE_INCHARGE_ROLES = new Set<string>([
  UserRole.ITP_MANAGER,
  'ITP_MANAGER',
]);

let handoversTableUnavailable = false;

export function isHandoversTableUnavailable(): boolean {
  return handoversTableUnavailable;
}

function isMissingTableError(err: any): boolean {
  const msg = String(err?.message || '').toLowerCase();
  const code = String(err?.code || '');
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('could not find the table') ||
    msg.includes('does not exist') ||
    msg.includes('schema cache')
  );
}

function isMissingRpcError(err: any): boolean {
  const msg = String(err?.message || '').toLowerCase();
  const code = String(err?.code || '');
  return (
    code === '42883' ||
    code === 'PGRST202' ||
    msg.includes('could not find the function') ||
    msg.includes('does not exist')
  );
}

// ─── Shift Chronology Utilities (UTC pure date math) ─────────────────────────
export function addDaysToIsoDate(dateStr: string, days: number): string {
  const m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return dateStr;
  const dt = new Date(Date.UTC(parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10)));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function getNextShiftTarget(
  date: string,
  shift: ShiftName
): { date: string; shift: ShiftName } {
  if (shift === 'Morning') return { date, shift: 'Evening' };
  if (shift === 'Evening') return { date, shift: 'Night' };
  return { date: addDaysToIsoDate(date, 1), shift: 'Morning' };
}

export function getPreviousShiftSource(
  date: string,
  shift: ShiftName
): { date: string; shift: ShiftName } {
  if (shift === 'Morning') return { date: addDaysToIsoDate(date, -1), shift: 'Night' };
  if (shift === 'Evening') return { date, shift: 'Morning' };
  return { date, shift: 'Evening' };
}

export function getShiftTimeWindow(shift: ShiftName): string {
  if (shift === 'Morning') return '07:30 – 16:00';
  if (shift === 'Evening') return '15:00 – 23:30';
  return '22:30 – 08:30';
}

export function formatShiftBadge(date: string, shift: ShiftName): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const m = String(date || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return `${shift} (${date})`;
  const mon = months[parseInt(m[2], 10) - 1] || m[2];
  return `${shift} (${m[3]}-${mon})`;
}

// ─── Duty In-Charge Eligibility ──────────────────────────────────────────────
export interface EligibleInchargeOption {
  staff: StaffMember;
  isAssignedToShift: boolean;
  shiftRoleLabel?: string;
}

export function getEligibleIncharges(
  allStaff: StaffMember[],
  shiftInCharges: string[] = [],
  dutySupervisors: string[] = []
): EligibleInchargeOption[] {
  const inchargeSet = new Set((shiftInCharges || []).filter(Boolean));
  const supervisorSet = new Set((dutySupervisors || []).filter(Boolean));
  const result: EligibleInchargeOption[] = [];
  const seen = new Set<string>();

  for (const s of allStaff || []) {
    if (!s || !s.id || seen.has(s.id)) continue;
    if (String(s.status || 'active').toLowerCase() === 'inactive') continue;
    const isShiftIc = inchargeSet.has(s.id);
    const isDutySup = supervisorSet.has(s.id);
    const isEligibleRole = ELIGIBLE_INCHARGE_ROLES.has(String(s.role || '').toUpperCase());

    if (isShiftIc || isDutySup || isEligibleRole) {
      seen.add(s.id);
      result.push({
        staff: s,
        isAssignedToShift: isShiftIc || isDutySup,
        shiftRoleLabel: isShiftIc ? 'Shift In-Charge' : isDutySup ? 'Duty Supervisor' : undefined,
      });
    }
  }

  return result.sort((a, b) => {
    if (a.isAssignedToShift !== b.isAssignedToShift) return a.isAssignedToShift ? -1 : 1;
    return (a.staff.name || '').localeCompare(b.staff.name || '');
  });
}

export function canUserActAsDutyIncharge(
  user: any,
  outgoingIncharges: string[] = [],
  outgoingSupervisors: string[] = [],
  incomingIncharges: string[] = [],
  incomingSupervisors: string[] = []
): boolean {
  if (!user || !user.id) return false;
  const roleStr = String(user.role || '').toUpperCase();
  if (roleStr === UserRole.ITP_MANAGER || roleStr === 'ITP_MANAGER') return true;
  if (roleStr === UserRole.ADMIN || roleStr === 'ADMIN') return true;
  const assignedIds = new Set([
    ...(outgoingIncharges || []),
    ...(outgoingSupervisors || []),
    ...(incomingIncharges || []),
    ...(incomingSupervisors || []),
  ]);
  return assignedIds.has(user.id);
}

// ─── Local IndexedDB Backup for Heavy PDF Base64 (never fills localStorage) ───
function openPdfDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function putLocalPdf(id: string, data: { pdfBase64: string; pdfFilename?: string; pdfSha256?: string; pdfSizeBytes?: number }): Promise<void> {
  const db = await openPdfDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put({ id, ...data, savedAt: new Date().toISOString() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function getLocalPdf(id: string): Promise<{ pdfBase64: string; pdfFilename?: string; pdfSha256?: string; pdfSizeBytes?: number } | null> {
  const db = await openPdfDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function deleteLocalPdf(id: string): Promise<void> {
  const db = await openPdfDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function readLocalMetaCache(): Record<string, ShiftBriefingHandoverRecord> {
  try {
    const raw = localStorage.getItem(LS_HANDOVER_META_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalMetaCache(record: ShiftBriefingHandoverRecord): void {
  try {
    const map = readLocalMetaCache();
    // Strip heavy pdfBase64 before storing metadata in localStorage
    const light: ShiftBriefingHandoverRecord = { ...record, pdfBase64: undefined };
    map[record.id] = light;
    // Keep at most 60 recent records
    const entries = Object.values(map)
      .sort((a, b) => (b.operationalDate || '').localeCompare(a.operationalDate || ''))
      .slice(0, 60);
    const trimmed: Record<string, ShiftBriefingHandoverRecord> = {};
    entries.forEach((e) => {
      trimmed[e.id] = e;
    });
    localStorage.setItem(LS_HANDOVER_META_KEY, JSON.stringify(trimmed));
  } catch { /* quota */ }
}

// ─── DB Row Mappers ──────────────────────────────────────────────────────────
const META_SELECT_COLUMNS = [
  'id',
  'operational_date',
  'shift',
  'previous_shift_date',
  'previous_shift',
  'status',
  'revision',
  'outgoing_signer_id',
  'outgoing_signer_name',
  'outgoing_signer_rc',
  'outgoing_signer_designation',
  'outgoing_signer_role',
  'outgoing_signer_shift_label',
  'outgoing_verified_via',
  'outgoing_signature',
  'outgoing_signed_at',
  'outgoing_notes',
  'incoming_signer_id',
  'incoming_signer_name',
  'incoming_signer_rc',
  'incoming_signer_designation',
  'incoming_signer_role',
  'incoming_signer_shift_label',
  'incoming_verified_via',
  'incoming_signature',
  'incoming_signed_at',
  'incoming_notes',
  'carried_forward_flights',
  'pdf_filename',
  'pdf_storage_path',
  'pdf_size_bytes',
  'pdf_sha256',
  'pdf_generated_at',
  'created_at',
  'updated_at',
].join(', ');

function mapRowToRecord(row: any): ShiftBriefingHandoverRecord {
  const outgoing: BriefingHandoverSigner | undefined = row.outgoing_signer_id
    ? {
        staffId: row.outgoing_signer_id,
        name: row.outgoing_signer_name || '',
        employeeId: row.outgoing_signer_rc || undefined,
        designation: row.outgoing_signer_designation || undefined,
        role: row.outgoing_signer_role || undefined,
        shiftLabel: row.outgoing_signer_shift_label || `${row.previous_shift || ''} (${row.previous_shift_date || ''})`,
        verifiedVia: row.outgoing_verified_via || 'SESSION',
        signatureDataUrl: row.outgoing_signature || '',
        signedAt: row.outgoing_signed_at || '',
        notes: row.outgoing_notes || undefined,
      }
    : undefined;

  const incoming: BriefingHandoverSigner | undefined = row.incoming_signer_id
    ? {
        staffId: row.incoming_signer_id,
        name: row.incoming_signer_name || '',
        employeeId: row.incoming_signer_rc || undefined,
        designation: row.incoming_signer_designation || undefined,
        role: row.incoming_signer_role || undefined,
        shiftLabel: row.incoming_signer_shift_label || `${row.shift || ''} (${row.operational_date || ''})`,
        verifiedVia: row.incoming_verified_via || 'SESSION',
        signatureDataUrl: row.incoming_signature || '',
        signedAt: row.incoming_signed_at || '',
        notes: row.incoming_notes || undefined,
      }
    : undefined;

  return {
    id: String(row.id),
    operationalDate: String(row.operational_date || '').split('T')[0],
    shift: (row.shift || 'Morning') as ShiftName,
    previousShiftDate: String(row.previous_shift_date || '').split('T')[0],
    previousShift: (row.previous_shift || 'Night') as ShiftName,
    status: (row.status || 'DRAFT') as BriefingHandoverStatus,
    revision: Number(row.revision || 1),
    outgoing,
    incoming,
    briefingSnapshot: (row.briefing_snapshot || {}) as BriefingSnapshotData,
    carriedForwardFlights: Array.isArray(row.carried_forward_flights)
      ? (row.carried_forward_flights as CarriedForwardFlight[])
      : [],
    pdfFilename: row.pdf_filename || undefined,
    pdfBase64: row.pdf_base64 || undefined,
    pdfStoragePath: row.pdf_storage_path || undefined,
    pdfSizeBytes: row.pdf_size_bytes !== null && row.pdf_size_bytes !== undefined ? Number(row.pdf_size_bytes) : undefined,
    pdfSha256: row.pdf_sha256 || undefined,
    pdfGeneratedAt: row.pdf_generated_at || undefined,
    createdAt: row.created_at || undefined,
    updatedAt: row.updated_at || undefined,
  };
}

function mapRecordToRow(record: ShiftBriefingHandoverRecord): Record<string, any> {
  const nowIso = serverTimeService.getServerIso();
  return {
    id: record.id,
    operational_date: record.operationalDate,
    shift: record.shift,
    previous_shift_date: record.previousShiftDate || null,
    previous_shift: record.previousShift || null,
    status: record.status,
    revision: record.revision || 1,
    outgoing_signer_id: record.outgoing?.staffId || null,
    outgoing_signer_name: record.outgoing?.name || null,
    outgoing_signer_rc: record.outgoing?.employeeId || null,
    outgoing_signer_designation: record.outgoing?.designation || null,
    outgoing_signer_role: record.outgoing?.role || null,
    outgoing_signer_shift_label: record.outgoing?.shiftLabel || null,
    outgoing_verified_via: record.outgoing?.verifiedVia || null,
    outgoing_signature: record.outgoing?.signatureDataUrl || null,
    outgoing_signed_at: record.outgoing?.signedAt || null,
    outgoing_notes: record.outgoing?.notes || null,
    incoming_signer_id: record.incoming?.staffId || null,
    incoming_signer_name: record.incoming?.name || null,
    incoming_signer_rc: record.incoming?.employeeId || null,
    incoming_signer_designation: record.incoming?.designation || null,
    incoming_signer_role: record.incoming?.role || null,
    incoming_signer_shift_label: record.incoming?.shiftLabel || null,
    incoming_verified_via: record.incoming?.verifiedVia || null,
    incoming_signature: record.incoming?.signatureDataUrl || null,
    incoming_signed_at: record.incoming?.signedAt || null,
    incoming_notes: record.incoming?.notes || null,
    briefing_snapshot: record.briefingSnapshot || {},
    carried_forward_flights: record.carriedForwardFlights || [],
    pdf_filename: record.pdfFilename || null,
    pdf_base64: record.pdfBase64 || null,
    pdf_storage_path: record.pdfStoragePath || null,
    pdf_size_bytes: record.pdfSizeBytes ?? null,
    pdf_sha256: record.pdfSha256 || null,
    pdf_generated_at: record.pdfGeneratedAt || null,
    created_at: record.createdAt || nowIso,
    updated_at: nowIso,
  };
}

export function buildHandoverSummary(
  record: ShiftBriefingHandoverRecord,
  savedToDb: boolean
): BriefingHandoverSummary {
  return {
    id: record.id,
    status: record.status,
    revision: record.revision,
    previousShiftDate: record.previousShiftDate,
    previousShift: record.previousShift,
    outgoing: record.outgoing,
    incoming: record.incoming,
    pdfFilename: record.pdfFilename,
    pdfSizeBytes: record.pdfSizeBytes,
    pdfSha256: record.pdfSha256,
    pdfGeneratedAt: record.pdfGeneratedAt,
    pdfStoragePath: record.pdfStoragePath,
    savedToDb,
  };
}

export const briefingHandoverService = {
  // ─── Counter-Sign Password Verification ───────────────────────────────────
  async verifyCounterSignerPassword(
    signerId: string,
    password: string
  ): Promise<{
    success: boolean;
    error?: string;
    rpcMissing?: boolean;
    staff?: StaffMember;
    hasSignature?: boolean;
    signature?: string | null;
  }> {
    const token = staffAuthService.getSessionToken();
    if (!token) {
      return { success: false, error: 'Active session expired. Please sign in again.' };
    }
    try {
      const { data, error } = await supabase.rpc('fms_verify_handover_signer', {
        p_token: token,
        p_signer_id: signerId,
        p_password: password,
      });
      if (error) {
        if (isMissingRpcError(error)) {
          return {
            success: false,
            rpcMissing: true,
            error: 'Counter-sign RPC not migrated yet. You may sign directly on the signature pad.',
          };
        }
        return { success: false, error: error.message || 'Verification failed.' };
      }
      if (!data?.success) {
        const msgMap: Record<string, string> = {
          invalid_password: 'Incorrect password for the selected Duty In-Charge.',
          password_not_set: 'Selected staff account has not activated a password yet.',
          account_locked: 'Selected staff account is temporarily locked.',
          signer_not_found: 'Selected staff member is inactive or not found.',
          unauthenticated: 'Your session token is invalid. Please log in again.',
        };
        return { success: false, error: msgMap[data?.error] || data?.error || 'Verification failed.' };
      }
      return {
        success: true,
        staff: data.staff as StaffMember,
        hasSignature: Boolean(data.hasSignature),
        signature: data.signature || null,
      };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Verification error.' };
    }
  },

  // ─── CRUD & Archival for shift_briefing_handovers ─────────────────────────
  async getHandover(
    date: string,
    shift: ShiftName
  ): Promise<ShiftBriefingHandoverRecord | null> {
    const id = `${date}_${shift}`;
    const localMeta = readLocalMetaCache()[id] || null;
    if (handoversTableUnavailable) return localMeta;

    try {
      const { data, error } = await supabase
        .from('shift_briefing_handovers')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (error) {
        if (isMissingTableError(error)) {
          handoversTableUnavailable = true;
          console.info('[briefingHandover] shift_briefing_handovers not yet migrated; using local/IndexedDB backup.');
        } else {
          console.warn('[briefingHandover] getHandover warning:', error.message);
        }
        return localMeta;
      }

      if (!data) return localMeta;
      const record = mapRowToRecord(data);
      writeLocalMetaCache(record);
      if (record.pdfBase64) {
        void putLocalPdf(record.id, {
          pdfBase64: record.pdfBase64,
          pdfFilename: record.pdfFilename,
          pdfSha256: record.pdfSha256,
          pdfSizeBytes: record.pdfSizeBytes,
        });
      }
      return record;
    } catch (err) {
      console.warn('[briefingHandover] getHandover exception:', err);
      return localMeta;
    }
  },

  async listArchivedHandovers(limit = 60, shift?: ShiftName): Promise<ShiftBriefingHandoverRecord[]> {
    const localList = Object.values(readLocalMetaCache())
      .filter((r) => (!shift || r.shift === shift))
      .sort((a, b) => (b.operationalDate || '').localeCompare(a.operationalDate || ''));

    if (handoversTableUnavailable) return localList;

    try {
      let query = supabase
        .from('shift_briefing_handovers')
        .select(META_SELECT_COLUMNS)
        .order('operational_date', { ascending: false })
        .order('updated_at', { ascending: false })
        .limit(limit);

      if (shift) {
        query = query.eq('shift', shift);
      }

      const { data, error } = await query;
      if (error) {
        if (isMissingTableError(error)) {
          handoversTableUnavailable = true;
        } else {
          console.warn('[briefingHandover] listArchivedHandovers warning:', error.message);
        }
        return localList;
      }

      const remote = (data || []).map(mapRowToRecord);
      const map = new Map<string, ShiftBriefingHandoverRecord>();
      localList.forEach((r) => map.set(r.id, r));
      remote.forEach((r) => map.set(r.id, r));
      return Array.from(map.values())
        .sort((a, b) => {
          const d = (b.operationalDate || '').localeCompare(a.operationalDate || '');
          if (d !== 0) return d;
          return (b.updatedAt || '').localeCompare(a.updatedAt || '');
        })
        .slice(0, limit);
    } catch (err) {
      console.warn('[briefingHandover] listArchivedHandovers exception:', err);
      return localList;
    }
  },

  async getHandoverPdf(id: string): Promise<{
    pdfBase64: string;
    pdfFilename: string;
    pdfSha256?: string;
    pdfSizeBytes?: number;
  } | null> {
    if (!handoversTableUnavailable) {
      try {
        const { data, error } = await supabase
          .from('shift_briefing_handovers')
          .select('id, pdf_base64, pdf_filename, pdf_sha256, pdf_size_bytes')
          .eq('id', id)
          .maybeSingle();

        if (!error && data?.pdf_base64) {
          const res = {
            pdfBase64: String(data.pdf_base64),
            pdfFilename: String(data.pdf_filename || `MACL_ShiftBriefing_${id}.pdf`),
            pdfSha256: data.pdf_sha256 || undefined,
            pdfSizeBytes: data.pdf_size_bytes ? Number(data.pdf_size_bytes) : undefined,
          };
          void putLocalPdf(id, res);
          return res;
        }
        if (error && isMissingTableError(error)) {
          handoversTableUnavailable = true;
        }
      } catch { /* fallback to IndexedDB */ }
    }

    const local = await getLocalPdf(id);
    if (local?.pdfBase64) {
      return {
        pdfBase64: local.pdfBase64,
        pdfFilename: local.pdfFilename || `MACL_ShiftBriefing_${id}.pdf`,
        pdfSha256: local.pdfSha256,
        pdfSizeBytes: local.pdfSizeBytes,
      };
    }
    return null;
  },

  async saveHandover(
    record: ShiftBriefingHandoverRecord
  ): Promise<{ record: ShiftBriefingHandoverRecord; savedToDb: boolean; tableMissing: boolean }> {
    const nowIso = serverTimeService.getServerIso();
    let updated: ShiftBriefingHandoverRecord = {
      ...record,
      createdAt: record.createdAt || nowIso,
      updatedAt: nowIso,
    };

    // Persist locally first (metadata in localStorage, PDF binary in IndexedDB)
    writeLocalMetaCache(updated);
    if (updated.pdfBase64) {
      await putLocalPdf(updated.id, {
        pdfBase64: updated.pdfBase64,
        pdfFilename: updated.pdfFilename,
        pdfSha256: updated.pdfSha256,
        pdfSizeBytes: updated.pdfSizeBytes,
      });
    } else if (updated.status !== 'SIGNED') {
      await deleteLocalPdf(updated.id);
    }

    if (handoversTableUnavailable) {
      return { record: updated, savedToDb: false, tableMissing: true };
    }

    // Optional mirror upload to Supabase Storage bucket (`briefing-sheets`)
    if (updated.pdfBase64 && updated.pdfFilename) {
      try {
        const storagePath = `${updated.operationalDate}/${updated.pdfFilename}`;
        const blob = base64ToPdfBlob(updated.pdfBase64);
        const { error: uploadErr } = await supabase.storage
          .from(STORAGE_BUCKET)
          .upload(storagePath, blob, {
            contentType: 'application/pdf',
            upsert: true,
          });
        if (!uploadErr) {
          updated = { ...updated, pdfStoragePath: storagePath };
        }
      } catch {
        // Storage mirror is optional — primary archive is Postgres pdf_base64
      }
    }

    try {
      const payload = mapRecordToRow(updated);
      const { error } = await supabase
        .from('shift_briefing_handovers')
        .upsert(payload, { onConflict: 'id' });

      if (error) {
        if (isMissingTableError(error)) {
          handoversTableUnavailable = true;
          return { record: updated, savedToDb: false, tableMissing: true };
        }
        console.warn('[briefingHandover] saveHandover error:', error.message);
        return { record: updated, savedToDb: false, tableMissing: false };
      }

      writeLocalMetaCache(updated);
      return { record: updated, savedToDb: true, tableMissing: false };
    } catch (err) {
      console.warn('[briefingHandover] saveHandover exception:', err);
      return { record: updated, savedToDb: false, tableMissing: false };
    }
  },

  clearLocalPdf(id: string): Promise<void> {
    return deleteLocalPdf(id);
  },

  subscribeToHandoverChanges(
    date: string,
    shift: ShiftName,
    onChange: (record: ShiftBriefingHandoverRecord | null) => void
  ): () => void {
    const id = `${date}_${shift}`;
    const channel = supabase
      .channel(`sbh-${id}-${Math.floor(Math.random() * 10000)}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'shift_briefing_handovers' },
        async (payload: any) => {
          const changedId = payload?.new?.id || payload?.old?.id;
          if (!changedId || changedId === id) {
            const latest = await this.getHandover(date, shift);
            onChange(latest);
          }
        }
      )
      .subscribe();

    return () => {
      try {
        supabase.removeChannel(channel);
      } catch { /* ignore */ }
    };
  },

  // ─── Flight Carry-Forward Persistence ─────────────────────────────────────
  async fetchPreviousShiftBriefing(date: string, shift: ShiftName) {
    const prev = getPreviousShiftSource(date, shift);
    try {
      const briefing = await supabaseService.getShiftBriefingInfo(prev.date, prev.shift);
      return { ...prev, briefing };
    } catch {
      return { ...prev, briefing: { info: [], dieselNeeds: [], staffAssignments: null } };
    }
  },

  async carryForwardFlightsToNextShift(params: {
    sourceDate: string;
    sourceShift: ShiftName;
    flights: CarriedForwardFlight[];
    existingSourceCarriedOut?: CarriedForwardFlight[];
  }): Promise<{
    targetDate: string;
    targetShift: ShiftName;
    mergedOut: CarriedForwardFlight[];
    mergedIn: CarriedForwardFlight[];
  }> {
    const { sourceDate, sourceShift, flights, existingSourceCarriedOut = [] } = params;
    const target = getNextShiftTarget(sourceDate, sourceShift);

    const normalizeKey = (f: CarriedForwardFlight) =>
      `${(f.flightNumber || '').replace(/\s+/g, '').toUpperCase()}__${f.originalDate || f.sourceDate}`;

    // Merge into source shift's carriedForwardOut
    const outMap = new Map<string, CarriedForwardFlight>();
    existingSourceCarriedOut.forEach((f) => outMap.set(normalizeKey(f), f));
    flights.forEach((f) => outMap.set(normalizeKey(f), f));
    const mergedOut = Array.from(outMap.values());

    // Load target shift briefing and merge into target's carriedForwardIn
    const targetBriefing = await supabaseService.getShiftBriefingInfo(target.date, target.shift);
    const targetSa = targetBriefing?.staffAssignments || {
      activeOperators: [],
      activeOfficers: [],
      hydrantOpsOfficers: [],
      dutySupervisors: [],
      shiftInCharges: [],
      adhocFlights: [],
    };
    const existingTargetIn: CarriedForwardFlight[] = Array.isArray(targetSa.carriedForwardIn)
      ? targetSa.carriedForwardIn
      : [];

    const inMap = new Map<string, CarriedForwardFlight>();
    existingTargetIn.forEach((f) => inMap.set(normalizeKey(f), f));
    flights.forEach((f) => inMap.set(normalizeKey(f), f));
    const mergedIn = Array.from(inMap.values());

    const updatedTargetSa = {
      ...targetSa,
      carriedForwardIn: mergedIn,
    };
    const targetInfo = targetBriefing?.info || [];
    const targetDiesel = targetBriefing?.dieselNeeds || [];

    await supabaseService.upsertShiftBriefingInfo(
      target.date,
      target.shift,
      targetInfo,
      targetDiesel,
      updatedTargetSa
    );

    try {
      localStorage.setItem(
        `fms_briefing_info_${target.date}_${target.shift}`,
        JSON.stringify({
          info: targetInfo,
          dieselNeeds: targetDiesel,
          staffAssignments: updatedTargetSa,
        })
      );
    } catch { /* ignore */ }

    return {
      targetDate: target.date,
      targetShift: target.shift,
      mergedOut,
      mergedIn,
    };
  },

  async removeCarriedForwardFlight(params: {
    sourceDate: string;
    sourceShift: ShiftName;
    targetDate: string;
    targetShift: ShiftName;
    carryId: string;
  }): Promise<void> {
    const { sourceDate, sourceShift, targetDate, targetShift, carryId } = params;

    // 1. Remove from target shift's carriedForwardIn
    try {
      const targetBriefing = await supabaseService.getShiftBriefingInfo(targetDate, targetShift);
      if (targetBriefing?.staffAssignments) {
        const nextIn = (targetBriefing.staffAssignments.carriedForwardIn || []).filter(
          (f: CarriedForwardFlight) => f.id !== carryId
        );
        const updatedTargetSa = { ...targetBriefing.staffAssignments, carriedForwardIn: nextIn };
        await supabaseService.upsertShiftBriefingInfo(
          targetDate,
          targetShift,
          targetBriefing.info || [],
          targetBriefing.dieselNeeds || [],
          updatedTargetSa
        );
        localStorage.setItem(
          `fms_briefing_info_${targetDate}_${targetShift}`,
          JSON.stringify({
            info: targetBriefing.info || [],
            dieselNeeds: targetBriefing.dieselNeeds || [],
            staffAssignments: updatedTargetSa,
          })
        );
      }
    } catch (err) {
      console.warn('[briefingHandover] Failed removing from target shift:', err);
    }

    // 2. Remove from source shift's carriedForwardOut
    try {
      const sourceBriefing = await supabaseService.getShiftBriefingInfo(sourceDate, sourceShift);
      if (sourceBriefing?.staffAssignments) {
        const nextOut = (sourceBriefing.staffAssignments.carriedForwardOut || []).filter(
          (f: CarriedForwardFlight) => f.id !== carryId
        );
        const updatedSourceSa = { ...sourceBriefing.staffAssignments, carriedForwardOut: nextOut };
        await supabaseService.upsertShiftBriefingInfo(
          sourceDate,
          sourceShift,
          sourceBriefing.info || [],
          sourceBriefing.dieselNeeds || [],
          updatedSourceSa
        );
        localStorage.setItem(
          `fms_briefing_info_${sourceDate}_${sourceShift}`,
          JSON.stringify({
            info: sourceBriefing.info || [],
            dieselNeeds: sourceBriefing.dieselNeeds || [],
            staffAssignments: updatedSourceSa,
          })
        );
      }
    } catch (err) {
      console.warn('[briefingHandover] Failed removing from source shift:', err);
    }
  },
};
