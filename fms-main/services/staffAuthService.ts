import { supabase } from '../supabase';
import { serverTimeService } from './serverTimeService';

interface StaffAuthRecord {
  staff_id: string;
  password_hash: string;
  salt: string;
  must_change_password?: boolean;
  failed_attempts?: number;
  locked_until?: string | null;
  last_password_change?: string;
}

export interface StaffPasswordStatus {
  hasPassword: boolean;
  mustChange: boolean;
  lastChanged?: string;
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
   * Checks if an individual staff member already has a password configured in Supabase.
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
   * Returns a map of staff_id -> password status for System Admin visibility.
   */
  async getPasswordStatusMap(): Promise<Record<string, StaffPasswordStatus>> {
    const statusMap: Record<string, StaffPasswordStatus> = {};

    try {
      const { data: rpcData, error: rpcErr } = await supabase.rpc('fms_list_staff_password_status');
      if (!rpcErr && Array.isArray(rpcData)) {
        for (const row of rpcData) {
          if (!row?.staff_id) continue;
          statusMap[row.staff_id] = {
            hasPassword: true,
            mustChange: !!row.must_change_password,
            lastChanged: row.last_password_change || undefined,
          };
        }
        return statusMap;
      }
    } catch {
      // Fallback to direct table select if RPC is not installed yet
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
   * Verifies the staff member's password directly against Supabase.
   */
  async verifyPassword(staffId: string, plainText: string): Promise<{
    success: boolean;
    error?: string;
    mustChange?: boolean;
    isLocked?: boolean;
    lockedUntil?: Date;
  }> {
    if (!plainText || !plainText.trim()) {
      return { success: false, error: 'Password is required' };
    }

    try {
      const { data, error } = await supabase
        .from('staff_passwords')
        .select('*')
        .eq('staff_id', staffId)
        .maybeSingle();

      if (error || !data) {
        return { success: false, error: 'Unable to verify password. Please try again.' };
      }

      const record = data as StaffAuthRecord;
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
        let isLocked = false;
        let lockedUntilDate: Date | undefined;

        if (attempts >= 5) {
          lockedUntilDate = new Date(serverEpochMs + 15 * 60 * 1000);
          isLocked = true;
        }

        const { error: rpcErr } = await supabase.rpc('fms_update_staff_password_state', {
          p_staff_id: staffId,
          p_failed_attempts: attempts,
          p_locked_until: lockedUntilDate ? lockedUntilDate.toISOString() : null,
          p_clear_lock: false,
        });

        if (rpcErr) {
          await supabase
            .from('staff_passwords')
            .update({
              failed_attempts: attempts,
              ...(lockedUntilDate ? { locked_until: lockedUntilDate.toISOString() } : {}),
            })
            .eq('staff_id', staffId);
        }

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

      let upgradedSalt: string | null = null;
      let upgradedHash: string | null = null;
      if (needsHashUpgrade) {
        upgradedSalt = this.generateSalt();
        upgradedHash = await this.hashPassword(plainText, upgradedSalt);
      }

      const { error: rpcErr } = await supabase.rpc('fms_update_staff_password_state', {
        p_staff_id: staffId,
        p_failed_attempts: 0,
        p_locked_until: null,
        p_clear_lock: true,
        p_new_hash: upgradedHash,
        p_new_salt: upgradedSalt,
      });

      if (rpcErr) {
        const successUpdates: Record<string, any> = {
          failed_attempts: 0,
          locked_until: null,
          updated_at: serverTimeService.getServerIso()
        };
        if (upgradedHash && upgradedSalt) {
          successUpdates.salt = upgradedSalt;
          successUpdates.password_hash = upgradedHash;
        }
        await supabase.from('staff_passwords').update(successUpdates).eq('staff_id', staffId);
      }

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
   * Sets or updates an individual staff member's password in Supabase (enforcing >= 8 characters).
   */
  async setPassword(
    staffId: string,
    newPassword: string,
    mustChange = false
  ): Promise<{ success: boolean; error?: string }> {
    if (!newPassword || newPassword.length < MIN_PASSWORD_LENGTH) {
      return { success: false, error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters long` };
    }

    try {
      const salt = this.generateSalt();
      const passwordHash = await this.hashPassword(newPassword, salt);

      // 1. Primary: SECURITY DEFINER Supabase RPC (works cleanly before sign-in)
      const { data: rpcRes, error: rpcErr } = await supabase.rpc('fms_set_staff_password', {
        p_staff_id: staffId,
        p_password_hash: passwordHash,
        p_salt: salt,
        p_must_change: mustChange,
      });

      if (!rpcErr && rpcRes) {
        if (rpcRes.success) {
          try { localStorage.removeItem(`fms_staff_pwd_${staffId}`); } catch (_) {}
          return { success: true };
        }
        return { success: false, error: rpcRes.error || 'Failed to save password.' };
      }

      // 2. Fallback: Direct Supabase upsert (when RPC migration has not been run yet)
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
        return {
          success: false,
          error: error.code === '42501'
            ? 'Database permission blocked saving password. Run the staff password RPC migration in Supabase.'
            : (error.message || 'Failed to save password to server.')
        };
      }

      try { localStorage.removeItem(`fms_staff_pwd_${staffId}`); } catch (_) {}
      return { success: true };
    } catch (err: any) {
      console.error('[StaffAuthService] Set password error:', err);
      return { success: false, error: err?.message || 'Failed to save password' };
    }
  }

  /**
   * Admin password reset — clears/removes the staff member's existing password in Supabase
   * so they are prompted to create a fresh password on their next sign-in.
   * No temporary password is assigned.
   */
  async resetStaffPassword(staffId: string, adminStaffId?: string): Promise<{ success: boolean; error?: string }> {
    if (!staffId) {
      return { success: false, error: 'Staff ID is required.' };
    }

    try {
      if (adminStaffId) {
        const { data: rpcRes, error: rpcErr } = await supabase.rpc('fms_reset_staff_password', {
          p_admin_staff_id: adminStaffId,
          p_target_staff_id: staffId,
        });

        if (!rpcErr && rpcRes) {
          if (rpcRes.success) {
            try { localStorage.removeItem(`fms_staff_pwd_${staffId}`); } catch (_) {}
            return { success: true };
          }
          return { success: false, error: rpcRes.error || 'Failed to reset staff password.' };
        }
      }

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
