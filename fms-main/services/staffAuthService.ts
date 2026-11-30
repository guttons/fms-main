import { supabase } from '../supabase';
import { serverTimeService } from './serverTimeService';
import { apiFetch, getApiBaseUrl, setStaffAuthToken } from './apiClient';
import { StaffMember } from '../types';

interface StaffAuthRecord {
  staff_id: string;
  password_hash: string;
  salt: string;
  must_change_password?: boolean;
  failed_attempts?: number;
  locked_until?: string | null;
  last_password_change?: string;
}

const PBKDF2_ITERATIONS = 100000;
const PBKDF2_PREFIX = `pbkdf2_${PBKDF2_ITERATIONS}$`;
export const MIN_PASSWORD_LENGTH = 8;

class StaffAuthService {
  private generateSalt(): string {
    const array = new Uint8Array(16);
    crypto.getRandomValues(array);
    return Array.from(array, byte => byte.toString(16).padStart(2, '0')).join('');
  }

  private generateRandomTempPassword(length = 12): string {
    const charset = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$';
    const bytes = new Uint8Array(length);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, b => charset[b % charset.length]).join('');
  }

  private async legacyHashPassword(password: string, salt: string): Promise<string> {
    const enc = new TextEncoder();
    const data = enc.encode(`${salt}:${password}`);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
  }

  private async hashPassword(password: string, salt: string): Promise<string> {
    const enc = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      enc.encode(password),
      { name: 'PBKDF2' },
      false,
      ['deriveBits']
    );
    const derivedBits = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: enc.encode(salt),
        iterations: PBKDF2_ITERATIONS,
        hash: 'SHA-256'
      },
      keyMaterial,
      256
    );
    const hashArray = Array.from(new Uint8Array(derivedBits));
    const hex = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    return `${PBKDF2_PREFIX}${hex}`;
  }

  /**
   * Authoritative server-side login (identifier + password).
   * Verifies credentials on the Cloud Run backend so password hashes/salts never leave the server
   * and returns a signed Staff JWT containing the DB-authoritative role.
   */
  async loginWithIdentifier(identifier: string, password: string): Promise<{
    success: boolean;
    error?: string;
    reason?: 'not_found' | 'inactive' | 'invalid_credentials';
    needsPasswordSetup?: boolean;
    mustChange?: boolean;
    isLocked?: boolean;
    lockedUntil?: Date;
    token?: string;
    staff?: StaffMember;
  }> {
    try {
      const url = `${getApiBaseUrl()}/auth/verify-password`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: identifier.trim(), password }),
        signal: controller.signal,
      });
      clearTimeout(timer);

      const data = await res.json().catch(() => ({}));

      if (data?.needsPasswordSetup && data?.staff) {
        return {
          success: false,
          needsPasswordSetup: true,
          staff: data.staff,
          error: data.error,
        };
      }

      if (res.ok && data?.success) {
        if (data.token) {
          setStaffAuthToken(data.token);
        }
        return {
          success: true,
          mustChange: !!data.mustChange,
          token: data.token,
          staff: data.staff,
        };
      }

      return {
        success: false,
        error: data?.error || 'Invalid credentials.',
        reason: data?.reason || (res.status === 403 ? 'inactive' : 'invalid_credentials'),
        isLocked: !!data?.isLocked || res.status === 423,
        lockedUntil: data?.lockedUntil ? new Date(data.lockedUntil) : undefined,
      };
    } catch (networkErr) {
      // Backend unreachable (e.g. offline/local dev without API) — signal caller to use Supabase fallback if permitted
      return { success: false, error: '__API_UNREACHABLE__' };
    }
  }

  /**
   * Checks if an individual staff member already has a password set
   */
  async hasPassword(staffId: string): Promise<boolean> {
    try {
      const { data, error } = await supabase
        .from('staff_passwords')
        .select('staff_id')
        .eq('staff_id', staffId)
        .maybeSingle();

      if (!error && data) return true;
      return false;
    } catch (err) {
      console.warn('[StaffAuthService] hasPassword check failed:', err);
      return false;
    }
  }

  /**
   * Verifies the staff password — prefers authoritative backend API, falls back to Supabase only when backend is offline.
   */
  async verifyPassword(staffId: string, plainText: string): Promise<{
    success: boolean;
    error?: string;
    mustChange?: boolean;
    isLocked?: boolean;
    lockedUntil?: Date;
    token?: string;
  }> {
    if (!plainText || !plainText.trim()) {
      return { success: false, error: 'Password is required' };
    }

    // 1. Primary: Authoritative server-side verification
    const serverAttempt = await this.loginWithIdentifier(staffId, plainText);
    if (serverAttempt.error !== '__API_UNREACHABLE__') {
      return {
        success: serverAttempt.success,
        error: serverAttempt.error,
        mustChange: serverAttempt.mustChange,
        isLocked: serverAttempt.isLocked,
        lockedUntil: serverAttempt.lockedUntil,
        token: serverAttempt.token,
      };
    }

    // 2. Fallback: Direct Supabase verification only if Cloud Run backend is unreachable (never localStorage hash cache)
    try {
      const { data, error } = await supabase
        .from('staff_passwords')
        .select('*')
        .eq('staff_id', staffId)
        .maybeSingle();

      if (error || !data) {
        return { success: false, error: 'Authentication service is temporarily unreachable. Please verify network connection.' };
      }

      const record = data as StaffAuthRecord;
      // Purge any legacy client-cached password hash
      try { localStorage.removeItem(`fms_staff_pwd_${staffId}`); } catch (_) {}

      const serverNow = serverTimeService.getServerTime();
      const serverEpochMs = serverTimeService.getServerEpochMs();

      if (record.locked_until && new Date(record.locked_until) > serverNow) {
        return {
          success: false,
          error: `Account is temporarily locked until ${serverTimeService.formatMaldivesTime(record.locked_until)} MVT`,
          isLocked: true,
          lockedUntil: new Date(record.locked_until)
        };
      }

      let isMatch = false;
      let needsHashUpgrade = false;

      if (record.password_hash.startsWith(PBKDF2_PREFIX)) {
        const computedPbkdf2 = await this.hashPassword(plainText, record.salt);
        isMatch = computedPbkdf2 === record.password_hash;
      } else {
        const computedLegacy = await this.legacyHashPassword(plainText, record.salt);
        isMatch = computedLegacy === record.password_hash;
        if (isMatch) needsHashUpgrade = true;
      }

      if (!isMatch) {
        const attempts = (record.failed_attempts || 0) + 1;
        const updates: any = { failed_attempts: attempts };
        let isLocked = false;
        let lockedUntilDate: Date | undefined;

        if (attempts >= 5) {
          lockedUntilDate = new Date(serverEpochMs + 15 * 60 * 1000);
          updates.locked_until = lockedUntilDate.toISOString();
          isLocked = true;
        }

        await supabase.from('staff_passwords').update(updates).eq('staff_id', staffId);

        if (isLocked) {
          return {
            success: false,
            error: 'Account locked due to 5 consecutive failed attempts. Try again in 15 minutes.',
            isLocked: true,
            lockedUntil: lockedUntilDate
          };
        }

        return { success: false, error: 'Invalid credentials.' };
      }

      const successUpdates: Record<string, any> = {
        failed_attempts: 0,
        locked_until: null,
        updated_at: serverTimeService.getServerIso()
      };

      if (needsHashUpgrade) {
        const upgradedSalt = this.generateSalt();
        successUpdates.salt = upgradedSalt;
        successUpdates.password_hash = await this.hashPassword(plainText, upgradedSalt);
      }

      await supabase.from('staff_passwords').update(successUpdates).eq('staff_id', staffId);

      return {
        success: true,
        mustChange: record.must_change_password || false,
      };
    } catch (err: any) {
      console.error('[StaffAuthService] Verification error:', err);
      return { success: false, error: 'Authentication error' };
    }
  }

  /**
   * Sets or updates an individual staff member's password via backend API (enforcing >= 8 characters)
   */
  async setPassword(
    staffId: string,
    newPassword: string,
    mustChange = false,
    verification?: { currentPassword?: string; employeeId?: string; email?: string }
  ): Promise<{ success: boolean; error?: string; token?: string }> {
    if (!newPassword || newPassword.length < MIN_PASSWORD_LENGTH) {
      return { success: false, error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters long` };
    }

    // 1. Primary: Authoritative server-side password update
    try {
      const res = await apiFetch<{ success: boolean; token?: string; error?: string }>('/auth/set-password', {
        method: 'POST',
        body: JSON.stringify({
          staffId,
          newPassword,
          currentPassword: verification?.currentPassword,
          employeeId: verification?.employeeId,
          email: verification?.email,
        })
      });
      if (res?.success) {
        if (res.token) setStaffAuthToken(res.token);
        try { localStorage.removeItem(`fms_staff_pwd_${staffId}`); } catch (_) {}
        return { success: true, token: res.token };
      }
      if (res?.error) {
        return { success: false, error: res.error };
      }
    } catch (apiErr: any) {
      // Only fall back to Supabase if the API server itself is unreachable (not on 403/400 rejections)
      const msg = String(apiErr?.message || '');
      if (msg && !msg.includes('Failed to fetch') && !msg.includes('offline') && !msg.includes('AbortError')) {
        return { success: false, error: msg };
      }
    }

    // 2. Offline-safe Supabase fallback (never writes password hashes to localStorage)
    try {
      const salt = this.generateSalt();
      const passwordHash = await this.hashPassword(newPassword, salt);
      const nowIso = serverTimeService.getServerIso();

      const { error } = await supabase
        .from('staff_passwords')
        .upsert({
          staff_id: staffId,
          password_hash: passwordHash,
          salt,
          must_change_password: mustChange,
          failed_attempts: 0,
          locked_until: null,
          last_password_change: nowIso,
          updated_at: nowIso
        }, { onConflict: 'staff_id' });

      if (error) {
        return { success: false, error: 'Failed to save password to server.' };
      }
      try { localStorage.removeItem(`fms_staff_pwd_${staffId}`); } catch (_) {}
      return { success: true };
    } catch (err: any) {
      console.error('[StaffAuthService] Set password error:', err);
      return { success: false, error: err?.message || 'Failed to save password' };
    }
  }

  /**
   * Admin/Supervisor password reset — generates a strong random temporary password unless explicitly supplied (>=8 chars).
   */
  async resetStaffPassword(staffId: string, tempPassword?: string): Promise<{ success: boolean; error?: string; temporaryPassword?: string }> {
    const resolvedTemp = (tempPassword && tempPassword.trim().length >= MIN_PASSWORD_LENGTH)
      ? tempPassword.trim()
      : this.generateRandomTempPassword(12);

    try {
      const res = await apiFetch<{ success: boolean; temporaryPassword?: string; error?: string }>('/auth/admin-reset-password', {
        method: 'POST',
        body: JSON.stringify({ staffId, tempPassword: resolvedTemp })
      });
      if (res?.success) {
        return { success: true, temporaryPassword: res.temporaryPassword || resolvedTemp };
      }
    } catch (_) {
      // Fallback to setPassword with mustChange=true if API offline
    }

    const fallback = await this.setPassword(staffId, resolvedTemp, true);
    return { ...fallback, temporaryPassword: fallback.success ? resolvedTemp : undefined };
  }
}

export const staffAuthService = new StaffAuthService();
