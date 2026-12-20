
import React, { useState, useEffect, useMemo, Suspense, lazy } from 'react';
import { Sidebar } from './components/Sidebar';
import { Login } from './components/Login';
import { Logo } from './components/Logo';
import { BottomNav } from './components/BottomNav';
import { NotificationProvider, useNotification, NotificationType } from './context/NotificationContext';
import { OperationalDataProvider, useOperationalData } from './context/OperationalDataContext';
import { FinanceDataProvider } from './context/FinanceDataContext';
import { MOCK_USERS } from './constants';
import { LocationPromptModal } from './components/LocationPromptModal';
import { EquipmentDeepLinkHandler } from './components/EquipmentClaimButton';
import { releaseEquipment } from './services/equipmentClaimService';
import { useKeepAwake, releaseWakeLock } from './services/wakeLockService';
import { FullScreenAlert } from './components/FullScreenAlert';
import { supabaseService } from './services/supabaseService';
import { staffAuthService } from './services/staffAuthService';
import { setStaffAuthToken } from './services/apiClient';
import { supabase } from './supabase';

// Lazy-loaded modules for full route-level code splitting (cuts initial bundle by >60%)
const Dashboard = lazy(() => import('./components/Dashboard').then(m => ({ default: m.Dashboard })));
const IntoPlane = lazy(() => import('./components/IntoPlane').then(m => ({ default: m.IntoPlane })));
const Bridging = lazy(() => import('./components/Bridging').then(m => ({ default: m.Bridging })));
const TankerDischarge = lazy(() => import('./components/TankerDischarge').then(m => ({ default: m.TankerDischarge })));
const Stock = lazy(() => import('./components/Stock').then(m => ({ default: m.Stock })));
const Schedule = lazy(() => import('./components/Schedule').then(m => ({ default: m.Schedule })));
const Seaplane = lazy(() => import('./components/Seaplane').then(m => ({ default: m.Seaplane })));
const EquipmentStatus = lazy(() => import('./components/EquipmentStatus').then(m => ({ default: m.EquipmentStatus })));
const MarineLoading = lazy(() => import('./components/MarineLoading').then(m => ({ default: m.MarineLoading })));
const LfsAfs = lazy(() => import('./components/LfsAfs').then(m => ({ default: m.LfsAfs })));
const Forecasting = lazy(() => import('./components/Forecasting').then(m => ({ default: m.Forecasting })));
const FinanceModule = lazy(() => import('./components/FinanceModule').then(m => ({ default: m.FinanceModule })));
const ExecutiveModule = lazy(() => import('./components/ExecutiveModule').then(m => ({ default: m.ExecutiveModule })));
const SystemAdmin = lazy(() => import('./components/SystemAdmin').then(m => ({ default: m.SystemAdmin })));
const RefuelingPerformance = lazy(() => import('./components/RefuelingPerformance').then(m => ({ default: m.RefuelingPerformance })));
const FuelReports = lazy(() => import('./components/FuelReports').then(m => ({ default: m.FuelReports })));
const CommercialReports = lazy(() => import('./components/CommercialReports').then(m => ({ default: m.CommercialReports })));
const CustomerPortal = lazy(() => import('./components/CustomerPortal').then(m => ({ default: m.CustomerPortal })));
const ShiftBriefing = lazy(() => import('./components/ShiftBriefing').then(m => ({ default: m.ShiftBriefing })));
const AssignmentLogsHub = lazy(() => import('./components/assignment-logs/AssignmentLogsHub').then(m => ({ default: m.AssignmentLogsHub })));
const QualityControl = lazy(() => import('./components/QualityControl').then(m => ({ default: m.QualityControl })));
const LogHistory = lazy(() => import('./components/LogHistory').then(m => ({ default: m.LogHistory })));
const StaffTracker = lazy(() => import('./components/StaffTracker').then(m => ({ default: m.StaffTracker })));
const AIChatModal = lazy(() => import('./components/AIChatModal').then(m => ({ default: m.AIChatModal })));
const ItpTvDisplay = lazy(() => import('./components/ItpTvDisplay').then(m => ({ default: m.ItpTvDisplay })));
import { canAccessItpTvDisplay } from './utils/navigation';
import { User, UserRole, FlightJob, Alert, EquipmentStatus as EqStatusEnum } from './types';
import { Wifi, WifiOff, PanelLeft, X, Loader2, Search, Bell, User as UserIcon, AlertCircle, Sun, Moon, Eclipse, CheckCircle, Share2, Smartphone, Trash2, Download, Laptop, Globe, RefreshCw, Users, ArrowRight, Sparkles, BellRing, MapPin, Tv } from 'lucide-react';
import { updatePWAManifestAndTheme, requestNotificationPermission, sendNativeNotification, subscribeToWebPush, unsubscribeFromWebPush, getPushSubscription } from './utils/pwa';
import { haptic, isHapticEnabled, setHapticEnabled, isReducedMotion, setReducedMotion } from './utils/haptics';
import { syncEngine } from './services/syncEngine';
import { serverTimeService } from './services/serverTimeService';
import { useStaffActivityTracker } from './hooks/useStaffActivityTracker';
import { useDeviceNotifications } from './hooks/useDeviceNotifications';
import { ParsedNotificationIntent, resolveAlertRoute, getModuleLabel } from './utils/notificationRouting';
import { PredictiveBackWrapper } from './components/PredictiveBackWrapper';
import { UnauthorizedPage } from './components/UnauthorizedPage';
import { useRolePermissions } from './hooks/useRolePermissions';
import { useMySignature } from './hooks/useMySignature';
import { SignatureEnrollmentModal } from './components/SignatureEnrollmentModal';
import { staffSignatureService } from './services/staffSignatureService';

const App: React.FC = () => {
  const [currentUser, setCurrentUser] = useState<User | null>(() => {
    try {
      const token = staffAuthService.getSessionToken();
      if (!token) {
        localStorage.removeItem('fms_logged_in_user');
        return null;
      }
      const saved = localStorage.getItem('fms_logged_in_user');
      return saved ? JSON.parse(saved) : null;
    } catch {
      localStorage.removeItem('fms_logged_in_user');
      return null;
    }
  });
  const { permissions: rolePerms, canView, canEdit } = useRolePermissions(currentUser?.role);
  const [activeView, setActiveView] = useState(() => {
    try {
      const savedUser = localStorage.getItem('fms_logged_in_user');
      if (savedUser) {
        const user = JSON.parse(savedUser) as User;
        const savedView = localStorage.getItem('fms_active_view');
        // Role-specific defaults take priority over stale saved views
        if (user.role === UserRole.CUSTOMER) return savedView && savedView !== 'dashboard' ? savedView : 'customer-portal';
        if (user.role === UserRole.FINANCE) return savedView && savedView !== 'dashboard' ? savedView : 'finance';
        if (user.role === UserRole.COMMERCIAL) return savedView && savedView !== 'dashboard' ? savedView : 'commercial-reports';
        if (savedView) return savedView;
      }
    } catch {}
    return 'dashboard';
  });
  const [showAlertsPanel, setShowAlertsPanel] = useState(false);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark' | 'black'>(() => {
    const saved = localStorage.getItem('theme') as 'light' | 'dark' | 'black' | null;
    if (saved === 'light' || saved === 'dark' || saved === 'black') return saved;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });
  const [showHeader, setShowHeader] = useState(true);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => {
    try {
      const saved = localStorage.getItem('sidebar-collapsed');
      if (saved !== null) return saved === 'true';
      // Default to compact rail on iPad and tablet screens (<1200px)
      return typeof window !== 'undefined' && window.innerWidth < 1200;
    } catch {
      return false;
    }
  });

  const toggleSidebarCollapse = () => {
    setIsSidebarCollapsed(prev => {
      const next = !prev;
      try {
        localStorage.setItem('sidebar-collapsed', String(next));
      } catch {}
      return next;
    });
  };

  const scrollRef = React.useRef<HTMLElement>(null);
  const [pendingJob, setPendingJob] = useState<FlightJob | null>(null);
  const [pendingVehicleId, setPendingVehicleId] = useState<string | null>(null);
  const [unauthorizedSessionRc, setUnauthorizedSessionRc] = useState<string | null>(null);

  // Auto-adapt sidebar rail on tablet orientation/viewport resize unless manually toggled
  useEffect(() => {
    const handleViewportResize = () => {
      try {
        if (localStorage.getItem('sidebar-collapsed') !== null) return;
      } catch {}
      setIsSidebarCollapsed(window.innerWidth < 1200);
    };
    window.addEventListener('resize', handleViewportResize);
    return () => window.removeEventListener('resize', handleViewportResize);
  }, []);

  // Authoritative Server Time Synchronization
  useEffect(() => {
    serverTimeService.init();
  }, []);

  // Dynamic Route Protection: Redirect to dashboard if activeView becomes unauthorized
  useEffect(() => {
    if (!currentUser) return;
    // Strict hardware-level gate for ITP TV Portrait Display: ONLY Admin & ITP Duty In-Charge (Manager)
    if (activeView === 'tv-display' && !canAccessItpTvDisplay(currentUser.role)) {
      setActiveView('dashboard');
      return;
    }
    if (currentUser.role === UserRole.ADMIN) return;
    const permKey = activeView === 'admin' ? 'system-admin' : (activeView === 'reports' ? 'depot-reports' : activeView);
    if (activeView !== 'dashboard' && !canView(permKey)) {
      setActiveView('dashboard');
    }
  }, [currentUser, activeView, canView]);

  // Server-revocable 12-hour session verification on page load & tab resume (fms_get_me)
  useEffect(() => {
    const verifySession = async () => {
      const token = staffAuthService.getSessionToken();
      if (!token) {
        if (currentUser) {
          localStorage.removeItem('fms_logged_in_user');
          localStorage.removeItem('fms_active_view');
          setCurrentUser(null);
        }
        return;
      }

      const res = await staffAuthService.getMe();
      if (res.authenticated && res.staff) {
        const freshUser: User = {
          id: res.staff.id,
          name: res.staff.name,
          role: res.staff.role,
          avatar: res.staff.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(res.staff.name)}`,
          designation: res.staff.designation || undefined,
        };
        setCurrentUser(prev => {
          if (
            prev &&
            prev.id === freshUser.id &&
            prev.role === freshUser.role &&
            prev.name === freshUser.name &&
            prev.designation === freshUser.designation
          ) {
            return prev;
          }
          try { localStorage.setItem('fms_logged_in_user', JSON.stringify(freshUser)); } catch {}
          return freshUser;
        });
      } else if (res.reason !== 'network_error') {
        setStaffAuthToken(null);
        localStorage.removeItem('fms_logged_in_user');
        localStorage.removeItem('fms_active_view');
        setCurrentUser(null);
        if (res.reason === 'inactive') {
          setUnauthorizedSessionRc(res.employeeId || currentUser?.name || 'Inactive Staff');
        }
      }
    };

    verifySession();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        verifySession();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [currentUser?.id]);

  // Sync activeView to localStorage
  useEffect(() => {
    localStorage.setItem('fms_active_view', activeView);
  }, [activeView]);

  // Theme management
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('theme', theme);
    updatePWAManifestAndTheme(theme);
  }, [theme]);
  
  // Splash screen fadeout with scale & blur transition (skips delay if launched directly from an urgent fullscreen push alert)
  useEffect(() => {
    const splash = document.getElementById('pwa-splash');
    if (splash) {
      const params = new URLSearchParams(window.location.search);
      const isUrgentPushLaunch = params.get('fullscreen') === '1';
      const isMobileViewport = window.innerWidth <= 768;
      const delayMs = isUrgentPushLaunch ? 120 : (isMobileViewport ? 2000 : 1650);
      const timer = setTimeout(() => {
        splash.style.opacity = '0';
        splash.style.transform = 'scale(1.06)';
        splash.style.filter = 'blur(8px)';
        splash.style.visibility = 'hidden';
        const removeTimer = setTimeout(() => {
          splash.remove();
        }, 600);
        return () => clearTimeout(removeTimer);
      }, delayMs);
      return () => clearTimeout(timer);
    }
  }, []);

  // Network listener with haptic feedback
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      haptic('SUCCESS');
    };
    const handleOffline = () => {
      setIsOnline(false);
      haptic('WARNING');
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Global haptic feedback listener for radio buttons, checkboxes, and segmented toggles across all modules (excluding dropdowns)
  useEffect(() => {
    const isRadioOrToggle = (target: HTMLElement | null): HTMLElement | null => {
      if (!target) return null;

      // Do NOT trigger haptics on dropdowns / select fields
      if (target.closest('select, option')) {
        return null;
      }

      // 1. Direct or parent input[type="radio"], input[type="checkbox"], [role="radio"], [role="checkbox"], [role="switch"]
      const input = target.closest('input[type="radio"], input[type="checkbox"], [role="radio"], [role="checkbox"], [role="switch"], [data-radio], [data-toggle]') as HTMLElement | null;
      if (input) return input;

      // 2. Label element wrapping or referencing a radio/checkbox input
      const label = target.closest('label') as HTMLLabelElement | null;
      if (label) {
        const associatedInput = label.querySelector('input[type="radio"], input[type="checkbox"]') as HTMLElement | null;
        if (associatedInput) return associatedInput;
      }

      // 3. Segmented control / radio option buttons (with explicit ARIA or data attributes)
      const button = target.closest('button') as HTMLElement | null;
      if (button) {
        const parent = button.parentElement;
        if (parent && (
          parent.getAttribute('role') === 'radiogroup' ||
          parent.classList.contains('segmented') ||
          button.getAttribute('role') === 'radio' ||
          button.hasAttribute('data-radio') ||
          button.hasAttribute('aria-checked')
        )) {
          return button;
        }

        // 4. Custom pill/tab selectors: detect grouped sibling buttons in a container
        //    Pattern: parent has 2+ button children and contains a sliding indicator div (position: absolute)
        if (parent) {
          const siblingButtons = parent.querySelectorAll(':scope > button');
          if (siblingButtons.length >= 2) {
            // Check for sliding indicator (absolute-positioned child div = animated pill highlight)
            const hasIndicator = parent.querySelector(':scope > div[class*="absolute"], :scope > div[class*="kinetic"]');
            if (hasIndicator) {
              return button;
            }
          }
        }
      }

      return null;
    };

    const handleChange = (e: Event) => {
      const match = isRadioOrToggle(e.target as HTMLElement | null);
      if (match) {
        haptic('TOGGLE', match);
      }
    };

    const handleClick = (e: Event) => {
      const match = isRadioOrToggle(e.target as HTMLElement | null);
      if (match) {
        haptic('TOGGLE', match);
      }
    };

    // Use only change + click (capture phase). No touchstart to avoid double-firing.
    window.addEventListener('change', handleChange, true);
    window.addEventListener('click', handleClick, true);

    return () => {
      window.removeEventListener('change', handleChange, true);
      window.removeEventListener('click', handleClick, true);
    };
  }, []);

  const handleLogout = () => {
    if (currentUser) releaseEquipment({ id: currentUser.id, name: currentUser.name });
    void releaseWakeLock();
    staffAuthService.logout().catch(() => {});
    setStaffAuthToken(null);
    supabase.auth.signOut().catch(() => {});
    localStorage.removeItem('fms_logged_in_user');
    localStorage.removeItem('fms_active_view');
    staffSignatureService.clearAll();
    setCurrentUser(null);
    setActiveView('dashboard');
  };

  const handleLoginSuccess = (user: User) => {
    localStorage.setItem('fms_logged_in_user', JSON.stringify(user));
    setCurrentUser(user);
    let defaultView = 'dashboard';
    if (user.role === UserRole.CUSTOMER) {
      defaultView = 'customer-portal';
    } else if (user.role === UserRole.FINANCE) {
      defaultView = 'finance';
    } else if (user.role === UserRole.COMMERCIAL) {
      defaultView = 'commercial-reports';
    }
    localStorage.setItem('fms_active_view', defaultView);
    setActiveView(defaultView);
  };

  if (unauthorizedSessionRc) {
    return (
      <UnauthorizedPage 
        attemptedRc={unauthorizedSessionRc}
        reason="invalid_session"
        onRetry={() => {
          setUnauthorizedSessionRc(null);
        }}
      />
    );
  }

  // Wrap everything in ONE NotificationProvider so both Login and App can use toasts
  return (
    <NotificationProvider>
      <FinanceDataProvider user={currentUser}>
        {!currentUser ? (
          <LoginWrapper onLogin={handleLoginSuccess} />
        ) : (
          <OperationalDataProvider user={currentUser}>
            <AppContextContent 
              currentUser={currentUser}
              activeView={activeView}
              setActiveView={setActiveView}
              isMobileMenuOpen={isMobileMenuOpen}
              setIsMobileMenuOpen={setIsMobileMenuOpen}
              theme={theme}
              setTheme={setTheme}
              showHeader={showHeader}
              setShowHeader={setShowHeader}
              scrollRef={scrollRef}
              pendingJob={pendingJob}
              setPendingJob={setPendingJob}
              pendingVehicleId={pendingVehicleId}
              setPendingVehicleId={setPendingVehicleId}
              showAlertsPanel={showAlertsPanel}
              setShowAlertsPanel={setShowAlertsPanel}
              isSettingsOpen={isSettingsOpen}
              setIsSettingsOpen={setIsSettingsOpen}
              handleLogout={handleLogout}
              isSidebarCollapsed={isSidebarCollapsed}
              toggleSidebarCollapse={toggleSidebarCollapse}
            />
          </OperationalDataProvider>
        )}
      </FinanceDataProvider>
    </NotificationProvider>
  );
};

/**
 * LoginWrapper: renders Login inside the shared NotificationProvider scope,
 * and fires a welcome + unread-notifications toast right after sign-in.
 */
const LoginWrapper: React.FC<{ onLogin: (user: User) => void }> = ({ onLogin }) => {
  const { notify } = useNotification();

  const handleLogin = (user: User) => {
    onLogin(user);
    // Fire welcome toast
    notify(`Welcome back, ${user.name}!`, 'success');
  };

  return <Login onLogin={handleLogin} />;
};

const AppContextContent: React.FC<any> = ({ 
  currentUser, activeView, setActiveView, isMobileMenuOpen, setIsMobileMenuOpen,
  theme, setTheme, showHeader, setShowHeader, scrollRef, pendingJob, setPendingJob,
  pendingVehicleId, setPendingVehicleId,
  showAlertsPanel, setShowAlertsPanel, isSettingsOpen, setIsSettingsOpen, handleLogout,
  isSidebarCollapsed, toggleSidebarCollapse
}) => {
  const { alerts, acknowledgeAlert, acknowledgeAllAlerts, clearAllAlerts, equipment, flightJobs, refreshData, domesticFlights, domesticAssignments, updateEquipmentStatus, updateFlightJob, briefingInfo, selectedBriefingDate, selectedBriefingShift, flightLogs } = useOperationalData();
  const { notify, notifyWithAction, dismiss, clear } = useNotification();
  const { permissions: rolePerms, canView, canEdit } = useRolePermissions(currentUser?.role);

  // Digital signature enrolment (all staff except external customers)
  const needsSignature = currentUser.role !== UserRole.CUSTOMER;
  const { status: sigStatus, hasSignature: hasMySignature, signature: mySignatureImg } = useMySignature(needsSignature ? currentUser.id : null);
  const [sigModalMode, setSigModalMode] = useState<'enroll' | 'update' | null>(null);
  const [sigPromptDismissed, setSigPromptDismissed] = useState(() => {
    try { return sessionStorage.getItem('fms_sig_prompt_dismissed') === '1'; } catch { return false; }
  });
  useEffect(() => {
    if (needsSignature && sigStatus === 'ready' && !hasMySignature && !sigPromptDismissed) setSigModalMode('enroll');
  }, [needsSignature, sigStatus, hasMySignature, sigPromptDismissed]);

  // Automatic staff activity tracking, heartbeat, and location sharing prompt for logged-in user
  const {
    showLocationPrompt,
    startLocationTracking,
    stopLocationTracking,
    isTrackingLocation,
    dismissLocationPrompt,
    isRequestingLocation,
  permissionState: locPermissionState,
  locationError  } = useStaffActivityTracker({ user: currentUser, isAuthenticated: !!currentUser });
  const keepAwake = useKeepAwake(currentUser?.id);

  const logoutPushCleanupRef = React.useRef<() => Promise<void>>(() => Promise.resolve());
  const [forcedFullScreenAlert, setForcedFullScreenAlert] = useState<Alert | null>(null);
  const [pendingFullscreenIntent, setPendingFullscreenIntent] = useState<ParsedNotificationIntent | null>(null);
  const [pendingQcTarget, setPendingQcTarget] = useState<{ vehicleId?: string | null; form?: any } | null>(null);

  const handleOpenQcForm = React.useCallback((vehicleId?: string, form?: string) => {
    setPendingQcTarget({ vehicleId: vehicleId || null, form: form || null });
    setActiveView('qc-checks');
  }, [setActiveView]);

  // Wrapped logout: release any IN_USE equipment, unlink device Web Push subscription, and revert IN_PROGRESS jobs
  const wrappedLogout = () => {
    void logoutPushCleanupRef.current();
    // Revert any IN_PROGRESS flight jobs assigned to this user and release their associated equipment
    if (flightJobs && currentUser) {
      flightJobs.forEach((job: FlightJob) => {
        if (job.status === 'IN_PROGRESS' && (job.assignedTo === currentUser.id || job.assignedOfficer === currentUser.id)) {
          updateFlightJob(job.id, { status: 'PENDING', vehicleId: undefined });
          if (job.vehicleId) {
            updateEquipmentStatus(job.vehicleId, EqStatusEnum.AVAILABLE);
          }
        }
      });
    }
    clear();
    handleLogout();
  };
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const [isAIChatOpen, setIsAIChatOpen] = useState(false);
  const [aiInitialQuery, setAiInitialQuery] = useState('');
  const [isHeaderLogoSpinning, setIsHeaderLogoSpinning] = useState(false);
  const [mainElement, setMainElement] = useState<HTMLElement | null>(null);

  const [syncState, setSyncState] = useState(() => syncEngine.getStatus());

  useEffect(() => {
    return syncEngine.subscribe(status => setSyncState(status));
  }, []);

  // Ensure scroll position is reset whenever activeView changes, preventing fixed views from getting cut off under the sticky header
  useEffect(() => {
    if (mainElement) {
      mainElement.scrollTop = 0;
    }
    if (scrollRef?.current) {
      scrollRef.current.scrollTop = 0;
    }
    window.scrollTo(0, 0);
  }, [activeView, mainElement, scrollRef]);

  // --- View History Stack for smart back-button navigation ---
  const viewHistoryRef = React.useRef<string[]>([activeView]);
  const isNavigatingBackRef = React.useRef(false);

  // --- Keyboard-aware layout ---
  const [isKeyboardVisible, setIsKeyboardVisible] = useState(false);

  // --- Haptic & Motion preferences (reactive state for settings UI) ---
  const [hapticEnabled, setHapticEnabledState] = useState(isHapticEnabled());
  const [reducedMotionEnabled, setReducedMotionState] = useState(isReducedMotion());

  const alertsRef = React.useRef<HTMLDivElement>(null);
  const settingsRef = React.useRef<HTMLDivElement>(null);

  // Click outside handlers for modals/dropdowns
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (showAlertsPanel && alertsRef.current && !alertsRef.current.contains(target)) {
        setShowAlertsPanel(false);
      }
      if (isSettingsOpen && settingsRef.current && !settingsRef.current.contains(target)) {
        setIsSettingsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [showAlertsPanel, isSettingsOpen]);

  const wasMobileMenuOpenRef = React.useRef(isMobileMenuOpen);
  useEffect(() => {
    if (!isMobileMenuOpen && wasMobileMenuOpenRef.current) {
      setIsHeaderLogoSpinning(true);
      const timer = setTimeout(() => setIsHeaderLogoSpinning(false), 1800);
      return () => clearTimeout(timer);
    }
    wasMobileMenuOpenRef.current = isMobileMenuOpen;
  }, [isMobileMenuOpen]);

  const mainRefCallback = React.useCallback((node: HTMLElement | null) => {
    scrollRef.current = node;
    setMainElement(node);
  }, [scrollRef]);

  // --- Real-time Notification Toast System ---
  const isFirstLoadRef = React.useRef(true);
  const prevAlertsRef = React.useRef<Alert[]>([]);

  useEffect(() => {
    if (!currentUser || !alerts) return;

    const currentIdLower = (currentUser.id || '').toLowerCase();
    const userNameLower = (currentUser.name || '').toLowerCase();

    // Filter unacknowledged alerts strictly matching this user (never sender, never another staff member's personal alert)
    const activeAlerts = alerts.filter(a => {
      if (!a || a.acknowledged) return false;

      // Never toast the manager/admin/staff member who sent this alert
      if (a.senderId && currentIdLower && a.senderId.toLowerCase() === currentIdLower) return false;
      if (!a.senderId && a.senderName && userNameLower && a.senderName.toLowerCase() === userNameLower) return false;

      // Personal staff-targeted alerts belong ONLY to the assigned staff member
      if (a.assignedStaffId) {
        const assignedLower = a.assignedStaffId.toLowerCase();
        return assignedLower === currentIdLower || assignedLower === userNameLower;
      }

      // Executive doesn't receive replenishing notifications
      if (currentUser.role === UserRole.EXECUTIVE && (a.message || '').toLowerCase().includes('replenish')) {
        return false;
      }

      // Targeted request/no-fuel alerts: only visible to assigned operator/officer, or supervisors
      const msgLower = (a.message || '').toLowerCase();
      const isRequestAlert = msgLower.includes('alert requested') || msgLower.includes('no fuel');
      if (isRequestAlert && ![UserRole.ADMIN, UserRole.ITP_MANAGER].includes(currentUser.role)) {
        const isDomestic = (domesticFlights || []).some(df => msgLower.includes((df.flightNumber || '').toLowerCase()));
        if (isDomestic) {
          const isUserInDomesticTeam = (domesticAssignments || []).some(da => da.op1 === currentUser.id || da.op2 === currentUser.id);
          if (!isUserInDomesticTeam) return false;
        } else {
          const hasOperator = msgLower.includes('(operator:');
          const hasOfficer = msgLower.includes('(officer:');
          const hasName = msgLower.includes(userNameLower);
          if ((hasOperator || hasOfficer) && !hasName) return false;
        }
      }

      if ([UserRole.ADMIN, UserRole.EXECUTIVE].includes(currentUser.role)) return true;
      if (a.targetRole === currentUser.role) return true;
      if ([UserRole.DEPOT_MANAGER, UserRole.DEPOT_OPERATOR].includes(currentUser.role) && 
          a.targetRole && [UserRole.DEPOT_MANAGER, UserRole.DEPOT_OPERATOR].includes(a.targetRole as UserRole)) return true;
      if ([UserRole.ITP_MANAGER, UserRole.ITP_OPERATOR, UserRole.ITP_HD_OPERATOR, UserRole.ITP_OFFICER, UserRole.ITP_SUPERVISOR].includes(currentUser.role) && 
          a.targetRole && [UserRole.ITP_MANAGER, UserRole.ITP_OPERATOR, UserRole.ITP_HD_OPERATOR, UserRole.ITP_OFFICER, UserRole.ITP_SUPERVISOR].includes(a.targetRole as UserRole)) return true;
      return !a.targetRole;
    });

    if (isFirstLoadRef.current) {
      isFirstLoadRef.current = false;
      prevAlertsRef.current = alerts;
      return;
    }

    // Find newly added alerts
    const prevIds = new Set(prevAlertsRef.current.map(a => a.id));
    const newlyAdded = activeAlerts.filter(a => !prevIds.has(a.id));

    if (newlyAdded.length > 0) {
      newlyAdded.forEach(alert => {
        // Prevent double toast: do not fire toast for the user who dispatched this alert
        if (alert.senderId && alert.senderId.toLowerCase() === currentIdLower) return;

        let type: NotificationType = 'info';
        if (alert.severity === 'critical' || alert.alertType === 'REQUEST_FUELING' || alert.alertType === 'ALERT_CANCELLED') {
          type = 'critical';
        } else if (alert.severity === 'warning' || alert.alertType === 'NO_FUEL' || alert.severity === 'medium') {
          type = 'warning';
        }
        
        notify(alert.message, type);
      });
    }

    prevAlertsRef.current = alerts;
  }, [alerts, currentUser, notify]);

  // --- PWA Install & Environment States ---
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [showMacGuide, setShowMacGuide] = useState(false);
  const [showOtherGuide, setShowOtherGuide] = useState(false);
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermission>('default');
  const installToastIdRef = React.useRef<string | null>(null);

  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !(window as any).MSStream;
  const isMac = /Macintosh/.test(navigator.userAgent);
  const isSafari = /^((?!chrome|android).)*safari/i.test(navigator.userAgent);
  const isMacSafari = isMac && isSafari;

  useEffect(() => {
    if ('Notification' in window) {
      setNotificationPermission(Notification.permission);
    }
  }, []);

  const handleEnableNotifications = async () => {
    const perm = await requestNotificationPermission();
    setNotificationPermission(perm);
    if (perm === 'granted') {
      notify('Native notifications enabled successfully!', 'success');
      sendNativeNotification('FMS Notifications', 'You will now receive native alerts on this device.');
    } else if (perm === 'denied') {
      notify('Notification permission was denied. Please check your browser settings.', 'warning');
    }
  };

  useEffect(() => {
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);

    // Detect standalone mode
    if (window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone) {
      setIsInstalled(true);
    }

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      // Dismiss install toast if still showing
      if (installToastIdRef.current) {
        dismiss(installToastIdRef.current);
        installToastIdRef.current = null;
      }
    };
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, [dismiss]);

  // Show install toast after 4 seconds if not installed and not dismissed
  useEffect(() => {
    const timer = setTimeout(() => {
      const isStandalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone;
      if (isStandalone) return;
      const dismissed = localStorage.getItem('fms-install-dismissed');
      if (dismissed) return;

      const needsGuide = isIOS || isMacSafari || !deferredPrompt;
      const toastId = notifyWithAction(
        'Install FMS on your home screen for offline access and native performance.',
        'info',
        {
          label: needsGuide ? 'Show Guide' : 'Install Now',
          onClick: () => handleInstallApp()
        },
        8000 // auto hide after 8 seconds
      );
      installToastIdRef.current = toastId;
    }, 4000);

    return () => clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deferredPrompt, isIOS, isMacSafari]);

  const handleInstallApp = async () => {
    if (isIOS) {
      setShowIOSGuide(true);
      if (installToastIdRef.current) {
        dismiss(installToastIdRef.current);
        installToastIdRef.current = null;
      }
      return;
    }
    if (isMacSafari) {
      setShowMacGuide(true);
      if (installToastIdRef.current) {
        dismiss(installToastIdRef.current);
        installToastIdRef.current = null;
      }
      return;
    }
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        setDeferredPrompt(null);
        localStorage.setItem('fms-install-dismissed', 'true');
        if (installToastIdRef.current) {
          dismiss(installToastIdRef.current);
          installToastIdRef.current = null;
        }
      }
    } else {
      setShowOtherGuide(true);
      if (installToastIdRef.current) {
        dismiss(installToastIdRef.current);
        installToastIdRef.current = null;
      }
    }
  };

  // --- Dynamic Pull to Refresh Hook ---
  const [pullDistance, setPullDistance] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const startYRef = React.useRef(0);
  const pullingRef = React.useRef(false);

  // Stable state ref to avoid re-binding touch listeners on every touchmove step
  const pullStateRef = React.useRef({ pullDistance, isRefreshing, refreshData });
  useEffect(() => {
    pullStateRef.current = { pullDistance, isRefreshing, refreshData };
  }, [pullDistance, isRefreshing, refreshData]);

  // Calculate dynamic blur amount based on pull distance (max 8px)
  const blurAmount = (pullDistance > 0 || isRefreshing)
    ? Math.min(8, (pullDistance / 60) * 8)
    : 0;

  useEffect(() => {
    const mainEl = mainElement;
    if (!mainEl) return;

    const handleTouchStart = (e: TouchEvent) => {
      const target = e.target as HTMLElement | null;
      // Do not hijack touches inside modals, bottom sheets, signature canvases, inputs, or nested scrollers
      if (
        target?.closest('[role="dialog"], canvas, .modal-content, .overflow-x-auto, .bottom-sheet-panel') ||
        document.body.classList.contains('modal-open')
      ) {
        pullingRef.current = false;
        return;
      }
      if (mainEl.scrollTop <= 5 && !pullStateRef.current.isRefreshing) {
        startYRef.current = e.touches[0].pageY;
        pullingRef.current = true;
      } else {
        pullingRef.current = false;
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (!pullingRef.current || pullStateRef.current.isRefreshing) return;
      const currentY = e.touches[0].pageY;
      const diff = currentY - startYRef.current;
      
      if (diff > 0) {
        // Resistance curve
        const distance = Math.min(80, diff * 0.4);
        setPullDistance(distance);
        if (e.cancelable) {
          e.preventDefault();
        }
      }
    };

    const handleTouchEnd = () => {
      if (!pullingRef.current || pullStateRef.current.isRefreshing) return;
      pullingRef.current = false;

      const currentPull = pullStateRef.current.pullDistance;

      if (currentPull >= 60) {
        haptic('PULL_REFRESH');
        setIsRefreshing(true);
        setPullDistance(60);
        // Refresh operational data without a destructive hard page reload (safe when apron connectivity fluctuates)
        Promise.resolve(refreshData?.())
          .catch(() => {})
          .finally(() => {
            setTimeout(() => {
              setIsRefreshing(false);
              setPullDistance(0);
            }, 600);
          });
      } else {
        setPullDistance(0);
      }
    };

    mainEl.addEventListener('touchstart', handleTouchStart, { passive: true });
    mainEl.addEventListener('touchmove', handleTouchMove, { passive: false });
    mainEl.addEventListener('touchend', handleTouchEnd);

    return () => {
      mainEl.removeEventListener('touchstart', handleTouchStart);
      mainEl.removeEventListener('touchmove', handleTouchMove);
      mainEl.removeEventListener('touchend', handleTouchEnd);
    };
  }, [mainElement, refreshData]);

  // --- Native Mobile Gesture & History Synchronization ---
  // Push view to real window.history so native iOS/Android swipe back gestures preview returning page
  useEffect(() => {
    if (isNavigatingBackRef.current) {
      isNavigatingBackRef.current = false;
      return;
    }
    const stack = viewHistoryRef.current;
    if (stack[stack.length - 1] !== activeView) {
      stack.push(activeView);
      if (stack.length > 20) {
        viewHistoryRef.current = stack.slice(-20);
      }
    }
    // Sync browser window.history state with activeView
    if (window.history.state?.fmsView !== activeView) {
      window.history.pushState({ fmsView: activeView }, '');
    }
  }, [activeView]);

  useEffect(() => {
    const handlePopState = (e: PopStateEvent) => {
      haptic('NAV_TAP');

      // Priority 1: Close any open overlays/modals first
      if (isAIChatOpen) {
        setIsAIChatOpen(false);
        return;
      }
      if (isSettingsOpen) {
        setIsSettingsOpen(false);
        return;
      }
      if (showAlertsPanel) {
        setShowAlertsPanel(false);
        return;
      }
      if (showIOSGuide || showMacGuide || showOtherGuide) {
        setShowIOSGuide(false);
        setShowMacGuide(false);
        setShowOtherGuide(false);
        return;
      }

      // Priority 2: Close mobile sidebar drawer
      if (isMobileMenuOpen) {
        setIsMobileMenuOpen(false);
        return;
      }

      // Priority 3: Native history state back navigation
      const targetView = e.state?.fmsView;
      if (targetView) {
        if (targetView !== activeView) {
          isNavigatingBackRef.current = true;
          setActiveView(targetView);
        }
        return;
      }

      // Priority 4: Fallback to internal view stack if state is missing
      const stack = viewHistoryRef.current;
      if (stack.length > 1) {
        stack.pop(); // Remove current view
        const previousView = stack[stack.length - 1];
        isNavigatingBackRef.current = true;
        setActiveView(previousView);
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [isMobileMenuOpen, showAlertsPanel, isSettingsOpen, showIOSGuide, showMacGuide, showOtherGuide, isAIChatOpen, activeView, setIsMobileMenuOpen, setShowAlertsPanel, setIsSettingsOpen, setShowIOSGuide, setActiveView]);

  // Initial history state setup on app load
  useEffect(() => {
    if (!window.history.state?.fmsView) {
      window.history.replaceState({ fmsView: activeView }, '');
    }
  }, []);

  // --- Keyboard-Aware Layout Detection ---
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;

    const handleResize = () => {
      // If the visual viewport height is significantly less than the window height,
      // the virtual keyboard is likely open
      const heightDiff = window.innerHeight - viewport.height;
      const keyboardOpen = heightDiff > 150; // 150px threshold
      setIsKeyboardVisible(keyboardOpen);
    };

    viewport.addEventListener('resize', handleResize);
    return () => viewport.removeEventListener('resize', handleResize);
  }, []);

  // Header scroll listener
  const lastScrollYRef = React.useRef(0);
  useEffect(() => {
    if (!mainElement) return;

    const handleScroll = () => {
      const currentScrollY = Math.max(0, mainElement.scrollTop);
      // Add a small 50px buffer to maxScroll to be completely safe against rounding errors
      const maxScroll = Math.max(0, mainElement.scrollHeight - mainElement.clientHeight) - 50;
      const isMobile = window.innerWidth < 1024;
      
      if (!isMobile) {
        setShowHeader(true);
        return;
      }

      // Hide if scrolling down and passed a small threshold
      if (currentScrollY > lastScrollYRef.current && currentScrollY > 20) {
        // Only hide if we aren't rubber-banding at the very top
        setShowHeader(false);
      } 
      // Show if scrolling up significantly OR at the very top
      else if (currentScrollY < lastScrollYRef.current - 10 || currentScrollY <= 10) {
        // Guard against iOS bottom overscroll bounce.
        // Don't reveal the header if we are bouncing below the max scroll depth.
        if (currentScrollY <= maxScroll || currentScrollY <= 10) {
          setShowHeader(true);
        }
      }
      
      lastScrollYRef.current = currentScrollY;
    };

    mainElement.addEventListener('scroll', handleScroll, { passive: true });
    return () => mainElement.removeEventListener('scroll', handleScroll);
  }, [mainElement, setShowHeader]);

  const searchResults = React.useMemo(() => {
    if (!searchQuery.trim()) return { equipment: [], jobs: [], personnel: [] };
    const lower = searchQuery.toLowerCase();
    return {
      equipment: (equipment || []).filter(e => e.id.toLowerCase().includes(lower) || e.type.toLowerCase().includes(lower)),
      jobs: (flightJobs || []).filter(j => j.flightNumber.toLowerCase().includes(lower) || j.aircraftReg.toLowerCase().includes(lower) || j.aircraftType.toLowerCase().includes(lower)),
      personnel: MOCK_USERS.filter(u => u.name.toLowerCase().includes(lower) || u.role.toLowerCase().includes(lower))
    };
  }, [searchQuery, equipment, flightJobs]);

  // Filter alerts by role — memoized so localStorage is read at most once per change
  const userAlerts = useMemo(() => {
    if (!currentUser || !currentUser.role) return [];
    const userNameLower = currentUser.name.toLowerCase();

    let localDomesticAssignments: any[] = [];
    try {
      const raw = localStorage.getItem('fms_domestic_assignments');
      const parsed = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) localDomesticAssignments = parsed;
    } catch {}

    const matchesUserAssignment = (da: any) => (
      da.op1 === currentUser.id || da.op2 === currentUser.id ||
      da.operator1_id === currentUser.id || da.operator2_id === currentUser.id ||
      (da.op1 && String(da.op1).toLowerCase() === userNameLower) ||
      (da.op2 && String(da.op2).toLowerCase() === userNameLower) ||
      (da.operator1_id && String(da.operator1_id).toLowerCase() === userNameLower) ||
      (da.operator2_id && String(da.operator2_id).toLowerCase() === userNameLower)
    );

    const isUserInDomesticTeam = Boolean(
      (domesticAssignments || []).some(matchesUserAssignment) ||
      (briefingInfo?.staffAssignments?.domesticTeams || []).some(matchesUserAssignment) ||
      localDomesticAssignments.some(matchesUserAssignment)
    );

    return (alerts || []).filter(a => {
      if (!a) return false;

      // Never show an alert back to the manager/admin/staff member who sent it
      const currentIdLower = (currentUser.id || '').toLowerCase();
      if (a.senderId && currentIdLower && a.senderId.toLowerCase() === currentIdLower) {
        return false;
      }
      if (!a.senderId && a.senderName && userNameLower && a.senderName.toLowerCase() === userNameLower) {
        return false;
      }

      // Personal staff-targeted alerts (e.g. CREW_ASSIGNED, CREW_UNASSIGNED, REQUEST_FUELING, NO_FUEL, ALERT_CANCELLED)
      // must ONLY appear to the assigned staff member — never to managers/admins assigning someone else
      if (a.assignedStaffId) {
        const assignedLower = a.assignedStaffId.toLowerCase();
        return assignedLower === currentIdLower || assignedLower === userNameLower;
      }

      if (currentUser.role === UserRole.EXECUTIVE && (a.message || '').toLowerCase().includes('replenish')) {
        return false;
      }

      const msgLower = (a.message || '').toLowerCase();
      const isRequestAlert = msgLower.includes('alert requested') || msgLower.includes('no fuel') || a.alertType === 'REQUEST_FUELING' || a.alertType === 'NO_FUEL' || a.alertType === 'LANDED';
      if (isRequestAlert && ![UserRole.ADMIN, UserRole.ITP_MANAGER, UserRole.FUEL_MANAGEMENT].includes(currentUser.role)) {
        const isDirectlyAssigned = Boolean(
          a.assignedStaffId === currentUser.id ||
          (a.assignedStaffId && a.assignedStaffId.toLowerCase() === userNameLower) ||
          msgLower.includes(userNameLower)
        );

        const isDomestic = (domesticFlights || []).some(df => msgLower.includes((df.flightNumber || '').toLowerCase()));
        const isAdhoc = (briefingInfo?.staffAssignments?.adhocFlights || []).some((af: any) => msgLower.includes((af.flightNumber || '').toLowerCase()));

        if (isDomestic || isAdhoc) {
          if (isDirectlyAssigned) return true;
          if (!isUserInDomesticTeam) return false;
        } else {
          const hasOperator = msgLower.includes('(operator:');
          const hasOfficer = msgLower.includes('(officer:');
          const hasName = msgLower.includes(userNameLower);
          const isAssigned = a.assignedStaffId === currentUser.id || (a.assignedStaffId && a.assignedStaffId.toLowerCase() === userNameLower);
          if ((hasOperator || hasOfficer || a.assignedStaffId) && !hasName && !isAssigned) return false;
        }
      }

      if ([UserRole.ADMIN, UserRole.EXECUTIVE, UserRole.FUEL_MANAGEMENT].includes(currentUser.role)) return true;
      if (a.targetRole === currentUser.role) return true;
      if ([UserRole.DEPOT_MANAGER, UserRole.DEPOT_OPERATOR].includes(currentUser.role) &&
          a.targetRole && [UserRole.DEPOT_MANAGER, UserRole.DEPOT_OPERATOR].includes(a.targetRole as UserRole)) return true;
      if ([UserRole.ITP_MANAGER, UserRole.ITP_OPERATOR, UserRole.ITP_HD_OPERATOR, UserRole.ITP_OFFICER, UserRole.ITP_SUPERVISOR].includes(currentUser.role) &&
          a.targetRole && [UserRole.ITP_MANAGER, UserRole.ITP_OPERATOR, UserRole.ITP_HD_OPERATOR, UserRole.ITP_OFFICER, UserRole.ITP_SUPERVISOR].includes(a.targetRole as UserRole)) return true;
      return !a.targetRole;
    });
  }, [alerts, currentUser, domesticFlights, domesticAssignments, briefingInfo]);

  const unacknowledgedCount = useMemo(
    () => userAlerts.filter(a => a && !a.acknowledged).length,
    [userAlerts]
  );
  const activeCriticalAlerts = useMemo(
    () => userAlerts.filter(a => a && !a.acknowledged && a.severity === 'critical'),
    [userAlerts]
  );

  const navigateToAlertTarget = React.useCallback((targetView?: string, _flightNumber?: string, vehicleId?: string, qcForm?: string) => {
    if (vehicleId && targetView === 'bridging') {
      try { localStorage.setItem('fms_initiate_loading_vehicle', vehicleId); } catch {}
      window.dispatchEvent(new CustomEvent('fms-initiate-loading', { detail: { vehicleId } }));
      setActiveView('bridging');
      return;
    }
    if (targetView === 'qc-checks') {
      setPendingQcTarget({ vehicleId: vehicleId || null, form: qcForm || null });
      setActiveView('qc-checks');
      return;
    }
    // IMPORTANT: Never call setPendingJob() on notification navigation — that auto-starts the flight job (IN_PROGRESS)!
    // Simply navigate to the target module so staff can review the flight and start fueling manually when ready.
    if (targetView) {
      const permKey = targetView === 'admin' ? 'system-admin' : (targetView === 'reports' ? 'depot-reports' : targetView);
      if (currentUser?.role === UserRole.ADMIN || targetView === 'dashboard' || canView(permKey)) {
        setActiveView(targetView);
      }
    }
  }, [currentUser?.role, canView, setActiveView]);

  const handleNotificationIntent = React.useCallback((intent: ParsedNotificationIntent) => {
    setShowAlertsPanel(false);
    setIsSettingsOpen(false);
    setIsMobileMenuOpen(false);

    if (intent.requiresFullscreen) {
      const matchedAlert = (userAlerts || []).find(
        (a: Alert) =>
          !a.acknowledged &&
          ((intent.alertId && a.id === intent.alertId) ||
            (intent.flightNumber &&
              (a.flightNumber || a.metadata?.flightNumber || '').replace(/\s+/g, '').toUpperCase() ===
                intent.flightNumber.replace(/\s+/g, '').toUpperCase() &&
              (!intent.alertType || a.alertType === intent.alertType)))
      );

      if (matchedAlert) {
        setPendingFullscreenIntent(null);
        setForcedFullScreenAlert(matchedAlert);
      } else {
        // Wait for the real Supabase alert to hydrate instead of showing a fake duplicate placeholder popup
        setPendingFullscreenIntent(intent);
        void refreshData();
      }
      // Pre-position the underlying view so sliding to acknowledge lands straight on the right module
      navigateToAlertTarget(intent.view, intent.flightNumber, intent.vehicleId, intent.qcForm);
      return;
    }

    // Non-fullscreen notification: mark as read if alertId is known, then open the required module directly
    if (intent.alertId) {
      const matchedAlert = (userAlerts || []).find((a: Alert) => a.id === intent.alertId);
      if (!matchedAlert || !matchedAlert.acknowledged) {
        acknowledgeAlert(intent.alertId);
      }
    }
    navigateToAlertTarget(intent.view, intent.flightNumber, intent.vehicleId, intent.qcForm);
  }, [userAlerts, acknowledgeAlert, refreshData, navigateToAlertTarget, setShowAlertsPanel, setIsSettingsOpen, setIsMobileMenuOpen]);

  // Resolve pending deep-link fullscreen alert once real Supabase alerts hydrate (zero duplicate placeholder popups)
  useEffect(() => {
    if (!pendingFullscreenIntent) return;
    const matched = (userAlerts || []).find(
      (a: Alert) =>
        !a.acknowledged &&
        ((pendingFullscreenIntent.alertId && a.id === pendingFullscreenIntent.alertId) ||
          (pendingFullscreenIntent.flightNumber &&
            (a.flightNumber || a.metadata?.flightNumber || '').replace(/\s+/g, '').toUpperCase() ===
              pendingFullscreenIntent.flightNumber.replace(/\s+/g, '').toUpperCase() &&
            (!pendingFullscreenIntent.alertType || a.alertType === pendingFullscreenIntent.alertType)))
    );
    if (matched) {
      setForcedFullScreenAlert(matched);
      setPendingFullscreenIntent(null);
    }
  }, [pendingFullscreenIntent, userAlerts]);

  // --- Unified Native Web Push & Deep-Link Notification Lifecycle ---
  const {
    isPushSubscribed,
    isPushLoading,
    showPushBanner,
    enablePushNotifications,
    disablePushNotifications,
    removePushSubscriptionOnLogout,
    dismissPushBanner,
  } = useDeviceNotifications({
    user: currentUser,
    alerts: userAlerts,
    onNotificationIntent: handleNotificationIntent,
    onRefreshAlerts: refreshData,
  });

  logoutPushCleanupRef.current = removePushSubscriptionOnLogout;

  const handleTogglePushNotifications = async () => {
    if (!currentUser) return;
    if (isPushSubscribed) {
      const res = await disablePushNotifications();
      notify(res.message, res.success ? 'info' : 'error');
    } else {
      const res = await enablePushNotifications();
      notify(res.message, res.success ? 'success' : 'warning');
    }
  };

  const handleEnablePushFromBanner = async () => {
    const res = await enablePushNotifications();
    notify(res.message, res.success ? 'success' : 'warning');
  };

  // Priority Full Screen Alert: ONLY the single latest unacknowledged real Supabase alert for this user (never stacked old alerts)
  const unacknowledgedFullscreenAlerts = useMemo(() => {
    if (!currentUser || !userAlerts || userAlerts.length === 0) return [];
    const alertTypesToTrigger = new Set([
      'REQUEST_FUELING',
      'NO_FUEL',
      'ALERT_CANCELLED',
      'CREW_ASSIGNED',
      'CREW_UNASSIGNED',
      'ETA_5MIN',
      'ETA_15MIN',
      'LANDED',
    ]);

    return userAlerts
      .filter(a => {
        if (!a || a.acknowledged) return false;
        const type = a.alertType || '';
        if (!alertTypesToTrigger.has(type)) return false;

        // Must be assigned to this user (either directly by ID/name, or explicitly mentioned in message for broadcast tactical alerts)
        const uidLower = (currentUser.id || '').toLowerCase();
        const unameLower = (currentUser.name || '').toLowerCase();
        const isAssignedToUser =
          (a.assignedStaffId && (a.assignedStaffId.toLowerCase() === uidLower || a.assignedStaffId.toLowerCase() === unameLower)) ||
          (!a.assignedStaffId && a.message && unameLower && a.message.toLowerCase().includes(unameLower));

        return Boolean(isAssignedToUser);
      })
      .sort((a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime());
  }, [userAlerts, currentUser]);

  const fullScreenAlert = useMemo(() => {
    if (forcedFullScreenAlert) {
      const liveMatch = (userAlerts || []).find((a: Alert) => a.id === forcedFullScreenAlert.id);
      if (liveMatch?.acknowledged) return null;
      return liveMatch || null;
    }
    return unacknowledgedFullscreenAlerts[0] || null;
  }, [userAlerts, forcedFullScreenAlert, unacknowledgedFullscreenAlerts]);

  const renderInnerContent = (viewToRender = activeView) => {
    // Dynamic Role-Based Access Control: ensure user has view permissions
    const permKey = viewToRender === 'admin' ? 'system-admin' : (viewToRender === 'reports' ? 'depot-reports' : viewToRender);
    if (currentUser?.role && currentUser.role !== UserRole.ADMIN && viewToRender !== 'dashboard' && !canView(permKey)) {
      return (
        <div className="flex flex-col items-center justify-center h-full p-8 text-center animate-in fade-in duration-300">
          <div className="w-24 h-24 bg-error/10 rounded-[32px] flex items-center justify-center mb-6 border border-error/20 shadow-premium">
            <AlertCircle className="w-10 h-10 text-error shadow-glow" />
          </div>
          <h2 className="text-xl sm:text-2xl font-[900] text-on-surface mb-2 tracking-tighter uppercase italic">ACCESS RESTRICTED</h2>
          <p className="text-on-surface-dim max-w-sm uppercase tracking-widest text-[9px] font-black opacity-60">
            You do not have administrative authorization to view this module. If you require access, please contact your System Administrator.
          </p>
        </div>
      );
    }

    switch (viewToRender) {
      case 'staff-tracker':
        return <StaffTracker user={currentUser!} />;
      case 'tracker':
        setActiveView('intoplane');
        return null;
      case 'dashboard':
        return (
          <Dashboard 
            user={currentUser} 
            setActiveView={setActiveView} 
            onStartJob={(job: FlightJob, vehicleId?: string) => {
              setPendingJob({ ...job, vehicleId: vehicleId || job.vehicleId });
              if (vehicleId) {
                setPendingVehicleId(vehicleId);
              }
              setActiveView('intoplane');
            }}
            onSelectEquipment={(eqId: string) => {
              setPendingVehicleId(eqId);
              setActiveView('intoplane');
            }}
            onOpenQcForm={handleOpenQcForm}
          />
        );
      case 'intoplane':
        return (
          <IntoPlane 
            user={currentUser} 
            initialJob={pendingJob}
            initialVehicleId={pendingVehicleId}
            onClearInitialJob={() => setPendingJob(null)}
            onClearInitialVehicleId={() => setPendingVehicleId(null)}
            setActiveView={setActiveView}
          />
        );
      case 'forecasting':
        return (
          <Forecasting
            user={currentUser}
            setActiveView={setActiveView}
            onStartJob={(job: FlightJob, vehicleId?: string) => {
              setPendingJob({ ...job, vehicleId: vehicleId || job.vehicleId });
              if (vehicleId) setPendingVehicleId(vehicleId);
              setActiveView('intoplane');
            }}
          />
        );
      case 'bridging':
        return <Bridging user={currentUser} setActiveView={setActiveView} />;
      case 'marine-loading':
        return <MarineLoading user={currentUser} />;
      case 'marine':
        return <TankerDischarge setActiveView={setActiveView} />;
      case 'stock':
        return <Stock user={currentUser} />;
      case 'lfs-afs':
        return <LfsAfs user={currentUser} />;
      case 'history':
        return <LogHistory user={currentUser} />;
      case 'performance':
        return <RefuelingPerformance user={currentUser!} />;
      case 'schedule':
        return (
          <Schedule 
            user={currentUser} 
            canEditSchedule={canEdit('schedule')}
            onStartJob={(job: FlightJob) => {
              setPendingJob(job);
              if (job.vehicleId) {
                setPendingVehicleId(job.vehicleId);
              }
              setActiveView('intoplane');
            }} 
          />
        );
      case 'briefing':
        return (
          <ShiftBriefing
            user={currentUser}
            isSidebarCollapsed={isSidebarCollapsed}
            onOpenQcForm={handleOpenQcForm}
            onOpenAssignmentLogs={
              (currentUser.role === UserRole.ADMIN || currentUser.role === UserRole.ITP_MANAGER)
                ? () => setActiveView('assignment-logs')
                : undefined
            }
          />
        );
      case 'assignment-logs':
        return (currentUser.role === UserRole.ADMIN || currentUser.role === UserRole.ITP_MANAGER || canView('assignment-logs'))
          ? <AssignmentLogsHub user={currentUser} canEdit={currentUser.role === UserRole.ADMIN} />
          : (
            <div className="flex flex-col items-center justify-center h-full p-8 text-center animate-in fade-in duration-300">
              <div className="w-24 h-24 bg-error/10 rounded-[32px] flex items-center justify-center mb-6 border border-error/20 shadow-premium">
                <AlertCircle className="w-10 h-10 text-error shadow-glow" />
              </div>
              <h2 className="text-xl sm:text-2xl font-[900] text-on-surface mb-2 tracking-tighter uppercase italic">ACCESS RESTRICTED</h2>
              <p className="text-on-surface-dim max-w-sm uppercase tracking-widest text-[9px] font-black opacity-60">
                This module is restricted to ITP Managers and System Administrators.
              </p>
            </div>
          );
      case 'qc-checks':
        return (
          <QualityControl
            user={currentUser}
            initialVehicleId={pendingQcTarget?.vehicleId}
            initialForm={pendingQcTarget?.form}
            onClearInitialTarget={() => setPendingQcTarget(null)}
          />
        );
      case 'admin':
        return (currentUser.role === UserRole.ADMIN || canView('system-admin')) 
          ? <SystemAdmin currentUser={currentUser} /> 
          : <Dashboard user={currentUser} setActiveView={setActiveView} onStartJob={() => {}} onSelectEquipment={(eqId: string) => { setPendingVehicleId(eqId); setActiveView('intoplane'); }} onOpenQcForm={handleOpenQcForm} />;
      case 'depot-reports':
      case 'reports':
        if (activeView === 'reports' && ![UserRole.DEPOT_MANAGER, UserRole.ADMIN].includes(currentUser?.role as UserRole)) {
          return <CommercialReports />;
        }
        return <FuelReports user={currentUser} />;
      case 'commercial-reports':
        return <CommercialReports />;
      case 'executive':
        return <ExecutiveModule user={currentUser} setActiveView={setActiveView} />;
      case 'equipment':
        return <EquipmentStatus user={currentUser!} onOpenQcForm={handleOpenQcForm} />;
      case 'seaplane':
        return <Seaplane user={currentUser} />;
      case 'finance':
        return <FinanceModule />;
      case 'customer-portal':
        return <CustomerPortal user={currentUser} />;
      default:
        return (
          <div className="flex items-center justify-center h-full text-slate-400">
            <p>Module under construction: {activeView}</p>
          </div>
        );
    }
  };

  const renderContent = (viewToRender = activeView) => {
    return (
      <Suspense fallback={
        <div className="flex flex-col items-center justify-center min-h-[60vh] p-8 text-center animate-in fade-in duration-200" role="status" aria-label="Loading">
          <div className="logo-animate mb-3">
            <Logo className="w-16 h-16 text-primary drop-shadow-[0_0_24px_rgba(1,155,201,0.35)]" />
          </div>
          <p className="text-[10px] font-mono text-on-surface-dim opacity-50 tracking-wider">MACL Fuel Management System</p>
        </div>
      }>
        {renderInnerContent(viewToRender)}
      </Suspense>
    );
  };

  // Track last non-TV view so exiting TV Display returns seamlessly to previous module
  const lastNonTvViewRef = React.useRef<string>('dashboard');
  useEffect(() => {
    if (activeView && activeView !== 'tv-display') {
      lastNonTvViewRef.current = activeView;
    }
  }, [activeView]);

  const canLaunchTvDisplay = canAccessItpTvDisplay(currentUser?.role);

  // Full-screen Kiosk Overlay when ITP TV Portrait Display is active (Admin & ITP Manager only)
  if (activeView === 'tv-display' && canLaunchTvDisplay) {
    return (
      <Suspense fallback={
        <div className="fixed inset-0 z-[200] bg-[#080c14] flex flex-col items-center justify-center p-8 text-center">
          <div className="logo-animate mb-3">
            <Logo className="w-16 h-16 text-[#56c8eb] drop-shadow-[0_0_24px_rgba(1,155,201,0.45)]" />
          </div>
          <p className="text-[10px] font-mono text-slate-400 uppercase tracking-[0.22em]">Initializing ITP TV Portrait Display…</p>
        </div>
      }>
        <ItpTvDisplay
          user={currentUser}
          onExit={() => setActiveView(lastNonTvViewRef.current || 'dashboard')}
        />
      </Suspense>
    );
  }

  return (
    <div className="flex h-screen h-[100dvh] bg-surface overflow-hidden text-on-surface transition-colors duration-500">
        <Sidebar 
          user={currentUser} 
          activeView={activeView} 
          setActiveView={(view: string) => {
            setActiveView(view);
            setIsMobileMenuOpen(false);
          }}
          onLogout={wrappedLogout}
          isMobileMenuOpen={isMobileMenuOpen}
          onSettingsClick={() => {
            if (currentUser?.role === UserRole.ADMIN) {
              setActiveView('admin');
            } else {
              setIsSettingsOpen(true);
            }
            setIsMobileMenuOpen(false);
          }}
          onCloseMobileMenu={() => setIsMobileMenuOpen(false)}
          isCollapsed={isSidebarCollapsed}
          toggleCollapse={toggleSidebarCollapse}
        />

        {/* Content Area */}
        <div className="flex-1 flex flex-col min-w-0 overflow-hidden relative transition-colors duration-500">
          
          {(showAlertsPanel || isSettingsOpen) && (
             <div className="fixed inset-0 bg-black/20 backdrop-blur-md z-40 transition-all duration-500 lg:hidden" onClick={() => { setShowAlertsPanel(false); setIsSettingsOpen(false); }} />
          )}

          {/* Main Content Scroll Area */}
          <main ref={mainRefCallback} className="flex-1 overflow-y-auto pb-32 lg:pb-10 relative canvas scroll-smooth overscroll-none">
            
            {/* Dynamic Pull to Refresh Hex Droplet Spinner */}
            {(pullDistance > 0 || isRefreshing) && (
              <div 
                className="absolute left-0 right-0 z-[100] flex justify-center pointer-events-none transition-all duration-100"
                style={{ 
                  top: `${pullDistance - 35}px`, 
                  opacity: Math.min(1, pullDistance / 40)
                }}
              >
                <div className="bg-surface-lowest border border-outline rounded-full p-2.5 shadow-premium flex items-center justify-center transition-all duration-300">
                  <div className="relative w-5 h-5 flex items-center justify-center text-primary">
                    <svg 
                      className={`w-5 h-5 ${isRefreshing ? 'animate-spin' : ''}`} 
                      viewBox="0 0 120 120" 
                      fill="none" 
                      style={{ 
                        transform: isRefreshing ? undefined : `rotate(${pullDistance * 4.5}deg)`,
                        transition: isRefreshing ? 'none' : 'transform 0.1s linear'
                      }}
                    >
                      <path 
                        d="M60 15 L100 38 V82 L60 105 L20 82 V38 Z" 
                        stroke="currentColor" 
                        strokeWidth="8" 
                        strokeLinecap="round" 
                        strokeLinejoin="round" 
                      />
                      <path 
                        d="M60 35 C60 35 45 55 45 65 C45 73.284 51.716 80 60 80 C68.284 80 75 73.284 75 65 C75 55 60 35 60 35 Z" 
                        fill="currentColor" 
                      />
                      <circle cx="60" cy="15" r="6" fill="currentColor" />
                      <circle cx="100" cy="38" r="6" fill="currentColor" />
                      <circle cx="100" cy="82" r="6" fill="currentColor" />
                      <circle cx="60" cy="105" r="6" fill="currentColor" />
                      <circle cx="20" cy="82" r="6" fill="currentColor" />
                      <circle cx="20" cy="38" r="6" fill="currentColor" />
                    </svg>
                  </div>
                </div>
              </div>
            )}

            {/* Animated Combined Header Container */}
            <div 
              className={`transition-transform duration-500 ease-[cubic-bezier(0.23,1,0.32,1)] sticky top-0 z-50 pt-[env(safe-area-inset-top,0px)] bg-surface ${showHeader ? 'translate-y-0' : '-translate-y-full'}`}
              style={{
                filter: blurAmount > 0 ? `blur(${blurAmount}px)` : 'none',
                transition: pullingRef.current 
                  ? 'transform 0.5s ease' 
                  : 'transform 0.5s ease, filter 0.3s ease'
              }}
            >
            {/* Phase 0: Offline Status Banner (Only expands when truly offline to prevent layout shift) */}
            <div className={`transition-all duration-300 overflow-hidden text-xs font-bold ${!syncState.isOnline ? 'h-8 opacity-100' : 'h-0 opacity-0 pointer-events-none'}`}>
              <div className="h-8 flex items-center justify-between px-6 bg-amber-600 text-white">
                <div className="flex items-center space-x-2">
                  <WifiOff className="w-3.5 h-3.5 animate-pulse" />
                  <span className="text-[10px] font-extrabold uppercase tracking-wider">
                    Offline Mode — {syncState.pendingCount} pending local mutation(s) saved to IndexedDB
                  </span>
                </div>
              </div>
            </div>

            {/* Phase 1: Critical Alert Bar */}
            <div className={`transition-all duration-700 ease-in-out overflow-hidden shadow-lg ${activeCriticalAlerts.length > 0 ? 'max-h-24 opacity-100' : 'max-h-0 opacity-0 pointer-events-none'}`}>
              <div className="min-h-[40px] py-1.5 bg-error text-white flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 relative">
                <div className="flex items-center space-x-2.5 min-w-0 flex-1">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span className="text-[10px] font-extrabold uppercase tracking-[0.15em] truncate">
                    Critical Alert: <span className="opacity-85 font-medium ml-1">
                      {activeCriticalAlerts[0]?.message}
                      {activeCriticalAlerts.length > 1 && ` • +${activeCriticalAlerts.length - 1} more`}
                    </span>
                  </span>
                </div>
                <div className="flex items-center space-x-4 shrink-0">
                  <button 
                    onClick={() => acknowledgeAllAlerts(activeCriticalAlerts.map(a => a.id))}
                    className="min-h-[34px] text-[10px] font-black uppercase tracking-tighter kinetic-gradient px-3.5 py-1.5 rounded-lg transition-all active:scale-95 shadow-lg whitespace-nowrap"
                  >
                    Acknowledge All
                  </button>
                </div>
              </div>
            </div>

            {/* Phase 2: FUEL SERVICES Header */}
            <header className="h-[var(--header-height)] bg-surface border-b border-outline flex items-center justify-between px-4 lg:pl-5 lg:pr-8 transition-colors duration-300">
            <div className="flex items-center flex-1 transition-all">
                <div className="flex items-center">
                  <div className="flex items-center gap-2.5 lg:hidden">
                    <button 
                      onClick={() => {
                        haptic('TAP');
                        setIsMobileMenuOpen(true);
                      }}
                      className="active:scale-95 transition-transform group flex items-center"
                    >
                      <Logo className={`h-11 w-auto object-contain text-primary ${isHeaderLogoSpinning ? 'logo-animate' : ''}`} />
                    </button>
                    <span className="h-6 w-px bg-outline" />
                    <span
                      role="img"
                      aria-label="MACL"
                      className="h-9 macl-icon-masked select-none shrink-0"
                    />
                  </div>
                  <div className="hidden lg:flex items-center gap-3">
                    <h1 className="text-lg font-black tracking-tighter leading-none text-primary uppercase">FUEL SERVICES</h1>
                    <span className="h-6 w-px bg-outline" />
                    <span
                      role="img"
                      aria-label="Maldives Airports Company Ltd"
                      className="h-9 macl-logo-masked select-none shrink-0"
                    />
                  </div>
                </div>

                {/* Global Search */}
                <div className="hidden lg:flex ml-8 items-center bg-surface-dim border border-outline rounded-[18px] px-5 py-2.5 w-96 max-w-xl group focus-within:border-primary transition-all relative z-[60]">
                  <Search className="w-4 h-4 text-on-surface-dim opacity-40 mr-3" />
                  <input 
                    type="text" 
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onFocus={() => setIsSearchFocused(true)}
                    onBlur={() => setTimeout(() => setIsSearchFocused(false), 200)}
                    placeholder="Search operations, assets, personnel..." 
                    className="bg-transparent border-none outline-none text-sm w-full font-bold placeholder:opacity-30 text-on-surface"
                  />
                  <div className="flex items-center space-x-2 ml-4">
                    <div className="dot-live"></div>
                    <span className="text-[9px] font-black opacity-30 uppercase whitespace-nowrap tracking-widest text-on-surface">Live</span>
                  </div>

                  {/* Search Dropdown */}
                  {isSearchFocused && searchQuery.trim().length > 0 && (
                    <div className="absolute top-full left-0 right-0 mt-2 bg-surface-lowest border border-outline rounded-2xl transition-allow-hidden max-h-[400px] overflow-y-auto animate-in fade-in slide-in-from-top-2 z-[100] shadow-premium">
                      <div className="p-2 space-y-2">
                        {/* Generative AI Quick Action */}
                        <button
                          onClick={() => {
                            setAiInitialQuery(searchQuery);
                            setIsAIChatOpen(true);
                          }}
                          className="w-full text-left p-3 bg-primary/10 hover:bg-primary/20 border border-primary/25 hover:border-primary/50 rounded-xl flex items-center justify-between text-primary transition-all group cursor-pointer"
                        >
                          <div className="flex items-center space-x-2.5">
                            <Sparkles className="w-4 h-4 text-primary" />
                            <span className="text-xs font-black">Search Assistant: "{searchQuery}"</span>
                          </div>
                          <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform" />
                        </button>
                        {searchResults.jobs.length > 0 && (
                          <div>
                            <div className="px-3 py-1.5 text-[10px] font-black opacity-40 uppercase tracking-widest">Active Jobs</div>
                            {searchResults.jobs.slice(0, 3).map(j => (
                              <button
                                key={j.id}
                                onMouseDown={() => {
                                  setPendingJob(j);
                                  setActiveView('intoplane');
                                  setSearchQuery('');
                                  setIsSearchFocused(false);
                                }}
                                className="w-full text-left px-3 py-2 hover:bg-surface-container-low rounded-xl flex items-center group transition-colors cursor-pointer"
                              >
                                <div className="w-8 h-8 rounded-full bg-primary/10 text-primary flex items-center justify-center mr-3 font-bold text-xs">{j.flightNumber.substring(0, 2)}</div>
                                <div>
                                  <div className="text-sm font-bold group-hover:text-primary transition-colors">{j.flightNumber}</div>
                                  <div className="text-[10px] opacity-60 font-medium">Aircraft {j.aircraftType} • Stand {j.stand}</div>
                                </div>
                              </button>
                            ))}
                          </div>
                        )}
                        {searchResults.equipment.length > 0 && (
                          <div>
                            <div className="px-3 py-1.5 text-[10px] font-black opacity-40 uppercase tracking-widest">Equipment</div>
                            {searchResults.equipment.slice(0, 3).map(e => (
                              <button
                                key={e.id}
                                onMouseDown={() => {
                                  setPendingVehicleId(e.id);
                                  setActiveView('equipment');
                                  setSearchQuery('');
                                  setIsSearchFocused(false);
                                }}
                                className="w-full text-left px-3 py-2 hover:bg-surface-container-low rounded-xl flex items-center group transition-colors cursor-pointer"
                              >
                                <div className="w-8 h-8 rounded-full bg-warning/10 text-warning flex items-center justify-center mr-3 font-bold text-xs">{e.id.substring(0, 2)}</div>
                                <div>
                                  <div className="text-sm font-bold group-hover:text-warning transition-colors">{e.id}</div>
                                  <div className="text-[10px] opacity-60 font-medium uppercase">{e.type.replace('_', ' ')} • {e.status}</div>
                                </div>
                              </button>
                            ))}
                          </div>
                        )}
                        {searchResults.personnel.length > 0 && (
                          <div>
                            <div className="px-3 py-1.5 text-[10px] font-black opacity-40 uppercase tracking-widest">Personnel</div>
                            {searchResults.personnel.slice(0, 3).map(p => (
                              <button
                                key={p.id}
                                onMouseDown={() => {
                                  setActiveView(canView('staff-tracker') ? 'staff-tracker' : 'briefing');
                                  setSearchQuery('');
                                  setIsSearchFocused(false);
                                }}
                                className="w-full text-left px-3 py-2 hover:bg-surface-container-low rounded-xl flex items-center group transition-colors cursor-pointer"
                              >
                                <img src={p.avatar} alt={p.name} className="w-8 h-8 rounded-full mr-3 border border-outline" />
                                <div>
                                  <div className="text-sm font-bold group-hover:text-primary transition-colors">{p.name}</div>
                                  <div className="text-[10px] opacity-60 font-medium uppercase">{p.role.replace('_', ' ')}</div>
                                </div>
                              </button>
                            ))}
                          </div>
                        )}
                        {searchResults.jobs.length === 0 && searchResults.equipment.length === 0 && searchResults.personnel.length === 0 && (
                          <div className="p-6 text-center">
                            <Search className="w-6 h-6 mx-auto opacity-20 mb-2" />
                            <div className="text-sm font-bold opacity-60">No results found</div>
                            <div className="text-[10px] opacity-40 mt-1 uppercase tracking-widest">Try a different term</div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center space-x-2 sm:space-x-6">
                <div className="flex items-center space-x-2 sm:space-x-4 border-outline pl-2 sm:pl-6">

                  {/* ITP TV Portrait Display Icon-Only Quick-Launch (Strictly Admin & ITP Duty In-Charge / Manager only) */}
                  {canLaunchTvDisplay && (
                    <button
                      onClick={() => {
                        haptic('TAP');
                        setShowAlertsPanel(false);
                        setIsSettingsOpen(false);
                        setActiveView('tv-display');
                      }}
                      className="relative p-3 bg-surface-dim hover:bg-surface-container border border-outline hover:border-primary/40 rounded-xl text-on-surface-dim hover:text-primary transition-all active:scale-90 group flex items-center justify-center cursor-pointer"
                      title="Launch ITP TV Portrait Display"
                      aria-label="Launch ITP TV Portrait Display"
                    >
                      <Tv className="w-5 h-5" />
                    </button>
                  )}

                  {/* Mobile Assistant Button (Matched to Bell Button style, non-themed, slow animation) */}
                  <button
                    onClick={() => setIsAIChatOpen(true)}
                    className="lg:hidden relative p-3 bg-surface-dim hover:bg-surface-container border border-outline rounded-xl text-on-surface-dim hover:text-primary transition-all active:scale-90 group flex items-center justify-center"
                    title="Open FMS Assistant"
                  >
                    <div className="relative flex items-center justify-center">
                      <Sparkles className="w-5 h-5 animate-[pulse_10s_cubic-bezier(0.4,0,0.6,1)_infinite]" />
                      <span className="absolute -top-1 -right-1 w-1.5 h-1.5 rounded-full bg-primary animate-[ping_8s_cubic-bezier(0,0,0.2,1)_infinite] opacity-40"></span>
                    </div>
                  </button>

                  <div className="relative" ref={alertsRef}>
                    <button 
                      onClick={() => {
                        setShowAlertsPanel(!showAlertsPanel);
                        if (isSettingsOpen) setIsSettingsOpen(false);
                      }}
                      className={`relative p-3 bg-surface-dim hover:bg-surface-container border border-outline rounded-xl transition-all active:scale-90 group ${showAlertsPanel ? 'text-primary border-primary/40' : 'text-on-surface-dim hover:text-primary'}`}
                    >
                      <Bell className={`w-5 h-5 ${unacknowledgedCount > 0 ? 'animate-bell text-primary' : ''}`} />
                      {unacknowledgedCount > 0 && (
                        <span className="absolute top-2.5 right-2.5 w-4 h-4 bg-error text-white text-[8px] font-black rounded-full border-2 border-surface-dim flex items-center justify-center">
                          {unacknowledgedCount}
                        </span>
                      )}
                    </button>

                        {/* Alerts Dropdown Panel */}
                    {showAlertsPanel && (
                      <>
                        <div className="fixed inset-0 z-[90]" onClick={() => setShowAlertsPanel(false)} />
                        <div className="fixed inset-x-4 top-[calc(var(--header-height)+env(safe-area-inset-top,0px)+8px)] sm:absolute sm:inset-auto sm:right-0 sm:top-auto sm:mt-4 w-auto sm:w-96 max-h-[80dvh] sm:max-h-[500px] bg-surface border border-outline rounded-xl z-[100] overflow-hidden flex flex-col animate-in fade-in slide-in-from-top-4 duration-300">
                          {/* Panel Header */}
                          <div className="px-5 py-3 bg-surface-dim border-b border-outline flex items-center justify-between gap-3">
                            <h3 className="text-[10px] font-black uppercase tracking-widest text-on-surface flex items-center shrink-0">
                              <Bell className="w-3.5 h-3.5 mr-2 text-primary" />
                              Tactical Updates
                              {unacknowledgedCount > 0 && (
                                <span className="ml-2 px-1.5 py-0.5 bg-error text-white text-[8px] font-black rounded-full">
                                  {unacknowledgedCount}
                                </span>
                              )}
                            </h3>
                            <div className="flex items-center gap-1">
                              {/* Mark All Read */}
                              {unacknowledgedCount > 0 && (
                                <button
                                  onClick={async () => {
                                    const unreadIds = userAlerts.filter(a => !a.acknowledged).map(a => a.id);
                                    await acknowledgeAllAlerts(unreadIds);
                                    notify('All notifications marked as read.', 'success');
                                  }}
                                  className="flex items-center justify-center p-2 rounded-lg bg-primary/10 text-primary hover-kinetic-gradient transition-all active:scale-95"
                                  title="Mark all as read"
                                >
                                  <CheckCircle className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {/* Clear All */}
                              {userAlerts.length > 0 && (
                                <button
                                  onClick={async () => {
                                    await clearAllAlerts();
                                    notify('All notifications cleared.', 'info');
                                  }}
                                  className="flex items-center justify-center p-2 rounded-lg bg-error/10 text-error hover:bg-error hover:text-white transition-all active:scale-95"
                                  title="Clear all notifications"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button onClick={() => setShowAlertsPanel(false)} className="p-1.5 rounded-lg text-on-surface-dim hover:text-primary hover:bg-surface-container transition-colors ml-1">
                                <X className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        
                        <div className="flex-1 overflow-y-auto custom-scrollbar">
                          {userAlerts.length === 0 ? (
                            <div className="p-12 text-center">
                              <CheckCircle className="w-10 h-10 text-success opacity-20 mx-auto mb-4" />
                              <p className="text-[9px] font-black uppercase tracking-[0.2em] text-on-surface-dim opacity-40 italic">All Systems Operational</p>
                            </div>
                          ) : (
                            <div className="divide-y divide-outline">
                              {userAlerts.map(alert => (
                                <div 
                                  key={alert.id} 
                                  onClick={() => {
                                    const route = resolveAlertRoute(alert);
                                    setShowAlertsPanel(false);
                                    if (route.requiresFullscreen && !alert.acknowledged) {
                                      setForcedFullScreenAlert(alert);
                                    } else {
                                      if (!alert.acknowledged) {
                                        acknowledgeAlert(alert.id);
                                      }
                                      navigateToAlertTarget(route.targetView, route.flightNumber, route.vehicleId, route.qcForm);
                                    }
                                  }}
                                  className={`p-5 hover:bg-surface-dim transition-colors group relative cursor-pointer ${alert.acknowledged ? 'opacity-40 grayscale' : ''}`}
                                >
                                  <div className="flex justify-between items-start mb-2">
                                    <div className="flex items-center space-x-2">
                                      <div className={`w-1.5 h-1.5 rounded-full ${alert.severity === 'critical' ? 'bg-error' : alert.severity === 'medium' ? 'bg-warning' : 'bg-primary'}`}></div>
                                      <span className="text-[9px] font-black uppercase tracking-widest opacity-60">{alert.severity}</span>
                                    </div>
                                    <span className="text-[9px] font-bold opacity-30">{alert.timestamp}</span>
                                  </div>
                                  <p className="text-[11px] font-bold text-on-surface leading-normal pr-10">{alert.message}</p>
                                  
                                  {(() => {
                                    const isQcAlert = Boolean(alert.alertType && alert.alertType.startsWith('QC_'));
                                    if (isQcAlert) {
                                      const qcVehicle = alert.metadata?.vehicleId || (alert.message.match(/\b((?:RF|HD)-\d+)\b/i)?.[1]?.toUpperCase());
                                      const qcForm = alert.metadata?.qcForm || (alert.alertType === 'QC_REVIEW_REQUIRED' || alert.alertType === 'QC_DEFECT_ALERT' ? 'review' : undefined);
                                      return (
                                        <button
                                          onClick={async (e) => {
                                            e.stopPropagation();
                                            if (!alert.acknowledged) {
                                              await acknowledgeAlert(alert.id);
                                            }
                                            handleOpenQcForm(qcVehicle, qcForm);
                                            setShowAlertsPanel(false);
                                          }}
                                          className="mt-2.5 px-4 py-2 text-white rounded-xl text-[10px] font-black uppercase tracking-[0.15em] transition-all hover:scale-105 active:scale-95 shadow-sm block w-fit kinetic-gradient cursor-pointer"
                                        >
                                          {alert.alertType === 'QC_REVIEW_REQUIRED' || alert.alertType === 'QC_DEFECT_ALERT'
                                            ? `Open QC Review${qcVehicle ? ` (${qcVehicle})` : ''}`
                                            : `Open QC Form${qcVehicle ? ` (${qcVehicle})` : ''}`}
                                        </button>
                                      );
                                    }
                                    const isReplenishRequest = alert.message.toLowerCase().includes('request') && (
                                      alert.message.toLowerCase().includes('replenish') || 
                                      alert.message.toLowerCase().includes('refuel')
                                    );
                                    const canInitiate = isReplenishRequest && [UserRole.DEPOT_OPERATOR, UserRole.DEPOT_MANAGER, UserRole.ADMIN].includes(currentUser?.role);
                                    if (canInitiate) {
                                      const match = alert.message.match(/(?:unit|from|refueller)\s+(RF-\d+)/i) || alert.message.match(/\b(RF-\d+)\b/i);
                                      const vehicleId = match ? match[1].toUpperCase() : null;
                                      if (vehicleId) {
                                        return (
                                          <button
                                            onClick={async (e) => {
                                              e.stopPropagation();
                                              if (!alert.acknowledged) {
                                                await acknowledgeAlert(alert.id);
                                              }
                                              localStorage.setItem('fms_initiate_loading_vehicle', vehicleId);
                                              window.dispatchEvent(new CustomEvent('fms-initiate-loading', { detail: { vehicleId } }));
                                              setActiveView('bridging');
                                              setShowAlertsPanel(false);
                                              notify(`Redirecting to Refueler Loading for unit ${vehicleId}`, 'success');
                                            }}
                                            className="mt-2.5 px-4 py-2 text-white rounded-xl text-[10px] font-black uppercase tracking-[0.15em] transition-all hover:scale-105 active:scale-95 shadow-sm block w-fit kinetic-gradient"
                                          >
                                            Initiate Loading
                                          </button>
                                        );
                                      }
                                    }
                                    return null;
                                  })()}

                                  {!alert.acknowledged && (
                                    <button 
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        acknowledgeAlert(alert.id);
                                      }}
                                      className="absolute right-4 bottom-3.5 flex items-center justify-center p-2 rounded-lg bg-primary/10 text-primary opacity-100 lg:opacity-0 lg:group-hover:opacity-100 transition-all hover-kinetic-gradient active:scale-95"
                                      title="Acknowledge alert"
                                    >
                                      <CheckCircle className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                        
                        {userAlerts.length > 0 && (
                          <div className="p-3 bg-surface-dim/40 border-t border-outline">
                             <p className="text-[8px] font-bold text-center text-on-surface-dim uppercase tracking-[0.2em] opacity-40 italic">Tap any update to open &amp; mark as read</p>
                          </div>
                        )}
                      </div>
                      </>
                    )}
                  </div>

                  <div className="relative" ref={settingsRef}>
                    <div 
                      onClick={() => {
                        setIsSettingsOpen(!isSettingsOpen);
                        if (showAlertsPanel) setShowAlertsPanel(false);
                      }}
                      className={`flex items-center space-x-4 bg-surface-dim p-1.5 pr-5 rounded-xl border transition-all cursor-pointer active:scale-95 group ${isSettingsOpen ? 'border-primary' : 'border-outline hover:border-primary'}`}
                    >
                      <img src={currentUser.avatar} alt="" className="w-9 h-9 rounded-lg border border-surface-container" />
                      <div className="hidden xl:block">
                        <p className="text-[11px] font-black text-on-surface leading-tight tracking-tight uppercase">{currentUser.name}</p>
                        <p className="text-[9px] font-bold text-on-surface-dim opacity-50 uppercase tracking-widest">{currentUser.role.replace('_', ' ')}</p>
                      </div>
                    </div>

                    {/* System Settings Dropdown Panel */}
                    {isSettingsOpen && (
                      <>
                        <div className="fixed inset-0 z-[90]" onClick={() => setIsSettingsOpen(false)} />
                        <div className="fixed inset-x-4 top-[calc(var(--header-height)+env(safe-area-inset-top,0px)+8px)] sm:absolute sm:inset-auto sm:right-0 sm:top-auto sm:mt-4 w-auto sm:w-96 max-h-[85dvh] sm:max-h-[600px] bg-surface border border-outline rounded-xl z-[100] overflow-hidden flex flex-col animate-in fade-in slide-in-from-top-4 duration-300">
                          <div className="px-5 py-4 bg-surface-dim border-b border-outline flex items-center justify-between">
                            <h3 className="text-[10px] font-black uppercase tracking-widest text-on-surface flex items-center">
                              <UserIcon className="w-3.5 h-3.5 mr-2 text-primary" />
                              System Settings
                            </h3>
                            <button onClick={() => setIsSettingsOpen(false)} className="text-on-surface-dim hover:text-primary transition-colors">
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                          
                          <div className="flex-1 overflow-y-auto custom-scrollbar p-5 space-y-5">
                            {/* Appearance Section */}
                            <div className="p-4 bg-surface-dim/40 rounded-[32px] transition-all flex flex-col space-y-3">
                              <div className="flex items-center space-x-3">
                                <div className={`p-2.5 rounded-lg transition-all ${theme === 'light' ? 'bg-warning/10 text-warning' : theme === 'black' ? 'bg-primary/10 text-on-surface' : 'bg-primary/10 text-primary'}`}>
                                  {theme === 'light' && <Sun className="w-4 h-4" />}
                                  {theme === 'dark' && <Moon className="w-4 h-4" />}
                                  {theme === 'black' && <Eclipse className="w-4 h-4" />}
                                </div>
                                <div>
                                  <h4 className="text-[11px] font-black text-on-surface uppercase tracking-tight">Appearance</h4>
                                  <p className="text-[9px] font-bold text-on-surface-dim opacity-50">Select application theme</p>
                                </div>
                              </div>
                              <div className="grid grid-cols-3 gap-2 bg-surface-container-low p-1 rounded-2xl border border-outline">
                                <button
                                  onClick={() => setTheme('light')}
                                  className={`py-1.5 rounded-xl text-[9px] font-black uppercase tracking-wider transition-all flex items-center justify-center space-x-1.5 ${theme === 'light' ? 'bg-surface-container-lowest text-on-surface shadow-sm border border-outline' : 'text-on-surface-dim hover:text-on-surface'}`}
                                >
                                  <Sun className="w-3.5 h-3.5" />
                                  <span>Light</span>
                                </button>
                                <button
                                  onClick={() => setTheme('dark')}
                                  className={`py-1.5 rounded-xl text-[9px] font-black uppercase tracking-wider transition-all flex items-center justify-center space-x-1.5 ${theme === 'dark' ? 'bg-surface-container-lowest text-on-surface shadow-sm border border-outline' : 'text-on-surface-dim hover:text-on-surface'}`}
                                >
                                  <Moon className="w-3.5 h-3.5" />
                                  <span>Dark</span>
                                </button>
                                <button
                                  onClick={() => setTheme('black')}
                                  className={`py-1.5 rounded-xl text-[9px] font-black uppercase tracking-wider transition-all flex items-center justify-center space-x-1.5 ${theme === 'black' ? 'bg-surface-container-lowest text-on-surface shadow-sm border border-outline' : 'text-on-surface-dim hover:text-on-surface'}`}
                                >
                                  <Eclipse className="w-3.5 h-3.5" />
                                  <span>Black</span>
                                </button>
                              </div>
                            </div>

                            {/* Native Web Push Notifications Section */}
                            <div className="p-4 bg-surface-dim/40 rounded-[32px] flex items-center justify-between hover:scale-[1.02] transition-all duration-300">
                                <div className="flex items-center space-x-3 text-left">
                                  <div className={`p-2.5 rounded-lg transition-all ${isPushSubscribed ? 'bg-success/10 text-success' : 'bg-primary/10 text-primary'}`}>
                                    <BellRing className="w-4 h-4" />
                                  </div>
                                  <div>
                                    <h4 className="text-[11px] font-black text-on-surface uppercase tracking-tight">
                                      Push Alerts
                                    </h4>
                                    <p className="text-[9px] font-bold text-on-surface-dim opacity-50">
                                      {isPushSubscribed ? 'Delivering when app is closed' : 'Receive lock screen alerts'}
                                    </p>
                                  </div>
                                </div>
                                <button
                                  disabled={isPushLoading}
                                  onClick={handleTogglePushNotifications}
                                  className={`px-3.5 py-1.5 rounded-xl text-[9px] font-black uppercase tracking-wider transition-all active:scale-95 flex items-center gap-1.5 ${
                                    isPushSubscribed
                                      ? 'bg-success/15 text-success border border-success/30 hover:bg-error/10 hover:text-error hover:border-error/30'
                                      : 'kinetic-gradient text-white shadow-premium hover:scale-105'
                                  }`}
                                >
                                  {isPushLoading ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : isPushSubscribed ? (
                                    <>
                                      <CheckCircle className="w-3 h-3" />
                                      Enabled
                                    </>
                                  ) : (
                                    'ENABLE'
                                  )}
                                </button>
                            </div>

                            {/* Location Services Toggle */}
                            <div className="p-4 bg-surface-dim/40 rounded-[32px] flex items-center justify-between hover:scale-[1.02] transition-all duration-300">
                                <div className="flex items-center space-x-3 text-left">
                                  <div className={`p-2.5 rounded-lg transition-all ${isTrackingLocation ? 'bg-success/10 text-success' : 'bg-primary/10 text-primary'}`}>
                                    <MapPin className="w-4 h-4" />
                                  </div>
                                  <div>
                                    <h4 className="text-[11px] font-black text-on-surface uppercase tracking-tight">Location Services</h4>
                                    <p className="text-[9px] font-bold text-on-surface-dim opacity-50">
                                      {isTrackingLocation ? 'Airfield positioning active' : isRequestingLocation ? 'Waiting for GPS fix...' : locPermissionState === 'denied' ? 'Blocked in device settings - tap to fix' : 'Airfield positioning disabled'}
                                    </p>
                                  </div>
                                </div>
                                <button
                                  onClick={() => {
                                    if (isTrackingLocation || isRequestingLocation) {
                                      stopLocationTracking();
                                      haptic('TOGGLE');
                                    } else {
                                      startLocationTracking();
                                      haptic('TOGGLE');
                                    }
                                  }}
                                  className={`relative w-11 h-6 rounded-full transition-all duration-300 ${isTrackingLocation ? 'bg-success' : isRequestingLocation ? 'bg-warning/60' : 'bg-outline/40'}`}
                                >
                                  <div className={`absolute top-0.5 w-5 h-5 bg-white rounded-full shadow-md transition-all duration-300 ${isTrackingLocation ? 'left-[22px]' : 'left-0.5'}`} />
                                </button>
                            </div>

                            {/* Keep Screen Awake Toggle (prevents phone lock pausing GPS in cab) */}
                            <div className="p-4 bg-surface-dim/40 rounded-[32px] flex items-center justify-between hover:scale-[1.02] transition-all duration-300">
                                <div className="flex items-center space-x-3 text-left">
                                  <div className={`p-2.5 rounded-lg transition-all ${keepAwake.isEnabled ? 'bg-amber-500/15 text-amber-400' : 'bg-primary/10 text-primary'}`}>
                                    <Sun className="w-4 h-4" />
                                  </div>
                                  <div>
                                    <h4 className="text-[11px] font-black text-on-surface uppercase tracking-tight">Keep Screen Awake</h4>
                                    <p className="text-[9px] font-bold text-on-surface-dim opacity-50">
                                      {!keepAwake.supported
                                        ? 'Not supported on this browser'
                                        : keepAwake.isEnabled
                                          ? 'Screen stays on for continuous GPS'
                                          : 'Prevent sleep while tracking in cab'}
                                    </p>
                                  </div>
                                </div>
                                <button
                                  disabled={!keepAwake.supported}
                                  onClick={() => {
                                    keepAwake.toggle();
                                    haptic('TOGGLE');
                                  }}
                                  className={`relative w-11 h-6 rounded-full transition-all duration-300 disabled:opacity-30 disabled:cursor-not-allowed ${keepAwake.isEnabled ? 'bg-amber-500' : 'bg-outline/40'}`}
                                >
                                  <div className={`absolute top-0.5 w-5 h-5 bg-white rounded-full shadow-md transition-all duration-300 ${keepAwake.isEnabled ? 'left-[22px]' : 'left-0.5'}`} />
                                </button>
                            </div>

                            {/* Haptic Feedback Toggle */}
                            <div className="p-4 bg-surface-dim/40 rounded-[32px] flex items-center justify-between hover:scale-[1.02] transition-all duration-300">
                                <div className="flex items-center space-x-3 text-left">
                                  <div className={`p-2.5 rounded-lg transition-all ${hapticEnabled ? 'bg-success/10 text-success' : 'bg-primary/10 text-primary'}`}>
                                    <Smartphone className="w-4 h-4" />
                                  </div>
                                  <div>
                                    <h4 className="text-[11px] font-black text-on-surface uppercase tracking-tight">Haptic Feedback</h4>
                                    <p className="text-[9px] font-bold text-on-surface-dim opacity-50">
                                      {hapticEnabled ? 'Vibration active' : 'Vibration disabled'}
                                    </p>
                                  </div>
                                </div>
                                <button
                                  onClick={() => {
                                    const next = !hapticEnabled;
                                    setHapticEnabledState(next);
                                    setHapticEnabled(next);
                                    if (next) haptic('TAP');
                                  }}
                                  className={`relative w-11 h-6 rounded-full transition-all duration-300 ${hapticEnabled ? 'bg-success' : 'bg-outline/40'}`}
                                >
                                  <div className={`absolute top-0.5 w-5 h-5 bg-white rounded-full shadow-md transition-all duration-300 ${hapticEnabled ? 'left-[22px]' : 'left-0.5'}`} />
                                </button>
                            </div>

                            {/* Reduced Motion Toggle */}
                            <div className="p-4 bg-surface-dim/40 rounded-[32px] flex items-center justify-between hover:scale-[1.02] transition-all duration-300">
                                <div className="flex items-center space-x-3 text-left">
                                  <div className={`p-2.5 rounded-lg transition-all bg-primary/10 text-primary`}>
                                    <RefreshCw className="w-4 h-4" />
                                  </div>
                                  <div>
                                    <h4 className="text-[11px] font-black text-on-surface uppercase tracking-tight">Reduced Motion</h4>
                                    <p className="text-[9px] font-bold text-on-surface-dim opacity-50">
                                      {reducedMotionEnabled ? 'Animations minimized' : 'Full animations'}
                                    </p>
                                  </div>
                                </div>
                                <button
                                  onClick={() => {
                                    const next = !reducedMotionEnabled;
                                    setReducedMotionState(next);
                                    setReducedMotion(next);
                                    haptic('TOGGLE');
                                  }}
                                  className={`relative w-11 h-6 rounded-full transition-all duration-300 ${reducedMotionEnabled ? 'bg-success' : 'bg-outline/40'}`}
                                >
                                  <div className={`absolute top-0.5 w-5 h-5 bg-white rounded-full shadow-md transition-all duration-300 ${reducedMotionEnabled ? 'left-[22px]' : 'left-0.5'}`} />
                                </button>
                            </div>

                            {/* Install FMS button if not installed */}
                            {!isInstalled && (
                              <button
                                onClick={handleInstallApp}
                                className="w-full p-4 bg-primary/10 hover:bg-primary/20 text-primary border border-outline hover:border-primary rounded-2xl flex items-center justify-between transition-all active:scale-[0.98] group"
                              >
                                <div className="flex items-center space-x-3 text-left">
                                  <div className="p-2.5 rounded-lg bg-primary/20 text-primary">
                                    <Download className="w-4 h-4" />
                                  </div>
                                  <div>
                                    <h4 className="text-[11px] font-black uppercase tracking-tight">Install FMS App</h4>
                                    <p className="text-[9px] font-bold text-on-surface-dim opacity-60">Add to your home screen or desktop</p>
                                  </div>
                                </div>
                                <div className="text-[10px] font-black uppercase tracking-widest text-primary opacity-80 group-hover:translate-x-0.5 transition-transform">
                                Install &rarr;
                                </div>
                              </button>
                            )}

                            {/* User Profile Summary */}
                            <div className="pt-5 border-t border-outline">
                              <div className="flex items-center space-x-3">
                                <img src={currentUser.avatar} alt="" className="w-10 h-10 rounded-xl border border-primary/20 shadow-md" />
                                <div>
                                  <p className="text-[8px] font-black text-on-surface-dim uppercase tracking-widest opacity-40 mb-0.5">Authenticated User</p>
                                  <h4 className="text-xs font-[900] text-on-surface tracking-tight uppercase leading-none">{currentUser.name}</h4>
                                  <p className="text-[9px] font-bold text-primary opacity-80 mt-1 uppercase tracking-tighter">{currentUser.role.replace('_', ' ')}</p>
                                </div>
                              </div>
                            </div>
                          </div>

                          <div className="p-4 bg-surface-dim/40 border-t border-outline">
                             {needsSignature && (
                               <button
                                 onClick={() => { setIsSettingsOpen(false); setSigModalMode(hasMySignature ? 'update' : 'enroll'); }}
                                 className="w-full mb-2 py-2.5 bg-surface-container border border-outline text-on-surface hover:text-primary hover:border-primary text-[9px] font-black uppercase tracking-[0.2em] rounded-xl transition-all"
                               >
                                 {hasMySignature ? 'Update My Signature' : 'Set Up My Signature'}
                               </button>
                             )}
                             <button 
                              onClick={() => {
                                setIsSettingsOpen(false);
                                wrappedLogout();
                              }}
                              className="w-full py-2.5 bg-surface-container border border-outline text-on-surface hover:text-error hover:border-error text-[9px] font-black uppercase tracking-[0.2em] rounded-xl transition-all"
                             >
                               Secure Logout
                             </button>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </header>
            </div>

            {/* Push Notification Opt-in Prompt Banner */}
            {showPushBanner && !isPushSubscribed && currentUser && (
              <div className="mx-4 sm:mx-6 mt-3 p-3 sm:p-3.5 rounded-2xl bg-gradient-to-r from-primary/15 via-surface-container to-amber-500/10 border border-primary/30 flex items-center justify-between gap-3 shadow-lg animate-in fade-in slide-in-from-top-2 duration-300">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-primary/20 text-primary flex items-center justify-center shrink-0">
                    <BellRing className="w-4 h-4 animate-pulse" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-black uppercase tracking-tight text-on-surface">Enable Flight & Fuel Alerts</div>
                    <div className="text-[10px] text-on-surface-dim truncate">Receive fuel requests and flight alerts on your lock screen even when app is closed.</div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleEnablePushFromBanner}
                    disabled={isPushLoading}
                    className="px-3.5 py-1.5 rounded-xl kinetic-gradient text-white text-[10px] font-black uppercase tracking-wider shadow-premium hover:scale-105 active:scale-95 transition-all cursor-pointer flex items-center gap-1.5"
                  >
                    {isPushLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <CheckCircle className="w-3 h-3" />}
                    <span>Enable</span>
                  </button>
                  <button
                    type="button"
                    onClick={dismissPushBanner}
                    className="p-2 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-on-surface-dim hover:text-on-surface hover:bg-surface-container-high transition-colors cursor-pointer"
                    title="Dismiss"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            <PredictiveBackWrapper
              activeView={activeView}
              setActiveView={setActiveView}
              renderContent={renderContent}
            >
              <div 
                key={activeView} 
                className="w-full min-h-full"
                style={{
                  filter: blurAmount > 0 ? `blur(${blurAmount}px)` : 'none',
                  transition: pullingRef.current ? 'none' : 'filter 0.3s ease'
                }}
              >
                {renderContent()}
              </div>
            </PredictiveBackWrapper>
          </main>

          {/* Bottom Navigation */}
          {(() => {
            const isFieldStaff = currentUser && [
              UserRole.ITP_OPERATOR,
              UserRole.ITP_OFFICER,
              UserRole.ITP_HD_OPERATOR,
              UserRole.ITP_SUPERVISOR,
            ].includes(currentUser.role);

            const activeDate = selectedBriefingDate || serverTimeService.getServerDate();

            const isTimeInActiveShift = (timeStr?: string): boolean => {
              if (!selectedBriefingShift || !timeStr || !/^\d{1,2}:\d{2}/.test(timeStr.trim())) return true;
              const [h, m] = timeStr.trim().split(':').map(Number);
              if (isNaN(h) || isNaN(m)) return true;
              const mins = h * 60 + m;
              if (selectedBriefingShift === 'Morning') return mins >= 7 * 60 + 30 && mins <= 16 * 60;
              if (selectedBriefingShift === 'Evening') return mins >= 15 * 60 && mins <= 23 * 60 + 30;
              if (selectedBriefingShift === 'Night') return mins >= 22 * 60 + 30 || mins <= 8 * 60 + 30;
              return true;
            };

            // Identify flights already completed in flightLogs on activeDate
            const completedTodaySet = new Set<string>();
            (flightLogs || []).forEach((log: any) => {
              if (!log || log.status !== 'COMPLETED' || !log.flightNumber) return;
              const logDate = log.operationalDate
                ? String(log.operationalDate).split('T')[0]
                : (log.timestampFinalEnd ? String(log.timestampFinalEnd).split('T')[0] : (log.timestampStart ? String(log.timestampStart).split('T')[0] : ''));
              if (logDate && logDate !== activeDate) return;
              completedTodaySet.add(String(log.flightNumber).replace(/\s+/g, '').toUpperCase());
            });

            // Identify flights currently marked NO_FUEL on activeDate
            const latestDispatchByFlight = new Map<string, { type: string; ts: number }>();
            (alerts || []).forEach((a: Alert) => {
              if (!a || !['REQUEST_FUELING', 'NO_FUEL', 'ALERT_CANCELLED'].includes(a.alertType || '')) return;
              const aDate = a.flightDate || (a.timestamp && a.timestamp.length > 10 ? a.timestamp.split('T')[0] : '');
              if (aDate && aDate !== activeDate) return;
              const flt = (a.flightNumber || a.metadata?.flightNumber || '').replace(/\s+/g, '').toUpperCase();
              if (!flt) return;
              const ts = a.timestamp ? new Date(a.timestamp).getTime() : 0;
              const prev = latestDispatchByFlight.get(flt);
              if (!prev || ts >= prev.ts) {
                latestDispatchByFlight.set(flt, { type: a.alertType || '', ts });
              }
            });

            const matchesUser = (j: FlightJob) => {
              if (!isFieldStaff || !currentUser) return true;
              const uid = (currentUser.id || '').toLowerCase();
              const uname = (currentUser.name || '').toLowerCase();
              const assignedTo = (j.assignedTo || '').toLowerCase();
              const assignedOfficer = (j.assignedOfficer || '').toLowerCase();
              return (
                (uid && (assignedTo === uid || assignedOfficer === uid)) ||
                (uname && (assignedTo === uname || assignedOfficer === uname))
              );
            };

            const seenPendingFlights = new Set<string>();
            const seenActiveFlights = new Set<string>();

            (flightJobs || []).forEach((j: FlightJob) => {
              if (!j || !j.flightNumber) return;
              const statusUpper = String(j.status || '').toUpperCase();
              if (statusUpper === 'CANCELLED' || statusUpper === 'COMPLETED') return;
              const jDate = j.date ? String(j.date).split('T')[0] : '';
              if (jDate && jDate !== activeDate) return;
              if (!matchesUser(j)) return;

              const flt = String(j.flightNumber).replace(/\s+/g, '').toUpperCase();
              if (completedTodaySet.has(flt)) return;

              if (statusUpper === 'IN_PROGRESS') {
                seenActiveFlights.add(flt);
                return;
              }

              if (statusUpper === 'PENDING') {
                if (!isTimeInActiveShift(j.std || j.eta || j.sta)) return;
                if (latestDispatchByFlight.get(flt)?.type === 'NO_FUEL') return;
                seenPendingFlights.add(flt);
              }
            });

            const activeJobCount = seenActiveFlights.size;
            const pendingTaskCount = seenPendingFlights.size;

            return (
              <BottomNav 
                user={currentUser!} 
                activeView={activeView} 
                setActiveView={setActiveView}
                unreadAlerts={unacknowledgedCount}
                activeJobs={activeJobCount}
                pendingTasks={pendingTaskCount}
                onMenuClick={() => {
                  haptic('NAV_TAP');
                  setIsMobileMenuOpen(true);
                }}
                isVisible={showHeader && !isKeyboardVisible}
                onSettingsClick={() => {
                  haptic('NAV_TAP');
                  if (currentUser?.role === UserRole.ADMIN) {
                    setActiveView('admin');
                  } else {
                    setIsSettingsOpen(true);
                  }
                }}
                onLogout={wrappedLogout}
                theme={theme}
                onThemeToggle={() => {
                  haptic('NAV_TAP');
                  setTheme(prev => prev === 'light' ? 'dark' : prev === 'dark' ? 'black' : 'light');
                }}
              />
            );
          })()}
        </div>
        
        {/* Mobile Overlay */}
        <div 
          className={`fixed inset-0 bg-primary/40 backdrop-blur-sm z-50 lg:hidden transition-opacity duration-300 ease-out transform-gpu ${
            isMobileMenuOpen 
              ? 'opacity-100 pointer-events-auto' 
              : 'opacity-0 pointer-events-none'
          }`}
          onClick={() => {
            haptic('NAV_TAP');
            setIsMobileMenuOpen(false);
          }}
        />

        {/* Install toast is now handled by NotificationContext.notifyWithAction() */}

        {/* iOS PWA Install Guide Modal */}
        {showIOSGuide && (
          <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/40 backdrop-blur-md animate-in fade-in duration-300">
            <div className="bg-surface border border-outline rounded-[32px] p-6 w-full max-w-sm max-h-[90dvh] overflow-y-auto shadow-premium flex flex-col items-center text-center animate-in slide-in-from-bottom-2 duration-400">
              <div className="w-12 h-12 bg-primary/10 text-primary rounded-2xl flex items-center justify-center mb-4">
                <Smartphone className="w-6 h-6" />
              </div>
              
              <h3 className="text-xs font-black uppercase tracking-widest text-on-surface">Install on iOS Safari</h3>
              <p className="text-[10px] font-bold text-on-surface-dim opacity-60 mt-2 leading-relaxed">
                Follow these simple steps to install the FMS App on your iPhone or iPad:
              </p>
              
              <div className="w-full space-y-4 my-6 text-left border-t border-b border-outline/40 py-5">
                <div className="flex items-center space-x-3 text-[10px] font-bold text-on-surface-dim">
                  <div className="w-6 h-6 rounded-full bg-surface-dim flex items-center justify-center text-[9px] font-black text-primary border border-outline">1</div>
                  <p className="flex-1">Tap the Safari <strong className="text-primary uppercase tracking-wider">Share</strong> button <Share2 className="w-3.5 h-3.5 inline ml-1 text-primary" /> in the toolbar.</p>
                </div>
                <div className="flex items-center space-x-3 text-[10px] font-bold text-on-surface-dim">
                  <div className="w-6 h-6 rounded-full bg-surface-dim flex items-center justify-center text-[9px] font-black text-primary border border-outline">2</div>
                  <p className="flex-1">Scroll down the share list and tap <strong className="text-primary uppercase tracking-wider">Add to Home Screen</strong>.</p>
                </div>
                <div className="flex items-center space-x-3 text-[10px] font-bold text-on-surface-dim">
                  <div className="w-6 h-6 rounded-full bg-surface-dim flex items-center justify-center text-[9px] font-black text-primary border border-outline">3</div>
                  <p className="flex-1">Tap <strong className="text-primary uppercase tracking-wider">Add</strong> in the top-right corner.</p>
                </div>
              </div>
              
              <button 
                onClick={() => setShowIOSGuide(false)}
                className="w-full py-3 kinetic-gradient text-white text-[9px] font-black uppercase tracking-[0.2em] rounded-xl shadow-lg active:scale-95 transition-all"
              >
                Got It
              </button>
            </div>
          </div>
        )}

        {/* macOS PWA Install Guide Modal */}
        {showMacGuide && (
          <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/40 backdrop-blur-md animate-in fade-in duration-300">
            <div className="bg-surface border border-outline rounded-[32px] p-6 w-full max-w-sm max-h-[90dvh] overflow-y-auto shadow-premium flex flex-col items-center text-center animate-in slide-in-from-bottom-2 duration-400">
              <div className="w-12 h-12 bg-primary/10 text-primary rounded-2xl flex items-center justify-center mb-4">
                <Laptop className="w-6 h-6" />
              </div>
              
              <h3 className="text-xs font-black uppercase tracking-widest text-on-surface">Install on macOS Safari</h3>
              <p className="text-[10px] font-bold text-on-surface-dim opacity-60 mt-2 leading-relaxed">
                Add FMS to your Dock to use it as a standalone app:
              </p>
              
              <div className="w-full space-y-4 my-6 text-left border-t border-b border-outline/40 py-5">
                <div className="flex items-center space-x-3 text-[10px] font-bold text-on-surface-dim">
                  <div className="w-6 h-6 rounded-full bg-surface-dim flex items-center justify-center text-[9px] font-black text-primary border border-outline">1</div>
                  <p className="flex-1">Open the <strong className="text-primary uppercase tracking-wider">File</strong> menu in Safari's top menu bar.</p>
                </div>
                <div className="flex items-center space-x-3 text-[10px] font-bold text-on-surface-dim">
                  <div className="w-6 h-6 rounded-full bg-surface-dim flex items-center justify-center text-[9px] font-black text-primary border border-outline">2</div>
                  <p className="flex-1">Click <strong className="text-primary uppercase tracking-wider">Add to Dock...</strong></p>
                </div>
                <div className="flex items-center space-x-3 text-[10px] font-bold text-on-surface-dim">
                  <div className="w-6 h-6 rounded-full bg-surface-dim flex items-center justify-center text-[9px] font-black text-primary border border-outline">3</div>
                  <p className="flex-1">Confirm by clicking <strong className="text-primary uppercase tracking-wider">Add</strong> in the dialog.</p>
                </div>
              </div>
              
              <button 
                onClick={() => setShowMacGuide(false)}
                className="w-full py-3 kinetic-gradient text-white text-[9px] font-black uppercase tracking-[0.2em] rounded-xl shadow-lg active:scale-95 transition-all"
              >
                Got It
              </button>
            </div>
          </div>
        )}

        {/* General Browser PWA Install Guide Modal */}
        {showOtherGuide && (
          <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/40 backdrop-blur-md animate-in fade-in duration-300">
            <div className="bg-surface border border-outline rounded-[32px] p-6 w-full max-w-sm max-h-[90dvh] overflow-y-auto shadow-premium flex flex-col items-center text-center animate-in slide-in-from-bottom-2 duration-400">
              <div className="w-12 h-12 bg-primary/10 text-primary rounded-2xl flex items-center justify-center mb-4">
                <Globe className="w-6 h-6" />
              </div>
              
              <h3 className="text-xs font-black uppercase tracking-widest text-on-surface">Install FMS App</h3>
              <p className="text-[10px] font-bold text-on-surface-dim opacity-60 mt-2 leading-relaxed">
                Add FMS to your desktop or home screen manually:
              </p>
              
              <div className="w-full space-y-4 my-6 text-left border-t border-b border-outline/40 py-5">
                <div className="flex items-center space-x-3 text-[10px] font-bold text-on-surface-dim">
                  <div className="w-6 h-6 rounded-full bg-surface-dim flex items-center justify-center text-[9px] font-black text-primary border border-outline">1</div>
                  <p className="flex-1">Look at your browser's <strong className="text-primary uppercase tracking-wider">Address Bar</strong> (top right).</p>
                </div>
                <div className="flex items-center space-x-3 text-[10px] font-bold text-on-surface-dim">
                  <div className="w-6 h-6 rounded-full bg-surface-dim flex items-center justify-center text-[9px] font-black text-primary border border-outline">2</div>
                  <p className="flex-1">Click the <strong className="text-primary uppercase tracking-wider">Install icon</strong> (a monitor icon with an arrow, or a '+' symbol).</p>
                </div>
                <div className="flex items-center space-x-3 text-[10px] font-bold text-on-surface-dim">
                  <div className="w-6 h-6 rounded-full bg-surface-dim flex items-center justify-center text-[9px] font-black text-primary border border-outline">3</div>
                  <p className="flex-1">Alternatively, open the browser menu and select <strong className="text-primary uppercase tracking-wider">Save and Share &gt; Install page as app</strong>.</p>
                </div>
              </div>
              
              <button 
                onClick={() => setShowOtherGuide(false)}
                className="w-full py-3 kinetic-gradient text-white text-[9px] font-black uppercase tracking-[0.2em] rounded-xl shadow-lg active:scale-95 transition-all"
              >
                Got It
              </button>
            </div>
          </div>
        )}

        {/* Floating ASK AI Assistant Button (Desktop Only - Matched to Alert/Header button style) */}
        <button
          onClick={() => setIsAIChatOpen(true)}
          className="hidden lg:flex fixed bottom-6 right-6 z-[120] items-center space-x-2.5 px-4 py-3 bg-surface-dim/90 hover:bg-surface-container border border-outline hover:border-primary/40 rounded-2xl shadow-premium backdrop-blur-xl text-on-surface-dim hover:text-primary hover:scale-105 active:scale-95 transition-all duration-200 group"
          title="Open FMS Assistant"
        >
          <div className="relative flex items-center justify-center">
            <Sparkles className="w-5 h-5 text-primary group-hover:scale-110 transition-transform animate-[pulse_10s_cubic-bezier(0.4,0,0.6,1)_infinite]" />
            <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-primary animate-[ping_8s_cubic-bezier(0,0,0.2,1)_infinite] opacity-50"></span>
          </div>
          <span className="text-xs font-black uppercase tracking-wider hidden sm:inline text-on-surface group-hover:text-primary transition-colors">ASK</span>
        </button>

        {/* FMS Generative AI Assistant Chatbot Modal */}
        {isAIChatOpen && (
          <Suspense fallback={null}>
            <AIChatModal
              isOpen={isAIChatOpen}
              onClose={() => setIsAIChatOpen(false)}
              onNavigate={(view) => setActiveView(view as any)}
              initialQuery={aiInitialQuery}
              user={currentUser}
            />
          </Suspense>
        )}

        {/* Priority Full-Screen Beeping Alert Overlay */}
        {fullScreenAlert && (
          <FullScreenAlert 
            key={fullScreenAlert.id}
            alert={fullScreenAlert} 
            onAcknowledge={(alertId) => {
              setForcedFullScreenAlert(null);
              setPendingFullscreenIntent(null);
              if (alertId) {
                void acknowledgeAlert(alertId, currentUser?.name);
              }
              // Auto-acknowledge any older unacknowledged fullscreen alerts for this user
              // so previous stale alerts never stack up one-by-one after acknowledging the latest one
              const olderIds = unacknowledgedFullscreenAlerts
                .filter(a => a.id !== alertId)
                .map(a => a.id);
              if (olderIds.length > 0) {
                void acknowledgeAllAlerts(olderIds);
              }
            }}
          />
        )}

        {sigModalMode && !showLocationPrompt && (
          <SignatureEnrollmentModal
            staffId={currentUser.id}
            staffName={currentUser.name}
            designation={currentUser.designation}
            mode={sigModalMode}
            initialSignature={sigModalMode === 'update' ? mySignatureImg : null}
            onClose={() => {
              if (sigModalMode === 'enroll') {
                setSigPromptDismissed(true);
                try { sessionStorage.setItem('fms_sig_prompt_dismissed', '1'); } catch {}
              }
              setSigModalMode(null);
            }}
            onSaved={() => setSigModalMode(null)}
          />
        )}

        {/* QR phone-camera deep link (/?eq=RF-04): claims the unit once logged in */}
        <EquipmentDeepLinkHandler user={currentUser} />

        {/* Airfield Location Sharing Prompt Modal for all logged in staff */}
        <LocationPromptModal 
          isOpen={showLocationPrompt}
          onAllow={startLocationTracking}
          onDismiss={dismissLocationPrompt}
          isLoading={isRequestingLocation}
          permissionState={locPermissionState}
          errorMessage={locationError}
        />

      </div>
  );
};

export default App;
