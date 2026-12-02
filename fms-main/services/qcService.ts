import { supabase } from '../supabase';
import {
  QcEquipmentCheck,
  QcSamplingLog,
  QcEquipmentCheckItem,
  QcDrainSample,
  QcHdSampleData,
} from '../types';
import { serverTimeService } from './serverTimeService';

const LS_EQ_CHECKS_KEY = 'fms_qc_equipment_checks_v1';
const LS_SAMPLING_LOGS_KEY = 'fms_qc_sampling_logs_v1';

// Track if tables aren't yet created in Supabase to avoid noisy console errors
let eqChecksTableUnavailable = false;
let samplingTableUnavailable = false;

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

// ─── Local Cache Helpers ──────────────────────────────────────────────────────
function readLocalEqChecks(): QcEquipmentCheck[] {
  try {
    const raw = localStorage.getItem(LS_EQ_CHECKS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalEqChecks(rows: QcEquipmentCheck[]): void {
  try {
    localStorage.setItem(LS_EQ_CHECKS_KEY, JSON.stringify(rows.slice(0, 500)));
  } catch {}
}

function readLocalSamplingLogs(): QcSamplingLog[] {
  try {
    const raw = localStorage.getItem(LS_SAMPLING_LOGS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalSamplingLogs(rows: QcSamplingLog[]): void {
  try {
    localStorage.setItem(LS_SAMPLING_LOGS_KEY, JSON.stringify(rows.slice(0, 1000)));
  } catch {}
}

// ─── Row Mappers (DB snake_case <-> App camelCase) ───────────────────────────
function mapDbToEqCheck(row: any): QcEquipmentCheck {
  return {
    id: String(row.id),
    operationalDate: String(row.operational_date || '').split('T')[0],
    shift: (row.shift || 'Morning') as QcEquipmentCheck['shift'],
    equipmentId: String(row.equipment_id || ''),
    equipmentCategory: (row.equipment_category || 'RF') as QcEquipmentCheck['equipmentCategory'],
    formNumber: row.form_number || 'OM-001',
    languageMode: (row.language_mode || 'bilingual') as QcEquipmentCheck['languageMode'],
    items: Array.isArray(row.items) ? (row.items as QcEquipmentCheckItem[]) : [],
    overallStatus: (row.overall_status || 'PASS') as QcEquipmentCheck['overallStatus'],
    defectCount: Number(row.defect_count || 0),
    defectSummary: row.defect_summary || undefined,
    status: (row.status || 'DRAFT') as QcEquipmentCheck['status'],
    assignedOperatorId: row.assigned_operator_id || undefined,
    assignedOperatorName: row.assigned_operator_name || undefined,
    checkedById: row.checked_by_id || undefined,
    checkedByName: row.checked_by_name || undefined,
    checkedByRc: row.checked_by_rc || undefined,
    checkedByDesignation: row.checked_by_designation || undefined,
    checkedBySignature: row.checked_by_signature || undefined,
    checkedAt: row.checked_at || undefined,
    reviewedById: row.reviewed_by_id || undefined,
    reviewedByName: row.reviewed_by_name || undefined,
    reviewedByRc: row.reviewed_by_rc || undefined,
    reviewedByRole: row.reviewed_by_role || undefined,
    reviewedBySignature: row.reviewed_by_signature || undefined,
    reviewedAt: row.reviewed_at || undefined,
    reviewNotes: row.review_notes || undefined,
    qcUnitReviewedBy: row.qc_unit_reviewed_by || undefined,
    qcUnitReviewedAt: row.qc_unit_reviewed_at || undefined,
    createdAt: row.created_at || undefined,
    updatedAt: row.updated_at || undefined,
  };
}

function mapEqCheckToDb(check: QcEquipmentCheck): Record<string, any> {
  const nowIso = serverTimeService.getServerIso();
  return {
    id: check.id,
    operational_date: check.operationalDate,
    shift: check.shift,
    equipment_id: check.equipmentId,
    equipment_category: check.equipmentCategory,
    form_number: check.formNumber || 'OM-001',
    language_mode: check.languageMode || 'bilingual',
    items: check.items || [],
    overall_status: check.overallStatus || 'PASS',
    defect_count: Number(check.defectCount || 0),
    defect_summary: check.defectSummary || null,
    status: check.status || 'DRAFT',
    assigned_operator_id: check.assignedOperatorId || null,
    assigned_operator_name: check.assignedOperatorName || null,
    checked_by_id: check.checkedById || null,
    checked_by_name: check.checkedByName || null,
    checked_by_rc: check.checkedByRc || null,
    checked_by_designation: check.checkedByDesignation || null,
    checked_by_signature: check.checkedBySignature || null,
    checked_at: check.checkedAt || null,
    reviewed_by_id: check.reviewedById || null,
    reviewed_by_name: check.reviewedByName || null,
    reviewed_by_rc: check.reviewedByRc || null,
    reviewed_by_role: check.reviewedByRole || null,
    reviewed_by_signature: check.reviewedBySignature || null,
    reviewed_at: check.reviewedAt || null,
    review_notes: check.reviewNotes || null,
    qc_unit_reviewed_by: check.qcUnitReviewedBy || null,
    qc_unit_reviewed_at: check.qcUnitReviewedAt || null,
    created_at: check.createdAt || nowIso,
    updated_at: nowIso,
  };
}

function mapDbToSamplingLog(row: any): QcSamplingLog {
  return {
    id: String(row.id),
    formType: (row.form_type || 'RF_OFFICER_O003I') as QcSamplingLog['formType'],
    formNumber: (row.form_number || 'O-003-I') as QcSamplingLog['formNumber'],
    operationalDate: String(row.operational_date || '').split('T')[0],
    monthKey: String(row.month_key || String(row.operational_date || '').slice(0, 7)),
    dayOfMonth: Number(row.day_of_month || parseInt(String(row.operational_date || '').slice(8, 10), 10) || 1),
    shift: (row.shift || 'Morning') as QcSamplingLog['shift'],
    checkTime: String(row.check_time || ''),
    equipmentId: String(row.equipment_id || ''),
    equipmentCategory: (row.equipment_category || 'RF') as QcSamplingLog['equipmentCategory'],
    checkCode: String(row.check_code || ''),
    tankDrain: (row.tank_drain || undefined) as QcDrainSample | undefined,
    filterDrain: (row.filter_drain || undefined) as QcDrainSample | undefined,
    hdSample: (row.hd_sample || undefined) as QcHdSampleData | undefined,
    observedDensity: row.observed_density !== null && row.observed_density !== undefined ? Number(row.observed_density) : null,
    observedTempC: row.observed_temp_c !== null && row.observed_temp_c !== undefined ? Number(row.observed_temp_c) : null,
    densityAt15C: row.density_at_15c !== null && row.density_at_15c !== undefined ? Number(row.density_at_15c) : null,
    conductivityCu: row.conductivity_cu !== null && row.conductivity_cu !== undefined ? Number(row.conductivity_cu) : null,
    overallResult: (row.overall_result || 'C&B_PASS') as QcSamplingLog['overallResult'],
    remarks: row.remarks || undefined,
    status: (row.status || 'DRAFT') as QcSamplingLog['status'],
    assignedStaffId: row.assigned_staff_id || undefined,
    doneById: row.done_by_id || undefined,
    doneByName: row.done_by_name || undefined,
    doneByRc: row.done_by_rc || undefined,
    doneByDesignation: row.done_by_designation || undefined,
    doneBySignature: row.done_by_signature || undefined,
    doneAt: row.done_at || undefined,
    reviewedById: row.reviewed_by_id || undefined,
    reviewedByName: row.reviewed_by_name || undefined,
    reviewedByRc: row.reviewed_by_rc || undefined,
    reviewedByRole: row.reviewed_by_role || undefined,
    reviewedBySignature: row.reviewed_by_signature || undefined,
    reviewedAt: row.reviewed_at || undefined,
    reviewNotes: row.review_notes || undefined,
    qcUnitReviewedBy: row.qc_unit_reviewed_by || undefined,
    qcUnitReviewedAt: row.qc_unit_reviewed_at || undefined,
    createdAt: row.created_at || undefined,
    updatedAt: row.updated_at || undefined,
  };
}

function mapSamplingLogToDb(log: QcSamplingLog): Record<string, any> {
  const nowIso = serverTimeService.getServerIso();
  return {
    id: log.id,
    form_type: log.formType,
    form_number: log.formNumber,
    operational_date: log.operationalDate,
    month_key: log.monthKey || log.operationalDate.slice(0, 7),
    day_of_month: log.dayOfMonth || parseInt(log.operationalDate.slice(8, 10), 10) || 1,
    shift: log.shift || 'Morning',
    check_time: log.checkTime || '08:00',
    equipment_id: log.equipmentId,
    equipment_category: log.equipmentCategory,
    check_code: log.checkCode,
    tank_drain: log.tankDrain || null,
    filter_drain: log.filterDrain || null,
    hd_sample: log.hdSample || null,
    observed_density: log.observedDensity ?? null,
    observed_temp_c: log.observedTempC ?? null,
    density_at_15c: log.densityAt15C ?? null,
    conductivity_cu: log.conductivityCu ?? null,
    overall_result: log.overallResult || 'C&B_PASS',
    remarks: log.remarks || null,
    status: log.status || 'DRAFT',
    assigned_staff_id: log.assignedStaffId || null,
    done_by_id: log.doneById || null,
    done_by_name: log.doneByName || null,
    done_by_rc: log.doneByRc || null,
    done_by_designation: log.doneByDesignation || null,
    done_by_signature: log.doneBySignature || null,
    done_at: log.doneAt || null,
    reviewed_by_id: log.reviewedById || null,
    reviewed_by_name: log.reviewedByName || null,
    reviewed_by_rc: log.reviewedByRc || null,
    reviewed_by_role: log.reviewedByRole || null,
    reviewed_by_signature: log.reviewedBySignature || null,
    reviewed_at: log.reviewedAt || null,
    review_notes: log.reviewNotes || null,
    qc_unit_reviewed_by: log.qcUnitReviewedBy || null,
    qc_unit_reviewed_at: log.qcUnitReviewedAt || null,
    created_at: log.createdAt || nowIso,
    updated_at: nowIso,
  };
}

function mergeById<T extends { id: string; updatedAt?: string }>(primary: T[], fallback: T[]): T[] {
  const map = new Map<string, T>();
  fallback.forEach((item) => map.set(item.id, item));
  primary.forEach((item) => {
    const existing = map.get(item.id);
    if (!existing || (item.updatedAt || '') >= (existing.updatedAt || '')) {
      map.set(item.id, item);
    }
  });
  return Array.from(map.values()).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}

export const qcService = {
  // ─── Equipment Daily Checks (OM-001) ───────────────────────────────────────
  getLocalEquipmentChecks(): QcEquipmentCheck[] {
    return readLocalEqChecks();
  },

  async getEquipmentChecks(daysBack = 45): Promise<QcEquipmentCheck[]> {
    const local = readLocalEqChecks();
    if (eqChecksTableUnavailable) return local;

    try {
      const cutoff = new Date(serverTimeService.getServerEpochMs() - daysBack * 86400_000)
        .toISOString()
        .split('T')[0];

      const { data, error } = await supabase
        .from('qc_equipment_checks')
        .select('*')
        .gte('operational_date', cutoff)
        .order('operational_date', { ascending: false })
        .order('updated_at', { ascending: false })
        .limit(500);

      if (error) {
        if (isMissingTableError(error)) {
          eqChecksTableUnavailable = true;
          console.info('[qcService] qc_equipment_checks table not yet migrated; using local storage cache.');
        } else {
          console.warn('[qcService] getEquipmentChecks error:', error.message);
        }
        return local;
      }

      const remote = (data || []).map(mapDbToEqCheck);
      const merged = mergeById(remote, local);
      writeLocalEqChecks(merged);
      return merged;
    } catch (err) {
      console.warn('[qcService] getEquipmentChecks exception:', err);
      return local;
    }
  },

  async saveEquipmentCheck(check: QcEquipmentCheck): Promise<QcEquipmentCheck> {
    const nowIso = serverTimeService.getServerIso();
    const enriched: QcEquipmentCheck = {
      ...check,
      createdAt: check.createdAt || nowIso,
      updatedAt: nowIso,
    };

    // Always update local cache immediately for instant optimistic UX & ramp offline safety
    const local = readLocalEqChecks();
    const updatedLocal = [enriched, ...local.filter((c) => c.id !== enriched.id)];
    writeLocalEqChecks(updatedLocal);

    if (!eqChecksTableUnavailable) {
      try {
        const dbPayload = mapEqCheckToDb(enriched);
        const { error } = await supabase
          .from('qc_equipment_checks')
          .upsert(dbPayload, { onConflict: 'id' });
        if (error) {
          if (isMissingTableError(error)) {
            eqChecksTableUnavailable = true;
          } else {
            console.warn('[qcService] saveEquipmentCheck Supabase warning:', error.message);
          }
        }
      } catch (err) {
        console.warn('[qcService] saveEquipmentCheck exception:', err);
      }
    }

    return enriched;
  },

  async deleteEquipmentCheck(id: string): Promise<void> {
    const local = readLocalEqChecks().filter((c) => c.id !== id);
    writeLocalEqChecks(local);

    if (!eqChecksTableUnavailable) {
      try {
        await supabase.from('qc_equipment_checks').delete().eq('id', id);
      } catch {}
    }
  },

  // ─── Daily Sampling Logs (O-003-I & O-003) ─────────────────────────────────
  getLocalSamplingLogs(): QcSamplingLog[] {
    return readLocalSamplingLogs();
  },

  async getSamplingLogs(daysBack = 65): Promise<QcSamplingLog[]> {
    const local = readLocalSamplingLogs();
    if (samplingTableUnavailable) return local;

    try {
      const cutoff = new Date(serverTimeService.getServerEpochMs() - daysBack * 86400_000)
        .toISOString()
        .split('T')[0];

      const { data, error } = await supabase
        .from('qc_sampling_logs')
        .select('*')
        .gte('operational_date', cutoff)
        .order('operational_date', { ascending: false })
        .order('updated_at', { ascending: false })
        .limit(800);

      if (error) {
        if (isMissingTableError(error)) {
          samplingTableUnavailable = true;
          console.info('[qcService] qc_sampling_logs table not yet migrated; using local storage cache.');
        } else {
          console.warn('[qcService] getSamplingLogs error:', error.message);
        }
        return local;
      }

      const remote = (data || []).map(mapDbToSamplingLog);
      const merged = mergeById(remote, local);
      writeLocalSamplingLogs(merged);
      return merged;
    } catch (err) {
      console.warn('[qcService] getSamplingLogs exception:', err);
      return local;
    }
  },

  async saveSamplingLog(log: QcSamplingLog): Promise<QcSamplingLog> {
    const nowIso = serverTimeService.getServerIso();
    const enriched: QcSamplingLog = {
      ...log,
      monthKey: log.monthKey || log.operationalDate.slice(0, 7),
      dayOfMonth: log.dayOfMonth || parseInt(log.operationalDate.slice(8, 10), 10) || 1,
      createdAt: log.createdAt || nowIso,
      updatedAt: nowIso,
    };

    const local = readLocalSamplingLogs();
    const updatedLocal = [enriched, ...local.filter((l) => l.id !== enriched.id)];
    writeLocalSamplingLogs(updatedLocal);

    if (!samplingTableUnavailable) {
      try {
        const dbPayload = mapSamplingLogToDb(enriched);
        const { error } = await supabase
          .from('qc_sampling_logs')
          .upsert(dbPayload, { onConflict: 'id' });
        if (error) {
          if (isMissingTableError(error)) {
            samplingTableUnavailable = true;
          } else {
            console.warn('[qcService] saveSamplingLog Supabase warning:', error.message);
          }
        }
      } catch (err) {
        console.warn('[qcService] saveSamplingLog exception:', err);
      }
    }

    return enriched;
  },

  async deleteSamplingLog(id: string): Promise<void> {
    const local = readLocalSamplingLogs().filter((l) => l.id !== id);
    writeLocalSamplingLogs(local);

    if (!samplingTableUnavailable) {
      try {
        await supabase.from('qc_sampling_logs').delete().eq('id', id);
      } catch {}
    }
  },

  // ─── Realtime Subscriptions ────────────────────────────────────────────────
  subscribeToQcChanges(onEqChange: () => void, onSamplingChange: () => void): () => void {
    const chEq = supabase
      .channel('public:qc_equipment_checks')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'qc_equipment_checks' }, () => {
        onEqChange();
      })
      .subscribe();

    const chSampling = supabase
      .channel('public:qc_sampling_logs')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'qc_sampling_logs' }, () => {
        onSamplingChange();
      })
      .subscribe();

    return () => {
      try {
        chEq.unsubscribe();
        chSampling.unsubscribe();
      } catch {}
    };
  },
};
