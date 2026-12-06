import { supabase } from '../supabase';
import { staffAuthService } from './staffAuthService';

/**
 * Staff signature vault client.
 * - In-memory + sessionStorage cache so PDF generators can read signatures synchronously.
 * - Signatures are only ever fetched through token-validated RPCs.
 */
const SAFE_PNG = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;
const LS_PREFIX = 'fms_sig_';

type Listener = () => void;

class StaffSignatureService {
  private cache = new Map<string, string | null>();
  private inflight = new Map<string, Promise<string | null>>();
  private listeners = new Set<Listener>();

  subscribe(fn: Listener) {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }
  private emit() { this.listeners.forEach(l => l()); }

  /** Synchronous cache read (used by HTML/canvas PDF builders). undefined = not loaded yet. */
  getCached(staffId?: string | null): string | null | undefined {
    if (!staffId) return undefined;
    if (this.cache.has(staffId)) return this.cache.get(staffId);
    try {
      const v = sessionStorage.getItem(LS_PREFIX + staffId);
      if (v && SAFE_PNG.test(v)) { this.cache.set(staffId, v); return v; }
    } catch { /* ignore */ }
    return undefined;
  }

  private store(staffId: string, sig: string | null) {
    this.cache.set(staffId, sig);
    try {
      if (sig) sessionStorage.setItem(LS_PREFIX + staffId, sig);
      else sessionStorage.removeItem(LS_PREFIX + staffId);
    } catch { /* quota */ }
  }

  /** Fetch (and cache) a staff member's signature. staffId omitted => current user. */
  async fetch(staffId?: string, force = false): Promise<string | null> {
    const key = staffId || '__me__';
    if (!force && staffId && this.cache.has(staffId)) return this.cache.get(staffId) ?? null;
    if (!force && this.inflight.has(key)) return this.inflight.get(key)!;

    const token = staffAuthService.getSessionToken();
    if (!token) return null;

    const p = (async () => {
      try {
        const { data, error } = await supabase.rpc('fms_get_signature', {
          p_token: token,
          p_staff_id: staffId ?? null,
        });
        if (error || !data?.success) return null;
        const sig = data.hasSignature && SAFE_PNG.test(data.signature) ? (data.signature as string) : null;
        this.store(data.staffId || staffId || '', sig);
        if (!staffId && data.staffId) this.cache.set('__me__', sig);
        this.emit();
        return sig;
      } catch {
        return null;
      } finally {
        this.inflight.delete(key);
      }
    })();
    this.inflight.set(key, p);
    return p;
  }

  /** Warm the cache for several staff ids (call before generating a PDF). */
  async prefetch(ids: Array<string | null | undefined>): Promise<void> {
    const uniq = Array.from(new Set(ids.filter((i): i is string => !!i && this.getCached(i) === undefined)));
    await Promise.all(uniq.map(i => this.fetch(i)));
  }

  async save(staffId: string, pngDataUrl: string): Promise<{ success: boolean; error?: string }> {
    if (!SAFE_PNG.test(pngDataUrl)) return { success: false, error: 'invalid_format' };
    const token = staffAuthService.getSessionToken();
    if (!token) return { success: false, error: 'unauthenticated' };
    const { data, error } = await supabase.rpc('fms_save_signature', { p_token: token, p_png: pngDataUrl });
    if (error || !data?.success) return { success: false, error: data?.error || error?.message || 'save_failed' };
    this.store(staffId, pngDataUrl);
    this.emit();
    return { success: true };
  }

  async adminClear(targetStaffId: string): Promise<{ success: boolean; error?: string }> {
    const token = staffAuthService.getSessionToken();
    if (!token) return { success: false, error: 'unauthenticated' };
    const { data, error } = await supabase.rpc('fms_admin_clear_signature', { p_token: token, p_staff_id: targetStaffId });
    if (error || !data?.success) return { success: false, error: data?.error || error?.message };
    this.store(targetStaffId, null);
    this.emit();
    return { success: true };
  }

  clearAll() {
    this.cache.clear();
    try {
      Object.keys(sessionStorage).filter(k => k.startsWith(LS_PREFIX)).forEach(k => sessionStorage.removeItem(k));
    } catch { /* ignore */ }
    this.emit();
  }
}

export const staffSignatureService = new StaffSignatureService();
