import React, { useState } from 'react';
import {
  Lock,
  ShieldCheck,
  AlertCircle,
  Mail,
  IdCard,
  ArrowRight,
  ArrowLeft,
  Eye,
  EyeOff,
  KeyRound,
} from 'lucide-react';
import { supabase } from '../supabase';
import { User, StaffMember } from '../types';
import { staffAuthService, MIN_PASSWORD_LENGTH } from '../services/staffAuthService';
import { Logo } from './Logo';
import { UnauthorizedPage } from './UnauthorizedPage';
import { haptic } from '../utils/haptics';

interface LoginProps {
  onLogin: (user: User) => void;
}

type LoginStep = 'lookup' | 'password' | 'activate' | 'forgot-password' | 'unauthorized';

export const Login: React.FC<LoginProps> = ({ onLogin }) => {
  const [step, setStep] = useState<LoginStep>('lookup');
  const [unauthorizedRc, setUnauthorizedRc] = useState<string>('');
  const [unauthorizedReason, setUnauthorizedReason] = useState<'not_found' | 'inactive' | 'invalid_session'>('not_found');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Step 1: RC Number / Email lookup
  const [identifierInput, setIdentifierInput] = useState('');
  const [matchedStaff, setMatchedStaff] = useState<StaffMember | null>(null);

  // Step 2B: Returning staff password sign-in
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Step 2A: First-time setup / post-reset activation
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);

  const [shake, setShake] = useState(false);

  const triggerShake = () => {
    setShake(true);
    haptic('ERROR');
    setTimeout(() => setShake(false), 500);
  };

  const completeLogin = (staff: StaffMember) => {
    const user: User = {
      id: staff.id,
      name: staff.name,
      role: staff.role,
      avatar: staff.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(staff.name)}`,
      designation: staff.designation || undefined,
    };
    haptic('SUCCESS');
    onLogin(user);
  };

  const resetToLookup = () => {
    setStep('lookup');
    setError(null);
    setMatchedStaff(null);
    setPasswordInput('');
    setNewPassword('');
    setConfirmPassword('');
  };

  /**
   * Step 1: Lookup RC Number (or Email) via PostgreSQL fms_lookup_rc
   */
  const handleLookupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = identifierInput.trim();
    if (!clean) {
      haptic('WARNING');
      setError('Please enter your RC Number or Email.');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      const res = await staffAuthService.lookupRc(clean);

      if (res.error) {
        triggerShake();
        setError(res.error);
        return;
      }

      if (!res.found || !res.staff) {
        haptic('ERROR');
        setUnauthorizedRc(clean);
        setUnauthorizedReason('not_found');
        setStep('unauthorized');
        return;
      }

      if (!res.active || res.staff.status === 'inactive') {
        haptic('ERROR');
        setUnauthorizedRc(res.staff.employeeId || clean);
        setUnauthorizedReason('inactive');
        setStep('unauthorized');
        return;
      }

      setMatchedStaff(res.staff);
      setPasswordInput('');
      setNewPassword('');
      setConfirmPassword('');
      haptic('TAP');

      if (res.hasPassword) {
        setStep('password');
      } else {
        setStep('activate');
      }
    } catch (err: any) {
      triggerShake();
      setError(err?.message || 'Unable to verify staff account.');
    } finally {
      setIsSubmitting(false);
    }
  };

  /**
   * Step 2B: Returning staff sign-in via PostgreSQL fms_login_rc
   */
  const handlePasswordSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!matchedStaff) return;
    if (!passwordInput) {
      haptic('WARNING');
      setError('Please enter your password.');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      const res = await staffAuthService.loginRc(matchedStaff.employeeId || identifierInput, passwordInput);

      if (res.success && res.staff) {
        completeLogin(res.staff);
        return;
      }

      if (res.reason === 'inactive') {
        haptic('ERROR');
        setUnauthorizedRc(matchedStaff.employeeId || identifierInput);
        setUnauthorizedReason('inactive');
        setStep('unauthorized');
        return;
      }

      if (res.needsActivation) {
        setPasswordInput('');
        setStep('activate');
        return;
      }

      triggerShake();
      setError(res.error || 'Incorrect password.');
    } catch (err: any) {
      triggerShake();
      setError(err?.message || 'Sign-in failed.');
    } finally {
      setIsSubmitting(false);
    }
  };

  /**
   * Step 2A: First-time / post-reset password creation via PostgreSQL fms_activate_rc
   */
  const handleActivateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!matchedStaff) return;

    if (!newPassword || newPassword.length < MIN_PASSWORD_LENGTH) {
      haptic('WARNING');
      setError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`);
      return;
    }

    if (newPassword !== confirmPassword) {
      triggerShake();
      setError('Passwords do not match. Please re-enter.');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      const res = await staffAuthService.activateRc(matchedStaff.employeeId || identifierInput, newPassword);

      if (res.success && res.staff) {
        completeLogin(res.staff);
        return;
      }

      if (res.reason === 'inactive') {
        haptic('ERROR');
        setUnauthorizedRc(matchedStaff.employeeId || identifierInput);
        setUnauthorizedReason('inactive');
        setStep('unauthorized');
        return;
      }

      if (res.reason === 'already_activated') {
        setStep('password');
        setError(res.error || 'Password already set. Please sign in with your password.');
        return;
      }

      triggerShake();
      setError(res.error || 'Failed to save password.');
    } catch (err: any) {
      triggerShake();
      setError(err?.message || 'Failed to activate account.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleMicrosoftLogin = async () => {
    haptic('TAP');
    setIsSubmitting(true);
    setError(null);
    try {
      const { error: authErr } = await supabase.auth.signInWithOAuth({
        provider: 'azure',
        options: {
          scopes: 'openid email profile',
        },
      });
      if (authErr) throw authErr;
    } catch (err: any) {
      console.error('Microsoft Login failed:', err);
      haptic('ERROR');
      setError(err.message || 'Failed to sign in with Microsoft.');
      setIsSubmitting(false);
    }
  };

  if (step === 'unauthorized') {
    return (
      <UnauthorizedPage
        attemptedRc={unauthorizedRc}
        reason={unauthorizedReason}
        onRetry={() => {
          setIdentifierInput('');
          resetToLookup();
        }}
      />
    );
  }

  const looksLikeRc =
    identifierInput.trim().toUpperCase().startsWith('A-') ||
    (identifierInput.trim().length > 0 && !identifierInput.includes('@'));

  return (
    <div className="h-screen h-[100dvh] w-full overflow-y-auto overflow-x-hidden bg-surface relative transition-colors duration-500 custom-scrollbar overscroll-contain">
      <div className="fixed top-0 right-0 w-[800px] h-[800px] bg-primary/10 rounded-full blur-[140px] -mr-96 -mt-96 animate-pulse pointer-events-none"></div>
      <div className="fixed bottom-0 left-0 w-[600px] h-[600px] bg-primary/5 rounded-full blur-[120px] -ml-64 -mb-64 pointer-events-none"></div>

      <div className="min-h-full w-full flex flex-col items-center justify-center p-4 py-8 sm:py-12 relative z-10">
        <div
          className={`my-auto max-w-md w-full bg-surface-container-lowest p-8 sm:p-12 lg:p-14 border border-outline shadow-premium rounded-[36px] sm:rounded-[48px] relative z-10 fade-in ${
            shake ? 'animate-shake' : ''
          }`}
        >
          <div className="text-center">
            <div className="mx-auto mb-8 flex justify-center">
              <Logo className="h-20 sm:h-24 w-auto object-contain text-primary" />
            </div>
            <h2 className="headline-xl text-on-surface tracking-tighter mb-1 uppercase">
              FUEL SERVICES
            </h2>
            <p className="text-[10px] font-black text-on-surface-dim opacity-40 uppercase tracking-[0.5em] mt-3">
              FUEL MANAGEMENT SYSTEM
            </p>
          </div>

          <div className="mt-10 space-y-6">
            {error && (
              <div className="bg-error/10 text-error p-4 rounded-2xl text-[11px] border border-error/20 flex items-start space-x-3 fade-in font-bold">
                <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {step === 'lookup' ? (
              /* ── STEP 1: RC Number / Email Lookup ── */
              <div className="space-y-6 fade-in">
                <form onSubmit={handleLookupSubmit} className="space-y-4">
                  <div>
                    <label
                      htmlFor="login-rc-identifier"
                      className="block text-[10px] font-black text-on-surface-dim uppercase tracking-wider mb-2"
                    >
                      RC Number or Email
                    </label>
                    <div className="relative">
                      <input
                        id="login-rc-identifier"
                        type="text"
                        autoComplete="username"
                        autoCapitalize="characters"
                        autoCorrect="off"
                        spellCheck={false}
                        autoFocus
                        value={identifierInput}
                        onChange={(e) => {
                          setIdentifierInput(e.target.value);
                          setError(null);
                        }}
                        placeholder="Enter RC Number or Email"
                        className="w-full pl-11 pr-4 py-3.5 bg-surface-dim border border-outline rounded-2xl text-xs font-bold text-on-surface focus:outline-none focus:border-primary transition-all placeholder:text-on-surface-dim/40 placeholder:font-medium"
                      />
                      <div className="absolute left-4 top-1/2 -translate-y-1/2 text-on-surface-dim opacity-40 pointer-events-none">
                        {looksLikeRc ? <IdCard className="w-4 h-4" /> : <Mail className="w-4 h-4" />}
                      </div>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="kinetic-gradient relative w-full flex items-center justify-center py-4 px-4 text-white text-[11px] font-black rounded-2xl hover:scale-[1.01] active:scale-95 transition-all duration-300 disabled:opacity-50 uppercase tracking-[0.2em] shadow-premium"
                  >
                    {isSubmitting ? 'Checking Account...' : 'Continue'}
                    <ArrowRight className="w-4 h-4 ml-2" />
                  </button>
                </form>

                <div className="relative py-2">
                  <div className="absolute inset-0 flex items-center">
                    <div className="w-full border-t border-outline/40"></div>
                  </div>
                  <div className="relative flex justify-center">
                    <span className="px-4 text-[9px] font-black text-on-surface-dim opacity-30 uppercase tracking-[0.4em] bg-surface">
                      Alternative Access
                    </span>
                  </div>
                </div>

                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={handleMicrosoftLogin}
                    disabled={isSubmitting}
                    className="w-full flex justify-center items-center py-3.5 px-4 border border-outline text-[10px] font-black rounded-2xl text-on-surface-dim hover:bg-surface-dim hover:text-on-surface transition-all duration-300 uppercase tracking-widest"
                  >
                    <Lock className="h-4 w-4 text-primary mr-3" />
                    Sign in with Microsoft OAuth
                  </button>

                  <div className="w-full flex items-center justify-center py-2.5 px-3 border border-outline/50 rounded-2xl bg-surface-dim text-[10px] font-bold text-on-surface-dim text-center">
                    <ShieldCheck className="h-4 w-4 text-primary mr-2 flex-shrink-0" />
                    <span>MACL: Active Staff Authentication Required</span>
                  </div>
                </div>
              </div>
            ) : step === 'password' && matchedStaff ? (
              /* ── STEP 2B: Returning Staff Password Sign-In ── */
              <div className="space-y-6 fade-in">
                <div className="flex items-center justify-between p-3.5 bg-surface-dim border border-outline rounded-2xl">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary font-black text-xs flex-shrink-0">
                      {(matchedStaff.employeeId || 'ST').replace(/^A-/i, '').slice(0, 5)}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-black text-on-surface truncate">{matchedStaff.name}</p>
                      <p className="text-[10px] font-bold text-on-surface-dim opacity-60 truncate">
                        {matchedStaff.employeeId}
                        {matchedStaff.designation ? ` · ${matchedStaff.designation}` : ''}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={resetToLookup}
                    className="text-[10px] font-black text-primary hover:underline uppercase tracking-wider ml-2 flex-shrink-0"
                  >
                    Switch
                  </button>
                </div>

                <form onSubmit={handlePasswordSignIn} className="space-y-4">
                  <input
                    type="text"
                    name="username"
                    autoComplete="username"
                    value={matchedStaff.employeeId || matchedStaff.email || ''}
                    readOnly
                    tabIndex={-1}
                    aria-hidden="true"
                    className="sr-only"
                  />

                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <label
                        htmlFor="login-password"
                        className="block text-[10px] font-black text-on-surface-dim uppercase tracking-wider"
                      >
                        Password
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setStep('forgot-password');
                          setError(null);
                        }}
                        className="text-[10px] font-bold text-primary hover:underline uppercase tracking-wider"
                      >
                        Forgot?
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        id="login-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        autoFocus
                        value={passwordInput}
                        onChange={(e) => {
                          setPasswordInput(e.target.value);
                          setError(null);
                        }}
                        placeholder="Enter your password"
                        className="w-full pl-11 pr-11 py-3.5 bg-surface-dim border border-outline rounded-2xl text-xs font-bold text-on-surface focus:outline-none focus:border-primary transition-all placeholder:text-on-surface-dim/40 placeholder:font-medium"
                      />
                      <div className="absolute left-4 top-1/2 -translate-y-1/2 text-on-surface-dim opacity-40 pointer-events-none">
                        <Lock className="w-4 h-4" />
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-4 top-1/2 -translate-y-1/2 text-on-surface-dim opacity-40 hover:opacity-100 transition-opacity"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="kinetic-gradient relative w-full flex items-center justify-center py-4 px-4 text-white text-[11px] font-black rounded-2xl hover:scale-[1.01] active:scale-95 transition-all duration-300 disabled:opacity-50 uppercase tracking-[0.2em] shadow-premium"
                  >
                    {isSubmitting ? 'Signing In...' : 'Sign In'}
                    <ArrowRight className="w-4 h-4 ml-2" />
                  </button>
                </form>
              </div>
            ) : step === 'activate' && matchedStaff ? (
              /* ── STEP 2A: First-Time Setup / Post-Reset Activation ── */
              <div className="space-y-6 fade-in flex flex-col items-center">
                <div className="text-center w-full">
                  <div className="w-12 h-12 mx-auto bg-primary/10 rounded-full flex items-center justify-center text-primary mb-3">
                    <KeyRound className="w-6 h-6" />
                  </div>
                  <h3 className="text-sm font-black text-on-surface">Welcome, {matchedStaff.name}</h3>
                  <p className="text-[10px] text-on-surface-dim uppercase tracking-wider mt-1">
                    Create a password for your account ({matchedStaff.employeeId})
                  </p>
                </div>

                <form onSubmit={handleActivateSubmit} className="w-full space-y-4">
                  <input
                    type="text"
                    name="username"
                    autoComplete="username"
                    value={matchedStaff.employeeId || matchedStaff.email || ''}
                    readOnly
                    tabIndex={-1}
                    aria-hidden="true"
                    className="sr-only"
                  />

                  <div>
                    <label
                      htmlFor="activate-new-password"
                      className="block text-[10px] font-black text-on-surface-dim uppercase tracking-wider mb-2"
                    >
                      New Password
                    </label>
                    <div className="relative">
                      <input
                        id="activate-new-password"
                        type={showNewPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={newPassword}
                        onChange={(e) => {
                          setNewPassword(e.target.value);
                          setError(null);
                        }}
                        placeholder={`Minimum ${MIN_PASSWORD_LENGTH} characters`}
                        className="w-full pl-11 pr-11 py-3.5 bg-surface-dim border border-outline rounded-2xl text-xs font-bold text-on-surface focus:outline-none focus:border-primary transition-all"
                        required
                        minLength={MIN_PASSWORD_LENGTH}
                        autoFocus
                      />
                      <Lock className="w-4 h-4 text-on-surface-dim opacity-40 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <button
                        type="button"
                        onClick={() => setShowNewPassword(!showNewPassword)}
                        aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-4 top-1/2 -translate-y-1/2 text-on-surface-dim opacity-40 hover:opacity-100"
                      >
                        {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="activate-confirm-password"
                      className="block text-[10px] font-black text-on-surface-dim uppercase tracking-wider mb-2"
                    >
                      Confirm Password
                    </label>
                    <div className="relative">
                      <input
                        id="activate-confirm-password"
                        type={showNewPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => {
                          setConfirmPassword(e.target.value);
                          setError(null);
                        }}
                        placeholder="Re-enter password"
                        className="w-full pl-11 pr-4 py-3.5 bg-surface-dim border border-outline rounded-2xl text-xs font-bold text-on-surface focus:outline-none focus:border-primary transition-all"
                        required
                        minLength={MIN_PASSWORD_LENGTH}
                      />
                      <Lock className="w-4 h-4 text-on-surface-dim opacity-40 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                    </div>
                  </div>

                  <div className="flex space-x-3 pt-2">
                    <button
                      type="button"
                      onClick={resetToLookup}
                      className="flex-1 flex items-center justify-center gap-1.5 py-3 border border-outline rounded-xl text-[11px] font-black uppercase tracking-wider hover:bg-surface-dim text-on-surface"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      Back
                    </button>
                    <button
                      type="submit"
                      disabled={isSubmitting}
                      className="flex-1 kinetic-gradient text-white rounded-xl text-[11px] font-black uppercase tracking-wider hover:scale-[1.01] active:scale-95 shadow-premium transition-all disabled:opacity-50 py-3"
                    >
                      {isSubmitting ? 'Saving...' : 'Save & Sign In'}
                    </button>
                  </div>
                </form>
              </div>
            ) : (
              /* ── FORGOT PASSWORD VIEW ── */
              <div className="space-y-6 fade-in">
                <div className="text-center w-full">
                  <div className="w-12 h-12 mx-auto bg-primary/10 rounded-full flex items-center justify-center text-primary mb-3">
                    <KeyRound className="w-6 h-6" />
                  </div>
                  <h3 className="text-sm font-black text-on-surface">Password Recovery</h3>
                  <p className="text-[10px] text-on-surface-dim uppercase tracking-wider mt-1">
                    Reset password for individual staff
                  </p>
                </div>

                <div className="p-4 bg-surface-dim border border-outline rounded-2xl text-xs text-on-surface-dim space-y-2">
                  <p className="font-bold text-on-surface">Contact System Administrator</p>
                  <p className="text-[11px]">
                    Your system administrator can reset your password in the <strong>Staff Management</strong> console. Once reset, enter your RC number here to create a new password.
                  </p>
                </div>

                <div className="flex space-x-3">
                  <button
                    type="button"
                    onClick={() => {
                      setStep(matchedStaff ? 'password' : 'lookup');
                      setError(null);
                    }}
                    className="flex-1 py-3 border border-outline rounded-xl text-[11px] font-black uppercase tracking-wider hover:bg-surface-dim"
                  >
                    Back to Sign In
                  </button>
                  <a
                    href="mailto:fuel.ops@macl.aero?subject=MACL%20FMS%20Password%20Reset%20Request"
                    className="flex-1 flex items-center justify-center kinetic-gradient text-white rounded-xl text-[11px] font-black uppercase tracking-wider hover:scale-[1.01] active:scale-95 shadow-premium transition-all py-3"
                  >
                    Contact Admin Desk
                  </a>
                </div>
              </div>
            )}
          </div>

          <div className="mt-10 flex flex-col items-center gap-2.5 text-center">
            <span
              role="img"
              aria-label="Maldives Airports Company Ltd"
              className="h-10 sm:h-11 macl-logo-masked opacity-85 select-none"
            />
            <p className="text-[9px] font-black text-on-surface-dim opacity-35 uppercase tracking-[0.6em]">
              MACL FUEL SERVICES
            </p>
          </div>
        </div>
      </div>

      <style>{`
        @keyframes shake {
          0%, 100% { transform: translateX(0); }
          25% { transform: translateX(-5px); }
          50% { transform: translateX(5px); }
          75% { transform: translateX(-5px); }
        }
        .animate-shake {
          animation: shake 0.4s ease-in-out;
        }
      `}</style>
    </div>
  );
};
