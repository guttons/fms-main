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

export interface StaffPasswordStatus {
  hasPassword: boolean;
  mustChange: boolean;
  lastChanged?: string;
}

class StaffAuthService {
  private authApiUnsupported = false;

  private generateSalt(): string {
    const array = new Uint8Array(16);
    crypto.getRandomValues(array);
    return Array.from(array, byte => byte.toString(16).padStart(2, '0')).join('');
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
    if (this.authApiUnsupported) {
      return { success: false, error: '__API_UNREACHABLE__' };
    }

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

      if (res.status === 404) {
        this.authApiUnsupported = true;
        return { success: false, error: '__API_UNREACHABLE__' };
      }

      if (res.status === 502 || res.status === 503 || res.status === 504) {
        return { success: false, error: '__API_UNREACHABLE__' };
      }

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
   * Returns a map of staff_id -> password configuration status for System Admin visibility.
   */
  async getPasswordStatusMap(): Promise<Record<string, StaffPasswordStatus>> {
    const statusMap: Record<string, StaffPasswordStatus> = {};

    if (!this.authApiUnsupported) {
      try {
        const res = await apiFetch<{
          success?: boolean;
          records?: Array<{ staff_id: string; must_change_password?: boolean; last_password_change?: string }>;
        }>('/auth/password-status', { method: 'GET' });
        if (res?.success && Array.isArray(res.records)) {
          for (const row of res.records) {
            if (!row?.staff_id) continue;
            statusMap[row.staff_id] = {
              hasPassword: true,
              mustChange: !!row.must_change_password,
              lastChanged: row.last_password_change || undefined,
            };
          }
          return statusMap;
        }
      } catch (apiErr: any) {
        const msg = String(apiErr?.message || '');
        if (msg.includes('404') || msg.toLowerCase().includes('not found')) {
          this.authApiUnsupported = true;
        }
      }
    }

    try {
      const { data, error } = await supabase
        .from('staff_passwords')
        .select('staff_id, must_change_password, last_password_change');

      if (!error && Array.isArray(data)) {
        for (const row of data) {
          if (!row?.staff_id) continue;
          statusMap[row.staff_id] = {
            hasPassword: true,
            mustChange: !!row.must_change_password,
            lastChanged: row.last_password_change || undefined,
          };
        }
      }
    } catch (err) {
      console.warn('[StaffAuthService] getPasswordStatusMap failed:', err);
    }

    return statusMap;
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

    // 1. Primary: Authoritative server-side password update (when deployed on backend API)
    if (!this.authApiUnsupported) {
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
        const msg = String(apiErr?.message || '');
        const isNotFound = msg.includes('404') || msg.toLowerCase().includes('not found');
        if (isNotFound) {
          this.authApiUnsupported = true;
        } else if (msg && !msg.includes('Failed to fetch') && !msg.includes('offline') && !msg.includes('AbortError')) {
          return { success: false, error: msg };
        }
      }
    }

    // 2. Supabase fallback (never writes password hashes to localStorage)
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
   * Admin password reset — clears/removes the staff member's existing password
   * so they are prompted to create a fresh password on their next sign-in.
   * No temporary password is assigned.
   */
  async resetStaffPassword(staffId: string): Promise<{ success: boolean; error?: string }> {
    if (!staffId) {
      return { success: false, error: 'Staff ID is required.' };
    }

    if (!this.authApiUnsupported) {
      try {
        const res = await apiFetch<{ success: boolean; error?: string }>('/auth/admin-reset-password', {
          method: 'POST',
          body: JSON.stringify({ staffId })
        });
        if (res?.success) {
          try { localStorage.removeItem(`fms_staff_pwd_${staffId}`); } catch (_) {}
          return { success: true };
        }
        if (res?.error) {
          return { success: false, error: res.error };
        }
      } catch (apiErr: any) {
        const msg = String(apiErr?.message || '');
        const isNotFound = msg.includes('404') || msg.toLowerCase().includes('not found');
        if (isNotFound) {
          this.authApiUnsupported = true;
        } else if (msg && !msg.includes('Failed to fetch') && !msg.includes('offline') && !msg.includes('AbortError')) {
          return { success: false, error: msg };
        }
      }
    }

    // Clear password record directly in Supabase so staff sets a new password on next sign-in
    try {
      const { error } = await supabase
        .from('staff_passwords')
        .delete()
        .eq('staff_id', staffId);

      if (error) {
        return { success: false, error: error.message || 'Failed to reset staff password.' };
      }
      try { localStorage.removeItem(`fms_staff_pwd_${staffId}`); } catch (_) {}
      return { success: true };
    } catch (err: any) {
      console.error('[StaffAuthService] Reset password error:', err);
      return { success: false, error: err?.message || 'Failed to reset password.' };
    }
  }
}

export const staffAuthService = new StaffAuthService();
