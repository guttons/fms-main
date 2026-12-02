import { supabase } from '../supabase';
import { StaffMember, UserRole } from '../types';
import { resolveStaffDesignation } from '../constants/itpDesignations';

export interface StaffPasswordStatus {
  hasPassword: boolean;
  mustChange: boolean;
  lastChanged?: string;
}

export interface LookupRcResult {
  found: boolean;
  active: boolean;
  hasPassword: boolean;
  staff?: StaffMember;
  error?: string;
}

export interface AuthSessionResult {
  success: boolean;
  token?: string;
  expiresAt?: string;
  staff?: StaffMember;
  reason?: 'not_found' | 'inactive' | 'already_activated' | 'invalid_credentials';
  needsActivation?: boolean;
  isLocked?: boolean;
  lockedUntil?: string;
  error?: string;
}

export interface SessionCheckResult {
  authenticated: boolean;
  staff?: StaffMember;
  expiresAt?: string;
  reason?: 'missing_token' | 'expired_or_revoked' | 'not_found' | 'inactive' | 'network_error';
  employeeId?: string;
}

export const MIN_PASSWORD_LENGTH = 6;
const SESSION_TOKEN_KEY = 'fms_session_token';

function mapStaffPayload(raw: any): StaffMember | undefined {
  if (!raw || !raw.id) return undefined;
  const employeeId = String(raw.employeeId || raw.employee_id || '');
  const role = (raw.role || UserRole.ITP_OPERATOR) as UserRole;
  return {
    id: String(raw.id),
    name: String(raw.name || ''),
    role,
    employeeId,
    email: raw.email || '',
    phone: raw.phone || '',
    designation: resolveStaffDesignation({ employeeId, designation: raw.designation, role }),
    status: (String(raw.status || 'active').toLowerCase() === 'inactive' ? 'inactive' : 'active'),
    joinDate: raw.joinDate || raw.join_date || '',
    avatar: raw.avatar || '',
  };
}

class StaffAuthService {
  getSessionToken(): string | null {
    try {
      return localStorage.getItem(SESSION_TOKEN_KEY);
    } catch {
      return null;
    }
  }

  setSessionToken(token: string | null): void {
    try {
      if (token) {
        localStorage.setItem(SESSION_TOKEN_KEY, token);
      } else {
        localStorage.removeItem(SESSION_TOKEN_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }

  /**
   * Step 1: Look up RC Number (or Email) in PostgreSQL via fms_lookup_rc.
   * Returns whether staff exists, is active, and whether they have already set a password.
   */
  async lookupRc(identifier: string): Promise<LookupRcResult> {
    const clean = identifier.trim();
    if (!clean) {
      return { found: false, active: false, hasPassword: false, error: 'Please enter your RC Number or Email.' };
    }

    try {
      const { data, error } = await supabase.rpc('fms_lookup_rc', { p_identifier: clean });
      if (error) {
        console.error('[StaffAuthService] fms_lookup_rc error:', error);
        return {
          found: false,
          active: false,
          hasPassword: false,
          error: 'Authentication RPC not configured. Please run migrations/20261130_rc_auth_sessions.sql in Supabase.'
        };
      }

      return {
        found: !!data?.found,
        active: !!data?.active,
        hasPassword: !!data?.hasPassword,
        staff: mapStaffPayload(data?.staff),
      };
    } catch (err: any) {
      console.error('[StaffAuthService] lookupRc exception:', err);
      return {
        found: false,
        active: false,
        hasPassword: false,
        error: err?.message || 'Unable to reach authentication service.'
      };
    }
  }

  /**
   * Step 2A: First-time setup or post-reset activation via fms_activate_rc.
   * Hashes password in PostgreSQL using pgcrypto bcrypt and issues a 12-hour opaque session token (sb.…).
   */
  async activateRc(identifier: string, password: string): Promise<AuthSessionResult> {
    if (!password || password.length < MIN_PASSWORD_LENGTH) {
      return { success: false, error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.` };
    }

    try {
      const { data, error } = await supabase.rpc('fms_activate_rc', {
        p_identifier: identifier.trim(),
        p_password: password,
      });

      if (error) {
        console.error('[StaffAuthService] fms_activate_rc error:', error);
        return { success: false, error: error.message || 'Failed to activate account.' };
      }

      if (data?.success && data?.token) {
        this.setSessionToken(data.token);
        const staff = mapStaffPayload(data.staff);
        if (staff) {
          try { localStorage.removeItem(`fms_staff_pwd_${staff.id}`); } catch {}
        }
        return {
          success: true,
          token: data.token,
          expiresAt: data.expiresAt,
          staff,
        };
      }

      return {
        success: false,
        reason: data?.reason,
        error: data?.error || 'Failed to set password.',
      };
    } catch (err: any) {
      console.error('[StaffAuthService] activateRc exception:', err);
      return { success: false, error: err?.message || 'Activation failed.' };
    }
  }

  /**
   * Step 2B: Returning staff sign-in via fms_login_rc.
   * Verifies bcrypt hash inside PostgreSQL and issues a 12-hour opaque session token (sb.…).
   */
  async loginRc(identifier: string, password: string): Promise<AuthSessionResult> {
    if (!password) {
      return { success: false, error: 'Please enter your password.' };
    }

    try {
      const { data, error } = await supabase.rpc('fms_login_rc', {
        p_identifier: identifier.trim(),
        p_password: password,
      });

      if (error) {
        console.error('[StaffAuthService] fms_login_rc error:', error);
        return { success: false, error: error.message || 'Sign-in failed.' };
      }

      if (data?.success && data?.token) {
        this.setSessionToken(data.token);
        return {
          success: true,
          token: data.token,
          expiresAt: data.expiresAt,
          staff: mapStaffPayload(data.staff),
        };
      }

      return {
        success: false,
        reason: data?.reason,
        needsActivation: !!data?.needsActivation,
        isLocked: !!data?.isLocked,
        lockedUntil: data?.lockedUntil,
        staff: mapStaffPayload(data?.staff),
        error: data?.error || 'Incorrect password.',
      };
    } catch (err: any) {
      console.error('[StaffAuthService] loginRc exception:', err);
      return { success: false, error: err?.message || 'Sign-in failed.' };
    }
  }

  /**
   * Re-verifies the stored 12-hour opaque session token on page load via fms_get_me.
   * Blocks expired, revoked, or newly-deactivated staff accounts immediately.
   */
  async getMe(): Promise<SessionCheckResult> {
    const token = this.getSessionToken();
    if (!token) {
      return { authenticated: false, reason: 'missing_token' };
    }

    try {
      const { data, error } = await supabase.rpc('fms_get_me', { p_token: token });
      if (error) {
        console.warn('[StaffAuthService] fms_get_me error:', error);
        return { authenticated: false, reason: 'network_error' };
      }

      if (data?.authenticated && data?.staff) {
        return {
          authenticated: true,
          expiresAt: data.expiresAt,
          staff: mapStaffPayload(data.staff),
        };
      }

      this.setSessionToken(null);
      return {
        authenticated: false,
        reason: data?.reason || 'expired_or_revoked',
        employeeId: data?.employeeId,
      };
    } catch (err) {
      console.warn('[StaffAuthService] getMe exception:', err);
      return { authenticated: false, reason: 'network_error' };
    }
  }

  /**
   * Revokes the current session token server-side via fms_logout and clears local storage.
   */
  async logout(): Promise<void> {
    const token = this.getSessionToken();
    this.setSessionToken(null);
    if (!token) return;
    try {
      await supabase.rpc('fms_logout', { p_token: token });
    } catch (err) {
      console.warn('[StaffAuthService] fms_logout warning:', err);
    }
  }

  /**
   * Returns a map of staff_id -> password status for System Admin key icon visibility.
   */
  async getPasswordStatusMap(): Promise<Record<string, StaffPasswordStatus>> {
    const statusMap: Record<string, StaffPasswordStatus> = {};

    try {
      const { data, error } = await supabase.rpc('fms_list_staff_password_status');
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
   * Admin password reset — verified by Admin's active server session token.
   * Clears the target staff member's password AND revokes their active sessions
   * so they must create a fresh password on next sign-in.
   */
  async resetStaffPassword(targetStaffId: string): Promise<{ success: boolean; error?: string }> {
    const token = this.getSessionToken();
    if (!token) {
      return { success: false, error: 'Your admin session has expired. Please sign out and sign in again.' };
    }
    if (!targetStaffId) {
      return { success: false, error: 'Staff ID is required.' };
    }

    try {
      const { data, error } = await supabase.rpc('fms_admin_reset_password', {
        p_token: token,
        p_target_staff_id: targetStaffId,
      });

      if (error) {
        return { success: false, error: error.message || 'Failed to reset staff password.' };
      }

      if (data?.success) {
        try { localStorage.removeItem(`fms_staff_pwd_${targetStaffId}`); } catch {}
        return { success: true };
      }

      return { success: false, error: data?.error || 'Failed to reset staff password.' };
    } catch (err: any) {
      console.error('[StaffAuthService] resetStaffPassword exception:', err);
      return { success: false, error: err?.message || 'Failed to reset password.' };
    }
  }
}

export const staffAuthService = new StaffAuthService();
