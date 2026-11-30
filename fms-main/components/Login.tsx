import React, { useState } from 'react';
import { Lock, ShieldCheck, AlertCircle, Mail, IdCard, ArrowRight, Eye, EyeOff, KeyRound } from 'lucide-react';
import { supabase } from '../supabase';
import { User, StaffMember } from '../types';
import { supabaseService } from '../services/supabaseService';
import { staffAuthService, MIN_PASSWORD_LENGTH } from '../services/staffAuthService';
import { Logo } from './Logo';
import { UnauthorizedPage } from './UnauthorizedPage';
import { haptic } from '../utils/haptics';

interface LoginProps {
  onLogin: (user: User) => void;
}

type LoginStep = 'identifier' | 'password-setup' | 'force-password-change' | 'forgot-password' | 'unauthorized';

export const Login: React.FC<LoginProps> = ({ onLogin }) => {
  const [step, setStep] = useState<LoginStep>('identifier');
  const [unauthorizedRc, setUnauthorizedRc] = useState<string>('');
  const [unauthorizedReason, setUnauthorizedReason] = useState<'not_found' | 'inactive' | 'invalid_session'>('not_found');
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Credential inputs
  const [credentialInput, setCredentialInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // New / Forced Password Setup
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [verifySecondary, setVerifySecondary] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);

  const [matchedStaff, setMatchedStaff] = useState<StaffMember | null>(null);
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
      designation: staff.designation || undefined
    };
    haptic('SUCCESS');
    onLogin(user);
  };

  /**
   * Handle primary password credential authentication (server-side first, graceful fallback if backend offline)
   */
  const handleCredentialSignIn = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!credentialInput.trim()) {
      haptic('WARNING');
      setError('Please enter an Email or RC Number');
      return;
    }

    setIsLoggingIn(true);
    setError(null);

    try {
      // 1. Primary: Authoritative server-side login (never fetches staff directory pre-auth)
      const serverRes = await staffAuthService.loginWithIdentifier(credentialInput.trim(), passwordInput);

      if (serverRes.error !== '__API_UNREACHABLE__') {
        if (serverRes.needsPasswordSetup && serverRes.staff) {
          setMatchedStaff(serverRes.staff);
          setStep('password-setup');
          setIsLoggingIn(false);
          return;
        }

        if (serverRes.success && serverRes.staff) {
          if (serverRes.mustChange) {
            setMatchedStaff(serverRes.staff);
            setStep('force-password-change');
            setIsLoggingIn(false);
            return;
          }
          completeLogin(serverRes.staff);
          return;
        }

        if (serverRes.reason === 'not_found' || serverRes.reason === 'inactive') {
          haptic('ERROR');
          setUnauthorizedRc(credentialInput.trim());
          setUnauthorizedReason(serverRes.reason === 'inactive' ? 'inactive' : 'not_found');
          setStep('unauthorized');
          setIsLoggingIn(false);
          return;
        }

        triggerShake();
        setError(serverRes.error || 'Invalid credentials.');
        setIsLoggingIn(false);
        return;
      }

      // 2. Offline fallback when Cloud Run API is unreachable
      const match = await supabaseService.findStaffByEmailOrRc(credentialInput);
      if (!match) {
        haptic('ERROR');
        setUnauthorizedRc(credentialInput.trim());
        setUnauthorizedReason('not_found');
        setStep('unauthorized');
        setIsLoggingIn(false);
        return;
      }

      if (match.status === 'inactive') {
        haptic('ERROR');
        setUnauthorizedRc(match.employeeId || credentialInput.trim());
        setUnauthorizedReason('inactive');
        setStep('unauthorized');
        setIsLoggingIn(false);
        return;
      }

      setMatchedStaff(match);

      const hasPassword = await staffAuthService.hasPassword(match.id);
      if (!hasPassword) {
        setStep('password-setup');
        setIsLoggingIn(false);
        return;
      }

      if (!passwordInput) {
        haptic('WARNING');
        setError('Please enter your password.');
        setIsLoggingIn(false);
        return;
      }

      const verifyResult = await staffAuthService.verifyPassword(match.id, passwordInput);
      if (!verifyResult.success) {
        triggerShake();
        setError(verifyResult.error || 'Invalid credentials.');
        setIsLoggingIn(false);
        return;
      }

      if (verifyResult.mustChange) {
        setStep('force-password-change');
        setIsLoggingIn(false);
        return;
      }

      completeLogin(match);
    } catch (err: any) {
      console.error('Credential login error:', err);
      haptic('ERROR');
      setError(err?.message || 'Login failed.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  /**
   * Handle first-time password setup or mandatory password change after admin reset
   */
  const handleSetPasswordSubmit = async (e: React.FormEvent) => {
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

    if (step === 'force-password-change' && newPassword === passwordInput) {
      triggerShake();
      setError('New password must be different from your temporary password.');
      return;
    }

    setIsLoggingIn(true);
    setError(null);

    try {
      const verification = step === 'force-password-change'
        ? { currentPassword: passwordInput }
        : {
            email: matchedStaff.email && verifySecondary.includes('@') ? verifySecondary.trim() : undefined,
            employeeId: verifySecondary && !verifySecondary.includes('@') ? verifySecondary.trim() : matchedStaff.employeeId,
          };

      const res = await staffAuthService.setPassword(matchedStaff.id, newPassword, false, verification);
      if (!res.success) {
        setError(res.error || 'Failed to set password.');
        setIsLoggingIn(false);
        return;
      }

      completeLogin(matchedStaff);
    } catch (err: any) {
      setError(err?.message || 'Failed to save password.');
      setIsLoggingIn(false);
    }
  };

  const handleMicrosoftLogin = async () => {
    haptic('TAP');
    setIsLoggingIn(true);
    setError(null);
    try {
      const { error: authErr } = await supabase.auth.signInWithOAuth({
        provider: 'azure',
        options: {
          scopes: 'openid email profile',
        }
      });
      if (authErr) throw authErr;
    } catch (err: any) {
      console.error("Microsoft Login failed:", err);
      haptic('ERROR');
      setError(err.message || "Failed to sign in with Microsoft.");
      setIsLoggingIn(false);
    }
  };

  if (step === 'unauthorized') {
    return (
      <UnauthorizedPage
        attemptedRc={unauthorizedRc}
        reason={unauthorizedReason}
        onRetry={() => {
          setStep('identifier');
          setError(null);
          setCredentialInput('');
          setPasswordInput('');
        }}
      />
    );
  }

  return (
    <div className="h-screen h-[100dvh] w-full overflow-y-auto overflow-x-hidden bg-surface relative transition-colors duration-500 custom-scrollbar overscroll-contain">
      <div className="fixed top-0 right-0 w-[800px] h-[800px] bg-primary/10 rounded-full blur-[140px] -mr-96 -mt-96 animate-pulse pointer-events-none"></div>
      <div className="fixed bottom-0 left-0 w-[600px] h-[600px] bg-primary/5 rounded-full blur-[120px] -ml-64 -mb-64 pointer-events-none"></div>

      <div className="min-h-full w-full flex flex-col items-center justify-center p-4 py-8 sm:py-12 relative z-10">
        <div className={`my-auto max-w-md w-full bg-surface p-6 sm:p-10 lg:p-12 border border-outline shadow-premium rounded-2xl sm:rounded-3xl relative z-10 fade-in ${shake ? 'animate-shake' : ''}`}>
          <div className="text-center">
            <div className="mx-auto mb-6 flex justify-center">
              <Logo className="h-18 sm:h-22 w-auto object-contain text-primary" />
            </div>
            <h2 className="headline-xl text-on-surface tracking-tighter mb-1 uppercase">
              FUEL SERVICES
            </h2>
            <p className="text-[10px] font-black text-on-surface-dim opacity-50 uppercase tracking-[0.28em] sm:tracking-[0.4em] mt-2">
              FUEL MANAGEMENT SYSTEM
            </p>
          </div>

          <div className="mt-8 space-y-6">
            {error && (
              <div className="bg-error/10 text-error p-4 rounded-xl text-xs border border-error/20 flex items-start space-x-3 fade-in font-bold">
                <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {step === 'identifier' ? (
              <div className="space-y-6 fade-in">
                <form onSubmit={handleCredentialSignIn} className="space-y-4">
                  {/* Identifier Field */}
                  <div>
                    <label htmlFor="login-identifier" className="block text-[10px] font-black text-on-surface-dim uppercase tracking-wider mb-2">
                      Email or RC Number
                    </label>
                    <div className="relative">
                      <input
                        id="login-identifier"
                        type="text"
                        autoComplete="username"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        value={credentialInput}
                        onChange={(e) => { setCredentialInput(e.target.value); setError(null); }}
                        placeholder="Email or RC Number (e.g. A-6600)"
                        className="w-full min-h-[48px] pl-11 pr-4 py-3 bg-surface-dim border border-outline rounded-xl text-sm font-bold text-on-surface focus:outline-none focus:border-primary transition-all placeholder:text-on-surface-dim/40 placeholder:font-medium"
                      />
                      <div className="absolute left-4 top-1/2 -translate-y-1/2 text-on-surface-dim opacity-40 pointer-events-none">
                        {credentialInput.startsWith('A-') || (credentialInput.length > 0 && !isNaN(Number(credentialInput))) ? (
                          <IdCard className="w-4 h-4" />
                        ) : (
                          <Mail className="w-4 h-4" />
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Password Field */}
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <label htmlFor="login-password" className="block text-[10px] font-black text-on-surface-dim uppercase tracking-wider">
                        Password
                      </label>
                      <button
                        type="button"
                        onClick={() => { setStep('forgot-password'); setError(null); }}
                        className="min-h-[36px] px-2 -mr-2 text-[11px] font-bold text-primary hover:underline uppercase tracking-wider flex items-center"
                      >
                        Forgot?
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        id="login-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        value={passwordInput}
                        onChange={(e) => { setPasswordInput(e.target.value); setError(null); }}
                        placeholder="Enter your password"
                        className="w-full min-h-[48px] pl-11 pr-12 py-3 bg-surface-dim border border-outline rounded-xl text-sm font-bold text-on-surface focus:outline-none focus:border-primary transition-all placeholder:text-on-surface-dim/40 placeholder:font-medium"
                      />
                      <div className="absolute left-4 top-1/2 -translate-y-1/2 text-on-surface-dim opacity-40 pointer-events-none">
                        <Lock className="w-4 h-4" />
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center text-on-surface-dim opacity-60 hover:opacity-100 transition-opacity rounded-lg"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isLoggingIn}
                    className="kinetic-gradient relative w-full min-h-[48px] flex items-center justify-center py-3.5 px-4 text-white text-xs font-black rounded-xl active:scale-95 transition-all duration-300 disabled:opacity-50 uppercase tracking-[0.18em] shadow-premium"
                  >
                    {isLoggingIn ? 'Authenticating...' : 'Sign In with Staff Account'}
                    <ArrowRight className="w-4 h-4 ml-2" />
                  </button>
                </form>

                <div className="relative py-1">
                  <div className="absolute inset-0 flex items-center">
                    <div className="w-full border-t border-outline/40"></div>
                  </div>
                  <div className="relative flex justify-center">
                    <span className="px-4 text-[9px] font-black text-on-surface-dim opacity-40 uppercase tracking-[0.3em] bg-surface">
                      Alternative Access
                    </span>
                  </div>
                </div>

                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={handleMicrosoftLogin}
                    disabled={isLoggingIn}
                    className="w-full min-h-[48px] flex justify-center items-center py-3 px-4 border border-outline text-[11px] font-black rounded-xl text-on-surface-dim hover:bg-surface-dim hover:text-on-surface transition-all duration-300 uppercase tracking-widest"
                  >
                    <Lock className="h-4 w-4 text-primary mr-3" />
                    Sign in with Microsoft OAuth
                  </button>

                  <div className="w-full flex items-center justify-center py-2.5 px-3 border border-outline/50 rounded-xl bg-surface-dim text-[10px] font-bold text-on-surface-dim text-center">
                    <ShieldCheck className="h-4 w-4 text-primary mr-2 flex-shrink-0" />
                    <span>MACL: Verified Staff Authentication Required</span>
                  </div>
                </div>
              </div>
            ) : (step === 'password-setup' || step === 'force-password-change') ? (
              <div className="space-y-5 fade-in flex flex-col items-center">
                <div className="text-center w-full">
                  <div className="w-12 h-12 mx-auto bg-primary/10 rounded-full flex items-center justify-center text-primary mb-3">
                    <KeyRound className="w-6 h-6" />
                  </div>
                  <h3 className="text-sm font-black text-on-surface">
                    {step === 'force-password-change' ? 'Password Update Required' : `Welcome, ${matchedStaff?.name}`}
                  </h3>
                  <p className="text-[10px] text-on-surface-dim uppercase tracking-wider mt-1">
                    {step === 'force-password-change'
                      ? `Replace your temporary password (${matchedStaff?.employeeId})`
                      : `Create a strong password (min ${MIN_PASSWORD_LENGTH} chars) for ${matchedStaff?.employeeId}`}
                  </p>
                </div>

                <form onSubmit={handleSetPasswordSubmit} className="w-full space-y-4">
                  {step === 'password-setup' && matchedStaff?.email && (
                    <div>
                      <label className="block text-[10px] font-black text-on-surface-dim uppercase tracking-wider mb-2">
                        Confirm Corporate Email
                      </label>
                      <input
                        type="email"
                        autoComplete="email"
                        value={verifySecondary}
                        onChange={(e) => { setVerifySecondary(e.target.value); setError(null); }}
                        placeholder="Confirm your MACL email address"
                        className="w-full min-h-[48px] px-4 py-3 bg-surface-dim border border-outline rounded-xl text-sm font-bold text-on-surface focus:outline-none focus:border-primary transition-all"
                        required
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-[10px] font-black text-on-surface-dim uppercase tracking-wider mb-2">
                      New Password
                    </label>
                    <div className="relative">
                      <input
                        type={showNewPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={newPassword}
                        onChange={(e) => { setNewPassword(e.target.value); setError(null); }}
                        placeholder={`Minimum ${MIN_PASSWORD_LENGTH} characters`}
                        className="w-full min-h-[48px] pl-11 pr-12 py-3 bg-surface-dim border border-outline rounded-xl text-sm font-bold text-on-surface focus:outline-none focus:border-primary transition-all"
                        required
                        minLength={MIN_PASSWORD_LENGTH}
                        autoFocus
                      />
                      <Lock className="w-4 h-4 text-on-surface-dim opacity-40 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <button
                        type="button"
                        onClick={() => setShowNewPassword(!showNewPassword)}
                        aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center text-on-surface-dim opacity-60 hover:opacity-100 rounded-lg"
                      >
                        {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[10px] font-black text-on-surface-dim uppercase tracking-wider mb-2">
                      Confirm Password
                    </label>
                    <div className="relative">
                      <input
                        type={showNewPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => { setConfirmPassword(e.target.value); setError(null); }}
                        placeholder="Re-enter new password"
                        className="w-full min-h-[48px] pl-11 pr-4 py-3 bg-surface-dim border border-outline rounded-xl text-sm font-bold text-on-surface focus:outline-none focus:border-primary transition-all"
                        required
                        minLength={MIN_PASSWORD_LENGTH}
                      />
                      <Lock className="w-4 h-4 text-on-surface-dim opacity-40 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                    </div>
                  </div>

                  <div className="flex gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => { setStep('identifier'); setError(null); setNewPassword(''); setConfirmPassword(''); }}
                      className="flex-1 min-h-[48px] py-3 border border-outline rounded-xl text-xs font-black uppercase tracking-wider hover:bg-surface-dim"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={isLoggingIn}
                      className="flex-1 min-h-[48px] kinetic-gradient text-white rounded-xl text-xs font-black uppercase tracking-wider disabled:opacity-50"
                    >
                      Save & Sign In
                    </button>
                  </div>
                </form>
              </div>
            ) : (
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

                <div className="p-4 bg-surface-dim border border-outline rounded-xl text-xs text-on-surface-dim space-y-2">
                  <p className="font-bold text-on-surface">Contact Shift Supervisor or System Admin</p>
                  <p className="text-[11px] leading-relaxed">
                    Your shift supervisor or system administrator can issue a secure one-time password reset in the <strong>Staff Management</strong> console.
                  </p>
                </div>

                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => { setStep('identifier'); setError(null); }}
                    className="flex-1 min-h-[48px] py-3 border border-outline rounded-xl text-xs font-black uppercase tracking-wider hover:bg-surface-dim"
                  >
                    Back to Sign In
                  </button>
                  <a
                    href="mailto:fuel.ops@macl.aero?subject=MACL%20FMS%20Password%20Reset%20Request"
                    className="flex-1 min-h-[48px] flex items-center justify-center kinetic-gradient text-white rounded-xl text-xs font-black uppercase tracking-wider shadow-premium transition-all py-3"
                  >
                    Contact Admin Desk
                  </a>
                </div>
              </div>
            )}
          </div>

          <div className="mt-10 text-center">
            <p className="text-[9px] font-black text-on-surface-dim opacity-30 uppercase tracking-[0.35em]">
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
