import { supabase } from '../supabase';
import { ShiftName, VvipBottleStatus, VvipSampleBottleRecord } from '../types';
import { serverTimeService } from './serverTimeService';

const LS_KEY = 'fms_vvip_sample_bottles_v1';
let vvipTableUnavailable = false;

export function isVvipBottlesTableUnavailable(): boolean {
  return vvipTableUnavailable;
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

function readLocal(): VvipSampleBottleRecord[] {
  try {
    const raw = localStorage.getItem(LS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocal(rows: VvipSampleBottleRecord[]): void {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(rows.slice(0, 500)));
  } catch { /* quota */ }
}

function mapDbToRecord(row: any): VvipSampleBottleRecord {
  return {
    id: String(row.id),
    operationalDate: String(row.operational_date || '').split('T')[0],
    shift: (row.shift || 'Morning') as ShiftName,
    bottleNumber: String(row.bottle_number || ''),
    flightNumber: String(row.flight_number || ''),
    vvipDetails: String(row.vvip_details || ''),
    givenTo: String(row.given_to || ''),
    dutyInchargeId: row.duty_incharge_id || undefined,
    dutyInchargeName: String(row.duty_incharge_name || ''),
    fuelCheckTime: row.fuel_check_time || undefined,
    status: (row.status || 'ISSUED') as VvipBottleStatus,
    issuedAt: row.issued_at || row.created_at || '',
    returnedAt: row.returned_at || undefined,
    returnedBy: row.returned_by || undefined,
    notes: row.notes || undefined,
    createdById: row.created_by_id || undefined,
    createdByName: row.created_by_name || undefined,
    createdAt: row.created_at || undefined,
    updatedAt: row.updated_at || undefined,
  };
}

function mapRecordToDb(rec: VvipSampleBottleRecord): Record<string, any> {
  const nowIso = serverTimeService.getServerIso();
  return {
    id: rec.id,
    operational_date: rec.operationalDate,
    shift: rec.shift,
    bottle_number: rec.bottleNumber,
    flight_number: rec.flightNumber,
    vvip_details: rec.vvipDetails,
    given_to: rec.givenTo,
    duty_incharge_id: rec.dutyInchargeId || null,
    duty_incharge_name: rec.dutyInchargeName,
    fuel_check_time: rec.fuelCheckTime || null,
    status: rec.status,
    issued_at: rec.issuedAt || nowIso,
    returned_at: rec.returnedAt || null,
    returned_by: rec.returnedBy || null,
    notes: rec.notes || null,
    created_by_id: rec.createdById || null,
    created_by_name: rec.createdByName || null,
    created_at: rec.createdAt || nowIso,
    updated_at: nowIso,
  };
}

export function getNextBottleNumber(
  records: VvipSampleBottleRecord[],
  operationalDate: string
): string {
  const sameDay = (records || []).filter((r) => r.operationalDate === operationalDate);
  let maxNum = 0;
  for (const r of sameDay) {
    const n = parseInt(String(r.bottleNumber || '').replace(/[^0-9]/g, ''), 10);
    if (!isNaN(n) && n > maxNum) maxNum = n;
  }
  return String(maxNum + 1).padStart(2, '0');
}

export const vvipBottleService = {
  getLocalBottles(): VvipSampleBottleRecord[] {
    return readLocal();
  },

  async getBottles(daysBack = 30): Promise<VvipSampleBottleRecord[]> {
    const local = readLocal();
    if (vvipTableUnavailable) return local;

    try {
      const cutoff = new Date(serverTimeService.getServerEpochMs() - daysBack * 86400_000)
        .toISOString()
        .split('T')[0];

      const { data, error } = await supabase
        .from('vvip_sample_bottles')
        .select('*')
        .gte('operational_date', cutoff)
        .order('issued_at', { ascending: false })
        .limit(400);

      if (error) {
        if (isMissingTableError(error)) {
          vvipTableUnavailable = true;
          console.info('[vvipBottleService] vvip_sample_bottles table not migrated yet; using local cache.');
        } else {
          console.warn('[vvipBottleService] getBottles warning:', error.message);
        }
        return local;
      }

      const remote = (data || []).map(mapDbToRecord);
      const map = new Map<string, VvipSampleBottleRecord>();
      local.forEach((r) => map.set(r.id, r));
      remote.forEach((r) => {
        const existing = map.get(r.id);
        if (!existing || (r.updatedAt || '') >= (existing.updatedAt || '')) {
          map.set(r.id, r);
        }
      });
      const merged = Array.from(map.values()).sort((a, b) =>
        (b.issuedAt || '').localeCompare(a.issuedAt || '')
      );
      writeLocal(merged);
      return merged;
    } catch (err) {
      console.warn('[vvipBottleService] getBottles exception:', err);
      return local;
    }
  },

  async saveBottle(
    rec: VvipSampleBottleRecord
  ): Promise<{ record: VvipSampleBottleRecord; savedToDb: boolean }> {
    const nowIso = serverTimeService.getServerIso();
    const enriched: VvipSampleBottleRecord = {
      ...rec,
      createdAt: rec.createdAt || nowIso,
      updatedAt: nowIso,
    };

    const local = readLocal();
    const updatedLocal = [enriched, ...local.filter((r) => r.id !== enriched.id)].sort((a, b) =>
      (b.issuedAt || '').localeCompare(a.issuedAt || '')
    );
    writeLocal(updatedLocal);

    if (vvipTableUnavailable) {
      return { record: enriched, savedToDb: false };
    }

    try {
      const { error } = await supabase
        .from('vvip_sample_bottles')
        .upsert(mapRecordToDb(enriched), { onConflict: 'id' });
      if (error) {
        if (isMissingTableError(error)) {
          vvipTableUnavailable = true;
        } else {
          console.warn('[vvipBottleService] saveBottle warning:', error.message);
        }
        return { record: enriched, savedToDb: false };
      }
      return { record: enriched, savedToDb: true };
    } catch (err) {
      console.warn('[vvipBottleService] saveBottle exception:', err);
      return { record: enriched, savedToDb: false };
    }
  },

  async updateBottleStatus(
    id: string,
    status: VvipBottleStatus,
    updatedBy?: string
  ): Promise<VvipSampleBottleRecord | null> {
    const local = readLocal();
    const target = local.find((r) => r.id === id);
    if (!target) return null;
    const nowIso = serverTimeService.getServerIso();
    const next: VvipSampleBottleRecord = {
      ...target,
      status,
      returnedAt: status === 'RETURNED' ? target.returnedAt || nowIso : target.returnedAt,
      returnedBy: status === 'RETURNED' ? updatedBy || target.returnedBy : target.returnedBy,
      updatedAt: nowIso,
    };
    const res = await this.saveBottle(next);
    return res.record;
  },

  async deleteBottle(id: string): Promise<void> {
    const next = readLocal().filter((r) => r.id !== id);
    writeLocal(next);
    if (vvipTableUnavailable) return;
    try {
      await supabase.from('vvip_sample_bottles').delete().eq('id', id);
    } catch { /* ignore */ }
  },

  subscribeToVvipBottleChanges(onChange: () => void): () => void {
    const ch = supabase
      .channel(`vvip-bottles-${Math.floor(Math.random() * 10000)}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'vvip_sample_bottles' },
        () => onChange()
      )
      .subscribe();

    return () => {
      try {
        supabase.removeChannel(ch);
      } catch { /* ignore */ }
    };
  },
};
