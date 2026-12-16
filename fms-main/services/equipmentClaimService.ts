import { useSyncExternalStore } from 'react';
import { supabase } from '../supabase';
import { Equipment } from '../types';
import { serverTimeService } from './serverTimeService';

/**
 * Equipment claim = "this staff member is currently holding/operating this equipment unit".
 * Ownership is EXCLUSIVE: when a 2nd staff member scans the same unit's QR, it is released
 * from the 1st staff member and assigned to the new scanner.
 *
 * The unit's live GPS position comes from the claiming operator's phone. If an IN_PROGRESS
 * flight job assigns a 2nd crew member alongside the operator, the map shows that partner
 * on the unit badge too.
 */

export const CLAIM_CHANGED_EVENT = 'fms:equipment-claim-changed';
export const CLAIMED_EVENT = 'fms:equipment-claimed';
export const EQUIPMENT_CLAIMS_CHANNEL = 'fms_equipment_claims';
const CLAIM_TTL_MS = 14 * 60 * 60 * 1000; // one long shift

const claimKey = (userId: string) => `fms_equipment_claim_${userId}`;
const lastVehicleKey = (userId: string) => `fms_last_selected_vehicle_${userId}`;

export interface EquipmentClaim {
  equipmentId: string;
  claimedAt: string;
}

export interface EquipmentTakeoverPayload {
  equipmentId: string;
  claimedById: string;
  claimedByName: string;
  claimedAt: string;
}

const normalize = (v: string) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Accepts a URL (…/?eq=RF-04, …/eq/RF-04), "FMS:EQ:RF-04" or a plain ID. */
export const parseEquipmentCode = (raw: string): string | null => {
  const text = String(raw || '').trim();
  if (!text) return null;
  try {
    const url = new URL(text);
    const q = url.searchParams.get('eq') || url.searchParams.get('equipment');
    if (q) return q.trim();
    const m = url.pathname.match(/\/eq\/([^/]+)/i);
    if (m) return decodeURIComponent(m[1]).trim();
  } catch { /* not a URL */ }
  const prefixed = text.match(/^FMS[:|]EQ[:|](.+)$/i);
  if (prefixed) return prefixed[1].trim();
  if (/^[A-Za-z]{1,4}[- ]?\d{1,3}[A-Za-z]?$/.test(text)) return text;
  return null;
};

/** Match "RF04" / "rf-04" / "RF 04" against the real equipment IDs. */
export const resolveEquipment = (code: string | null, equipment: Equipment[]): Equipment | null => {
  if (!code) return null;
  const n = normalize(code);
  return (
    equipment.find(e => normalize(e.id) === n) ||
    equipment.find(e => normalize(e.name) === n) ||
    null
  );
};

export const buildEquipmentQrUrl = (equipmentId: string) =>
  `${window.location.origin}/?eq=${encodeURIComponent(equipmentId)}`;

export const getClaim = (userId?: string | null): EquipmentClaim | null => {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(claimKey(userId));
    if (!raw) return null;
    const claim = JSON.parse(raw) as EquipmentClaim;
    if (!claim?.equipmentId) return null;
    if (Date.now() - new Date(claim.claimedAt).getTime() > CLAIM_TTL_MS) {
      localStorage.removeItem(claimKey(userId));
      return null;
    }
    return claim;
  } catch {
    return null;
  }
};

export const getClaimedEquipmentId = (userId?: string | null): string | null =>
  getClaim(userId)?.equipmentId ?? null;

export const getClaimedAt = (userId?: string | null): string | null =>
  getClaim(userId)?.claimedAt ?? null;

const emitChanged = () => window.dispatchEvent(new CustomEvent(CLAIM_CHANGED_EVENT));

// Shared Realtime broadcast channel (exact same topic on all clients for instant takeover handoff)
let broadcastChannel: any = null;
let broadcastReady = false;
const takeoverListeners = new Set<(payload: EquipmentTakeoverPayload) => void>();

const ensureBroadcastChannel = () => {
  if (!broadcastChannel) {
    broadcastChannel = supabase.channel(EQUIPMENT_CLAIMS_CHANNEL, {
      config: { broadcast: { self: false } },
    });
    broadcastChannel.on('broadcast', { event: 'takeover' }, (msg: any) => {
      if (msg?.payload?.equipmentId) {
        takeoverListeners.forEach(fn => fn(msg.payload as EquipmentTakeoverPayload));
      }
    });
    broadcastChannel.subscribe((status: string) => {
      if (status === 'SUBSCRIBED') broadcastReady = true;
    });
  }
  return broadcastChannel;
};

const broadcastTakeover = (payload: EquipmentTakeoverPayload) => {
  try {
    const ch = ensureBroadcastChannel();
    const send = () => ch.send({ type: 'broadcast', event: 'takeover', payload }).catch(() => {});
    if (broadcastReady) send();
    else setTimeout(send, 400);
  } catch { /* non-fatal */ }
};

export const subscribeEquipmentTakeover = (onTakeover: (payload: EquipmentTakeoverPayload) => void) => {
  ensureBroadcastChannel();
  takeoverListeners.add(onTakeover);
  return () => {
    takeoverListeners.delete(onTakeover);
  };
};

const persistRemote = async (userId: string, userName: string, equipmentId: string | null, activity: string) => {
  try {
    // Exclusive ownership: clear any previous holder of this unit before assigning to the new scanner
    if (equipmentId) {
      await supabase
        .from('staff')
        .update({ current_vehicle_id: null })
        .eq('current_vehicle_id', equipmentId)
        .neq('id', userId);
    }

    await supabase.from('staff').update({
      current_vehicle_id: equipmentId,
      last_active_at: serverTimeService.getServerIso(),
    }).eq('id', userId);

    await supabase.from('staff_activity_log').insert([{
      staff_id: userId,
      activity_type: activity,
      activity_data: { equipmentId, name: userName },
    }]);
  } catch (err) {
    console.warn('[EquipmentClaim] remote sync failed:', err);
  }
};

/** Claim a unit exclusively for this user. Releases any previous holder and auto-selects it in Into-Plane Ops. */
export const claimEquipment = (user: { id: string; name: string }, equipmentId: string) => {
  const claimedAt = new Date().toISOString();
  const claim: EquipmentClaim = { equipmentId, claimedAt };
  localStorage.setItem(claimKey(user.id), JSON.stringify(claim));
  // Existing selectors read this key -> operator never has to pick the unit again
  localStorage.setItem(lastVehicleKey(user.id), equipmentId);
  emitChanged();
  window.dispatchEvent(new CustomEvent(CLAIMED_EVENT, { detail: { userId: user.id, equipmentId } }));
  broadcastTakeover({
    equipmentId,
    claimedById: user.id,
    claimedByName: user.name,
    claimedAt,
  });
  void persistRemote(user.id, user.name, equipmentId, 'EQUIPMENT_CLAIMED');
};

export const releaseEquipment = (user: { id: string; name: string }, opts: { silent?: boolean } = {}) => {
  const existing = getClaimedEquipmentId(user.id);
  localStorage.removeItem(claimKey(user.id));
  emitChanged();
  if (existing && !opts.silent) void persistRemote(user.id, user.name, null, 'EQUIPMENT_RELEASED');
};

const subscribe = (cb: () => void) => {
  window.addEventListener(CLAIM_CHANGED_EVENT, cb);
  window.addEventListener('storage', cb);
  return () => {
    window.removeEventListener(CLAIM_CHANGED_EVENT, cb);
    window.removeEventListener('storage', cb);
  };
};

/** React hook: current claimed equipment id for the user ('' when none). */
export const useClaimedEquipmentId = (userId?: string | null): string | null => {
  const id = useSyncExternalStore(
    subscribe,
    () => getClaimedEquipmentId(userId) || '',
    () => ''
  );
  return id || null;
};
