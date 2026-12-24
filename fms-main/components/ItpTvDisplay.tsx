import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Tv,
  Maximize2,
  Minimize2,
  X,
  Pause,
  Play,
  RefreshCw,
  Zap,
  Plane,
  Droplet,
  Wind,
  CloudSun,
  Sun,
  Cloud,
  CloudRain,
  CloudLightning,
  Eye,
  Clock,
  ShieldAlert,
  Truck,
  CheckCircle2,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Layers,
  Monitor,
  SlidersHorizontal,
  Filter,
  Users,
  ArrowDownUp,
  BookOpen,
  Minus,
  Plus,
  Check,
} from 'lucide-react';
import { User, EquipmentStatus } from '../types';
import { BriefingShift, useOperationalData } from '../context/OperationalDataContext';
import { useServerClock } from '../hooks/useServerClock';
import { useViaWeather } from '../hooks/useViaWeather';
import { useItpTvData, TvIntlFlight, TvDomFlight, TvFlightStatus } from '../hooks/useItpTvData';
import { equipmentBadgeSoftClass } from '../utils/equipmentColors';
import { canAccessItpTvDisplay } from '../utils/navigation';
import { Logo } from './Logo';
import { AirlineTailLogo } from './AirlineTailLogo';

type TvLayoutMode = 'SPLIT' | 'AUTO_CYCLE' | 'INTL' | 'DOM' | 'FLEET';
type TvThemeMode = 'dark_ops' | 'daylight' | 'pitch_black';
type TvDensityMode = 'compact' | 'standard' | 'large';
type TvScrollMode = 'SCROLL' | 'PAGED';
type CyclePageId = 'INTL' | 'DOM' | 'FLEET';

interface CyclePageSetting {
  enabled: boolean;
  durationSec: number;
}

type CycleConfig = Record<CyclePageId, CyclePageSetting>;

const CYCLE_PAGE_ORDER: CyclePageId[] = ['INTL', 'DOM', 'FLEET'];
const CYCLE_PAGE_LABELS: Record<CyclePageId, string> = {
  INTL: 'International',
  DOM: 'Domestic',
  FLEET: 'Fleet & QC',
};

const DEFAULT_CYCLE_CONFIG: CycleConfig = {
  INTL: { enabled: true, durationSec: 20 },
  DOM: { enabled: true, durationSec: 15 },
  FLEET: { enabled: true, durationSec: 12 },
};

interface ItpTvDisplayProps {
  user: User;
  onExit: () => void;
}

const fmtCompactL = (n: number): string => {
  if (!n || n <= 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(Math.round(n));
};

const fmtExactNum = (n: number): string => {
  return Math.round(n || 0).toLocaleString('en-US');
};

/**
 * Smooth vertical auto-scroll loop for wall-mounted FIDS displays:
 * Pauses at top -> smoothly scrolls to bottom -> pauses at bottom -> resets cleanly to top -> repeats.
 */
function useAutoScrollLoop(
  containerRef: React.RefObject<HTMLDivElement | null>,
  enabled: boolean,
  isPaused: boolean,
  resetKey: string,
  onCycleComplete?: () => void,
  pxPerSecond: number = 28
) {
  const [scrollPct, setScrollPct] = useState(0);
  const [hasOverflow, setHasOverflow] = useState(false);
  const onCycleRef = useRef(onCycleComplete);
  onCycleRef.current = onCycleComplete;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.scrollTop = 0;
    setScrollPct(0);
  }, [containerRef, resetKey, enabled]);

  useEffect(() => {
    if (!enabled) {
      setScrollPct(0);
      setHasOverflow(false);
      return;
    }

    let rafId = 0;
    let lastTs = performance.now();
    let phase: 'PAUSE_TOP' | 'SCROLLING' | 'PAUSE_BOTTOM' = 'PAUSE_TOP';
    let phaseElapsedMs = 0;
    let virtualScrollTop = containerRef.current?.scrollTop || 0;
    let userHovering = false;

    const el = containerRef.current;
    const onEnter = () => { userHovering = true; };
    const onLeave = () => {
      userHovering = false;
      if (el) virtualScrollTop = el.scrollTop;
    };
    const onManualScroll = () => {
      if (userHovering && el) {
        virtualScrollTop = el.scrollTop;
        const maxS = Math.max(0, el.scrollHeight - el.clientHeight);
        setScrollPct(maxS > 0 ? Math.min(100, Math.round((el.scrollTop / maxS) * 100)) : 0);
      }
    };

    if (el) {
      el.addEventListener('mouseenter', onEnter);
      el.addEventListener('mouseleave', onLeave);
      el.addEventListener('scroll', onManualScroll, { passive: true });
    }

    const TOP_PAUSE_MS = 2600;
    const BOTTOM_PAUSE_MS = 3200;
    const NO_OVERFLOW_CYCLE_MS = 12000;

    const tick = (now: number) => {
      const dtMs = Math.min(100, Math.max(0, now - lastTs));
      lastTs = now;

      const node = containerRef.current;
      if (node && !isPaused && !userHovering) {
        const maxScroll = Math.max(0, node.scrollHeight - node.clientHeight);
        const overflowing = maxScroll > 4;
        setHasOverflow(prev => (prev !== overflowing ? overflowing : prev));

        if (!overflowing) {
          phaseElapsedMs += dtMs;
          setScrollPct(Math.min(100, Math.round((phaseElapsedMs / NO_OVERFLOW_CYCLE_MS) * 100)));
          if (phaseElapsedMs >= NO_OVERFLOW_CYCLE_MS) {
            phaseElapsedMs = 0;
            onCycleRef.current?.();
          }
        } else if (phase === 'PAUSE_TOP') {
          phaseElapsedMs += dtMs;
          if (phaseElapsedMs >= TOP_PAUSE_MS) {
            phase = 'SCROLLING';
            phaseElapsedMs = 0;
            virtualScrollTop = node.scrollTop;
          }
        } else if (phase === 'SCROLLING') {
          virtualScrollTop += (pxPerSecond * dtMs) / 1000;
          if (virtualScrollTop >= maxScroll) {
            virtualScrollTop = maxScroll;
            node.scrollTop = maxScroll;
            setScrollPct(100);
            phase = 'PAUSE_BOTTOM';
            phaseElapsedMs = 0;
          } else {
            node.scrollTop = virtualScrollTop;
            setScrollPct(Math.min(100, Math.round((virtualScrollTop / maxScroll) * 100)));
          }
        } else if (phase === 'PAUSE_BOTTOM') {
          phaseElapsedMs += dtMs;
          if (phaseElapsedMs >= BOTTOM_PAUSE_MS) {
            virtualScrollTop = 0;
            node.scrollTop = 0;
            setScrollPct(0);
            phase = 'PAUSE_TOP';
            phaseElapsedMs = 0;
            onCycleRef.current?.();
          }
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      if (el) {
        el.removeEventListener('mouseenter', onEnter);
        el.removeEventListener('mouseleave', onLeave);
        el.removeEventListener('scroll', onManualScroll);
      }
    };
  }, [containerRef, enabled, isPaused, resetKey, pxPerSecond]);

  return { scrollPct, hasOverflow };
}

/**
 * Airline Tail Fin Icon with graceful aviation monogram fallback
 */
const AirlineTailIcon: React.FC<{
  code: string;
  flightNumber?: string;
  airlineName?: string;
  size?: 'sm' | 'md' | 'lg';
  isLight?: boolean;
}> = React.memo(
  ({ code, flightNumber, airlineName, size = 'md', isLight = false }) => {
    const clean = (code || '').trim().toUpperCase().slice(0, 2);
    const sizeClass =
      size === 'sm' ? 'w-5 h-5' : size === 'lg' ? 'w-9 h-8' : 'w-7 h-7';

    const monogramFallback = (
      <div
        className={`${sizeClass} rounded-md flex items-center justify-center font-black font-mono text-[10px] tracking-tighter shrink-0 border ${
          isLight
            ? 'bg-[#002046]/10 text-[#002046] border-[#002046]/20'
            : 'bg-sky-500/15 text-sky-300 border-sky-400/30'
        }`}
      >
        {clean || 'FL'}
      </div>
    );

    return (
      <AirlineTailLogo
        code={code}
        flightNumber={flightNumber}
        airlineName={airlineName}
        alt={clean || 'FL'}
        loading="lazy"
        className={`${sizeClass} object-contain shrink-0 drop-shadow-sm`}
        fallback={monogramFallback}
      />
    );
  }
);

/**
 * Aviation Standard Status Pill (FIDS / A-CDM color taxonomy — distinct colors for every state)
 */
const getStatusBadgeClasses = (
  status: TvFlightStatus,
  isLight: boolean,
  dispatchAcked: boolean = false
): string => {
  switch (status) {
    case 'IN PROGRESS':
      return isLight
        ? 'bg-blue-600 text-white border-blue-700 shadow-sm'
        : 'bg-blue-500/25 text-blue-300 border-blue-400/55 shadow-[0_0_12px_rgba(59,130,246,0.28)]';
    case 'FUEL REQ':
      if (dispatchAcked) {
        return isLight
          ? 'bg-fuchsia-600 text-white border-fuchsia-700'
          : 'bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-400/55';
      }
      return isLight
        ? 'bg-rose-600 text-white border-rose-700 animate-pulse'
        : 'bg-rose-600/30 text-rose-200 border-rose-400/75 shadow-[0_0_12px_rgba(244,63,94,0.3)] animate-pulse';
    case 'COMPLETED':
      return isLight
        ? 'bg-emerald-600 text-white border-emerald-700'
        : 'bg-emerald-500/20 text-emerald-300 border-emerald-400/45';
    case 'DEPARTED':
      return isLight
        ? 'bg-purple-700 text-white border-purple-800'
        : 'bg-slate-600/35 text-slate-300 border-slate-500/45';
    case 'LANDED':
      return isLight
        ? 'bg-cyan-600 text-white border-cyan-700'
        : 'bg-cyan-500/25 text-cyan-200 border-cyan-400/55 shadow-[0_0_10px_rgba(34,211,238,0.22)]';
    case 'DELAYED':
      return isLight
        ? 'bg-red-600 text-white border-red-700 shadow-sm'
        : 'bg-red-500/25 text-red-300 border-red-500/65 shadow-[0_0_10px_rgba(239,68,68,0.2)]';
    case 'NO FUEL':
      return isLight
        ? 'bg-zinc-200 text-zinc-800 border-zinc-400 border-dashed'
        : 'bg-zinc-500/15 text-zinc-300 border-zinc-400/50 border-dashed';
    case 'POSITIONED':
      return isLight
        ? 'bg-indigo-600 text-white border-indigo-700'
        : 'bg-indigo-500/25 text-indigo-300 border-indigo-400/50';
    case 'BOARDING':
      return isLight
        ? 'bg-amber-400 text-slate-950 border-amber-500'
        : 'bg-amber-500/20 text-amber-300 border-amber-400/55';
    case 'CHANGED':
      return isLight
        ? 'bg-violet-600 text-white border-violet-700'
        : 'bg-violet-500/20 text-violet-300 border-violet-400/50';
    case 'SCHEDULED':
    default:
      return isLight
        ? 'bg-blue-500/15 text-blue-800 border-blue-400/40'
        : 'bg-slate-700/40 text-slate-300 border-slate-600/50';
  }
};

export const ItpTvDisplay: React.FC<ItpTvDisplayProps> = ({ user, onExit }) => {
  // Defense-in-depth RBAC guard
  if (!canAccessItpTvDisplay(user?.role)) {
    return (
      <div className="fixed inset-0 z-[200] bg-[#080c14] text-slate-100 flex flex-col items-center justify-center p-8 text-center">
        <div className="w-20 h-20 rounded-3xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-center mb-5">
          <ShieldAlert className="w-10 h-10 text-rose-400" />
        </div>
        <h2 className="text-2xl font-black uppercase tracking-tight">TV Display Access Restricted</h2>
        <p className="text-xs uppercase tracking-widest text-slate-400 max-w-md mt-2">
          The ITP Operations TV Portrait Display can only be activated by System Administrators and ITP Duty In-Charges (Managers).
        </p>
        <button
          onClick={onExit}
          className="mt-6 px-6 py-3 rounded-xl bg-sky-500 text-slate-950 font-black text-xs uppercase tracking-widest hover:brightness-110 transition-all cursor-pointer"
        >
          Return to Dashboard
        </button>
      </div>
    );
  }

  const { refreshExternalFlights, refreshData } = useOperationalData();
  const { epochMs, mvtTimeWithSeconds, syncStatus } = useServerClock(1000);
  const weather = useViaWeather();

  // Persisted TV preferences
  const [layoutMode, setLayoutMode] = useState<TvLayoutMode>(() => {
    try {
      const saved = localStorage.getItem('fms_tv_layout_mode') as TvLayoutMode | null;
      if (saved && ['SPLIT', 'AUTO_CYCLE', 'INTL', 'DOM', 'FLEET'].includes(saved)) return saved;
    } catch {}
    return 'SPLIT';
  });
  const [scrollMode, setScrollMode] = useState<TvScrollMode>(() => {
    try {
      const saved = localStorage.getItem('fms_tv_scroll_mode') as TvScrollMode | null;
      if (saved === 'SCROLL' || saved === 'PAGED') return saved;
    } catch {}
    return 'SCROLL';
  });
  const [tvTheme, setTvTheme] = useState<TvThemeMode>(() => {
    try {
      const saved = localStorage.getItem('fms_tv_theme') as TvThemeMode | null;
      if (saved && ['dark_ops', 'daylight', 'pitch_black'].includes(saved)) return saved;
    } catch {}
    return 'dark_ops';
  });
  const [density, setDensity] = useState<TvDensityMode>(() => {
    try {
      const saved = localStorage.getItem('fms_tv_density') as TvDensityMode | null;
      if (saved && ['compact', 'standard', 'large'].includes(saved)) return saved;
    } catch {}
    return 'standard';
  });
  const [shiftOverride, setShiftOverride] = useState<BriefingShift | 'AUTO'>('AUTO');
  const [scopeMode, setScopeMode] = useState<'SHIFT' | 'FULL_DAY'>('SHIFT');
  const [hideDeparted, setHideDeparted] = useState<boolean>(false);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => Boolean(document.fullscreenElement));
  const [controlsVisible, setControlsVisible] = useState<boolean>(true);
  const [showSettingsDrawer, setShowSettingsDrawer] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [lastRefreshTime, setLastRefreshTime] = useState<string>(() => mvtTimeWithSeconds);

  // 5-second KPI Card Toggle Index (0 <-> 1)
  const [kpiSlide, setKpiSlide] = useState<0 | 1>(0);
  useEffect(() => {
    if (isPaused) return;
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      setKpiSlide(prev => (prev === 0 ? 1 : 0));
    }, 5000);
    return () => clearInterval(interval);
  }, [isPaused]);

  const [cycleConfig, setCycleConfig] = useState<CycleConfig>(() => {
    try {
      const saved = localStorage.getItem('fms_tv_cycle_config_v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && parsed.INTL && parsed.DOM && parsed.FLEET) {
          const merged: CycleConfig = {
            INTL: {
              enabled: Boolean(parsed.INTL.enabled),
              durationSec: Math.min(180, Math.max(5, Number(parsed.INTL.durationSec) || 20)),
            },
            DOM: {
              enabled: Boolean(parsed.DOM.enabled),
              durationSec: Math.min(180, Math.max(5, Number(parsed.DOM.durationSec) || 15)),
            },
            FLEET: {
              enabled: Boolean(parsed.FLEET.enabled),
              durationSec: Math.min(180, Math.max(5, Number(parsed.FLEET.durationSec) || 12)),
            },
          };
          if (merged.INTL.enabled || merged.DOM.enabled || merged.FLEET.enabled) {
            return merged;
          }
        }
      }
    } catch {}
    return DEFAULT_CYCLE_CONFIG;
  });

  const enabledCyclePages = useMemo<CyclePageId[]>(() => {
    const active = CYCLE_PAGE_ORDER.filter(id => cycleConfig[id].enabled);
    return active.length > 0 ? active : ['INTL'];
  }, [cycleConfig]);

  // Active cycle page (always stays inside enabledCyclePages)
  const [activeCyclePage, setActiveCyclePage] = useState<CyclePageId>(() => enabledCyclePages[0] || 'INTL');

  useEffect(() => {
    if (!enabledCyclePages.includes(activeCyclePage)) {
      setActiveCyclePage(enabledCyclePages[0]);
    }
  }, [enabledCyclePages, activeCyclePage]);

  const toggleCyclePage = useCallback((pageId: CyclePageId) => {
    setCycleConfig(prev => {
      const currentlyEnabled = CYCLE_PAGE_ORDER.filter(id => prev[id].enabled);
      // Always keep at least 1 page enabled
      if (prev[pageId].enabled && currentlyEnabled.length <= 1) return prev;
      return {
        ...prev,
        [pageId]: { ...prev[pageId], enabled: !prev[pageId].enabled },
      };
    });
  }, []);

  const adjustCycleDuration = useCallback((pageId: CyclePageId, deltaSec: number) => {
    setCycleConfig(prev => ({
      ...prev,
      [pageId]: {
        ...prev[pageId],
        durationSec: Math.min(180, Math.max(5, prev[pageId].durationSec + deltaSec)),
      },
    }));
  }, []);

  const applyCyclePreset = useCallback((preset: 'INT_DOM' | 'ALL') => {
    setCycleConfig(prev => ({
      INTL: { ...prev.INTL, enabled: true },
      DOM: { ...prev.DOM, enabled: true },
      FLEET: { ...prev.FLEET, enabled: preset === 'ALL' },
    }));
  }, []);

  // Independent FIDS page indices (used when scrollMode === 'PAGED')
  const [intlPage, setIntlPage] = useState<number>(0);
  const [domPage, setDomPage] = useState<number>(0);

  // Scroll container refs (used when scrollMode === 'SCROLL')
  const intlScrollRef = useRef<HTMLDivElement | null>(null);
  const domScrollRef = useRef<HTMLDivElement | null>(null);
  const fleetScrollRef = useRef<HTMLDivElement | null>(null);

  // Viewport height tracking for clean pagination when PAGED mode is active
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1080,
    h: typeof window !== 'undefined' ? window.innerHeight : 1920,
  }));

  useEffect(() => {
    const onResize = () => setViewportSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Persist user preferences
  useEffect(() => {
    try {
      localStorage.setItem('fms_tv_layout_mode', layoutMode);
      localStorage.setItem('fms_tv_scroll_mode', scrollMode);
      localStorage.setItem('fms_tv_theme', tvTheme);
      localStorage.setItem('fms_tv_density', density);
      localStorage.setItem('fms_tv_cycle_config_v1', JSON.stringify(cycleConfig));
    } catch {}
  }, [layoutMode, scrollMode, tvTheme, density, cycleConfig]);

  // Live operational data
  const data = useItpTvData(user, epochMs, shiftOverride, scopeMode);

  // Full Date Display (e.g. MONDAY, 7 DECEMBER 2026)
  const minuteBucket = Math.floor(epochMs / 60000);
  const fullDateLabel = useMemo(() => {
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Indian/Maldives',
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }).formatToParts(new Date(epochMs));
      const wd = parts.find(p => p.type === 'weekday')?.value || '';
      const d = parts.find(p => p.type === 'day')?.value || '';
      const m = parts.find(p => p.type === 'month')?.value || '';
      const y = parts.find(p => p.type === 'year')?.value || '';
      return `${wd}, ${d} ${m} ${y}`.toUpperCase();
    } catch {
      return data.opDate;
    }
  }, [minuteBucket, data.opDate]);

  // Wake Lock API so wall-mounted portrait TV never sleeps
  useEffect(() => {
    let wakeLock: any = null;
    const requestLock = async () => {
      try {
        if ('wakeLock' in navigator && (navigator as any).wakeLock?.request) {
          wakeLock = await (navigator as any).wakeLock.request('screen');
        }
      } catch {}
    };
    requestLock();
    const onVis = () => {
      if (document.visibilityState === 'visible') requestLock();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      try {
        wakeLock?.release?.();
      } catch {}
    };
  }, []);

  // Periodic live data refresh (FIDS every 60s, full operational sync every 120s, weather every 5m)
  const handleManualRefresh = useCallback(async () => {
    setIsSyncing(true);
    try {
      await Promise.all([refreshExternalFlights?.(), refreshData?.(), weather.refreshWeather?.()]);
      setLastRefreshTime(mvtTimeWithSeconds);
    } catch {}
    setTimeout(() => setIsSyncing(false), 600);
  }, [refreshExternalFlights, refreshData, weather.refreshWeather, mvtTimeWithSeconds]);

  useEffect(() => {
    const fidsTimer = setInterval(() => {
      refreshExternalFlights?.().then(() => {
        setLastRefreshTime(
          new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Indian/Maldives',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
          }).format(new Date())
        );
      }).catch(() => {});
    }, 60_000);

    const fullTimer = setInterval(() => {
      refreshData?.().catch(() => {});
    }, 120_000);

    return () => {
      clearInterval(fidsTimer);
      clearInterval(fullTimer);
    };
  }, [refreshExternalFlights, refreshData]);

  // Fullscreen management
  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {}
  }, []);

  // Auto-hide TV control bar after 4.5s of inactivity
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bumpControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    if (!showSettingsDrawer) {
      hideTimerRef.current = setTimeout(() => setControlsVisible(false), 4500);
    }
  }, [showSettingsDrawer]);

  useEffect(() => {
    bumpControls();
    return () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    };
  }, [bumpControls]);

  // Keyboard shortcuts for ops desk control
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showSettingsDrawer) {
          setShowSettingsDrawer(false);
        } else if (!document.fullscreenElement) {
          onExit();
        }
      } else if (e.key === 'f' || e.key === 'F') {
        toggleFullscreen();
      } else if (e.key === ' ') {
        e.preventDefault();
        setIsPaused(p => !p);
        bumpControls();
      } else if (e.key === '1') {
        setLayoutMode('SPLIT');
        bumpControls();
      } else if (e.key === '2') {
        setLayoutMode('AUTO_CYCLE');
        bumpControls();
      } else if (e.key === '3') {
        setLayoutMode('INTL');
        bumpControls();
      } else if (e.key === '4') {
        setLayoutMode('DOM');
        bumpControls();
      } else if (e.key === '5') {
        setLayoutMode('FLEET');
        bumpControls();
      } else if (e.key === 't' || e.key === 'T') {
        setTvTheme(prev => (prev === 'dark_ops' ? 'daylight' : prev === 'daylight' ? 'pitch_black' : 'dark_ops'));
        bumpControls();
      } else if (e.key === 's' || e.key === 'S') {
        setScrollMode(prev => (prev === 'SCROLL' ? 'PAGED' : 'SCROLL'));
        bumpControls();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onExit, toggleFullscreen, showSettingsDrawer, bumpControls]);

  // Filtered flight lists
  const visibleIntlFlights = useMemo(() => {
    if (!hideDeparted) return data.intlFlights;
    return data.intlFlights.filter(f => f.displayStatus !== 'DEPARTED');
  }, [data.intlFlights, hideDeparted]);

  const visibleDomFlights = useMemo(() => {
    if (!hideDeparted) return data.domFlights;
    return data.domFlights.filter(f => f.displayStatus !== 'DEPARTED');
  }, [data.domFlights, hideDeparted]);

  // Determine which decks are shown
  const showIntlDeck =
    layoutMode === 'SPLIT' || layoutMode === 'INTL' || (layoutMode === 'AUTO_CYCLE' && activeCyclePage === 'INTL');
  const showDomDeck =
    layoutMode === 'SPLIT' || layoutMode === 'DOM' || (layoutMode === 'AUTO_CYCLE' && activeCyclePage === 'DOM');
  const showFleetDeck =
    layoutMode === 'FLEET' || (layoutMode === 'AUTO_CYCLE' && activeCyclePage === 'FLEET');

  const currentCycleDurationMs = (cycleConfig[activeCyclePage]?.durationSec || 15) * 1000;

  // Allocated per-page duration timer for AUTO_CYCLE mode
  useEffect(() => {
    if (isPaused || layoutMode !== 'AUTO_CYCLE' || enabledCyclePages.length <= 1) return;
    const timer = setTimeout(() => {
      setIntlPage(0);
      setDomPage(0);
      setActiveCyclePage(prev => {
        const idx = enabledCyclePages.indexOf(prev);
        return enabledCyclePages[(idx + 1) % enabledCyclePages.length];
      });
    }, currentCycleDurationMs);
    return () => clearTimeout(timer);
  }, [isPaused, layoutMode, activeCyclePage, enabledCyclePages, currentCycleDurationMs]);

  // Smooth Auto-Scroll loops (enabled when scrollMode === 'SCROLL')
  const intlAutoScroll = useAutoScrollLoop(
    intlScrollRef,
    scrollMode === 'SCROLL' && showIntlDeck,
    isPaused,
    `intl-${layoutMode}-${activeCyclePage}-${density}-${hideDeparted}-${visibleIntlFlights.length}`,
    undefined,
    density === 'large' ? 32 : 26
  );

  const domAutoScroll = useAutoScrollLoop(
    domScrollRef,
    scrollMode === 'SCROLL' && showDomDeck,
    isPaused,
    `dom-${layoutMode}-${activeCyclePage}-${density}-${hideDeparted}-${visibleDomFlights.length}`,
    undefined,
    density === 'large' ? 28 : 22
  );

  useAutoScrollLoop(
    fleetScrollRef,
    scrollMode === 'SCROLL' && showFleetDeck,
    isPaused,
    `fleet-${layoutMode}-${activeCyclePage}`,
    undefined,
    26
  );

  // Compute dynamic rows-per-page when PAGED mode is selected
  const rowHeightPx = density === 'compact' ? 44 : density === 'large' ? 62 : 52;
  const domRowHeightPx = density === 'compact' ? 38 : density === 'large' ? 52 : 44;
  // Compact chrome now that bottom dock moved to 5s rotating KPI cards + ticker!
  const chromeHeightPx = 250;
  const usableBoardHeight = Math.max(260, viewportSize.h - chromeHeightPx);

  const intlRowsPerPage = useMemo(() => {
    const share = layoutMode === 'SPLIT' ? usableBoardHeight * 0.62 : usableBoardHeight;
    return Math.max(4, Math.floor((share - 72) / rowHeightPx));
  }, [layoutMode, usableBoardHeight, rowHeightPx]);

  const domRowsPerPage = useMemo(() => {
    const share = layoutMode === 'SPLIT' ? usableBoardHeight * 0.38 : usableBoardHeight;
    return Math.max(3, Math.floor((share - 68) / domRowHeightPx));
  }, [layoutMode, usableBoardHeight, domRowHeightPx]);

  const intlTotalPages = Math.max(1, Math.ceil(visibleIntlFlights.length / intlRowsPerPage));
  const domTotalPages = Math.max(1, Math.ceil(visibleDomFlights.length / domRowsPerPage));

  useEffect(() => {
    if (intlPage >= intlTotalPages) setIntlPage(0);
  }, [intlPage, intlTotalPages]);

  useEffect(() => {
    if (domPage >= domTotalPages) setDomPage(0);
  }, [domPage, domTotalPages]);

  // Auto-paging engine (only active when scrollMode === 'PAGED')
  const PAGE_INTERVAL_MS = 14_000;
  const effectiveIntlPageMs =
    layoutMode === 'AUTO_CYCLE' && intlTotalPages > 1
      ? Math.max(4000, Math.floor(currentCycleDurationMs / intlTotalPages))
      : PAGE_INTERVAL_MS;
  const effectiveDomPageMs =
    layoutMode === 'AUTO_CYCLE' && domTotalPages > 1
      ? Math.max(4000, Math.floor(currentCycleDurationMs / domTotalPages))
      : PAGE_INTERVAL_MS;

  useEffect(() => {
    if (isPaused || scrollMode !== 'PAGED' || !showIntlDeck || intlTotalPages <= 1) return;
    const timer = setInterval(() => {
      setIntlPage(p => (p + 1) % intlTotalPages);
    }, effectiveIntlPageMs);
    return () => clearInterval(timer);
  }, [isPaused, scrollMode, showIntlDeck, intlTotalPages, effectiveIntlPageMs]);

  useEffect(() => {
    if (isPaused || scrollMode !== 'PAGED' || !showDomDeck || domTotalPages <= 1) return;
    const timer = setInterval(() => {
      setDomPage(p => (p + 1) % domTotalPages);
    }, effectiveDomPageMs);
    return () => clearInterval(timer);
  }, [isPaused, scrollMode, showDomDeck, domTotalPages, effectiveDomPageMs]);

  const displayedIntlFlights = useMemo(() => {
    if (scrollMode === 'SCROLL') return visibleIntlFlights;
    const start = intlPage * intlRowsPerPage;
    return visibleIntlFlights.slice(start, start + intlRowsPerPage);
  }, [scrollMode, visibleIntlFlights, intlPage, intlRowsPerPage]);

  const displayedDomFlights = useMemo(() => {
    if (scrollMode === 'SCROLL') return visibleDomFlights;
    const start = domPage * domRowsPerPage;
    return visibleDomFlights.slice(start, start + domRowsPerPage);
  }, [scrollMode, visibleDomFlights, domPage, domRowsPerPage]);

  // Status counts for Intl header strip
  const intlCounts = useMemo(() => {
    let active = 0;
    let landed = 0;
    let delayed = 0;
    let done = 0;
    visibleIntlFlights.forEach(f => {
      if (f.displayStatus === 'IN PROGRESS' || f.displayStatus === 'FUEL REQ') active++;
      else if (f.displayStatus === 'LANDED') landed++;
      else if (f.displayStatus === 'DELAYED') delayed++;
      else if (f.displayStatus === 'COMPLETED' || f.displayStatus === 'DEPARTED') done++;
    });
    return { active, landed, delayed, done };
  }, [visibleIntlFlights]);

  // Theme tokens
  const isLight = tvTheme === 'daylight';
  const isBlack = tvTheme === 'pitch_black';

  const T = useMemo(() => {
    if (isLight) {
      return {
        bg: 'bg-[#eef2f6]',
        headerBg: 'bg-[#0f1d38] text-white border-b border-slate-700',
        card: 'bg-white border border-slate-200/90 shadow-sm',
        panel: 'bg-white border border-slate-300/90 shadow-sm',
        panelHeader: 'bg-[#162544] text-white border-b border-slate-700',
        colHeader: 'bg-[#1e2f52] text-slate-200 border-b border-slate-300',
        rowDivider: 'divide-slate-200/90',
        textMain: 'text-slate-900',
        textSub: 'text-slate-600',
        textMuted: 'text-slate-400',
        tickerBg: 'bg-[#091224] text-slate-100 border-t border-slate-700',
        standPlaque: 'bg-[#fef08a] text-slate-950 border border-amber-500/80 shadow-xs',
      };
    }
    if (isBlack) {
      return {
        bg: 'bg-[#030303]',
        headerBg: 'bg-[#080808] text-white border-b border-white/10',
        card: 'bg-[#0f0f0f] border border-white/10',
        panel: 'bg-[#0a0a0a] border border-white/12',
        panelHeader: 'bg-[#111111] text-white border-b border-white/10',
        colHeader: 'bg-[#0d0d0d] text-slate-400 border-b border-white/10',
        rowDivider: 'divide-white/[0.06]',
        textMain: 'text-white',
        textSub: 'text-slate-300',
        textMuted: 'text-slate-500',
        tickerBg: 'bg-[#040404] text-slate-100 border-t border-white/12',
        standPlaque: 'bg-amber-400/15 text-amber-300 border border-amber-400/45',
      };
    }
    // Default: Aviation Dark Ops (MACL FMS Dark Tokens)
    return {
      bg: 'bg-[#080c14]',
      headerBg: 'bg-[#0b111e] text-slate-50 border-b border-slate-800/90',
      card: 'bg-[#11192a] border border-slate-700/60 shadow-[0_6px_24px_rgba(0,0,0,0.3)]',
      panel: 'bg-[#0e1525] border border-slate-700/60 shadow-[0_8px_28px_rgba(0,0,0,0.35)]',
      panelHeader: 'bg-[#131d32] text-slate-100 border-b border-slate-700/60',
      colHeader: 'bg-[#0b1220] text-slate-400 border-b border-slate-800/80',
      rowDivider: 'divide-slate-800/75',
      textMain: 'text-slate-50',
      textSub: 'text-slate-300',
      textMuted: 'text-slate-500',
      tickerBg: 'bg-[#060a12] text-slate-100 border-t border-slate-800',
      standPlaque: 'bg-amber-400/15 text-amber-300 border border-amber-400/45',
    };
  }, [isLight, isBlack]);

  // Row accent background matching aviation FIDS status hierarchy
  const getIntlRowBg = (f: TvIntlFlight, idx: number): string => {
    if (f.displayStatus === 'IN PROGRESS') {
      return isLight
        ? 'bg-blue-50 border-l-[4px] border-l-blue-600'
        : 'bg-blue-500/[0.12] border-l-[4px] border-l-blue-400';
    }
    if (f.displayStatus === 'FUEL REQ') {
      if (f.dispatchAcked) {
        return isLight
          ? 'bg-fuchsia-50 border-l-[4px] border-l-fuchsia-600'
          : 'bg-fuchsia-500/[0.09] border-l-[4px] border-l-fuchsia-400';
      }
      return isLight
        ? 'bg-rose-50 border-l-[4px] border-l-rose-600'
        : 'bg-rose-500/[0.14] border-l-[4px] border-l-rose-500';
    }
    if (f.displayStatus === 'LANDED') {
      return isLight
        ? 'bg-teal-50/90 border-l-[4px] border-l-teal-600'
        : 'bg-cyan-500/[0.10] border-l-[4px] border-l-cyan-400';
    }
    if (f.displayStatus === 'DELAYED') {
      return isLight
        ? 'bg-amber-50/80 border-l-[4px] border-l-rose-500'
        : 'bg-rose-500/[0.06] border-l-[4px] border-l-rose-500/70';
    }
    if (f.displayStatus === 'COMPLETED' || f.displayStatus === 'DEPARTED') {
      return isLight
        ? 'bg-emerald-50/55 border-l-[4px] border-l-emerald-500/50 opacity-85'
        : 'bg-emerald-500/[0.03] border-l-[4px] border-l-emerald-500/35 opacity-80';
    }
    return isLight
      ? `${idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/70'} border-l-[4px] border-l-transparent`
      : `${idx % 2 === 0 ? 'bg-transparent' : 'bg-white/[0.015]'} border-l-[4px] border-l-transparent`;
  };

  const getDomRowBg = (f: TvDomFlight, idx: number): string => {
    if (f.displayStatus === 'IN PROGRESS') {
      return isLight
        ? 'bg-blue-50 border-l-[4px] border-l-blue-600'
        : 'bg-blue-500/[0.12] border-l-[4px] border-l-blue-400';
    }
    if (f.displayStatus === 'FUEL REQ') {
      if (f.dispatchAcked) {
        return isLight
          ? 'bg-fuchsia-50 border-l-[4px] border-l-fuchsia-600'
          : 'bg-fuchsia-500/[0.09] border-l-[4px] border-l-fuchsia-400';
      }
      return isLight
        ? 'bg-rose-50 border-l-[4px] border-l-rose-600'
        : 'bg-rose-500/[0.14] border-l-[4px] border-l-rose-500';
    }
    if (f.displayStatus === 'POSITIONED') {
      return isLight
        ? 'bg-amber-50/80 border-l-[4px] border-l-amber-500'
        : 'bg-indigo-500/[0.10] border-l-[4px] border-l-indigo-400';
    }
    if (f.displayStatus === 'COMPLETED') {
      return isLight
        ? 'bg-emerald-50/60 border-l-[4px] border-l-emerald-500/50 opacity-85'
        : 'bg-emerald-500/[0.03] border-l-[4px] border-l-emerald-500/35 opacity-80';
    }
    return isLight
      ? `${idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/70'} border-l-[4px] border-l-transparent`
      : `${idx % 2 === 0 ? 'bg-transparent' : 'bg-white/[0.015]'} border-l-[4px] border-l-transparent`;
  };

  // Weather Icon
  const WeatherIcon =
    weather.conditionKind === 'storm'
      ? CloudLightning
      : weather.conditionKind === 'rain'
      ? CloudRain
      : weather.conditionKind === 'cloudy'
      ? Cloud
      : weather.conditionKind === 'partly_cloudy'
      ? CloudSun
      : Sun;

  // Typography sizing helper based on density
  const fontCfg = useMemo(() => {
    if (density === 'compact') {
      return {
        flight: 'text-xs sm:text-sm',
        time: 'text-[11px]',
        team: 'text-[11px]',
        stand: 'text-[11px] px-1.5 py-0.5',
        status: 'text-[9px] px-2 py-0.5 w-[84px]',
        rowPad: 'py-1.5 px-3',
      };
    }
    if (density === 'large') {
      return {
        flight: 'text-base sm:text-lg',
        time: 'text-xs sm:text-sm',
        team: 'text-xs sm:text-sm',
        stand: 'text-xs sm:text-sm px-2.5 py-1',
        status: 'text-[10.5px] px-2.5 py-1.5 w-[108px]',
        rowPad: 'py-2.5 px-3.5',
      };
    }
    return {
      flight: 'text-sm sm:text-[15px]',
      time: 'text-[11.5px] sm:text-xs',
      team: 'text-xs sm:text-[13px]',
      stand: 'text-xs px-2 py-0.5',
      status: 'text-[10px] px-2 py-1 w-[96px]',
      rowPad: 'py-2 px-3.5',
    };
  }, [density]);

  // Active equipment count (prefer active ready fleet count, fallback to used today)
  const activeEquipTotal = data.telemetry.rfReady + data.telemetry.hdReady;

  // Ticker list duplicated for seamless infinite marquee loop (prepend active VRMM TS/SIGMET safety advisory if active)
  const tickerList = useMemo(() => {
    const base = data.tickerItems.length > 0
      ? [...data.tickerItems]
      : [{ id: 'nominal', kind: 'info' as const, label: 'ALL ITP FUELING OPERATIONS NOMINAL • VIA [MLE]' }];

    if (weather.trendText && /\b(TS|TSRA|SQ|GR)\b/i.test(weather.trendText)) {
      base.unshift({
        id: 'wx-trend-ts',
        kind: 'briefing',
        label: `WX ADVISORY [VRMM]: ${weather.trendText}`,
      });
    } else if (weather.sigmetText && /\bTS\b/i.test(weather.sigmetText)) {
      base.unshift({
        id: 'wx-sigmet-ts',
        kind: 'briefing',
        label: `SIGMET [VRMF]: THUNDERSTORM ACTIVITY IN MALÉ FIR`,
      });
    }
    return base;
  }, [data.tickerItems, weather.trendText, weather.sigmetText]);

  return (
    <div
      onMouseMove={bumpControls}
      onTouchStart={bumpControls}
      className={`fixed inset-0 z-[200] ${T.bg} ${T.textMain} flex flex-col overflow-hidden select-none font-sans transition-colors duration-300`}
    >
      {/* ═══════════════════════════════════════════════════════════════════ */}
      {/* ZONE 1: AVIATION COMMAND HEADER                                     */}
      {/* ═══════════════════════════════════════════════════════════════════ */}
      <header className={`${T.headerBg} px-4 sm:px-5 py-2.5 shrink-0 relative`}>
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
          {/* Left: Brand Title + Live Telemetry Status */}
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center shrink-0">
              <Logo className="w-6 h-6 text-[#56c8eb]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-sm sm:text-lg font-[900] tracking-tight uppercase leading-none text-white truncate">
                  ITP DAILY OPERATIONS
                </h1>
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-sky-500/20 border border-sky-400/40 text-[#56c8eb] text-[10px] font-black uppercase tracking-widest shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#56c8eb] tv-live-dot" />
                  LIVE
                </span>
              </div>
              <div className="flex items-center gap-2 mt-1 text-[10px] font-mono uppercase tracking-wider text-slate-400">
                <span className="truncate">REAL-TIME FUELING STATUS</span>
                <span className="opacity-40">•</span>
                <span className={`tabular-nums ${syncStatus.synchronized ? 'text-emerald-400' : 'text-amber-400'}`}>
                  SYNC {lastRefreshTime}
                </span>
              </div>
            </div>
          </div>

          {/* Center: MACL Logo + Shift Progress Gauge */}
          <div className="flex flex-col items-center justify-center px-2">
            <span
              role="img"
              aria-label="Maldives Airports Company Ltd"
              className="h-6 sm:h-7 tv-macl-logo-white opacity-95 shrink-0"
            />
            <div className="mt-1.5 flex flex-col items-center w-44 sm:w-56">
              <div className="flex items-center justify-between w-full text-[9.5px] sm:text-[10px] font-mono font-bold uppercase tracking-wider text-slate-300">
                <span>{data.activeShift.toUpperCase()} SHIFT ({data.shiftProgressPct}%)</span>
                <span className="text-[#56c8eb] tabular-nums">-{data.shiftRemainingLabel}</span>
              </div>
              <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden mt-1 border border-slate-700/70">
                <div
                  className="h-full bg-gradient-to-r from-sky-500 to-cyan-300 rounded-full transition-all duration-700"
                  style={{ width: `${data.shiftProgressPct}%` }}
                />
              </div>
            </div>
          </div>

          {/* Right: Master Server Digital Clock & Date */}
          <div className="flex flex-col items-end justify-center text-right min-w-0">
            <div className="flex items-baseline gap-1.5">
              <span className="text-xl sm:text-3xl font-black font-mono tracking-wider tabular-nums text-white leading-none">
                {mvtTimeWithSeconds}
              </span>
              <span className="text-[9px] font-black font-mono text-[#56c8eb] uppercase tracking-widest">
                MVT
              </span>
            </div>
            <span className="text-[9.5px] sm:text-[11px] font-bold uppercase tracking-[0.12em] text-slate-400 mt-1 truncate max-w-full">
              {fullDateLabel}
            </span>
          </div>
        </div>
      </header>

      {/* ═══════════════════════════════════════════════════════════════════ */}
      {/* ZONE 2: OPERATIONAL KPI TELEMETRY CARDS (5s AUTO-TOGGLING PAIRS)    */}
      {/* ═══════════════════════════════════════════════════════════════════ */}
      <section className="px-3 sm:px-4 pt-2.5 pb-2 shrink-0">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {/* CARD 1: TOTAL VOL (Persistent primary uplift card) */}
          <div className={`${T.card} rounded-xl px-3.5 py-2.5 border-l-[3px] border-l-sky-400 relative overflow-hidden min-h-[92px] flex flex-col justify-between`}>
            <div className="flex items-center justify-between gap-2">
              <span className={`text-[10px] font-black uppercase tracking-[0.14em] ${T.textMuted}`}>
                TOTAL VOL
              </span>
              {data.kpi.yesterdayTotalVol > 0 && (
                <span className={`text-[10px] font-mono font-bold ${T.textMuted}`}>
                  Y: {fmtCompactL(data.kpi.yesterdayTotalVol)}
                </span>
              )}
            </div>
            <div className={`text-2xl sm:text-3xl font-[900] font-mono tabular-nums tracking-tight leading-tight ${T.textMain}`}>
              {fmtExactNum(data.kpi.todayTotalVol)}
            </div>
            <div className="flex items-center gap-2 text-[10px] font-mono font-bold uppercase">
              <span className="text-sky-400">INT: {fmtCompactL(data.kpi.todayIntlVol)}</span>
              <span className="opacity-30">|</span>
              <span className="text-emerald-400">DOM: {fmtCompactL(data.kpi.todayDomVol)}</span>
              {data.kpi.todayAdhocVol > 0 && (
                <>
                  <span className="opacity-30">|</span>
                  <span className="text-amber-400">AH: {fmtCompactL(data.kpi.todayAdhocVol)}</span>
                </>
              )}
            </div>
          </div>

          {/* CARD 2 (5s TOGGLE): REFUELINGS <-> ACTIVE EQUIP */}
          <div
            onClick={() => setKpiSlide(s => (s === 0 ? 1 : 0))}
            className={`${T.card} rounded-xl px-3.5 py-2.5 border-l-[3px] ${
              kpiSlide === 0 ? 'border-l-blue-500' : 'border-l-emerald-400'
            } relative overflow-hidden min-h-[92px] transition-colors duration-500 cursor-pointer`}
            title="Toggles every 5s (Click to switch)"
          >
            {/* Slide 0: REFUELINGS */}
            <div
              className={`absolute inset-0 px-3.5 py-2.5 flex flex-col justify-between transition-all duration-500 ${
                kpiSlide === 0
                  ? 'opacity-100 translate-y-0 pointer-events-auto'
                  : 'opacity-0 -translate-y-4 pointer-events-none'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`text-[10px] font-black uppercase tracking-[0.14em] ${T.textMuted}`}>
                  REFUELINGS
                </span>
                {data.kpi.yesterdayRefuelings > 0 && (
                  <span className={`text-[10px] font-mono font-bold ${T.textMuted}`}>
                    Y: {data.kpi.yesterdayRefuelings}
                  </span>
                )}
              </div>
              <div className="flex items-baseline gap-2.5">
                <span className="text-2xl sm:text-3xl font-[900] font-mono tabular-nums tracking-tight leading-tight text-blue-400">
                  {data.kpi.todayCompletedCount}
                </span>
                {data.kpi.activeFuelingCount > 0 && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-500/20 border border-blue-400/40 text-blue-300 text-[9px] font-black uppercase tracking-wider animate-pulse">
                    <span className="w-1.5 h-1.5 rounded-full bg-blue-400" />
                    {data.kpi.activeFuelingCount} LIVE
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 text-[10px] font-mono font-bold uppercase">
                <span className={T.textSub}>INT: {data.kpi.todayIntlCompleted}</span>
                <span className="opacity-30">|</span>
                <span className={T.textSub}>DOM: {data.kpi.todayDomCompleted}</span>
              </div>
            </div>

            {/* Slide 1: ACTIVE EQUIP (RF / HD + Volume + QC) */}
            <div
              className={`absolute inset-0 px-3.5 py-2.5 flex flex-col justify-between transition-all duration-500 ${
                kpiSlide === 1
                  ? 'opacity-100 translate-y-0 pointer-events-auto'
                  : 'opacity-0 translate-y-4 pointer-events-none'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`text-[10px] font-black uppercase tracking-[0.14em] ${T.textMuted}`}>
                  ACTIVE EQUIP
                </span>
                <span className="text-[9.5px] font-mono font-bold text-emerald-400">
                  QC {data.telemetry.qcPassCount}/{data.telemetry.qcTotalCount}
                </span>
              </div>
              <div className="text-2xl sm:text-3xl font-[900] font-mono tabular-nums tracking-tight leading-tight text-emerald-400">
                {activeEquipTotal}
              </div>
              <div className="flex items-center gap-2 text-[10px] font-mono font-bold uppercase truncate">
                <span className={T.textSub}>
                  RF: {data.telemetry.rfReady} ({fmtCompactL(data.kpi.todayRfVol)})
                </span>
                <span className="opacity-30">|</span>
                <span className={T.textSub}>
                  HD: {data.telemetry.hdReady} ({fmtCompactL(data.kpi.todayHdVol)})
                </span>
              </div>
            </div>
          </div>

          {/* CARD 3 (5s TOGGLE): NEXT HR ARR <-> NEXT HR DEP */}
          <div
            onClick={() => setKpiSlide(s => (s === 0 ? 1 : 0))}
            className={`${T.card} rounded-xl px-3.5 py-2.5 border-l-[3px] ${
              kpiSlide === 0 ? 'border-l-rose-500' : 'border-l-amber-500'
            } relative overflow-hidden min-h-[92px] transition-colors duration-500 cursor-pointer`}
            title="Toggles every 5s (Click to switch)"
          >
            {/* Slide 0: NEXT HR ARR */}
            <div
              className={`absolute inset-0 px-3.5 py-2.5 flex flex-col justify-between transition-all duration-500 ${
                kpiSlide === 0
                  ? 'opacity-100 translate-y-0 pointer-events-auto'
                  : 'opacity-0 -translate-y-4 pointer-events-none'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`text-[10px] font-black uppercase tracking-[0.14em] ${T.textMuted}`}>
                  NEXT HR ARR
                </span>
                <span className={`text-[9.5px] font-mono font-bold ${T.textMuted}`}>
                  {data.kpi.nextHrWindowLabel}
                </span>
              </div>
              <div className="text-2xl sm:text-3xl font-[900] font-mono tabular-nums tracking-tight leading-tight text-rose-400">
                {data.kpi.nextHrArrivals}
              </div>
              <div className={`text-[10px] font-mono font-bold ${T.textMuted}`}>
                Exp Arrivals
              </div>
            </div>

            {/* Slide 1: NEXT HR DEP */}
            <div
              className={`absolute inset-0 px-3.5 py-2.5 flex flex-col justify-between transition-all duration-500 ${
                kpiSlide === 1
                  ? 'opacity-100 translate-y-0 pointer-events-auto'
                  : 'opacity-0 translate-y-4 pointer-events-none'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`text-[10px] font-black uppercase tracking-[0.14em] ${T.textMuted}`}>
                  NEXT HR DEP
                </span>
                <span className={`text-[9.5px] font-mono font-bold ${T.textMuted}`}>
                  {data.kpi.nextHrWindowLabel}
                </span>
              </div>
              <div className="text-2xl sm:text-3xl font-[900] font-mono tabular-nums tracking-tight leading-tight text-amber-400">
                {data.kpi.nextHrDepartures}
              </div>
              <div className={`text-[10px] font-mono font-bold ${T.textMuted}`}>
                Exp Departures
              </div>
            </div>
          </div>

          {/* CARD 4 (5s TOGGLE): TURNAROUND OTP <-> DENSITY / TEMP & SERVICE TANK */}
          <div
            onClick={() => setKpiSlide(s => (s === 0 ? 1 : 0))}
            className={`${T.card} rounded-xl px-3.5 py-2.5 border-l-[3px] ${
              kpiSlide === 0 ? 'border-l-cyan-400' : 'border-l-indigo-400'
            } relative overflow-hidden min-h-[92px] transition-colors duration-500 cursor-pointer`}
            title="Toggles every 5s (Click to switch)"
          >
            {/* Slide 0: TURNAROUND OTP */}
            <div
              className={`absolute inset-0 px-3.5 py-2.5 flex flex-col justify-between transition-all duration-500 ${
                kpiSlide === 0
                  ? 'opacity-100 translate-y-0 pointer-events-auto'
                  : 'opacity-0 -translate-y-4 pointer-events-none'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`text-[10px] font-black uppercase tracking-[0.14em] ${T.textMuted}`}>
                  TURNAROUND OTP
                </span>
                <span className="text-[10px] font-mono font-bold text-cyan-400">
                  {data.kpi.avgTurnaroundMins !== null ? `AVG ${data.kpi.avgTurnaroundMins}m` : 'TAT ≤35m'}
                </span>
              </div>
              <div className="flex items-baseline gap-2">
                <span
                  className={`text-2xl sm:text-3xl font-[900] font-mono tabular-nums tracking-tight leading-tight ${
                    data.kpi.otpRate >= 95
                      ? 'text-cyan-400'
                      : data.kpi.otpRate >= 85
                      ? 'text-amber-400'
                      : 'text-rose-400'
                  }`}
                >
                  {data.kpi.otpRate}%
                </span>
                <span className={`text-[10px] font-mono font-bold uppercase ${T.textMuted}`}>
                  On-Time %
                </span>
              </div>
              <div className="h-1.5 w-full bg-slate-800/70 rounded-full overflow-hidden flex">
                <div
                  className="h-full bg-emerald-400 transition-all duration-700"
                  style={{ width: `${data.kpi.otpRate}%` }}
                />
                {data.kpi.otpRate < 100 && (
                  <div
                    className="h-full bg-rose-500 transition-all duration-700"
                    style={{ width: `${100 - data.kpi.otpRate}%` }}
                  />
                )}
              </div>
            </div>

            {/* Slide 1: DENSITY / TEMP & SERVICE TANK */}
            <div
              className={`absolute inset-0 px-3.5 py-2.5 flex flex-col justify-between transition-all duration-500 ${
                kpiSlide === 1
                  ? 'opacity-100 translate-y-0 pointer-events-auto'
                  : 'opacity-0 translate-y-4 pointer-events-none'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`text-[10px] font-black uppercase tracking-[0.14em] ${T.textMuted}`}>
                  DENSITY
                </span>
                <span className="text-[9.5px] font-mono font-bold text-indigo-300">
                  {data.telemetry.serviceTankPct}% LVL
                </span>
              </div>
              <div className="text-2xl sm:text-[26px] font-[900] font-mono tabular-nums tracking-tight leading-tight text-indigo-300 truncate">
                {data.telemetry.densityDisplay}/{data.telemetry.fuelTempDisplay}
              </div>
              <div className={`text-[10px] font-mono font-bold truncate ${T.textSub}`}>
                Service Tank: <span className="text-white font-black">{data.telemetry.serviceTankName}</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ═══════════════════════════════════════════════════════════════════ */}
      {/* ZONE 3: MAIN LIVE FLIGHT ASSIGNMENT BOARDS (FULL VERTICAL EXPANSE)  */}
      {/* ═══════════════════════════════════════════════════════════════════ */}
      <main className="flex-1 min-h-0 px-3 sm:px-4 pb-2.5 flex flex-col gap-2.5 overflow-hidden">
        {/* ── INTERNATIONAL & AD-HOC FLIGHTS DECK ── */}
        {showIntlDeck && (
          <section
            className={`${T.panel} rounded-xl flex flex-col min-h-0 overflow-hidden ${
              layoutMode === 'SPLIT' ? 'flex-[3]' : 'flex-1'
            }`}
          >
            {/* Deck Header */}
            <div className={`${T.panelHeader} px-3.5 py-2 flex items-center justify-between gap-2 shrink-0 relative`}>
              <div className="flex items-center gap-2.5 min-w-0">
                <Zap className="w-4 h-4 text-amber-400 shrink-0" />
                <span className="text-xs sm:text-sm font-black uppercase tracking-[0.14em] text-sky-400 truncate">
                  INTERNATIONAL FLIGHTS
                </span>
                <span className="hidden sm:inline-flex items-center gap-1.5 text-[10px] font-mono font-bold uppercase text-slate-400 ml-1">
                  {intlCounts.active > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-400/30">
                      {intlCounts.active} LIVE
                    </span>
                  )}
                  {intlCounts.landed > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-400/30">
                      {intlCounts.landed} LND
                    </span>
                  )}
                  {intlCounts.delayed > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-400/30">
                      {intlCounts.delayed} DLY
                    </span>
                  )}
                  <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-400/25">
                    {intlCounts.done} DONE
                  </span>
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {layoutMode === 'AUTO_CYCLE' && enabledCyclePages.length > 1 && (
                  <div className="hidden sm:flex items-center gap-1 bg-slate-900/60 border border-slate-700/60 rounded-lg px-1.5 py-0.5">
                    {enabledCyclePages.map(pid => (
                      <button
                        key={pid}
                        onClick={() => setActiveCyclePage(pid)}
                        className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-black uppercase transition-colors cursor-pointer ${
                          activeCyclePage === pid
                            ? 'bg-sky-500 text-slate-950'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {pid}
                      </button>
                    ))}
                  </div>
                )}
                {scrollMode === 'PAGED' && intlTotalPages > 1 && (
                  <div className="flex items-center gap-1.5 text-[10px] font-mono font-bold text-slate-400">
                    <button
                      onClick={() => setIntlPage(p => (p - 1 + intlTotalPages) % intlTotalPages)}
                      className="p-0.5 rounded hover:bg-white/10 transition-colors cursor-pointer"
                      title="Previous page"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <span className="tabular-nums">
                      P{intlPage + 1}/{intlTotalPages}
                    </span>
                    <button
                      onClick={() => setIntlPage(p => (p + 1) % intlTotalPages)}
                      className="p-0.5 rounded hover:bg-white/10 transition-colors cursor-pointer"
                      title="Next page"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
                <span className="px-2 py-0.5 rounded-md bg-blue-600 text-white text-[11px] font-black font-mono tabular-nums min-w-[28px] text-center">
                  {visibleIntlFlights.length}
                </span>
              </div>

              {/* Cycle / Page progress bar */}
              {layoutMode === 'AUTO_CYCLE' && enabledCyclePages.length > 1 ? (
                !isPaused && (
                  <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-white/5 overflow-hidden">
                    <div
                      key={`intl-cycle-${activeCyclePage}-${currentCycleDurationMs}`}
                      className="h-full bg-sky-400/80 tv-page-progress"
                      style={{ ['--tv-page-duration' as any]: `${currentCycleDurationMs}ms` }}
                    />
                  </div>
                )
              ) : scrollMode === 'PAGED' && !isPaused && intlTotalPages > 1 ? (
                <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-white/5 overflow-hidden">
                  <div
                    key={`intl-prog-${intlPage}`}
                    className="h-full bg-sky-400/80 tv-page-progress"
                    style={{ ['--tv-page-duration' as any]: `${effectiveIntlPageMs}ms` }}
                  />
                </div>
              ) : null}
            </div>

            {/* Table Column Header */}
            <div
              className={`${T.colHeader} grid grid-cols-[78px_78px_minmax(130px,1.25fr)_50px_68px_minmax(130px,1.45fr)_104px] sm:grid-cols-[90px_90px_minmax(150px,1.3fr)_56px_78px_minmax(160px,1.5fr)_114px] items-center gap-2 px-3.5 py-1.5 text-[9.5px] sm:text-[10px] font-black uppercase tracking-[0.14em] shrink-0`}
            >
              <div>STA / ETA</div>
              <div>STD / ETD</div>
              <div>FLIGHT</div>
              <div className="text-center">DEST</div>
              <div className="text-center">STAND</div>
              <div>CREW / UNIT</div>
              <div className="text-right">STATUS</div>
            </div>

            {/* Flight Rows Container */}
            <div
              ref={intlScrollRef}
              className={`flex-1 min-h-0 ${
                scrollMode === 'SCROLL' ? 'overflow-y-auto no-scrollbar' : 'overflow-hidden'
              } divide-y ${T.rowDivider}`}
            >
              {displayedIntlFlights.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center py-8 text-center">
                  <Plane className={`w-8 h-8 mb-2 opacity-20 ${T.textMuted}`} />
                  <p className={`text-xs font-black uppercase tracking-widest ${T.textMuted}`}>
                    No International Flights in {data.activeShift} Shift Window
                  </p>
                </div>
              ) : (
                displayedIntlFlights.map((f, idx) => (
                  <div
                    key={f.id}
                    className={`grid grid-cols-[78px_78px_minmax(130px,1.25fr)_50px_68px_minmax(130px,1.45fr)_104px] sm:grid-cols-[90px_90px_minmax(150px,1.3fr)_56px_78px_minmax(160px,1.5fr)_114px] items-center gap-2 ${fontCfg.rowPad} ${getIntlRowBg(
                      f,
                      idx
                    )} transition-colors duration-300`}
                  >
                    {/* STA / ETA */}
                    <div className={`font-mono tabular-nums leading-tight ${fontCfg.time}`}>
                      <div className={`flex items-center gap-1 ${T.textMuted}`}>
                        <span className="text-[8.5px] font-bold opacity-70 w-6">STA</span>
                        <span className={`font-bold ${T.textSub}`}>
                          {f.isStaOvernight ? 'DEP' : f.sta || '--:--'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 mt-0.5">
                        <span className={`text-[8.5px] font-bold opacity-70 w-6 ${T.textMuted}`}>
                          ETA
                        </span>
                        <span
                          className={`font-black ${
                            f.isEtaDelayed
                              ? 'text-rose-400'
                              : f.eta
                              ? 'text-sky-400'
                              : T.textMuted
                          }`}
                        >
                          {f.isStaOvernight ? '—' : f.eta || '—'}
                        </span>
                      </div>
                    </div>

                    {/* STD / ETD */}
                    <div className={`font-mono tabular-nums leading-tight ${fontCfg.time}`}>
                      <div className={`flex items-center gap-1 ${T.textMuted}`}>
                        <span className="text-[8.5px] font-bold opacity-70 w-6">STD</span>
                        <span className={`font-bold ${T.textSub}`}>{f.std}</span>
                      </div>
                      <div className="flex items-center gap-1 mt-0.5">
                        <span className={`text-[8.5px] font-bold opacity-70 w-6 ${T.textMuted}`}>
                          ETD
                        </span>
                        <span
                          className={`font-black ${
                            f.isEtdDelayed ? 'text-rose-400' : 'text-sky-400'
                          }`}
                        >
                          {f.etd}
                        </span>
                      </div>
                    </div>

                    {/* FLIGHT (Tail + Number + A/C Type) */}
                    <div className="flex items-center gap-2.5 min-w-0">
                      <AirlineTailIcon
                        code={f.airlineCode}
                        flightNumber={f.flightNumber}
                        size={density === 'large' ? 'lg' : 'md'}
                        isLight={isLight}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className={`${fontCfg.flight} font-[900] tracking-tight leading-none truncate ${T.textMain}`}>
                            {f.flightNumber}
                          </span>
                          {f.isAdhoc && (
                            <span className="px-1 py-0.2 rounded bg-amber-500/20 text-amber-400 border border-amber-400/40 text-[8px] font-black uppercase">
                              ADHOC
                            </span>
                          )}
                        </div>
                        {(f.aircraftType || f.volumeUplifted || f.frtFor) && (
                          <div className={`text-[9.5px] font-mono font-bold truncate mt-0.5 ${T.textMuted}`}>
                            {f.aircraftType}
                            {f.aircraftReg ? ` • ${f.aircraftReg}` : ''}
                            {f.frtFor && !f.volumeUplifted && (
                              <span className="text-sky-400 ml-1.5">
                                FRT {f.frtFor}
                              </span>
                            )}
                            {f.volumeUplifted ? (
                              <span className="text-emerald-400 ml-1.5">
                                ({fmtCompactL(f.volumeUplifted)} L)
                              </span>
                            ) : null}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* DEST (3-letter IATA) */}
                    <div className={`text-center font-mono font-black tracking-wider text-xs sm:text-sm ${T.textSub}`}>
                      {f.destinationCode}
                    </div>

                    {/* STAND (ICAO Yellow Apron Signage Plaque) */}
                    <div className="flex justify-center">
                      <span
                        className={`inline-flex items-center justify-center rounded-md font-mono font-[900] tracking-tight uppercase min-w-[48px] text-center ${fontCfg.stand} ${T.standPlaque}`}
                      >
                        {f.stand}
                      </span>
                    </div>

                    {/* CREW (Operator / Officer + Equipment Unit Badge) */}
                    <div className="min-w-0 flex items-center gap-1.5">
                      <div className="min-w-0 flex-1">
                        <div
                          className={`${fontCfg.team} font-black tracking-tight uppercase truncate ${
                            f.teamLabel === 'UNASSIGNED'
                              ? 'text-slate-500 italic font-bold'
                              : T.textMain
                          }`}
                        >
                          {f.teamLabel}
                        </div>
                        {f.remarks && (
                          <div className="text-[9px] text-amber-400 font-semibold truncate">
                            {f.remarks}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {f.vehicleId ? (
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-black border ${equipmentBadgeSoftClass(
                              f.vehicleId
                            )}`}
                          >
                            {f.vehicleId}
                          </span>
                        ) : (
                          <span
                            className={`px-1.5 py-0.5 rounded text-[8.5px] font-mono font-black border ${
                              f.equipmentUsage === 'HYDRANT'
                                ? 'bg-sky-500/15 text-sky-300 border-sky-400/35'
                                : 'bg-amber-500/15 text-amber-300 border-amber-400/35'
                            }`}
                          >
                            {f.equipmentUsage === 'HYDRANT' ? 'HD' : 'RF'}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* STATUS PILL (uniform fixed size; Fuel Req timing anchored cleanly underneath without shifting badge) */}
                    <div className="flex justify-end items-center">
                      <div className="relative inline-flex items-center justify-center">
                        <span
                          className={`inline-flex items-center justify-center rounded-md border font-black uppercase tracking-wider text-center leading-none whitespace-nowrap ${fontCfg.status} ${getStatusBadgeClasses(
                            f.displayStatus,
                            isLight,
                            f.dispatchAcked
                          )}`}
                        >
                          {f.displayStatus === 'FUEL REQ' && f.dispatchAcked ? 'REQ ✓' : f.displayStatus}
                        </span>
                        {f.displayStatus === 'FUEL REQ' && (f.dispatchTime || f.dispatchAckTime) && (
                          <span
                            className={`absolute top-full left-1/2 -translate-x-1/2 mt-[2px] text-[8.5px] font-mono font-bold tabular-nums leading-none whitespace-nowrap pointer-events-none ${
                              f.dispatchAcked ? 'text-fuchsia-300/90' : 'text-rose-300/90'
                            }`}
                          >
                            {f.dispatchAcked
                              ? f.dispatchTime && f.dispatchAckTime && f.dispatchTime !== f.dispatchAckTime
                                ? `${f.dispatchTime} • ✓${f.dispatchAckTime}`
                                : `✓ ${f.dispatchAckTime || f.dispatchTime}`
                              : f.dispatchTime}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        )}

        {/* ── DOMESTIC FLIGHTS DECK ── */}
        {showDomDeck && (
          <section
            className={`${T.panel} rounded-xl flex flex-col min-h-0 overflow-hidden ${
              layoutMode === 'SPLIT' ? 'flex-[2]' : 'flex-1'
            }`}
          >
            {/* Deck Header */}
            <div className={`${T.panelHeader} px-3.5 py-2 flex items-center justify-between gap-2 shrink-0 relative`}>
              <div className="flex items-center gap-2.5 min-w-0">
                <Zap className="w-4 h-4 text-emerald-400 shrink-0" />
                <span className="text-xs sm:text-sm font-black uppercase tracking-[0.14em] text-emerald-400 truncate">
                  DOMESTIC FLIGHTS
                </span>
                <span className="hidden sm:inline-flex items-center gap-1.5 text-[10px] font-mono font-bold uppercase text-slate-400 ml-1">
                  <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-400/25">
                    {visibleDomFlights.filter(f => f.displayStatus === 'COMPLETED').length} DONE
                  </span>
                  {visibleDomFlights.filter(f => f.displayStatus === 'IN PROGRESS').length > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-400/30">
                      {visibleDomFlights.filter(f => f.displayStatus === 'IN PROGRESS').length} LIVE
                    </span>
                  )}
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {layoutMode === 'AUTO_CYCLE' && enabledCyclePages.length > 1 && (
                  <div className="hidden sm:flex items-center gap-1 bg-slate-900/60 border border-slate-700/60 rounded-lg px-1.5 py-0.5">
                    {enabledCyclePages.map(pid => (
                      <button
                        key={pid}
                        onClick={() => setActiveCyclePage(pid)}
                        className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-black uppercase transition-colors cursor-pointer ${
                          activeCyclePage === pid
                            ? 'bg-emerald-500 text-slate-950'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {pid}
                      </button>
                    ))}
                  </div>
                )}
                {scrollMode === 'PAGED' && domTotalPages > 1 && (
                  <div className="flex items-center gap-1.5 text-[10px] font-mono font-bold text-slate-400">
                    <button
                      onClick={() => setDomPage(p => (p - 1 + domTotalPages) % domTotalPages)}
                      className="p-0.5 rounded hover:bg-white/10 transition-colors cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <span className="tabular-nums">
                      P{domPage + 1}/{domTotalPages}
                    </span>
                    <button
                      onClick={() => setDomPage(p => (p + 1) % domTotalPages)}
                      className="p-0.5 rounded hover:bg-white/10 transition-colors cursor-pointer"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
                <span className="px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[11px] font-black font-mono tabular-nums min-w-[28px] text-center">
                  {visibleDomFlights.length}
                </span>
              </div>

              {layoutMode === 'AUTO_CYCLE' && enabledCyclePages.length > 1 ? (
                !isPaused && (
                  <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-white/5 overflow-hidden">
                    <div
                      key={`dom-cycle-${activeCyclePage}-${currentCycleDurationMs}`}
                      className="h-full bg-emerald-400/80 tv-page-progress"
                      style={{ ['--tv-page-duration' as any]: `${currentCycleDurationMs}ms` }}
                    />
                  </div>
                )
              ) : scrollMode === 'PAGED' && !isPaused && domTotalPages > 1 ? (
                <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-white/5 overflow-hidden">
                  <div
                    key={`dom-prog-${domPage}`}
                    className="h-full bg-emerald-400/80 tv-page-progress"
                    style={{ ['--tv-page-duration' as any]: `${effectiveDomPageMs}ms` }}
                  />
                </div>
              ) : null}
            </div>

            {/* Domestic Column Header */}
            <div
              className={`${T.colHeader} grid grid-cols-[64px_minmax(115px,1.1fr)_52px_48px_minmax(100px,1.4fr)_104px] sm:grid-cols-[76px_minmax(140px,1.1fr)_58px_56px_minmax(140px,1.5fr)_114px] items-center gap-2 px-3.5 py-1.5 text-[9.5px] sm:text-[10px] font-black uppercase tracking-[0.14em] shrink-0`}
            >
              <div>STD</div>
              <div>FLIGHT</div>
              <div className="text-center">DEST</div>
              <div className="text-center">REG</div>
              <div>REMARK / UNIT</div>
              <div className="text-right">STATUS</div>
            </div>

            {/* Domestic Rows Container */}
            <div
              ref={domScrollRef}
              className={`flex-1 min-h-0 ${
                scrollMode === 'SCROLL' ? 'overflow-y-auto no-scrollbar' : 'overflow-hidden'
              } divide-y ${T.rowDivider}`}
            >
              {displayedDomFlights.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center py-6 text-center">
                  <Plane className={`w-7 h-7 mb-1.5 opacity-20 ${T.textMuted}`} />
                  <p className={`text-xs font-black uppercase tracking-widest ${T.textMuted}`}>
                    No Domestic Flights Scheduled in {data.activeShift} Shift
                  </p>
                </div>
              ) : (
                displayedDomFlights.map((f, idx) => (
                  <div
                    key={f.id}
                    className={`grid grid-cols-[64px_minmax(115px,1.1fr)_52px_48px_minmax(100px,1.4fr)_104px] sm:grid-cols-[76px_minmax(140px,1.1fr)_58px_56px_minmax(140px,1.5fr)_114px] items-center gap-2 py-1.5 px-3.5 ${getDomRowBg(
                      f,
                      idx
                    )} transition-colors duration-300`}
                  >
                    {/* STD / ETD */}
                    <div className="font-mono tabular-nums leading-tight">
                      <div className={`${fontCfg.time} font-black ${T.textMain}`}>{f.std}</div>
                      {f.isEtdDelayed && (
                        <div className="text-[10px] font-black text-rose-400">ETD {f.etd}</div>
                      )}
                    </div>

                    {/* FLIGHT */}
                    <div className="flex items-center gap-2 min-w-0">
                      <AirlineTailIcon code={f.airlineCode} flightNumber={f.flightNumber} size="sm" isLight={isLight} />
                      <span className={`${fontCfg.flight} font-[900] tracking-tight truncate ${T.textMain}`}>
                        {f.flightNumber}
                      </span>
                    </div>

                    {/* DEST */}
                    <div className={`text-center font-mono font-bold text-xs ${T.textSub}`}>
                      {f.destinationCode}
                    </div>

                    {/* REG */}
                    <div className="flex justify-center">
                      <span
                        className={`inline-flex items-center justify-center min-w-[28px] px-1.5 py-0.5 rounded font-mono font-black text-xs ${
                          isLight ? 'bg-slate-200 text-slate-900' : 'bg-slate-800 text-white border border-slate-700'
                        }`}
                      >
                        {f.regShort}
                      </span>
                    </div>

                    {/* REMARK / VEHICLE */}
                    <div className="min-w-0 flex items-center gap-1.5">
                      {f.vehicleId && (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-black border shrink-0 ${equipmentBadgeSoftClass(
                            f.vehicleId
                          )}`}
                        >
                          {f.vehicleId}
                        </span>
                      )}
                      <span className={`text-[11px] font-medium truncate ${f.remarks ? 'text-amber-400 font-bold' : T.textMuted}`}>
                        {f.remarks || (f.volumeUplifted ? `${fmtExactNum(f.volumeUplifted)} L uplifted` : '—')}
                      </span>
                    </div>

                    {/* STATUS (uniform fixed size; Fuel Req timing anchored cleanly underneath without shifting badge) */}
                    <div className="flex justify-end items-center">
                      <div className="relative inline-flex items-center justify-center">
                        <span
                          className={`inline-flex items-center justify-center rounded-md border font-black uppercase tracking-wider text-center leading-none whitespace-nowrap ${fontCfg.status} ${getStatusBadgeClasses(
                            f.displayStatus,
                            isLight,
                            f.dispatchAcked
                          )}`}
                        >
                          {f.displayStatus === 'FUEL REQ' && f.dispatchAcked ? 'REQ ✓' : f.displayStatus}
                        </span>
                        {f.displayStatus === 'FUEL REQ' && (f.dispatchTime || f.dispatchAckTime) && (
                          <span
                            className={`absolute top-full left-1/2 -translate-x-1/2 mt-[2px] text-[8.5px] font-mono font-bold tabular-nums leading-none whitespace-nowrap pointer-events-none ${
                              f.dispatchAcked ? 'text-fuchsia-300/90' : 'text-rose-300/90'
                            }`}
                          >
                            {f.dispatchAcked
                              ? f.dispatchTime && f.dispatchAckTime && f.dispatchTime !== f.dispatchAckTime
                                ? `${f.dispatchTime} • ✓${f.dispatchAckTime}`
                                : `✓ ${f.dispatchAckTime || f.dispatchTime}`
                              : f.dispatchTime}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        )}

        {/* ── FLEET, TANK & DAILY QC READINESS DECK (FLEET / AUTO-CYCLE Slide 3) ── */}
        {showFleetDeck && (
          <section className={`${T.panel} rounded-xl flex-1 flex flex-col min-h-0 overflow-hidden`}>
            <div className={`${T.panelHeader} px-4 py-2.5 flex items-center justify-between shrink-0 relative`}>
              <div className="flex items-center gap-2.5">
                <Truck className="w-4 h-4 text-sky-400" />
                <span className="text-xs sm:text-sm font-black uppercase tracking-[0.14em] text-sky-400">
                  APRON FLEET, JIG QC &amp; FUEL FARM STATUS
                </span>
              </div>
              <div className="flex items-center gap-2 text-[10px] font-mono font-bold">
                {layoutMode === 'AUTO_CYCLE' && enabledCyclePages.length > 1 && (
                  <div className="hidden sm:flex items-center gap-1 bg-slate-900/60 border border-slate-700/60 rounded-lg px-1.5 py-0.5">
                    {enabledCyclePages.map(pid => (
                      <button
                        key={pid}
                        onClick={() => setActiveCyclePage(pid)}
                        className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-black uppercase transition-colors cursor-pointer ${
                          activeCyclePage === pid
                            ? 'bg-sky-500 text-slate-950'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {pid}
                      </button>
                    ))}
                  </div>
                )}
                <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-400/30">
                  QC PASS: {data.telemetry.qcPassCount}/{data.telemetry.qcTotalCount}
                </span>
                {data.telemetry.qcHoldCount > 0 && (
                  <span className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-400/30 animate-pulse">
                    HOLD: {data.telemetry.qcHoldCount}
                  </span>
                )}
              </div>
              {!isPaused && layoutMode === 'AUTO_CYCLE' && enabledCyclePages.length > 1 && (
                <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-white/5 overflow-hidden">
                  <div
                    key={`fleet-cycle-${activeCyclePage}-${currentCycleDurationMs}`}
                    className="h-full bg-sky-400/80 tv-page-progress"
                    style={{ ['--tv-page-duration' as any]: `${currentCycleDurationMs}ms` }}
                  />
                </div>
              )}
            </div>

            <div
              ref={fleetScrollRef}
              className="flex-1 min-h-0 overflow-y-auto no-scrollbar p-3.5 space-y-4"
            >
              {/* Mobile Fleet Grid */}
              <div>
                <h3 className={`text-[10px] font-black uppercase tracking-[0.18em] mb-2 ${T.textMuted}`}>
                  REFUELLERS &amp; HYDRANT DISPENSERS ({data.telemetry.fleetWithQc.length} UNITS)
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
                  {data.telemetry.fleetWithQc.map(eq => {
                    const pct = eq.maxCapacity > 0 ? Math.round((eq.currentVolume / eq.maxCapacity) * 100) : null;
                    const isAvail = eq.status === EquipmentStatus.AVAILABLE;
                    const isInUse = eq.status === EquipmentStatus.IN_USE || eq.status === EquipmentStatus.REFUELLING;
                    const isDown = eq.status === EquipmentStatus.MAINTENANCE || eq.status === EquipmentStatus.OUT_OF_SERVICE;

                    return (
                      <div key={eq.id} className={`${T.card} rounded-xl p-3 flex flex-col justify-between`}>
                        <div className="flex items-center justify-between gap-2">
                          <span className={`px-2 py-0.5 rounded-md text-xs font-mono font-black border ${equipmentBadgeSoftClass(eq.id)}`}>
                            {eq.id}
                          </span>
                          <span
                            className={`text-[9px] font-black uppercase px-1.5 py-0.5 rounded border ${
                              isAvail
                                ? 'bg-emerald-500/15 text-emerald-400 border-emerald-400/35'
                                : isInUse
                                ? 'bg-blue-500/20 text-blue-300 border-blue-400/40'
                                : 'bg-rose-500/15 text-rose-400 border-rose-400/35'
                            }`}
                          >
                            {eq.status}
                          </span>
                        </div>

                        {pct !== null ? (
                          <div className="mt-2.5">
                            <div className="flex justify-between text-[10px] font-mono font-bold mb-1">
                              <span className={T.textMuted}>BOWSER VOL</span>
                              <span className={pct < 25 ? 'text-rose-400' : pct < 45 ? 'text-amber-400' : 'text-sky-400'}>
                                {fmtCompactL(eq.currentVolume)} L ({pct}%)
                              </span>
                            </div>
                            <div className="h-1.5 bg-slate-800/80 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  pct < 25 ? 'bg-rose-500' : pct < 45 ? 'bg-amber-400' : 'bg-sky-400'
                                }`}
                                style={{ width: `${Math.min(100, pct)}%` }}
                              />
                            </div>
                          </div>
                        ) : (
                          <div className={`mt-2.5 text-[10px] font-mono uppercase ${T.textMuted}`}>
                            HYDRANT PIT DISPENSER
                          </div>
                        )}

                        <div className="mt-2 pt-2 border-t border-slate-700/40 flex items-center justify-between text-[9.5px] font-bold uppercase">
                          <span className={T.textMuted}>JIG DAILY QC</span>
                          {eq.qc?.hasDefectOrHold ? (
                            <span className="text-rose-400 flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3" /> HOLD
                            </span>
                          ) : eq.qc?.isFullyCompleted ? (
                            <span className="text-emerald-400 flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" /> CLEARED
                            </span>
                          ) : (
                            <span className={isDown ? 'text-slate-500' : 'text-amber-400'}>
                              {eq.qc?.completedFormsCount || 0}/2 DONE
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Jet A-1 Storage Tanks Strip */}
              <div>
                <h3 className={`text-[10px] font-black uppercase tracking-[0.18em] mb-2 ${T.textMuted}`}>
                  MAIN FUEL FARM TANKS
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {data.telemetry.tanks.slice(0, 8).map(tk => {
                    const pct = tk.capacity > 0 ? Math.round((tk.currentLevel / tk.capacity) * 100) : 0;
                    const isService = tk.name.toUpperCase().includes(data.telemetry.serviceTankName);
                    return (
                      <div
                        key={tk.id}
                        className={`${T.card} rounded-xl p-2.5 ${isService ? 'ring-1 ring-sky-400/60' : ''}`}
                      >
                        <div className="flex items-center justify-between">
                          <span className={`text-xs font-black uppercase ${T.textMain}`}>
                            {tk.name.replace(/\s*\((NFF|OFF)\)/i, '')}
                          </span>
                          <span
                            className={`text-[8.5px] font-black uppercase px-1.5 py-0.5 rounded ${
                              isService
                                ? 'bg-sky-500/20 text-sky-300'
                                : tk.status === 'ACTIVE'
                                ? 'bg-emerald-500/15 text-emerald-400'
                                : 'bg-slate-700/50 text-slate-400'
                            }`}
                          >
                            {isService ? 'SERVICE' : tk.status || 'STANDBY'}
                          </span>
                        </div>
                        <div className="mt-1.5 flex items-baseline justify-between font-mono">
                          <span className="text-sm font-black text-sky-400">{pct}%</span>
                          <span className={`text-[10px] ${T.textMuted}`}>{fmtCompactL(tk.currentLevel)} L</span>
                        </div>
                        <div className="mt-1 h-1.5 bg-slate-800 rounded-full overflow-hidden">
                          <div className="h-full bg-sky-400 rounded-full" style={{ width: `${Math.min(100, pct)}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>
        )}
      </main>

      {/* ═══════════════════════════════════════════════════════════════════ */}
      {/* ZONE 4: LIVE AVIATION MARQUEE TICKER (DUTY IN-CHARGE, DOM TEAMS,    */}
      {/* BRIEFING, DELAYS) & FIXED VIA [MLE] METAR WEATHER FOOTER            */}
      {/* ═══════════════════════════════════════════════════════════════════ */}
      <footer className={`${T.tickerBg} h-10 sm:h-11 px-3 flex items-center gap-3 shrink-0 overflow-hidden`}>
        {/* Scrolling Marquee Ticker */}
        <div className="flex-1 min-w-0 overflow-hidden relative">
          <div
            className="tv-ticker-track items-center gap-8"
            style={{ ['--tv-ticker-duration' as any]: `${Math.max(28, tickerList.length * 7)}s` }}
          >
            {[...tickerList, ...tickerList].map((item, idx) => (
              <div
                key={`${item.id}-${idx}`}
                className="inline-flex items-center gap-2 whitespace-nowrap text-[11px] sm:text-xs font-mono font-bold tracking-wide"
              >
                {item.airlineCode ? (
                  <AirlineTailIcon code={item.airlineCode} size="sm" />
                ) : item.kind === 'command' ? (
                  <Users className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                ) : item.kind === 'briefing' ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                ) : item.kind === 'diesel' ? (
                  <Droplet className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                ) : (
                  <Clock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                )}
                <span
                  className={
                    item.kind === 'delay'
                      ? 'text-rose-400 font-black'
                      : item.kind === 'fuel_req'
                      ? 'text-amber-300 font-black'
                      : item.kind === 'briefing'
                      ? 'text-amber-300'
                      : item.kind === 'command'
                      ? 'text-slate-100 font-black'
                      : 'text-emerald-300 font-black'
                  }
                >
                  {item.label}
                </span>
                <span className="text-slate-600 ml-4">/</span>
              </div>
            ))}
          </div>
        </div>

        {/* Fixed Right VIA [MLE] Official MMS VRMM METAR Weather & Visibility Pill (Refreshes every 3 min) */}
        <div
          className="flex items-center gap-2.5 pl-3 border-l border-slate-700/80 shrink-0 text-[10.5px] sm:text-xs font-mono font-bold whitespace-nowrap"
          title={
            weather.rawMetar
              ? `${weather.source}: ${weather.rawMetar}${weather.sigmetText ? `\nSIGMET: ${weather.sigmetText}` : ''}`
              : `VIA [MLE] Surface Weather (${weather.conditionLabel}) • Visibility ${weather.visibilityLabel}`
          }
        >
          <span className="text-[#56c8eb] font-black tracking-wider">VIA[MLE]:</span>
          <span className="inline-flex items-center gap-1 text-white" title={`Condition: ${weather.conditionLabel}${weather.dewPointC !== undefined ? ` • Dew Point ${weather.dewPointC}°C` : ''}`}>
            <WeatherIcon className={`w-3.5 h-3.5 ${weather.conditionKind === 'storm' ? 'text-rose-400 animate-pulse' : 'text-amber-300'}`} />
            {Number.isInteger(weather.tempC) ? `${weather.tempC}°C` : `${weather.tempC.toFixed(1)}°C`}
          </span>
          <span className="text-slate-600">•</span>
          <span className="inline-flex items-center gap-1 text-slate-200">
            <Wind className="w-3.5 h-3.5 text-sky-400" />
            {weather.windDisplay}
          </span>
          <span className="hidden sm:inline text-slate-600">•</span>
          <span className="hidden sm:inline-flex items-center gap-1 text-slate-300" title="Relative Humidity (from METAR Temp/Dewpoint)">
            <Droplet className="w-3 h-3 text-cyan-400" />
            {weather.humidity}%
          </span>
          <span className="hidden md:inline text-slate-600">•</span>
          <span
            className={`hidden md:inline-flex items-center gap-1 ${
              weather.visibilityStatus === 'low'
                ? 'text-rose-400 animate-pulse'
                : weather.visibilityStatus === 'moderate'
                ? 'text-amber-300'
                : 'text-emerald-300'
            }`}
            title={`Prevailing Horizontal Visibility at VRMM: ${weather.visibilityLabel}${weather.trendText ? ` (${weather.trendText})` : ''}`}
          >
            <Eye className="w-3.5 h-3.5" />
            {weather.visibilityLabel}
          </span>
        </div>
      </footer>

      {/* ═══════════════════════════════════════════════════════════════════ */}
      {/* AUTO-HIDING FLOATING TV CONTROL DOCK (SETTINGS OPENS ABOVE BAR)     */}
      {/* ═══════════════════════════════════════════════════════════════════ */}
      <div
        className={`fixed bottom-14 right-4 z-[220] flex flex-col items-end gap-2 transition-all duration-300 ${
          controlsVisible || showSettingsDrawer
            ? 'opacity-100 translate-y-0 pointer-events-auto'
            : 'opacity-0 translate-y-3 pointer-events-none'
        }`}
      >
        {/* Expanded Display Configuration Popover — Opens ABOVE the settings bar */}
        {showSettingsDrawer && (
          <div className="w-80 sm:w-[340px] max-h-[75vh] overflow-y-auto custom-scrollbar bg-[#0b1220]/98 backdrop-blur-2xl border border-slate-600/70 rounded-2xl p-4 shadow-[0_18px_48px_rgba(0,0,0,0.75)] text-slate-100 space-y-3.5 animate-in fade-in slide-in-from-bottom-2 duration-200">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <div className="flex items-center gap-2">
                <Tv className="w-4 h-4 text-sky-400" />
                <span className="text-[11px] font-black uppercase tracking-widest">TV Portrait Controls</span>
              </div>
              <button
                onClick={() => setShowSettingsDrawer(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Mobile Layout Selector */}
            <div className="sm:hidden">
              <label className="text-[9.5px] font-black uppercase tracking-widest text-slate-400 block mb-1.5">
                Board Layout
              </label>
              <div className="grid grid-cols-5 gap-1">
                {(['SPLIT', 'AUTO_CYCLE', 'INTL', 'DOM', 'FLEET'] as TvLayoutMode[]).map(m => (
                  <button
                    key={m}
                    onClick={() => setLayoutMode(m)}
                    className={`py-1.5 rounded-lg text-[9px] font-black uppercase cursor-pointer ${
                      layoutMode === m ? 'bg-sky-500 text-slate-950' : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {m === 'AUTO_CYCLE' ? 'CYCLE' : m}
                  </button>
                ))}
              </div>
            </div>

            {/* Playback Mode: Smooth Auto-Scroll vs FIDS Pages */}
            <div>
              <label className="text-[9.5px] font-black uppercase tracking-widest text-slate-400 block mb-1.5">
                Flight List Motion (S)
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  onClick={() => setScrollMode('SCROLL')}
                  className={`py-1.5 px-2.5 rounded-lg text-[10px] font-black uppercase tracking-wider border flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    scrollMode === 'SCROLL'
                      ? 'bg-sky-500 text-slate-950 border-sky-400'
                      : 'bg-slate-800/80 text-slate-300 border-slate-700 hover:text-white'
                  }`}
                >
                  <ArrowDownUp className="w-3.5 h-3.5" />
                  Auto-Scroll
                </button>
                <button
                  onClick={() => setScrollMode('PAGED')}
                  className={`py-1.5 px-2.5 rounded-lg text-[10px] font-black uppercase tracking-wider border flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    scrollMode === 'PAGED'
                      ? 'bg-sky-500 text-slate-950 border-sky-400'
                      : 'bg-slate-800/80 text-slate-300 border-slate-700 hover:text-white'
                  }`}
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  Paged
                </button>
              </div>
            </div>

            {/* Cycle Mode: Pages to Display & Allocated Duration per Page */}
            <div className="bg-slate-900/70 border border-slate-700/60 rounded-xl p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[9.5px] font-black uppercase tracking-widest text-slate-300">
                  Cycle Pages &amp; Duration
                </label>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => applyCyclePreset('INT_DOM')}
                    className={`px-1.5 py-0.5 rounded text-[8.5px] font-black uppercase border transition-colors cursor-pointer ${
                      cycleConfig.INTL.enabled && cycleConfig.DOM.enabled && !cycleConfig.FLEET.enabled
                        ? 'bg-sky-500 text-slate-950 border-sky-400'
                        : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-white'
                    }`}
                  >
                    INT + DOM
                  </button>
                  <button
                    onClick={() => applyCyclePreset('ALL')}
                    className={`px-1.5 py-0.5 rounded text-[8.5px] font-black uppercase border transition-colors cursor-pointer ${
                      cycleConfig.INTL.enabled && cycleConfig.DOM.enabled && cycleConfig.FLEET.enabled
                        ? 'bg-sky-500 text-slate-950 border-sky-400'
                        : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-white'
                    }`}
                  >
                    ALL
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                {CYCLE_PAGE_ORDER.map(pageId => {
                  const cfg = cycleConfig[pageId];
                  const isOnlyEnabled = cfg.enabled && enabledCyclePages.length === 1;
                  return (
                    <div
                      key={pageId}
                      className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg border transition-colors ${
                        cfg.enabled
                          ? 'bg-slate-800/80 border-slate-600/60'
                          : 'bg-slate-900/50 border-slate-800 opacity-55'
                      }`}
                    >
                      <button
                        onClick={() => toggleCyclePage(pageId)}
                        disabled={isOnlyEnabled}
                        className={`flex items-center gap-2 text-left min-w-0 flex-1 ${
                          isOnlyEnabled ? 'cursor-not-allowed' : 'cursor-pointer'
                        }`}
                        title={isOnlyEnabled ? 'At least one page must remain enabled' : `Toggle ${CYCLE_PAGE_LABELS[pageId]} in Cycle`}
                      >
                        <span
                          className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 transition-colors ${
                            cfg.enabled
                              ? 'bg-sky-500 border-sky-400 text-slate-950'
                              : 'bg-slate-900 border-slate-600 text-transparent'
                          }`}
                        >
                          <Check className="w-3 h-3 stroke-[3]" />
                        </span>
                        <span className="text-[10.5px] font-black uppercase tracking-wide text-slate-100 truncate">
                          {CYCLE_PAGE_LABELS[pageId]}
                        </span>
                      </button>

                      {/* Duration Stepper */}
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          onClick={() => adjustCycleDuration(pageId, -5)}
                          disabled={!cfg.enabled || cfg.durationSec <= 5}
                          className="w-6 h-6 rounded-md bg-slate-900 border border-slate-700 hover:border-sky-400/60 disabled:opacity-35 flex items-center justify-center text-slate-200 cursor-pointer"
                          title="Decrease by 5s"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="w-9 text-center font-mono text-[10.5px] font-black text-sky-300 tabular-nums">
                          {cfg.durationSec}s
                        </span>
                        <button
                          onClick={() => adjustCycleDuration(pageId, 5)}
                          disabled={!cfg.enabled || cfg.durationSec >= 180}
                          className="w-6 h-6 rounded-md bg-slate-900 border border-slate-700 hover:border-sky-400/60 disabled:opacity-35 flex items-center justify-center text-slate-200 cursor-pointer"
                          title="Increase by 5s"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Display Theme */}
            <div>
              <label className="text-[9.5px] font-black uppercase tracking-widest text-slate-400 block mb-1.5">
                TV Contrast Theme (T)
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'dark_ops', label: 'Dark Ops' },
                    { id: 'daylight', label: 'Daylight' },
                    { id: 'pitch_black', label: 'OLED Black' },
                  ] as { id: TvThemeMode; label: string }[]
                ).map(opt => (
                  <button
                    key={opt.id}
                    onClick={() => setTvTheme(opt.id)}
                    className={`py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider border transition-all cursor-pointer ${
                      tvTheme === opt.id
                        ? 'bg-sky-500 text-slate-950 border-sky-400'
                        : 'bg-slate-800/80 text-slate-300 border-slate-700 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Distance Readability / Density */}
            <div>
              <label className="text-[9.5px] font-black uppercase tracking-widest text-slate-400 block mb-1.5">
                Viewing Scale
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {(['compact', 'standard', 'large'] as TvDensityMode[]).map(d => (
                  <button
                    key={d}
                    onClick={() => setDensity(d)}
                    className={`py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider border transition-all cursor-pointer ${
                      density === d
                        ? 'bg-sky-500 text-slate-950 border-sky-400'
                        : 'bg-slate-800/80 text-slate-300 border-slate-700 hover:text-white'
                    }`}
                  >
                    {d}
                  </button>
                ))}
              </div>
            </div>

            {/* Shift Scope */}
            <div>
              <label className="text-[9.5px] font-black uppercase tracking-widest text-slate-400 block mb-1.5">
                Shift Window
              </label>
              <div className="grid grid-cols-4 gap-1">
                {(['AUTO', 'Morning', 'Evening', 'Night'] as (BriefingShift | 'AUTO')[]).map(s => (
                  <button
                    key={s}
                    onClick={() => setShiftOverride(s)}
                    className={`py-1.5 rounded-lg text-[9.5px] font-black uppercase border transition-all cursor-pointer ${
                      shiftOverride === s
                        ? 'bg-sky-500 text-slate-950 border-sky-400'
                        : 'bg-slate-800/80 text-slate-300 border-slate-700 hover:text-white'
                    }`}
                  >
                    {s === 'AUTO' ? 'Live' : s.slice(0, 4)}
                  </button>
                ))}
              </div>
            </div>

            {/* Toggles */}
            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                onClick={() => setScopeMode(s => (s === 'SHIFT' ? 'FULL_DAY' : 'SHIFT'))}
                className={`flex-1 py-1.5 px-2.5 rounded-lg text-[10px] font-black uppercase border flex items-center justify-center gap-1.5 cursor-pointer ${
                  scopeMode === 'FULL_DAY'
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40'
                    : 'bg-slate-800/80 text-slate-300 border-slate-700'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                {scopeMode === 'FULL_DAY' ? 'Full 24h Day' : 'Shift Only'}
              </button>
              <button
                onClick={() => setHideDeparted(h => !h)}
                className={`flex-1 py-1.5 px-2.5 rounded-lg text-[10px] font-black uppercase border flex items-center justify-center gap-1.5 cursor-pointer ${
                  hideDeparted
                    ? 'bg-amber-500/20 text-amber-300 border-amber-400/40'
                    : 'bg-slate-800/80 text-slate-300 border-slate-700'
                }`}
              >
                <Filter className="w-3.5 h-3.5" />
                {hideDeparted ? 'Active Only' : 'Show Departed'}
              </button>
            </div>

            <div className="text-[9px] font-mono text-slate-500 pt-1 border-t border-slate-800 flex items-center justify-between">
              <span>KEYS: F Full • Space Pause • S Scroll • 1-5 Modes</span>
              <Monitor className="w-3 h-3" />
            </div>
          </div>
        )}

        {/* Primary Floating Control Bar Pill */}
        <div className="flex items-center gap-1.5 bg-[#0b1220]/95 backdrop-blur-xl border border-slate-600/60 rounded-2xl px-2.5 py-2 shadow-[0_14px_40px_rgba(0,0,0,0.65)] text-slate-100">
          {/* Layout Mode Quick Switcher */}
          <div className="hidden sm:flex items-center bg-slate-900/90 rounded-xl p-0.5 border border-slate-700/70">
            {(
              [
                { id: 'SPLIT', label: 'SPLIT' },
                { id: 'AUTO_CYCLE', label: 'CYCLE' },
                { id: 'INTL', label: 'INTL' },
                { id: 'DOM', label: 'DOM' },
                { id: 'FLEET', label: 'FLEET' },
              ] as { id: TvLayoutMode; label: string }[]
            ).map(m => (
              <button
                key={m.id}
                onClick={() => setLayoutMode(m.id)}
                className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer ${
                  layoutMode === m.id
                    ? 'bg-sky-500 text-slate-950 shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {/* Pause / Resume Motion */}
          <button
            onClick={() => setIsPaused(p => !p)}
            className={`p-2 rounded-xl border transition-all cursor-pointer ${
              isPaused
                ? 'bg-amber-500/20 text-amber-300 border-amber-400/40'
                : 'bg-slate-800/80 text-slate-200 border-slate-700 hover:border-sky-400/50'
            }`}
            title={isPaused ? 'Resume Auto-Scroll / Cards (Space)' : 'Pause Auto-Scroll / Cards (Space)'}
          >
            {isPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
          </button>

          {/* Manual Live Refresh */}
          <button
            onClick={handleManualRefresh}
            className="p-2 rounded-xl bg-slate-800/80 text-slate-200 border border-slate-700 hover:border-sky-400/50 transition-all cursor-pointer"
            title="Refresh Live FIDS & Operational Data"
          >
            <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin text-sky-400' : ''}`} />
          </button>

          {/* Display Settings Drawer Toggle */}
          <button
            onClick={() => setShowSettingsDrawer(s => !s)}
            className={`p-2 rounded-xl border transition-all cursor-pointer ${
              showSettingsDrawer
                ? 'bg-sky-500 text-slate-950 border-sky-400'
                : 'bg-slate-800/80 text-slate-200 border-slate-700 hover:border-sky-400/50'
            }`}
            title="TV Display Settings"
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>

          {/* Fullscreen Toggle */}
          <button
            onClick={toggleFullscreen}
            className="p-2 rounded-xl bg-slate-800/80 text-slate-200 border border-slate-700 hover:border-sky-400/50 transition-all cursor-pointer"
            title={isFullscreen ? 'Exit Fullscreen (F)' : 'Enter Fullscreen (F)'}
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>

          {/* Exit TV Mode */}
          <button
            onClick={() => {
              if (document.fullscreenElement) {
                document.exitFullscreen().catch(() => {});
              }
              onExit();
            }}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer"
            title="Exit TV Portrait Display (Esc)"
          >
            <X className="w-3.5 h-3.5" />
            <span>Exit TV</span>
          </button>
        </div>
      </div>
    </div>
  );
};
