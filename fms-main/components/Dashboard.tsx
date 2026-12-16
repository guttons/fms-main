
import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { 
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, 
  PieChart, Pie, Cell, Legend, BarChart, Bar, ComposedChart
} from 'recharts';
import { MOCK_USERS } from '../constants';
import { FuelType, Tank, User, UserRole, FlightJob, Equipment, EquipmentStatus as EqStatus, EquipmentType, isDomesticFlight } from '../types';
import { AlertTriangle, AlertOctagon, TrendingDown, TrendingUp, Activity, Droplet, Users, Clock, Plane, PlaneLanding, PlaneTakeoff, ShieldCheck, BarChart3, LayoutDashboard, MapPin, CheckCircle, Truck, Play, Thermometer, CloudSun, Wind, RefreshCw, Send, Globe, Anchor, ShoppingBag, Database, Eye, ChevronRight, ChevronDown, X, Calendar, Ban, CheckCheck, Fuel, ClipboardCheck } from 'lucide-react';
import { supabaseService } from '../services/supabaseService';
import { useOperationalData } from '../context/OperationalDataContext';
import { useNotification } from '../context/NotificationContext';
import { useFuelDispatch } from '../hooks/useFuelDispatch';
import { equipmentBadgeClass, equipmentDotClass, equipmentBadgeSoftClass } from '../utils/equipmentColors';
import { TankStatusGrid } from './TankStatusGrid';
import { StockIcon } from './StockIcon';
import { serverTimeService } from '../services/serverTimeService';
import { getClaimedEquipmentId } from '../services/equipmentClaimService';
import { EquipmentClaimButton } from './EquipmentClaimButton';
import { useServerClock } from '../hooks/useServerClock';
import { cleanAircraftTypeName } from '../services/aircraftLookupService';
import { useSlidingPill } from '../hooks/useSlidingPill';

const fmtVol = (n: number) => {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}ML`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}KL`;
  return `${n}L`;
};

const formatRequestedDateTime = (raw?: string): string => {
  if (!raw || raw === '--:--') return '--:--';
  if (/^\d{2}:\d{2}(:\d{2})?$/.test(raw.trim())) return raw.trim();
  try {
    const d = new Date(raw);
    if (!isNaN(d.getTime())) {
      const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
      const p = serverTimeService.getMaldivesParts(d.getTime());
      const day = String(p.day).padStart(2, '0');
      const month = months[p.month - 1];
      const hours = String(p.hour).padStart(2, '0');
      const minutes = String(p.minute).padStart(2, '0');
      if (!raw.includes('T') && !raw.includes(':')) return `${day}-${month}-${p.year}`;
      return `${day}-${month}-${p.year} • ${hours}:${minutes}`;
    }
  } catch {}
  return raw;
};

// Helper functions for real-time chart calculations (pinned to Indian/Maldives UTC+5)
const parseToLocalMinutes = (timeVal?: string): number | null => {
  if (!timeVal || timeVal === '--:--' || timeVal === 'N/A' || timeVal === '-') return null;
  if (typeof timeVal === 'string' && timeVal.includes('T')) {
    const d = new Date(timeVal);
    if (!isNaN(d.getTime())) {
      const p = serverTimeService.getMaldivesParts(d.getTime());
      return p.hour * 60 + p.minute;
    }
  }
  const match = String(timeVal).trim().match(/^(\d{1,2}):(\d{2})/);
  if (match) {
    return parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
  }
  return null;
};

const getShiftHours = (shiftName?: string): string[] => {
  switch (shiftName) {
    case 'Evening':
      return ['15:00', '16:00', '17:00', '18:00', '19:00', '20:00', '21:00', '22:00', '23:00', '00:00'];
    case 'Night':
      return ['22:00', '23:00', '00:00', '01:00', '02:00', '03:00', '04:00', '05:00', '06:00', '07:00', '08:00'];
    case 'Morning':
    default:
      return ['06:00', '07:00', '08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00'];
  }
};

const getFuelColorClass = (volume: number | undefined, maxCapacity: number): string => {
  if (volume === undefined) return 'text-primary';
  
  // Rule for 16K (16000) or 19K (19000)
  if (maxCapacity === 16000 || maxCapacity === 19000) {
    if (volume < 5000) return 'text-error';
    if (volume <= 10000) return 'text-warning';
    return 'text-primary';
  }
  
  // Rule for 58K (58000)
  if (maxCapacity === 58000) {
    if (volume < 10000) return 'text-error';
    if (volume < 20000) return 'text-warning';
    return 'text-primary';
  }
  
  // Default/Fallback logic using percentage
  if (maxCapacity > 0) {
    const pct = (volume / maxCapacity) * 100;
    if (pct < 15) return 'text-error';
    if (pct < 30) return 'text-warning';
    return 'text-primary';
  }
  
  return 'text-primary';
};

const getFuelBadgeColorClass = (volume: number | undefined, maxCapacity: number): string => {
  const color = getFuelColorClass(volume, maxCapacity);
  if (color === 'text-error') return 'bg-error/10 text-error';
  if (color === 'text-warning') return 'bg-warning/10 text-warning';
  return 'bg-primary/10 text-primary';
};

interface DashboardProps {
  user: User;
  setActiveView: (view: string) => void;
  onStartJob?: (job: FlightJob, vehicleId?: string) => void;
  onSelectEquipment?: (eqId: string) => void;
  onOpenQcForm?: (vehicleId?: string, form?: string) => void;
}

const FlightTailLogoBadge: React.FC<{ flightNumber: string; isCompleted: boolean }> = React.memo(({ flightNumber, isCompleted }) => {
  const [imgFailed, setImgFailed] = useState(false);
  const cleanCode = (flightNumber || '').replace(/\s+/g, '').slice(0, 2).toUpperCase();
  const logoUrl = cleanCode.length === 2 ? `https://fis.com.mv/tail/${cleanCode}.png` : null;

  useEffect(() => {
    setImgFailed(false);
  }, [logoUrl]);

  return (
    <div className="w-10 h-10 rounded-xl bg-surface-container border border-outline/40 flex items-center justify-center shrink-0 overflow-hidden p-1.5">
      {logoUrl && !imgFailed ? (
        <img
          src={logoUrl}
          alt={cleanCode}
          onError={() => setImgFailed(true)}
          className="w-full h-full object-contain select-none"
        />
      ) : (
        <Plane className={`w-5 h-5 ${isCompleted ? 'text-success' : 'text-warning animate-pulse'}`} />
      )}
    </div>
  );
});

const ServerClockPill: React.FC = React.memo(() => {
  const { mvtDisplayDate, mvtTimeWithSeconds, syncStatus } = useServerClock(1000);

  return (
    <div
      className="bg-primary/10 text-primary px-3.5 py-2 rounded-xl font-black border border-primary/20 flex items-center text-[10px] uppercase tracking-widest gap-2"
      title={`Synchronized with MACL FMS Master Server Time (${syncStatus.source.toUpperCase()} • RTT ${syncStatus.rttMs}ms • Offset ${syncStatus.offsetMs}ms)`}
    >
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${syncStatus.synchronized ? 'bg-success animate-pulse' : 'bg-warning'}`} />
      <Calendar className="w-3.5 h-3.5 shrink-0" />
      <span>{mvtDisplayDate}</span>
      <span className="opacity-40">|</span>
      <Clock className="w-3.5 h-3.5 shrink-0" />
      <span className="font-mono">{mvtTimeWithSeconds}</span>
      <span className="text-[8px] font-bold opacity-70 hidden sm:inline">MVT</span>
    </div>
  );
});

const LiveDateTimeDisplay: React.FC = React.memo(() => {
  const { mvtTimeWithSeconds, epochMs, syncStatus } = useServerClock(1000);
  const minuteKey = Math.floor(epochMs / 60000);

  const fullDateLabel = useMemo(() => {
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Indian/Maldives',
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }).formatToParts(new Date(epochMs));
      const weekday = parts.find(p => p.type === 'weekday')?.value || '';
      const day = parts.find(p => p.type === 'day')?.value || '';
      const month = parts.find(p => p.type === 'month')?.value || '';
      const year = parts.find(p => p.type === 'year')?.value || '';
      return `${weekday}, ${day} ${month} ${year}`.toUpperCase();
    } catch {
      return '';
    }
  }, [minuteKey]);

  return (
    <div
      className="flex flex-col items-start md:items-end leading-none select-none shrink-0"
      title={`MACL FMS Master Server Time (${syncStatus.source.toUpperCase()} • RTT ${syncStatus.rttMs}ms)`}
    >
      <span className="text-2xl sm:text-3xl font-black font-mono tracking-wider text-on-surface tabular-nums">
        {mvtTimeWithSeconds}
      </span>
      <span className="text-[10px] sm:text-[11px] font-bold uppercase tracking-[0.14em] text-on-surface-dim opacity-70 mt-1.5">
        {fullDateLabel}
      </span>
    </div>
  );
});

const RotatingAirfieldCards: React.FC<{ serviceTankName: string }> = React.memo(({ serviceTankName }) => {
  const [rotationIndex, setRotationIndex] = useState(0);

  useEffect(() => {
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      setRotationIndex(prev => (prev + 1) % 2);
    }, 5000);
    return () => clearInterval(interval);
  }, []);

  return (
    <>
      {/* Rotating Weather/Wind Card */}
      <div className="card-premium p-6 border-outline flex flex-col justify-center items-center text-center group hover:bg-warning/5 transition-all duration-500 overflow-hidden relative min-h-[104px]">
        <div className={`transition-all duration-500 transform ${rotationIndex === 0 ? 'translate-y-0 opacity-100' : 'translate-y-12 opacity-0 absolute'}`}>
          <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-[0.2em] mb-2 opacity-60">Wind Velocity</span>
          <div className="flex items-baseline justify-center space-x-1">
            <span className="text-2xl font-black text-on-surface">08</span>
            <span className="text-xs font-bold text-warning italic">KTS</span>
          </div>
        </div>
        <div className={`transition-all duration-500 transform ${rotationIndex === 1 ? 'translate-y-0 opacity-100' : '-translate-y-12 opacity-0 absolute'}`}>
          <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-[0.2em] mb-2 opacity-60">Weather</span>
          <div className="flex items-center space-x-2">
            <CloudSun className="w-5 h-5 text-warning" />
            <span className="text-sm font-black text-on-surface uppercase">29°C / Clear</span>
          </div>
        </div>
      </div>

      {/* Rotating Tank/Density Card */}
      <div className="card-premium p-6 border-outline flex flex-col justify-center items-center text-center group hover:bg-primary/5 transition-all duration-500 overflow-hidden relative min-h-[104px]">
        <div className={`transition-all duration-500 transform ${rotationIndex === 0 ? 'translate-y-0 opacity-100' : 'translate-y-12 opacity-0 absolute'}`}>
          <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-[0.2em] mb-2 opacity-60">Service Tank</span>
          <div className="flex items-center space-x-2">
            <Droplet className="w-4 h-4 text-primary" />
            <span className="text-sm font-black text-on-surface uppercase tracking-tight">
              {serviceTankName}
            </span>
          </div>
        </div>
        <div className={`transition-all duration-500 transform ${rotationIndex === 1 ? 'translate-y-0 opacity-100' : '-translate-y-12 opacity-0 absolute'}`}>
          <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-[0.2em] mb-2 opacity-60">Density</span>
          <div className="flex items-center space-x-2">
            <Activity className="w-4 h-4 text-success" />
            <span className="text-sm font-black text-on-surface uppercase tracking-tight">0.801 kg/m³</span>
          </div>
        </div>
      </div>
    </>
  );
});

export const Dashboard: React.FC<DashboardProps> = ({ user, setActiveView, onStartJob, onSelectEquipment, onOpenQcForm }) => {
  const { tanks = [], equipment = [], briefingInfo, flightJobs = [], rawFlightJobs = [], externalFlights = [], domesticFlights = [], alerts = [], createAlert, acknowledgeAlert, staff = [], updateEquipmentStatus, domesticAssignments, selectedBriefingShift, serviceTankId, selectedBriefingDate, flightLogs = [], delayLogs = [], getDailyQcStatus, qcEquipmentChecks = [], qcSamplingLogs = [] } = useOperationalData();
  const { notify } = useNotification();
  const { getDispatchState } = useFuelDispatch(user);
  // Logic to determine initial view and if switching is allowed

  // Logic to determine initial view and if switching is allowed
  const isItpManager = user?.role === UserRole.ITP_MANAGER;
  const isItpOperator = user ? [UserRole.ITP_OPERATOR, UserRole.ITP_HD_OPERATOR, UserRole.ITP_OFFICER, UserRole.ITP_SUPERVISOR].includes(user.role) : false;
  const isDualRole = user ? [UserRole.ADMIN, UserRole.EXECUTIVE, UserRole.FUEL_MANAGEMENT].includes(user.role) : false;
  const isDepotRole = user ? [UserRole.DEPOT_MANAGER, UserRole.DEPOT_OPERATOR].includes(user.role) : false;
  const isOperationalRole = isItpManager || isItpOperator || isDepotRole;
  const isWholeDayDashboard = !isOperationalRole;
  
  const [viewMode, setViewMode] = useState<'ITP' | 'DEPOT'>(isDepotRole ? 'DEPOT' : 'ITP');
  const [turnaroundScope, setTurnaroundScope] = useState<'INT' | 'DOM'>('INT');
  const turnaroundPill = useSlidingPill(turnaroundScope, [viewMode]);
  const [pendingRequests, setPendingRequests] = useState<Set<string>>(new Set());
  const [isAssetsCollapsed, setIsAssetsCollapsed] = useState(false);

  const userAlerts = (alerts || []).filter(a => {
    if (!user || !a) return false;

    const uidLower = (user.id || '').toLowerCase();
    const unameLower = (user.name || '').toLowerCase();

    // Never show an alert back to the manager/admin/staff member who sent it
    if (a.senderId && uidLower && a.senderId.toLowerCase() === uidLower) return false;
    if (!a.senderId && a.senderName && unameLower && a.senderName.toLowerCase() === unameLower) return false;

    // Personal staff-targeted alerts are visible ONLY to the assigned staff member
    if (a.assignedStaffId) {
      const assignedLower = a.assignedStaffId.toLowerCase();
      return assignedLower === uidLower || assignedLower === unameLower;
    }

    // Executive doesn't receive replenishing notifications
    if (user.role === UserRole.EXECUTIVE && (a.message || '').toLowerCase().includes('replenish')) {
      return false;
    }

    // Targeted request/no-fuel alerts: only visible to assigned operator/officer, or supervisors
    const msgLower = (a.message || '').toLowerCase();
    const isRequestAlert = msgLower.includes('alert requested') || msgLower.includes('no fuel');
    if (isRequestAlert && ![UserRole.ADMIN, UserRole.ITP_MANAGER, UserRole.FUEL_MANAGEMENT].includes(user.role)) {
      const isDomestic = (domesticFlights || []).some(df => msgLower.includes((df.flightNumber || '').toLowerCase()));
      if (isDomestic) {
        const isUserInDomesticTeam = (domesticAssignments || []).some(da => da.op1 === user.id || da.op2 === user.id);
        if (!isUserInDomesticTeam) return false;
      } else {
        const hasOperator = msgLower.includes('(operator:');
        const hasOfficer = msgLower.includes('(officer:');
        const hasName = msgLower.includes(user.name.toLowerCase());
        if ((hasOperator || hasOfficer) && !hasName) return false;
      }
    }

    if (isDualRole) return true;
    if (a.targetRole === user.role) return true;
    if (isDepotRole && [UserRole.DEPOT_MANAGER, UserRole.DEPOT_OPERATOR].includes(a.targetRole as UserRole)) return true;
    return !a.targetRole;
  });

  const [myDomesticTeam, setMyDomesticTeam] = useState<any>(null);
  const [myEquipment, setMyEquipment] = useState<any>(null);
  const [shiftBriefingInfo, setShiftBriefingInfo] = useState<any[]>([]);
  const [showWelcome, setShowWelcome] = useState(true);
  const [allEquipmentAssignments, setAllEquipmentAssignments] = useState<any[]>([]);
  const [allDomesticAssignments, setAllDomesticAssignments] = useState<any[]>([]);
  const [selectedEquipments, setSelectedEquipments] = useState<Record<string, string>>({});
  const [equipPickerJob, setEquipPickerJob] = useState<FlightJob | null>(null);
  const [equipPickerSelected, setEquipPickerSelected] = useState<string>('');

  const [completedAllocationIds, setCompletedAllocationIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(`fms_completed_allocations_${user?.id || ''}`);
      return saved ? JSON.parse(saved) : [];
    } catch (_) {
      return [];
    }
  });

  const handleCompleteAllocation = (id: string) => {
    const updated = [...completedAllocationIds, id];
    setCompletedAllocationIds(updated);
    try {
      localStorage.setItem(`fms_completed_allocations_${user?.id || ''}`, JSON.stringify(updated));
    } catch (e) {
      console.error("Failed to save completed allocation", e);
    }
    notify("Shift allocation marked as completed.", "success");
  };

  const isDelayed = (sta?: string, eta?: string) => {
    if (!sta || !eta) return false;
    return eta > sta;
  };

  useEffect(() => {
    const timer = setTimeout(() => setShowWelcome(false), 3000);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const fetchAssignments = async () => {
      try {
        const targetDate = selectedBriefingDate || serverTimeService.getServerDate();
        
        // Parallel fetch of ALL assignments for Manager/Admin oversight and staff tasks
        const [domesticData, dailyEq, dieselEq] = await Promise.all([
          supabaseService.getDomesticAssignments(targetDate),
          supabaseService.getEquipmentAssignments(targetDate, 'DAILY'),
          supabaseService.getEquipmentAssignments(targetDate, 'DIESEL'),
        ]);
        
        setAllDomesticAssignments(domesticData || []);
        const combinedEq = [...(dailyEq || []), ...(dieselEq || [])];
        setAllEquipmentAssignments(combinedEq);

        if (domesticData && domesticData.length > 0) {
          localStorage.setItem('fms_domestic_assignments', JSON.stringify(domesticData));
        }

        const myStaffRec = (staff || []).find(
          (s) => s.id === user.id || s.name.toLowerCase() === (user.name || '').toLowerCase()
        );
        const myTokens = new Set(
          [user.id, myStaffRec?.id, myStaffRec?.employeeId, user.name]
            .filter(Boolean)
            .map((t) => String(t).trim().toLowerCase())
        );
        const matchesMe = (val?: string | null) =>
          Boolean(val && myTokens.has(String(val).trim().toLowerCase()));

        if (isItpOperator) {
          const myTeam = domesticData?.find((d) => matchesMe(d.operator1_id) || matchesMe(d.operator2_id));
          if (myTeam) {
            setMyDomesticTeam(myTeam);
            localStorage.setItem('fms_my_domestic_team', JSON.stringify(myTeam));
          } else {
            setMyDomesticTeam(null);
          }
        }

        const myEqs = combinedEq.filter((d) => matchesMe(d.operator1_id) || matchesMe(d.operator2_id));
        setMyEquipment(myEqs.length > 0 ? myEqs : null);
      } catch (error) {
        console.error("Error fetching assignments", error);
      }
    };
    fetchAssignments();
  }, [isItpOperator, user.id, user.name, viewMode, briefingInfo, selectedBriefingDate, staff]);

  // Unified Daily QC Tasks assigned to the logged-in staff member (merges DB equipment_assignments + Shift Briefing JSON)
  const myAssignedQcTasks = useMemo(() => {
    const qcDate = selectedBriefingDate || serverTimeService.getServerDate();
    const myStaffRec = (staff || []).find(
      (s) => s.id === user.id || s.name.toLowerCase() === (user.name || '').toLowerCase()
    );
    const myTokens = new Set(
      [user.id, myStaffRec?.id, myStaffRec?.employeeId, user.name]
        .filter(Boolean)
        .map((t) => String(t).trim().toLowerCase())
    );
    const matchesMe = (val?: string | null) =>
      Boolean(val && myTokens.has(String(val).trim().toLowerCase()));

    const byEq = new Map<string, { equipmentId: string; isOp1: boolean; isOp2: boolean }>();

    // 1. From Shift Briefing staffAssignments.equipmentAssignments
    const briefingEq = briefingInfo?.staffAssignments?.equipmentAssignments || {};
    Object.entries(briefingEq).forEach(([eqId, val]: [string, any]) => {
      if (!val || eqId.toUpperCase().startsWith('DT')) return;
      const isOp1 = matchesMe(val.op1);
      const isOp2 = matchesMe(val.op2);
      if (isOp1 || isOp2) {
        const key = eqId.toUpperCase();
        const prev = byEq.get(key);
        byEq.set(key, {
          equipmentId: key,
          isOp1: Boolean(prev?.isOp1 || isOp1),
          isOp2: Boolean(prev?.isOp2 || isOp2),
        });
      }
    });

    // 2. From equipment_assignments table (DAILY shift_type)
    (allEquipmentAssignments || []).forEach((row: any) => {
      const shiftType = String(row.shift_type || '').toUpperCase();
      const eqId = String(row.equipment_id || '').toUpperCase();
      if (!eqId || eqId.startsWith('DT') || shiftType === 'DIESEL') return;
      const isOp1 = matchesMe(row.operator1_id);
      const isOp2 = matchesMe(row.operator2_id);
      if (isOp1 || isOp2) {
        const prev = byEq.get(eqId);
        byEq.set(eqId, {
          equipmentId: eqId,
          isOp1: Boolean(prev?.isOp1 || isOp1),
          isOp2: Boolean(prev?.isOp2 || isOp2),
        });
      }
    });

    return Array.from(byEq.values())
      .sort((a, b) => a.equipmentId.localeCompare(b.equipmentId, undefined, { numeric: true }))
      .map((item) => {
        const isHd = item.equipmentId.startsWith('HD');
        const summary = getDailyQcStatus(item.equipmentId, qcDate);
        return { ...item, isHd, summary, qcDate };
      });
  }, [allEquipmentAssignments, briefingInfo, staff, user.id, user.name, selectedBriefingDate, getDailyQcStatus]);

  const renderMyAssignedQcTasksSection = () => {
    if (!myAssignedQcTasks || myAssignedQcTasks.length === 0) return null;
    const pendingCount = myAssignedQcTasks.filter((t) => !t.summary.isFullyCompleted).length;

    return (
      <div className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <h3 className="text-[10px] font-black text-on-surface-dim uppercase tracking-[0.28em] flex items-center gap-2">
            <span className="w-4 h-[1px] bg-primary/50" />
            <span>My Assigned Daily QC Tasks</span>
            {pendingCount > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-400 border border-amber-500/30 text-[9px] font-black tracking-wider">
                {pendingCount} Pending
              </span>
            )}
          </h3>
          <button
            type="button"
            onClick={() => (onOpenQcForm ? onOpenQcForm(undefined, 'my-tasks') : setActiveView('qc-checks'))}
            className="text-[10px] font-black uppercase tracking-wider text-primary hover:underline cursor-pointer"
          >
            Open QC Hub →
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {myAssignedQcTasks.map(({ equipmentId, isHd, isOp1, isOp2, summary }) => {
            const eqStatus = summary.equipmentCheck?.status || 'PENDING';
            const sampStatus = summary.samplingLog?.status || 'PENDING';
            const isComplete = summary.isFullyCompleted;

            return (
              <div
                key={equipmentId}
                className={`card-premium p-4 sm:p-5 border-l-4 transition-all ${
                  isComplete
                    ? 'border-l-success bg-success/[0.03]'
                    : summary.stage === 'DEFECT_HOLD' || summary.stage === 'REJECTED'
                    ? 'border-l-error bg-error/[0.03]'
                    : 'border-l-primary bg-primary/[0.03]'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xl font-[900] text-on-surface italic">{equipmentId}</span>
                      <span
                        className={`px-2 py-0.5 rounded-lg text-[9px] font-black uppercase border ${
                          isComplete
                            ? 'bg-success/15 text-success border-success/30'
                            : summary.stage === 'AWAITING_REVIEW'
                            ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                            : summary.stage === 'DEFECT_HOLD' || summary.stage === 'REJECTED'
                            ? 'bg-error/15 text-error border-error/30'
                            : 'bg-primary/10 text-primary border-primary/25'
                        }`}
                      >
                        {isComplete
                          ? 'DAILY QC COMPLETED ✓'
                          : summary.stage === 'AWAITING_REVIEW'
                          ? 'AWAITING REVIEW'
                          : summary.stage === 'DEFECT_HOLD'
                          ? 'DEFECT / HOLD'
                          : summary.stage === 'REJECTED'
                          ? 'ACTION REQUIRED'
                          : 'QC PENDING'}
                      </span>
                    </div>
                    <p className="text-[10px] font-bold text-on-surface-dim opacity-70 uppercase tracking-wider mt-1">
                      {isHd
                        ? 'Hydrant Dispenser • OM-001 & O-003'
                        : isOp1 && isOp2
                        ? 'Assigned Operator & Officer (OM-001 + O-003-I)'
                        : isOp1
                        ? 'Assigned RF Operator • Daily Check (OM-001)'
                        : 'Assigned ITP Officer • Daily Sampling (O-003-I)'}
                    </p>
                  </div>

                  <div className="p-2 rounded-xl bg-surface-dim border border-outline shrink-0">
                    <ClipboardCheck className={`w-4 h-4 ${isComplete ? 'text-success' : 'text-primary'}`} />
                  </div>
                </div>

                <div className="mt-3 pt-3 border-t border-outline/40 flex flex-wrap items-center gap-2">
                  {(isOp1 || isHd) && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenQcForm
                          ? onOpenQcForm(equipmentId, isHd ? 'hd-daily' : 'rf-daily')
                          : setActiveView('qc-checks')
                      }
                      className={`flex-1 min-w-[130px] py-2 px-3 rounded-xl text-[10px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all cursor-pointer active:scale-95 ${
                        eqStatus === 'APPROVED'
                          ? 'bg-success/15 text-success border border-success/30'
                          : 'kinetic-gradient text-white shadow-sm'
                      }`}
                    >
                      <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {eqStatus === 'APPROVED'
                          ? 'OM-001 ✓'
                          : eqStatus === 'SUBMITTED'
                          ? 'OM-001 (In Review)'
                          : eqStatus === 'REJECTED'
                          ? 'Fix OM-001'
                          : 'Fill OM-001'}
                      </span>
                    </button>
                  )}
                  {(isOp2 || isHd) && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenQcForm
                          ? onOpenQcForm(equipmentId, isHd ? 'hd-sampling' : 'rf-sampling')
                          : setActiveView('qc-checks')
                      }
                      className={`flex-1 min-w-[130px] py-2 px-3 rounded-xl text-[10px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all cursor-pointer active:scale-95 ${
                        sampStatus === 'APPROVED'
                          ? 'bg-success/15 text-success border border-success/30'
                          : 'bg-primary/10 text-primary border border-primary/30 hover-kinetic-gradient'
                      }`}
                    >
                      <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {sampStatus === 'APPROVED'
                          ? isHd
                            ? 'O-003 ✓'
                            : 'O-003-I ✓'
                          : sampStatus === 'SUBMITTED'
                          ? 'Sampling (In Review)'
                          : sampStatus === 'REJECTED'
                          ? isHd
                            ? 'Fix O-003'
                            : 'Fix O-003-I'
                          : isHd
                          ? 'Fill O-003'
                          : 'Fill O-003-I'}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };



  const handleAcknowledgeAlert = async (id: string) => {
    try {
      await acknowledgeAlert(id);
    } catch (error) {
      console.error("Failed to acknowledge alert", error);
    }
  };

  const totalJetA1 = (tanks || []).filter(t => t.type === FuelType.JET_A1).reduce((acc, t) => acc + t.currentLevel, 0);
  const maxJetA1 = (tanks || []).filter(t => t.type === FuelType.JET_A1).reduce((acc, t) => acc + t.capacity, 0);
  const percentage = maxJetA1 > 0 ? Math.round((totalJetA1 / maxJetA1) * 100) : 0;

  const stockData = [
    { name: 'Available', value: totalJetA1 },
    { name: 'Ullage (Empty)', value: maxJetA1 - totalJetA1 },
  ];

  const operators = (staff && staff.length > 0 ? staff : MOCK_USERS).filter(u => [UserRole.ITP_OPERATOR, UserRole.ITP_HD_OPERATOR, UserRole.ITP_OFFICER, UserRole.ITP_SUPERVISOR].includes(u.role));

  // --- Shared Flight & Task Processing (Consistent with Into-Plane Operations) ---
  const shiftRanges: Record<string, { start: string; end: string; crossesMidnight: boolean }> = {
    'Morning': { start: '07:30', end: '16:00', crossesMidnight: false },
    'Evening': { start: '15:00', end: '23:30', crossesMidnight: false },
    'Night': { start: '22:30', end: '08:30', crossesMidnight: true },
  };

  const isFlightInShift = (dep?: string) => {
    if (isWholeDayDashboard) return true;
    if (!dep) return true;
    const range = shiftRanges[selectedBriefingShift || 'Morning'];
    if (!range) return true;
    if (range.crossesMidnight) {
      return dep >= range.start || dep <= range.end;
    }
    return dep >= range.start && dep <= range.end;
  };

  const frozenFlights = briefingInfo?.staffAssignments?.frozenFlights;

  const isAdhocFlight = (f: any) => {
    if (!f) return false;
    if (f.isAdhoc) return true;
    if (typeof f.id === 'string' && f.id.startsWith('ah-')) return true;
    const cleanNo = (f.flightNumber || '').replace(/\s+/g, '').toLowerCase();
    return (briefingInfo?.staffAssignments?.adhocFlights || []).some(
      (af: any) => af && (af.id === f.id || (af.flightNumber && af.flightNumber.replace(/\s+/g, '').toLowerCase() === cleanNo))
    );
  };

  const liveIntlList = (flightJobs || []).filter(f => {
    const isDep = f.type ? f.type === 'departure' : !!f.std;
    return !isDomesticFlight(f) && !isAdhocFlight(f) && isDep && isFlightInShift(f.std) && (!f.date || f.date.split('T')[0] === selectedBriefingDate);
  });

  const [logRevision, setLogRevision] = useState(0);

  useEffect(() => {
    const handleLogChanged = () => setLogRevision(prev => prev + 1);
    window.addEventListener('fms:flight-log-deleted', handleLogChanged);
    window.addEventListener('fms:flight-log-created', handleLogChanged);
    window.addEventListener('fms:flight-log-updated', handleLogChanged);
    return () => {
      window.removeEventListener('fms:flight-log-deleted', handleLogChanged);
      window.removeEventListener('fms:flight-log-created', handleLogChanged);
      window.removeEventListener('fms:flight-log-updated', handleLogChanged);
    };
  }, []);

  const getStatusForFlightDate = (cleanNo: string, flightDate: string, defaultStatus: string = 'PENDING') => {
    const cleanNoUpper = (cleanNo || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
    const cleanNoCompact = cleanNoUpper.replace(/([A-Z]+)0+([0-9]+)/, '$1$2');

    const matchesNo = (otherFn?: string) => {
      if (!cleanNoUpper || !otherFn) return false;
      const norm = otherFn.replace(/[^A-Z0-9]/gi, '').toUpperCase();
      return norm === cleanNoUpper || norm.replace(/([A-Z]+)0+([0-9]+)/, '$1$2') === cleanNoCompact;
    };

    const matchingLog = (flightLogs || []).find(log => {
      if (!log || !log.flightNumber) return false;
      if (!matchesNo(log.flightNumber)) return false;
      if (log.status !== 'COMPLETED' && log.status !== 'IN_PROGRESS') return false;
      const logDate = log.operationalDate ? log.operationalDate.split('T')[0] : (log.timestampFinalEnd ? log.timestampFinalEnd.split('T')[0] : (log.timestampStart ? log.timestampStart.split('T')[0] : ''));
      if (logDate && flightDate && logDate !== flightDate) return false;
      return true;
    });

    if (matchingLog && matchingLog.status === 'COMPLETED') {
      return 'COMPLETED';
    }
    if (matchingLog && matchingLog.status === 'IN_PROGRESS') {
      return 'IN_PROGRESS';
    }

    const liveJob = (flightJobs || []).find(j => {
      if (!j || !j.flightNumber) return false;
      if (!matchesNo(j.flightNumber)) return false;
      const jDate = j.date ? j.date.split('T')[0] : '';
      return !jDate || !flightDate || jDate === flightDate;
    });

    if (liveJob && liveJob.status === 'IN_PROGRESS') {
      return 'IN_PROGRESS';
    }

    const dbJob = (rawFlightJobs || []).find(j => {
      if (!j || !j.flightNumber) return false;
      if (!matchesNo(j.flightNumber)) return false;
      const jDate = j.date ? j.date.split('T')[0] : '';
      return jDate ? jDate === flightDate : true;
    });

    if (dbJob && dbJob.status === 'IN_PROGRESS') {
      return 'IN_PROGRESS';
    }

    // A job cannot be COMPLETED if there is no completed log in flightLogs!
    if (!matchingLog || matchingLog.status !== 'COMPLETED') {
      return 'PENDING';
    }

    return liveJob?.status || dbJob?.status || defaultStatus;
  };

  const intlJobsMap = new Map<string, any>();
  liveIntlList.forEach(f => {
    const cleanNo = (f.flightNumber || '').replace(/\s+/g, '').toLowerCase();
    const flightDate = f.date ? f.date.split('T')[0] : selectedBriefingDate;
    const computedStatus = getStatusForFlightDate(cleanNo, flightDate, f.status || 'PENDING');
    
    const liveJob = (flightJobs || []).find(j => {
      if (!j || !j.flightNumber) return false;
      const jNo = (j.flightNumber || '').replace(/\s+/g, '').toLowerCase();
      if (jNo !== cleanNo) return false;
      const jDate = j.date ? j.date.split('T')[0] : '';
      if (jDate && flightDate && jDate !== flightDate) return false;
      return !jDate || !flightDate || jDate === flightDate;
    });

    const dbJob = (rawFlightJobs || []).find(j => {
      if (!j || !j.flightNumber) return false;
      const jNo = (j.flightNumber || '').replace(/\s+/g, '').toLowerCase();
      if (jNo !== cleanNo) return false;
      const jDate = j.date ? j.date.split('T')[0] : '';
      if (jDate && flightDate && jDate !== flightDate) return false;
      return !jDate || !flightDate || jDate === flightDate;
    });

    const existing = intlJobsMap.get(cleanNo);

    intlJobsMap.set(cleanNo, {
      ...(existing || {}),
      ...f,
      id: liveJob?.id || dbJob?.id || f.id || existing?.id,
      status: computedStatus,
      fidsStatus: f.status,
      std: liveJob?.std || dbJob?.std || existing?.std || f.std || ((f as any).type === 'departure' ? (f as any).scheduledTime : '') || (f as any).scheduledTime || '',
      tobt: liveJob?.tobt || dbJob?.tobt || existing?.tobt || f.tobt || '',
      frtAirline: liveJob?.frtAirline || dbJob?.frtAirline || existing?.frtAirline || f.frtAirline || '',
      frtAocc: liveJob?.frtAocc || dbJob?.frtAocc || existing?.frtAocc || f.frtAocc || '',
      frtFor: liveJob?.frtFor || dbJob?.frtFor || existing?.frtFor || f.frtFor || '',
      assignedTo: (liveJob && liveJob.assignedTo !== undefined && liveJob.assignedTo !== null && liveJob.assignedTo !== '')
        ? liveJob.assignedTo
        : (dbJob && dbJob.assignedTo !== undefined && dbJob.assignedTo !== null && dbJob.assignedTo !== '')
        ? dbJob.assignedTo
        : (f.assignedTo || existing?.assignedTo || ''),
      assignedOfficer: (liveJob && liveJob.assignedOfficer !== undefined && liveJob.assignedOfficer !== null && liveJob.assignedOfficer !== '')
        ? liveJob.assignedOfficer
        : (dbJob && dbJob.assignedOfficer !== undefined && dbJob.assignedOfficer !== null && dbJob.assignedOfficer !== '')
        ? dbJob.assignedOfficer
        : (f.assignedOfficer || existing?.assignedOfficer || ''),
      vehicleId: liveJob?.vehicleId !== undefined ? liveJob.vehicleId : (dbJob?.vehicleId !== undefined ? dbJob.vehicleId : (f.vehicleId || existing?.vehicleId)),
      equipmentUsage: liveJob?.equipmentUsage || dbJob?.equipmentUsage || f.equipmentUsage || existing?.equipmentUsage || 'HYDRANT',
    });
  });

  if (frozenFlights?.intl) {
    frozenFlights.intl.filter((ff: any) => !isDomesticFlight(ff) && !isAdhocFlight(ff)).forEach((ff: any) => {
      const cleanNo = (ff.flightNumber || '').replace(/\s+/g, '').toLowerCase();
      const existing = intlJobsMap.get(cleanNo);
      const flightDate = ff.date ? ff.date.split('T')[0] : selectedBriefingDate;
      const computedStatus = getStatusForFlightDate(cleanNo, flightDate, existing?.status || ff.status || 'PENDING');

      const liveJob = (flightJobs || []).find(j => {
        if (!j || !j.flightNumber) return false;
        const jNo = (j.flightNumber || '').replace(/\s+/g, '').toLowerCase();
        if (jNo !== cleanNo) return false;
        const jDate = j.date ? j.date.split('T')[0] : '';
        if (jDate && flightDate && jDate !== flightDate) return false;
        return !jDate || !flightDate || jDate === flightDate;
      });

      const dbJob = (rawFlightJobs || []).find(j => {
        if (!j || !j.flightNumber) return false;
        const jNo = (j.flightNumber || '').replace(/\s+/g, '').toLowerCase();
        if (jNo !== cleanNo) return false;
        const jDate = j.date ? j.date.split('T')[0] : '';
        if (jDate && flightDate && jDate !== flightDate) return false;
        return !jDate || !flightDate || jDate === flightDate;
      });

      intlJobsMap.set(cleanNo, {
        ...(existing || {}),
        ...ff,
        id: liveJob?.id || dbJob?.id || ff.id || existing?.id,
        status: computedStatus,
        fidsStatus: existing?.fidsStatus || ff.status,
        std: liveJob?.std || dbJob?.std || existing?.std || ff.std || (ff.type === 'departure' ? ff.scheduledTime : '') || ff.scheduledTime || '',
        tobt: liveJob?.tobt || dbJob?.tobt || existing?.tobt || ff.tobt || '',
        frtAirline: liveJob?.frtAirline || dbJob?.frtAirline || existing?.frtAirline || ff.frtAirline || '',
        frtAocc: liveJob?.frtAocc || dbJob?.frtAocc || existing?.frtAocc || ff.frtAocc || '',
        frtFor: liveJob?.frtFor || dbJob?.frtFor || existing?.frtFor || ff.frtFor || '',
        assignedTo: (liveJob && liveJob.assignedTo !== undefined && liveJob.assignedTo !== null && liveJob.assignedTo !== '')
          ? liveJob.assignedTo
          : (dbJob && dbJob.assignedTo !== undefined && dbJob.assignedTo !== null && dbJob.assignedTo !== '')
          ? dbJob.assignedTo
          : (ff.assignedTo || existing?.assignedTo || ''),
        assignedOfficer: (liveJob && liveJob.assignedOfficer !== undefined && liveJob.assignedOfficer !== null && liveJob.assignedOfficer !== '')
          ? liveJob.assignedOfficer
          : (dbJob && dbJob.assignedOfficer !== undefined && dbJob.assignedOfficer !== null && dbJob.assignedOfficer !== '')
          ? dbJob.assignedOfficer
          : (ff.assignedOfficer || existing?.assignedOfficer || ''),
        vehicleId: liveJob?.vehicleId !== undefined ? liveJob.vehicleId : (dbJob?.vehicleId !== undefined ? dbJob.vehicleId : (ff.vehicleId || existing?.vehicleId)),
        equipmentUsage: liveJob?.equipmentUsage || dbJob?.equipmentUsage || ff.equipmentUsage || existing?.equipmentUsage || 'HYDRANT',
      });
    });
  }

  // Ensure any active IN_PROGRESS international flight is captured in ongoing refueling
  (flightJobs || []).forEach(fj => {
    const fjDate = fj.date ? fj.date.split('T')[0] : '';
    if (fjDate && selectedBriefingDate && fjDate !== selectedBriefingDate) return;
    if (fj.status === 'IN_PROGRESS' && !isDomesticFlight(fj) && (!fjDate || !selectedBriefingDate || fjDate === selectedBriefingDate)) {
      const cleanNo = (fj.flightNumber || '').replace(/\s+/g, '').toLowerCase();
      const existing = intlJobsMap.get(cleanNo);
      intlJobsMap.set(cleanNo, {
        ...(existing || {}),
        ...fj,
        status: 'IN_PROGRESS',
        vehicleId: fj.vehicleId || existing?.vehicleId
      });
    }
  });

  const intlJobs = Array.from(intlJobsMap.values())
    .filter((f: any) => f.status?.toUpperCase() !== 'CANCELLED' && f.fidsStatus?.toUpperCase() !== 'CANCELLED')
    .sort((a: any, b: any) => (a.std || '').localeCompare(b.std || ''));

  const liveDomList = (domesticFlights || []).filter(f => f.type === 'departure' && isFlightInShift(f.std) && (!f.date || f.date.split('T')[0] === selectedBriefingDate));
  const domJobsMap = new Map<string, any>();
  liveDomList.forEach(f => {
    const cleanNo = (f.flightNumber || '').replace(/\s+/g, '').toLowerCase();
    const flightDate = f.date ? f.date.split('T')[0] : selectedBriefingDate;
    const computedStatus = getStatusForFlightDate(cleanNo, flightDate, f.status || 'PENDING');

    const liveJob = (flightJobs || []).find(j => {
      if (!j || !j.flightNumber) return false;
      const jNo = (j.flightNumber || '').replace(/\s+/g, '').toLowerCase();
      if (jNo !== cleanNo) return false;
      const jDate = j.date ? j.date.split('T')[0] : '';
      return !jDate || !flightDate || jDate === flightDate;
    });

    const dbJob = (rawFlightJobs || []).find(j => {
      if (!j || !j.flightNumber) return false;
      const jNo = (j.flightNumber || '').replace(/\s+/g, '').toLowerCase();
      if (jNo !== cleanNo) return false;
      const jDate = j.date ? j.date.split('T')[0] : '';
      return !jDate || !flightDate || jDate === flightDate;
    });

    domJobsMap.set(cleanNo, {
      ...f,
      status: computedStatus,
      fidsStatus: f.status,
      std: liveJob?.std || dbJob?.std || f.std || (f.type === 'departure' ? f.scheduledTime : '') || f.scheduledTime || '',
    });
  });

  if (frozenFlights?.domestic) {
    frozenFlights.domestic.forEach((ff: any) => {
      const cleanNo = (ff.flightNumber || '').replace(/\s+/g, '').toLowerCase();
      const existing = domJobsMap.get(cleanNo);
      const flightDate = ff.date ? ff.date.split('T')[0] : selectedBriefingDate;
      const computedStatus = getStatusForFlightDate(cleanNo, flightDate, existing?.status || ff.status || 'PENDING');

      const liveJob = (flightJobs || []).find(j => {
        if (!j || !j.flightNumber) return false;
        const jNo = (j.flightNumber || '').replace(/\s+/g, '').toLowerCase();
        if (jNo !== cleanNo) return false;
        const jDate = j.date ? j.date.split('T')[0] : '';
        return !jDate || !flightDate || jDate === flightDate;
      });

      const dbJob = (rawFlightJobs || []).find(j => {
        if (!j || !j.flightNumber) return false;
        const jNo = (j.flightNumber || '').replace(/\s+/g, '').toLowerCase();
        if (jNo !== cleanNo) return false;
        const jDate = j.date ? j.date.split('T')[0] : '';
        return !jDate || !flightDate || jDate === flightDate;
      });

      domJobsMap.set(cleanNo, {
        ...(existing || {}),
        ...ff,
        status: computedStatus,
        fidsStatus: existing?.fidsStatus || ff.status,
        std: liveJob?.std || dbJob?.std || existing?.std || ff.std || (ff.type === 'departure' ? ff.scheduledTime : '') || ff.scheduledTime || '',
      });
    });
  }

  // Ensure any active IN_PROGRESS domestic flight is captured in ongoing refueling
  (flightJobs || []).forEach(fj => {
    const fjDate = fj.date ? fj.date.split('T')[0] : '';
    if (fjDate && selectedBriefingDate && fjDate !== selectedBriefingDate) return;
    if (fj.status === 'IN_PROGRESS' && isDomesticFlight(fj) && (!fjDate || !selectedBriefingDate || fjDate === selectedBriefingDate)) {
      const cleanNo = (fj.flightNumber || '').replace(/\s+/g, '').toLowerCase();
      const existing = domJobsMap.get(cleanNo);
      domJobsMap.set(cleanNo, {
        ...(existing || {}),
        ...fj,
        status: 'IN_PROGRESS',
        vehicleId: fj.vehicleId || existing?.vehicleId,
        isDomestic: true
      });
    }
  });

  const domesticJobsRaw = Array.from(domJobsMap.values())
    .filter((f: any) => f.status?.toUpperCase() !== 'CANCELLED' && f.fidsStatus?.toUpperCase() !== 'CANCELLED');

  const domesticJobs = domesticJobsRaw.map((df: any) => {
      const assignment = (domesticAssignments || []).find(da => da.team_name === df.assignedTeam);
      return {
          id: df.id,
          flightNumber: df.flightNumber,
          aircraftReg: df.aircraftReg,
          aircraftType: df.aircraftType,
          stand: df.stand,
          sta: df.sta,
          eta: df.eta,
          std: df.std,
          assignedTo: assignment?.op1 || '',
          assignedOfficer: assignment?.op2 || '',
          status: df.status as any,
          fidsStatus: df.fidsStatus,
          assignedTeam: df.assignedTeam,
          vehicleId: df.vehicleId,
          route: df.route,
          isDomestic: true,
      };
  }).sort((a: any, b: any) => (a.std || '').localeCompare(b.std || ''));

  const adhocJobsRaw = (briefingInfo?.staffAssignments?.adhocFlights || [])
    .filter((f: any) => f && f.id !== 'ah1' && f.id !== 'ah2');

  const adhocJobs = adhocJobsRaw.map((f: any) => {
    const cleanNo = (f.flightNumber || '').replace(/\s+/g, '').toLowerCase();
    const flightDate = f.date ? f.date.split('T')[0] : selectedBriefingDate;
    const matchJob = (flightJobs || []).find(j => {
      if ((j.flightNumber || '').replace(/\s+/g, '').toLowerCase() !== cleanNo) return false;
      const jDate = j.date ? j.date.split('T')[0] : '';
      if (jDate && flightDate && jDate !== flightDate) return false;
      return !jDate || !flightDate || jDate === flightDate;
    });
    const merged = matchJob ? { ...f, ...matchJob } : f;
    const computedStatus = getStatusForFlightDate(cleanNo, flightDate, merged.status || 'PENDING');
    return {
      ...merged,
      id: merged.id,
      flightNumber: merged.flightNumber,
      aircraftReg: merged.aircraftReg,
      aircraftType: merged.aircraftType,
      stand: merged.stand,
      sta: merged.sta,
      eta: merged.eta,
      std: merged.std,
      assignedTo: merged.assignedTo || '',
      assignedOfficer: merged.assignedOfficer || '',
      status: computedStatus as any,
      fidsStatus: computedStatus,
      route: merged.route,
      isAdhoc: true,
      vehicleId: merged.vehicleId,
      co: merged.co || f.co,
    };
  }).sort((a: any, b: any) => (a.std || a.sta || '').localeCompare(b.std || b.sta || ''));

  const ongoingIntl = intlJobs.filter(j => j.status === 'IN_PROGRESS');
  const ongoingDom = domesticJobs.filter(j => j.status === 'IN_PROGRESS');
  const ongoingAdhoc = adhocJobs.filter(j => j.status === 'IN_PROGRESS');

  const completedIntl = intlJobs.filter(j => j.status === 'COMPLETED');
  const completedDom = domesticJobs.filter(j => j.status === 'COMPLETED');
  const completedAdhoc = adhocJobs.filter(j => j.status === 'COMPLETED');

  const hasAdhoc = adhocJobs.length > 0;

  const isJobAssignedToUser = (job: FlightJob) => {
    if (!job || !user) return false;
    const userTokens = new Set<string>();
    if (user.id) userTokens.add(user.id.toLowerCase());
    if (user.name) userTokens.add(user.name.toLowerCase());
    if ((user as any).employeeId) userTokens.add((user as any).employeeId.toLowerCase());
    const staffList = (staff && staff.length > 0 ? staff : MOCK_USERS);
    staffList.forEach(s => {
      if (s.id.toLowerCase() === (user.id || '').toLowerCase() || s.name.toLowerCase() === (user.name || '').toLowerCase() || (s.employeeId && (user as any).employeeId && s.employeeId.toLowerCase() === (user as any).employeeId.toLowerCase())) {
        userTokens.add(s.id.toLowerCase());
        userTokens.add(s.name.toLowerCase());
        if ((s as any).employeeId) userTokens.add((s as any).employeeId.toLowerCase());
      }
    });
    const assignedToVal = (job.assignedTo || '').toLowerCase();
    const assignedOfficerVal = (job.assignedOfficer || '').toLowerCase();
    if (!assignedToVal && !assignedOfficerVal) return false;
    if (userTokens.has(assignedToVal) || userTokens.has(assignedOfficerVal)) return true;
    const targetAssignee = staffList.find(s => s.id.toLowerCase() === assignedToVal || s.name.toLowerCase() === assignedToVal || ((s as any).employeeId && (s as any).employeeId.toLowerCase() === assignedToVal));
    if (targetAssignee && (userTokens.has(targetAssignee.id.toLowerCase()) || userTokens.has(targetAssignee.name.toLowerCase()))) return true;
    const targetOfficer = staffList.find(s => s.id.toLowerCase() === assignedOfficerVal || s.name.toLowerCase() === assignedOfficerVal || ((s as any).employeeId && (s as any).employeeId.toLowerCase() === assignedOfficerVal));
    if (targetOfficer && (userTokens.has(targetOfficer.id.toLowerCase()) || userTokens.has(targetOfficer.name.toLowerCase()))) return true;
    return false;
  };

  // --- Sub-Component: Operator Dashboard (My Tasks) ---
  const renderOperatorDashboard = () => {
    const myTasks = [...intlJobs, ...adhocJobs]
      .filter(isJobAssignedToUser)
      .sort((a: any, b: any) => (a.std || '').localeCompare(b.std || ''));

    const myDomesticFlights = myDomesticTeam 
      ? domesticJobs
      : [];

    const visibleEquipment = myEquipment 
      ? myEquipment.filter((eq: any) => {
          const isDiesel = eq.shift_type === 'DIESEL' || String(eq.equipment_id || '').toUpperCase().startsWith('DT');
          return isDiesel && !completedAllocationIds.includes(eq.id);
        }) 
      : [];
    
    const hasAnyTasks = myTasks.length > 0 || myDomesticTeam || visibleEquipment.length > 0 || myAssignedQcTasks.length > 0;

    return (
      <div className="space-y-4 lg:space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-300 max-w-4xl mx-auto p-4 lg:p-0">
        {/* Welcome Message - above all others */}
        <div className={`transition-all duration-1000 overflow-hidden ${showWelcome ? 'max-h-40 opacity-100 mb-4 lg:mb-6' : 'max-h-0 opacity-0 mb-0'}`}>
           <div className="card-premium p-6 lg:p-8 border-outline flex items-center justify-between shadow-glow">
               <div>
                   <h2 className="title-lg text-on-surface">Operations Hub</h2>
                   <p className="text-on-surface-dim font-bold italic tracking-tight">Welcome back, <span className="text-primary">{user.name}</span></p>
               </div>
               <ServerClockPill />
           </div>
        </div>

        {/* Modern Stats Panel */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 lg:gap-4">
            <div className="hidden sm:flex card-premium p-4 lg:p-6 border-outline flex-col justify-center items-center text-center group hover:bg-primary/5 transition-colors">
                <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-[0.2em] mb-2 opacity-60">Avg Refuel Time</span>
                <div className="flex items-baseline space-x-1">
                    <span className="text-2xl font-black text-on-surface">18</span>
                    <span className="text-xs font-bold text-primary italic">MIN</span>
                </div>
            </div>
            <div className="hidden sm:flex card-premium p-6 border-outline flex-col justify-center items-center text-center group hover:bg-success/5 transition-colors">
                <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-[0.2em] mb-2 opacity-60">Shift Progress</span>
                <div className="w-full h-1.5 bg-outline rounded-full mt-2 overflow-hidden">
                    <div className="bg-success h-full w-[65%]" />
                </div>
                <span className="text-[10px] font-black text-success mt-2 uppercase">65% DONE</span>
            </div>
            
            <RotatingAirfieldCards
              serviceTankName={tanks.find(t => t.id === serviceTankId)?.name?.replace(/\s\((NFF|OFF)\)/i, '') || 'TK-101'}
            />
        </div>

        {/* Assigned Daily QC Tasks — Prominent on Staff Dashboard */}
        {renderMyAssignedQcTasksSection()}

        {/* Available Equipment Section - categorized RF / HD */}
        {equipment && equipment.length > 0 && (() => {
          const available = equipment.filter(eq => eq.status === EqStatus.AVAILABLE && (eq.id.startsWith('RF') || eq.id.startsWith('HD')));
          const rfUnits = available.filter(eq => eq.id.startsWith('RF')).sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true, sensitivity: 'base' }));
          const hdUnits = available.filter(eq => eq.id.startsWith('HD')).sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true, sensitivity: 'base' }));

          return (
            <div className="space-y-5">
              {/* Header */}
              <div 
                className="flex items-center px-1 cursor-pointer select-none group/assets-header"
                onClick={() => setIsAssetsCollapsed(!isAssetsCollapsed)}
              >
                <h3 className="text-[10px] font-black text-on-surface-dim uppercase tracking-[0.3em] flex items-center group-hover/assets-header:text-primary transition-colors">
                  Available Assets
                  <span className="ml-2 opacity-60">
                    {isAssetsCollapsed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </span>
                </h3>
                <span className="w-8 h-[1px] bg-outline flex-1 mx-4"></span>
                <span className="text-[10px] font-black text-success uppercase tracking-widest">{available.length} Standby</span>
              </div>

              {!isAssetsCollapsed && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  {/* Refuellers */}
                  {rfUnits.length > 0 && (
                    <div className="space-y-3">
                      <p className="text-[9px] font-black text-on-surface-dim uppercase tracking-[0.25em] opacity-50 px-1 flex items-center">
                        <span className="w-4 h-[1px] bg-primary/40 mr-2"></span>
                        Refuellers (RF) — {rfUnits.length} units
                      </p>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                        {rfUnits.map((eq) => {
                          const isEmpty = (eq.currentVolume || 0) <= 0;
                          const badgeColorClass = getFuelBadgeColorClass(eq.currentVolume, eq.maxCapacity);
                          return (
                            <div 
                              key={eq.id} 
                              onClick={isEmpty ? undefined : () => onSelectEquipment?.(eq.id)} 
                              className={`border p-3 sm:p-4 rounded-2xl flex items-center justify-between group transition-all shadow-premium ${
                                isEmpty 
                                  ? 'opacity-40 cursor-not-allowed border-outline bg-surface-dim/40' 
                                  : 'bg-surface-dim/40 border-outline hover:border-primary/50 cursor-pointer hover:shadow-glow'
                              }`}
                            >
                              <div className="flex items-center space-x-2.5 flex-1 min-w-0">
                                <div className={`flex flex-col items-center rounded-lg pt-1.5 pb-1 px-1.5 transition-transform group-hover:scale-110 min-w-[32px] shrink-0 ${
                                  isEmpty ? 'bg-outline/20 text-on-surface-dim opacity-50' : badgeColorClass
                                }`}>
                                  <Truck className="w-3.5 h-3.5 mb-0.5 text-current" />
                                  <span className="text-[7.5px] font-black font-mono leading-none text-current">
                                    {Math.round(eq.maxCapacity / 1000)}K
                                  </span>
                                </div>
                                {/* Text Info */}
                                <div className="min-w-0 flex-1">
                                  <p className="text-[11px] font-[900] text-on-surface tracking-tighter truncate">{eq.name}</p>
                                  <div className="flex flex-col mt-0.5">
                                    <span className={`text-[8px] font-black uppercase tracking-widest ${isEmpty ? 'text-on-surface-dim opacity-55' : 'text-success opacity-80'}`}>
                                      {isEmpty ? 'Empty' : 'Available'}
                                    </span>
                                    {eq.currentVolume !== undefined && (
                                      <span className={`text-[13px] font-black font-mono mt-0.5 ${isEmpty ? 'text-error' : getFuelColorClass(eq.currentVolume, eq.maxCapacity)}`}>
                                        {eq.currentVolume.toLocaleString()} L
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Hydrant Dispensers */}
                  {hdUnits.length > 0 && (
                    <div className="space-y-3">
                      <p className="text-[9px] font-black text-on-surface-dim uppercase tracking-[0.25em] opacity-50 px-1 flex items-center">
                        <span className="w-4 h-[1px] bg-warning/40 mr-2"></span>
                        Hydrant Dispensers (HD) — {hdUnits.length} units
                      </p>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                        {hdUnits.map((eq) => (
                          <div 
                            key={eq.id} 
                            onClick={() => onSelectEquipment?.(eq.id)} 
                            className="bg-surface-dim/40 border border-outline p-3 sm:p-4 rounded-2xl flex items-center space-x-3 group hover:border-warning/50 transition-all cursor-pointer shadow-premium hover:shadow-glow-warning"
                          >
                            <div className="p-2 bg-warning/10 rounded-lg group-hover:scale-110 transition-transform shrink-0">
                              <Droplet className="w-4 h-4 text-warning" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-[11px] font-[900] text-on-surface tracking-tighter truncate">{eq.name}</p>
                              <span className="text-[8px] font-black text-success opacity-80 uppercase tracking-widest mt-0.5 block">
                                Available
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })()}

        {/* Assigned Flights (International & Ad-hoc) - Shown Below Available Assets */}
        {myTasks.length > 0 ? (
            <div className="space-y-4">
                <div className="flex items-center justify-between px-1">
                    <h3 className="text-[10px] font-black text-on-surface-dim uppercase tracking-[0.3em] flex items-center">
                        <span className="w-4 h-[1px] bg-primary/40 mr-2"></span>
                        Assigned Flights
                    </h3>
                    <span className="text-[10px] font-black text-primary uppercase tracking-widest">{myTasks.length} Assigned</span>
                </div>
                {myTasks.map((job) => {
                    const delayed = isDelayed(job.sta, job.eta);
                    const {
                      dispatchStatus,
                      isDispatchAcknowledged,
                      dispatchRequestedTime,
                      dispatchAcknowledgedTime
                    } = getDispatchState(job);
                    const isNoFuel = dispatchStatus === 'NO_FUEL' && job.status !== 'COMPLETED' && job.status !== 'IN_PROGRESS';
                    const displayStatus = isNoFuel ? 'NO_FUEL' : ((delayed && job.status === 'PENDING') ? 'DELAYED' : job.status);
                    const usersList = staff && staff.length > 0 ? staff : MOCK_USERS;
                    const assignee = usersList.find(u => u.id === job.assignedTo || u.name?.toLowerCase() === job.assignedTo?.toLowerCase());
                    const officer = job.assignedOfficer ? usersList.find(u => u.id === job.assignedOfficer || u.name?.toLowerCase() === job.assignedOfficer?.toLowerCase()) : null;
                    const assigneeName = assignee?.name || job.assignedTo || 'Unknown';
                    const officerName = officer?.name || job.assignedOfficer || null;
                    
                    return (
                        <div key={job.id} className={`card-premium border-l-4 ${isNoFuel ? (isDispatchAcknowledged ? 'border-l-emerald-500/70' : 'border-l-amber-500/70') : 'border-l-primary'} overflow-hidden active:scale-[0.99] transition-transform`}>
                            <div className="p-5 sm:p-6">
                                <div className="flex justify-between items-center mb-4 gap-4">
                                    <div className="min-w-0">
                                        <div className="flex flex-wrap items-center gap-2.5">
                                            <div className="flex items-center gap-1 bg-amber-400 text-slate-950 text-[10px] font-[900] px-2 py-0.5 rounded-md shadow-sm select-none uppercase tracking-wider shrink-0">
                                                <span>{job.stand || 'TBA'}</span>
                                            </div>
                                            <span className="text-2xl sm:text-3xl font-[900] text-on-surface tracking-tighter leading-none">{job.flightNumber}</span>
                                            {dispatchStatus === 'NO_FUEL' && (
                                                <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider border ${
                                                    isDispatchAcknowledged
                                                        ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
                                                        : 'bg-amber-500/15 text-amber-400 border-amber-500/40'
                                                }`}>
                                                    {isDispatchAcknowledged ? <CheckCheck className="w-3 h-3" /> : <Ban className="w-3 h-3" />}
                                                    <span>NO FUEL</span>
                                                    {(isDispatchAcknowledged ? dispatchAcknowledgedTime : dispatchRequestedTime) && (
                                                        <span className="font-mono opacity-85">{isDispatchAcknowledged ? `✓ ${dispatchAcknowledgedTime}` : dispatchRequestedTime}</span>
                                                    )}
                                                </span>
                                            )}
                                            {dispatchStatus === 'REQUEST_FUELING' && (
                                                <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider border ${
                                                    isDispatchAcknowledged
                                                        ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
                                                        : 'bg-rose-500/15 text-rose-400 border-rose-500/40'
                                                }`}>
                                                    {isDispatchAcknowledged ? <CheckCheck className="w-3 h-3" /> : <Fuel className="w-3 h-3" />}
                                                    <span>FUEL REQ</span>
                                                </span>
                                            )}
                                            {job.aircraftReg && job.aircraftReg !== '8Q-TBA' && !job.aircraftReg.startsWith('8Q-DOM') && (
                                                <span className="bg-surface-dim text-on-surface-dim px-2 py-0.5 rounded-md text-[9px] sm:text-[10px] font-black border border-outline uppercase tracking-wider">
                                                    {job.aircraftReg}
                                                </span>
                                            )}
                                            {job.aircraftType && (
                                                <span className="bg-surface-dim text-on-surface-dim px-2 py-0.5 rounded-md text-[9px] sm:text-[10px] font-black border border-outline uppercase tracking-wider">
                                                    {cleanAircraftTypeName(job.aircraftType)}
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                    
                                    {/* Desktop Timings (Inline Flex, never overlapping) - lg+ only */}
                                    <div className="hidden lg:flex items-center gap-4 text-[10px] font-black uppercase tracking-widest bg-surface-dim/40 px-4 py-2 rounded-xl border border-outline shadow-sm">
                                         <div className="flex items-center gap-2">
                                             <span className="opacity-40 text-[10px]">STA</span>
                                             <span className="text-on-surface text-[14px] font-black tracking-tight">{job.sta || '--:--'}</span>
                                         </div>
                                         <div className="flex items-center gap-2">
                                             <span className="text-primary opacity-60 text-[10px]">ETA</span>
                                             <span className={`${delayed ? 'text-error' : 'text-primary'} text-[14px] font-black tracking-tight transition-colors`}>{job.eta || '--:--'}</span>
                                         </div>
                                         <div className="flex items-center gap-2">
                                             <span className="text-warning opacity-60 text-[10px]">STD</span>
                                             <span className="text-warning text-[14px] font-black tracking-tight">{job.std || '--:--'}</span>
                                         </div>
                                     </div>

                                    <div className="flex items-center gap-3 shrink-0">
                                         {/* My Task Indicator */}
                                         <div className="flex items-center justify-center text-primary bg-primary/10 w-8 h-8 sm:w-10 sm:h-10 rounded-lg sm:rounded-xl border border-primary/20" title="Assigned to you">
                                             <Users className="w-4 h-4 sm:w-5 sm:h-5" />
                                         </div>

                                         {isNoFuel ? (
                                              <button
                                                type="button"
                                                disabled
                                                className="w-10 h-10 sm:w-12 sm:h-12 flex items-center justify-center rounded-lg sm:rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/30 opacity-75 cursor-not-allowed"
                                                title="Marked as No Fuel Required by Manager — fueling disabled"
                                              >
                                                <Ban className="w-5 h-5 sm:w-6 sm:h-6 stroke-[2.5]" />
                                              </button>
                                         ) : job.status !== 'COMPLETED' ? (
                                              <button
                                                onClick={() => {
                                                  if (job.status === 'IN_PROGRESS') {
                                                    onStartJob?.(job, job.vehicleId);
                                                    return;
                                                  }
                                                  const rfHdEquip = (equipment || []).filter(eq => 
                                                    ((eq.id.startsWith('RF') && (eq.currentVolume || 0) > 0) || eq.id.startsWith('HD')) && 
                                                    eq.status === EqStatus.AVAILABLE
                                                  );
                                                  const claimedEq = getClaimedEquipmentId(user.id);
                                                  const saved = (claimedEq && rfHdEquip.some(e => e.id === claimedEq)) ? claimedEq : localStorage.getItem(`fms_last_selected_vehicle_${user.id}`);
                                                  const defaultSelected = (saved && rfHdEquip.some(e => e.id === saved)) ? saved : (rfHdEquip[0]?.id || '');
                                                  setEquipPickerSelected(defaultSelected);
                                                  setEquipPickerJob(job);
                                                }}
                                                className="w-10 h-10 sm:w-12 sm:h-12 flex items-center justify-center rounded-lg sm:rounded-xl group shadow-premium kinetic-gradient text-white hover:scale-[1.05] active:scale-95 transition-all cursor-pointer"
                                                title={job.status === 'IN_PROGRESS' ? "Resume Fueling" : "Select Equipment & Start Job"}
                                              >
                                                  <Play className="!w-6 !h-6 sm:!w-7 sm:!h-7 !fill-white !text-white stroke-[2.5] ml-0.5 group-hover:scale-110 transition-transform" />
                                              </button>
                                         ) : (
                                              <div 
                                                  onClick={() => notify(`Details for ${job.flightNumber} are in the history log.`, "info")}
                                                  className="w-8 h-8 sm:w-10 sm:h-10 bg-success/10 text-success border border-success/20 flex items-center justify-center rounded-lg sm:rounded-xl opacity-80 cursor-pointer" 
                                                  title="Task Completed"
                                              >
                                                  <CheckCircle className="w-4 h-4 sm:w-5 sm:h-5 stroke-[2.5]" />
                                              </div>
                                         )}
                                    </div>
                                </div>

                                <div className="mt-4 pt-4 border-t border-outline/30 space-y-3">
                                    {/* Row 1: Tactical Times (Mobile + Tablet) */}
                                    <div className="grid grid-cols-3 gap-2 p-2.5 bg-surface-dim/40 rounded-xl border border-outline lg:hidden text-center">
                                         <div className="border-r border-outline/30">
                                             <p className="opacity-40 text-[8px] font-black uppercase tracking-widest mb-0.5">STA</p>
                                             <p className="text-on-surface text-[12px] font-black tracking-tight">{job.sta || '--:--'}</p>
                                         </div>
                                         <div className="border-r border-outline/30">
                                             <p className="text-primary opacity-60 text-[8px] font-black uppercase tracking-widest mb-0.5">ETA</p>
                                             <p className={`${delayed ? 'text-error' : 'text-primary'} text-[12px] font-black tracking-tight`}>{job.eta || '--:--'}</p>
                                         </div>
                                         <div>
                                             <p className="text-warning opacity-60 text-[8px] font-black uppercase tracking-widest mb-0.5">STD</p>
                                             <p className="text-warning text-[12px] font-black tracking-tight">{job.std || '--:--'}</p>
                                         </div>
                                     </div>

                                     {/* Row 2: Operator (Left) & Status (Right) */}
                                      <div className="flex items-center justify-between gap-4">
                                          <div className="flex items-center text-on-surface-dim font-bold gap-3 flex-wrap">
                                              <div className="flex items-center">
                                                  <div className="w-5 h-5 rounded-md bg-surface-dim border-transparent flex items-center justify-center mr-2 text-[10px] font-black">
                                                      {assigneeName.charAt(0)}
                                                  </div>
                                                  <span className="text-[10px] uppercase tracking-tight">{assigneeName} <span className="opacity-40 italic font-black text-[8px] ml-0.5">(OP)</span></span>
                                              </div>
                                              {officerName && (
                                                  <div className="flex items-center">
                                                      <div className="w-5 h-5 rounded-md bg-surface-dim border-transparent flex items-center justify-center mr-2 text-[10px] font-black text-primary bg-primary/5">
                                                          {officerName.charAt(0)}
                                                      </div>
                                                      <span className="text-[10px] uppercase tracking-tight text-on-surface-dim">{officerName} <span className="opacity-40 italic font-black text-[8px] ml-0.5">(OFFICER)</span></span>
                                                  </div>
                                              )}
                                              {/* Equipment ID next to staff name */}
                                              {job.vehicleId && (
                                                  <div className={`flex items-center space-x-1 px-2 py-0.5 rounded-md border shadow-sm shrink-0 ${equipmentBadgeClass(job.vehicleId)}`}>
                                                      <Truck className="w-3 h-3" />
                                                      <span className="text-[9px] font-black uppercase tracking-widest leading-none">{job.vehicleId}</span>
                                                  </div>
                                              )}
                                          </div>
                                          
                                          <div className="flex items-center gap-1.5 shrink-0">
                                              {displayStatus === 'IN_PROGRESS' && (
                                                  <span className="text-[8px] font-black text-warning uppercase tracking-widest animate-pulse hidden sm:inline">ACTIVE FUELING</span>
                                              )}
                                              <span className={`whitespace-nowrap px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-widest border ${
                                                 displayStatus === 'COMPLETED' ? 'bg-success/10 text-success border-success/20' : 
                                                 displayStatus === 'NO_FUEL' ? 'bg-amber-500/10 text-amber-400 border-amber-500/30' :
                                                 displayStatus === 'DELAYED' ? 'bg-error/10 text-error border-error/20 animate-pulse' :
                                                 displayStatus === 'IN_PROGRESS' ? 'bg-warning/10 text-warning border-warning/20 animate-pulse' : 'bg-surface-dim text-on-surface-dim border-outline'
                                              }`}>
                                                 {displayStatus.replace('_', ' ')}
                                             </span>
                                          </div>
                                      </div>
                                 </div>
                            </div>
                        </div>
                    );
                })}
            </div>
        ) : !myDomesticTeam ? (
            <div className="card-premium p-6 border-dashed border-outline/50 flex flex-col items-center justify-center text-center space-y-2">
                <div className="w-10 h-10 rounded-2xl bg-surface-dim flex items-center justify-center text-on-surface-dim opacity-50">
                    <Plane className="w-5 h-5" />
                </div>
                <p className="text-xs font-black text-on-surface uppercase tracking-wider">No Assigned Flights</p>
                <p className="text-[10px] font-bold text-on-surface-dim opacity-60 uppercase tracking-widest">
                    No international or adhoc flights have been assigned to you yet for this shift.
                </p>
            </div>
        ) : null}



        {/* Tactical Quick Actions */}
        <div className="flex items-center justify-center space-x-4 mb-2 overflow-x-auto pb-2 custom-scrollbar">
            <button 
                title="Emergency Stop"
                className="flex-shrink-0 bg-error/10 text-error border border-error/20 p-3 sm:px-4 sm:py-2.5 rounded-xl sm:rounded-2xl text-[10px] font-black uppercase tracking-widest active:scale-95 transition-all flex items-center justify-center space-x-2"
            >
                <AlertOctagon className="w-5 h-5 sm:w-4 sm:h-4 shrink-0 text-error" />
                <span className="hidden sm:inline">Emergency Stop</span>
            </button>
            <button 
                title="Request Backup"
                className="flex-shrink-0 bg-primary/10 text-primary border border-primary/20 p-3 sm:px-4 sm:py-2.5 rounded-xl sm:rounded-2xl text-[10px] font-black uppercase tracking-widest active:scale-95 transition-all flex items-center justify-center space-x-2"
            >
                <Users className="w-5 h-5 sm:w-4 sm:h-4 shrink-0 text-primary" />
                <span className="hidden sm:inline">Request Backup</span>
            </button>
            <button 
                title="Report Hazard"
                className="flex-shrink-0 bg-surface-dim text-on-surface-dim border border-outline p-3 sm:px-4 sm:py-2.5 rounded-xl sm:rounded-2xl text-[10px] font-black uppercase tracking-widest active:scale-95 transition-all flex items-center justify-center space-x-2"
            >
                <AlertTriangle className="w-5 h-5 sm:w-4 sm:h-4 shrink-0 text-on-surface-dim" />
                <span className="hidden sm:inline">Report Hazard</span>
            </button>
        </div>

        {/* Shift Briefing Info */}
        {shiftBriefingInfo.length > 0 && (
            <div className="space-y-4">
                <div className="flex items-center justify-between px-1">
                    <h3 className="text-[10px] font-black text-on-surface-dim uppercase tracking-[0.3em]">Critical Intel</h3>
                    <span className="w-8 h-[1px] bg-outline flex-1 mx-4"></span>
                    <span className="text-[10px] font-black text-warning uppercase">{shiftBriefingInfo.length} Updates</span>
                </div>
                <div className="card-premium border-l-4 border-l-warning overflow-hidden bg-warning/5">
                    <div className="p-6">
                        <ul className="space-y-3">
                            {shiftBriefingInfo.map((info: any, index: number) => (
                                <li key={index} className="flex items-start">
                                    <div className="w-1.5 h-1.5 rounded-full bg-warning mt-1.5 mr-3 flex-shrink-0" />
                                    <span className="text-[13px] font-bold text-on-surface/80 leading-relaxed uppercase tracking-tight">{info.text}</span>
                                </li>
                            ))}
                        </ul>
                    </div>
                </div>
            </div>
        )}

        {/* Pending QC Reviews Banner for Supervisors / Duty Incharges */}
        {(() => {
          const isDutyReviewRole = [UserRole.ADMIN, UserRole.ITP_MANAGER, UserRole.ITP_SUPERVISOR, UserRole.FUEL_MANAGEMENT].includes(user.role);
          const pendingEq = (qcEquipmentChecks || []).filter(c => c.status === 'SUBMITTED').length;
          const pendingSamp = (qcSamplingLogs || []).filter(s => s.status === 'SUBMITTED').length;
          const totalPendingQc = pendingEq + pendingSamp;
          if (!isDutyReviewRole || totalPendingQc === 0) return null;
          return (
            <div className="card-premium border-l-4 border-l-primary bg-primary/[0.04] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="p-3 rounded-2xl bg-primary/15 text-primary border border-primary/30 shrink-0">
                  <ClipboardCheck className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-xs font-black uppercase tracking-wider text-on-surface">
                    {totalPendingQc} Daily QC Form(s) Awaiting Duty Incharge Review
                  </div>
                  <div className="text-[10px] font-bold uppercase tracking-widest text-on-surface-dim opacity-60 mt-0.5">
                    {pendingEq} Equipment Check(s) (OM-001) • {pendingSamp} Fuel Sampling Log(s) (O-003-I / O-003)
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onOpenQcForm ? onOpenQcForm(undefined, 'review') : setActiveView('qc-checks')}
                className="px-4 py-2.5 rounded-xl kinetic-gradient text-white text-[10px] font-black uppercase tracking-widest shadow-premium shrink-0 cursor-pointer active:scale-95 transition-all"
              >
                Open Review Desk
              </button>
            </div>
          );
        })()}

        {/* DAILY or Diesel Equipment Allocations */}
        {visibleEquipment && visibleEquipment.length > 0 && (
            <div className="space-y-4">
                <h3 className="text-[10px] font-black text-on-surface-dim uppercase tracking-[0.3em] px-1 flex items-center">
                    <span className="w-4 h-[1px] bg-warning/40 mr-2"></span>
                    Assigned Shift Allocations
                </h3>
                {visibleEquipment.map((eq: any, index: number) => {
                    const isDiesel = eq.shift_type === 'DIESEL' || eq.equipment_id.startsWith('DT');
                    const isHdEq = String(eq.equipment_id || '').toUpperCase().startsWith('HD');
                    const qcDate = selectedBriefingDate || serverTimeService.getServerDate();
                    const qcSummary = !isDiesel ? getDailyQcStatus(eq.equipment_id, qcDate) : null;
                    const isAssignedOp1 = eq.operator1_id === user.id;
                    const isAssignedOp2 = eq.operator2_id === user.id;

                    return (
                        <div key={`alloc-${index}`} className={`card-premium border-l-4 overflow-hidden bg-surface-dim/20 hover:bg-surface-dim/40 transition-colors duration-300 ${
                            qcSummary?.isFullyCompleted ? 'border-l-success' : 'border-l-warning'
                        }`}>
                            <div className="p-6">
                                <div className="flex justify-between items-start mb-4 gap-4">
                                    <div className="min-w-0">
                                        <div className="flex flex-wrap items-center gap-3">
                                            <span className="text-3xl font-black text-on-surface">{eq.equipment_id}</span>
                                            <span className={`px-2.5 py-1 rounded-lg text-[10px] font-black border uppercase tracking-wider ${
                                                isDiesel ? 'bg-error/10 text-error border-error/20' : qcSummary?.isFullyCompleted ? 'bg-success/15 text-success border-success/30' : 'bg-primary/10 text-primary border-primary/20'
                                            }`}>
                                                {isDiesel ? 'DIESEL ALLOCATION' : qcSummary?.isFullyCompleted ? 'DAILY QC COMPLETED ✓' : 'DAILY QC ALLOCATION'}
                                            </span>
                                        </div>
                                        <p className="text-[10px] font-black text-on-surface-dim opacity-40 uppercase tracking-widest mt-2">
                                            {eq.shift_type} SHIFT • {isHdEq ? 'HYDRANT DISPENSER QC' : isAssignedOp2 && !isAssignedOp1 ? 'OFFICER SAMPLING (O-003-I)' : 'OPERATOR CHECK (OM-001)'}
                                        </p>
                                    </div>
                                    <div className="flex items-center gap-3 shrink-0">
                                         <div className={`flex items-center justify-center w-8 h-8 sm:w-10 sm:h-10 rounded-lg sm:rounded-xl border ${
                                             qcSummary?.isFullyCompleted ? 'text-success bg-success/10 border-success/20' : 'text-warning bg-warning/10 border-warning/20'
                                         }`}>
                                             <Truck className="w-4 h-4 sm:w-5 sm:h-5" />
                                         </div>
                                    </div>
                                </div>
                                <div className="mt-4 pt-4 border-t border-outline/30 flex flex-col sm:flex-row justify-between sm:items-center text-[11px] font-black uppercase tracking-widest text-on-surface-dim gap-4">
                                    <span className="flex-1">
                                        {eq.shift_type === 'DAILY' 
                                            ? 'Assigned for daily equipment & fuel quality control checks (OM-001 / Sampling QC)' 
                                            : 'Assigned to top up this equipment\'s diesel tank'
                                        }
                                    </span>
                                    <div className="flex items-center flex-wrap justify-between sm:justify-end gap-2 shrink-0 w-full sm:w-auto">
                                        {!isDiesel ? (
                                            <>
                                                {(isAssignedOp1 || isHdEq) && (
                                                    <button
                                                        type="button"
                                                        onClick={() => onOpenQcForm ? onOpenQcForm(eq.equipment_id, isHdEq ? 'hd-daily' : 'rf-daily') : setActiveView('qc-checks')}
                                                        className="py-2 px-3 text-[9.5px] font-[900] tracking-widest kinetic-gradient text-white flex items-center justify-center gap-1.5 rounded-xl transition-all shadow-sm active:scale-95 cursor-pointer"
                                                    >
                                                        <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
                                                        <span>{qcSummary?.equipmentCheck?.status === 'APPROVED' ? 'OM-001 ✓' : qcSummary?.equipmentCheck?.status === 'SUBMITTED' ? 'OM-001 (In Review)' : 'Fill OM-001'}</span>
                                                    </button>
                                                )}
                                                {(isAssignedOp2 || isHdEq) && (
                                                    <button
                                                        type="button"
                                                        onClick={() => onOpenQcForm ? onOpenQcForm(eq.equipment_id, isHdEq ? 'hd-sampling' : 'rf-sampling') : setActiveView('qc-checks')}
                                                        className="py-2 px-3 text-[9.5px] font-[900] tracking-widest bg-primary/10 text-primary border border-primary/30 hover-kinetic-gradient flex items-center justify-center gap-1.5 rounded-xl transition-all shadow-sm active:scale-95 cursor-pointer"
                                                    >
                                                        <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
                                                        <span>{qcSummary?.samplingLog?.status === 'APPROVED' ? (isHdEq ? 'O-003 ✓' : 'O-003-I ✓') : qcSummary?.samplingLog?.status === 'SUBMITTED' ? 'Sampling (In Review)' : (isHdEq ? 'Fill O-003' : 'Fill O-003-I')}</span>
                                                    </button>
                                                )}
                                            </>
                                        ) : (
                                            <>
                                                <span className="text-success shrink-0">Active Allocation</span>
                                                <button
                                                    onClick={() => handleCompleteAllocation(eq.id)}
                                                    className="py-1 px-2.5 sm:px-3 text-[9px] font-[900] tracking-widest bg-success/15 hover:bg-success/25 text-success border border-success/30 hover:border-success/50 flex items-center justify-center gap-1.5 rounded-xl transition-all shadow-sm shrink-0 active:scale-95 cursor-pointer"
                                                    title="Mark Completed"
                                                >
                                                    <CheckCircle className="w-3.5 h-3.5 shrink-0" />
                                                    <span className="hidden sm:inline">MARK COMPLETED</span>
                                                </button>
                                            </>
                                        )}
                                    </div>
                                </div>
                            </div>
                        </div>
                    );
                })}
            </div>
        )}

        {/* Domestic Assignment */}
        {myDomesticTeam && (
            <div className="space-y-4">
                <h3 className="label-sm text-on-surface-dim uppercase tracking-wider">Domestic Operations</h3>
                <div className="bg-surface-dim rounded-xl shadow-sm border border-outline border-l-4 border-l-primary overflow-hidden flex flex-col md:flex-row mb-4">
                    <div className="p-6 flex-1">
                        <div className="flex items-center space-x-3 mb-2">
                            <div className="p-2.5 bg-primary/10 rounded-xl border border-primary/20 flex items-center justify-center">
                                <Users className="w-6 h-6 text-primary" />
                            </div>
                            <span className="text-2xl font-black text-on-surface">{myDomesticTeam.team_name}</span>
                        </div>
                        <p className="text-on-surface-dim text-sm">You are assigned to Domestic Operations for this shift.</p>
                    </div>
                </div>

                {/* Domestic Flights List */}
                {myDomesticFlights.length > 0 ? (
                    <div className="space-y-3">
                        {myDomesticFlights.map((flight) => {
                            const delayed = isDelayed(flight.sta, flight.eta);
                            const displayStatus = (delayed && flight.status === 'PENDING') ? 'DELAYED' : flight.status;
                            
                            return (
                             <div key={flight.id} className="card-premium border-outline overflow-hidden flex flex-col md:flex-row active:scale-[0.99] transition-transform">
                                <div className="p-6 flex-1">
                                    <div className="flex justify-between items-start mb-2">
                                        <div className="flex items-center space-x-3">
                                            <span className="text-2xl font-black text-on-surface">{flight.flightNumber}</span>
                                            {flight.aircraftReg && flight.aircraftReg !== '8Q-TBA' && !flight.aircraftReg.startsWith('8Q-DOM') && (
                                                <span className="bg-surface-dim text-on-surface-dim px-2.5 py-1 rounded-lg text-[10px] font-black border border-outline uppercase tracking-wider">
                                                    {flight.aircraftReg}
                                                </span>
                                            )}
                                            {flight.vehicleId && flight.status !== 'PENDING' && (
                                                <div className={`flex items-center space-x-1.5 px-2.5 py-1 rounded-lg border text-[9px] font-black uppercase tracking-widest ${equipmentBadgeClass(flight.vehicleId)}`}>
                                                    <Truck className="w-3 h-3" />
                                                    <span>{flight.vehicleId}</span>
                                                </div>
                                            )}
                                        </div>
                                        <span className={`whitespace-nowrap px-2.5 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-widest border ${
                                            displayStatus === 'COMPLETED' ? 'bg-success/10 text-success border-success/10' : 
                                            displayStatus === 'DELAYED' ? 'bg-error/10 text-error border-error/10 animate-pulse' :
                                            displayStatus === 'IN_PROGRESS' ? 'bg-warning/10 text-warning border-warning/10 animate-pulse' : 'bg-surface-dim text-on-surface-dim border-outline'
                                        }`}>
                                            {displayStatus.replace('_', ' ')}
                                        </span>
                                    </div>
                                    <div className="grid grid-cols-3 gap-2 mt-6 text-[10px] font-black uppercase tracking-widest bg-surface-dim/40 p-4 rounded-2xl border border-outline">
                                        <div className="flex flex-col">
                                            <span className="opacity-40 mb-1">STA</span>
                                            <span className="text-on-surface text-sm font-black tracking-tight">{flight.sta || '--:--'}</span>
                                        </div>
                                        <div className="flex flex-col">
                                            <span className="opacity-40 mb-1 text-primary">ETA</span>
                                            <span className={`${delayed ? 'text-error' : 'text-primary'} text-sm font-black tracking-tight transition-colors`}>{flight.eta || '--:--'}</span>
                                        </div>
                                        <div className="flex flex-col">
                                            <span className="opacity-40 mb-1 text-warning">STD</span>
                                            <span className="text-warning text-sm font-black tracking-tight">{flight.std || '--:--'}</span>
                                        </div>
                                    </div>
                                </div>
                                <div className="bg-surface-dim p-6 flex flex-col justify-center border-t md:border-t-0 md:border-l border-outline w-full md:w-48">
                                      {getDispatchState(flight).dispatchStatus === 'NO_FUEL' && flight.status !== 'COMPLETED' && flight.status !== 'IN_PROGRESS' ? (
                                         <button disabled className="w-full bg-amber-500/10 text-amber-400 border border-amber-500/30 font-black py-3 lg:py-4 rounded-2xl text-[10px] cursor-not-allowed uppercase tracking-[0.2em] flex items-center justify-center gap-1.5">
                                             <Ban className="w-3.5 h-3.5" />
                                             NO FUEL
                                         </button>
                                      ) : flight.status !== 'COMPLETED' ? (
                                         <button 
                                           onClick={() => {
                                             if (flight.vehicleId) {
                                               onStartJob?.({ ...flight, originView: 'dashboard' } as any, flight.vehicleId);
                                             } else {
                                               const rfEquip = (equipment || []).filter(eq => 
                                                 eq.id.startsWith('RF') && (eq.currentVolume || 0) > 0 && 
                                                 (eq.status === EqStatus.AVAILABLE || eq.id === localStorage.getItem(`fms_last_selected_vehicle_${user.id}`))
                                               );
                                               const saved = localStorage.getItem(`fms_last_selected_vehicle_${user.id}`);
                                               const defaultSelected = (saved && rfEquip.some(e => e.id === saved)) ? saved : (rfEquip[0]?.id || '');
                                               setEquipPickerSelected(defaultSelected);
                                               setEquipPickerJob({ ...flight, equipmentUsage: (flight as any).equipmentUsage || 'REFUELLER', isDomestic: true });
                                             }
                                           }}
                                           className="btn-command w-full text-[10px] py-3 lg:py-4 flex items-center justify-center group"
                                         >
                                             <Play className="w-3 h-3 mr-2 group-hover:scale-125 transition-transform" />
                                             START JOB
                                         </button>
                                      ) : (
                                         <button disabled className="w-full bg-surface-lowest text-on-surface-dim opacity-50 font-black py-3 lg:py-4 rounded-2xl text-[10px] cursor-not-allowed uppercase tracking-[0.2em]">
                                             TASK LOGGED
                                         </button>
                                      )}
                                 </div>
                             </div>
                            );
                        })}
                    </div>
                ) : (
                    <div className="bg-surface-dim p-6 text-center rounded-xl border border-dashed border-outline">
                        <p className="text-on-surface-dim font-medium">No domestic flights currently scheduled for this shift.</p>
                    </div>
                )}
            </div>
        )}



      </div>
    );
  };

  const normalizeFlightKey = (fn?: string) => (fn || '').replace(/\s+/g, '').toUpperCase();

  const findMatchingFlightLog = (flightNumber: string, targetStatus: 'COMPLETED' | 'IN_PROGRESS') => {
    const key = normalizeFlightKey(flightNumber);
    if (!key) return undefined;
    const sameDate = (flightLogs || []).find(l => {
      if (!l || l.status !== targetStatus) return false;
      if (normalizeFlightKey(l.flightNumber) !== key) return false;
      const d = (l.operationalDate || l.timestampFinalEnd || l.timestampStart || l.created_at || '').slice(0, 10);
      return !selectedBriefingDate || !d || d === selectedBriefingDate;
    });
    if (sameDate) return sameDate;
    return (flightLogs || []).find(l => l && l.status === targetStatus && normalizeFlightKey(l.flightNumber) === key);
  };

  const getFlightVolume = (flightNumber: string) => {
    const log = findMatchingFlightLog(flightNumber, 'COMPLETED');
    return log?.volume;
  };

  const getFlightVehicle = (job: FlightJob, isCompleted: boolean) => {
    if (job.vehicleId) return job.vehicleId;
    const log = findMatchingFlightLog(job.flightNumber, isCompleted ? 'COMPLETED' : 'IN_PROGRESS');
    return log?.vehicleId;
  };

  const renderFlightListCard = (job: FlightJob, isCompleted: boolean) => {
    const usersList = staff && staff.length > 0 ? staff : MOCK_USERS;
    const assignee = usersList.find(u => u.id === job.assignedTo || u.name?.toLowerCase() === job.assignedTo?.toLowerCase());
    const officer = usersList.find(u => u.id === job.assignedOfficer || u.name?.toLowerCase() === job.assignedOfficer?.toLowerCase());
    const assigneeName = assignee?.name || job.assignedTo || 'Unassigned';
    const officerName = officer?.name || job.assignedOfficer || '';
    
    const vehicleId = getFlightVehicle(job, isCompleted);
    const volume = getFlightVolume(job.flightNumber);

    return (
      <div key={job.id} className="bg-surface-dim/40 border border-outline/50 p-4 rounded-2xl flex items-center justify-between hover:border-primary/30 transition-all">
        <div className="flex items-center space-x-3 min-w-0 flex-1">
          <FlightTailLogoBadge flightNumber={job.flightNumber} isCompleted={isCompleted} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-sm font-black text-on-surface tracking-tight">{job.flightNumber}</span>
              {job.aircraftReg && job.aircraftReg !== '8Q-TBA' && !job.aircraftReg.startsWith('8Q-DOM') && (
                <span className="bg-surface-container-low px-1.5 py-0.5 rounded text-[8px] font-black text-on-surface-dim uppercase tracking-wider">{job.aircraftReg}</span>
              )}
            </div>
            <div className="flex items-center gap-2 mt-1 text-[9px] font-bold text-on-surface-dim">
              <span className="flex items-center gap-0.5"><MapPin className="w-2.5 h-2.5 text-primary opacity-60 shrink-0" /> {job.stand}</span>
              {vehicleId && (
                <>
                  <span className="opacity-30">•</span>
                  <span className="flex items-center gap-0.5 uppercase">
                    <Truck className="w-2.5 h-2.5 opacity-60" /> {vehicleId}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>
        <div className="text-right shrink-0">
          {isCompleted ? (
            <div>
              {volume !== undefined ? (
                <span className="text-xs font-black text-success font-mono">
                  {volume.toLocaleString()} L
                </span>
              ) : (
                <span className="text-[10px] font-black text-success uppercase tracking-wider">Completed</span>
              )}
              <span className="block text-[8px] font-bold text-on-surface-dim opacity-50 uppercase tracking-widest mt-0.5">
                {assigneeName !== 'Unassigned' ? assigneeName : 'Uplift'}
              </span>
            </div>
          ) : (
            <div>
              <span className="text-[10px] font-black text-warning uppercase tracking-widest animate-pulse flex items-center gap-1 justify-end">
                <span className="w-1.5 h-1.5 rounded-full bg-warning animate-ping"></span>
                Fueling
              </span>
              <span 
                className="block text-[8.5px] font-black text-on-surface-dim opacity-70 uppercase tracking-wider mt-0.5 truncate max-w-[150px]"
                title={officerName ? `${assigneeName} / ${officerName}` : assigneeName}
              >
                {assigneeName}{officerName ? ` / ${officerName}` : ''}
              </span>
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderCategoryList = (jobs: FlightJob[], title: string, isCompleted: boolean, typeColor: string) => {
    if (jobs.length === 0) {
      return (
        <div className="py-2.5 px-4 bg-surface-dim/20 border border-dashed border-outline/40 rounded-xl text-center">
          <p className="text-[10px] font-black text-on-surface-dim opacity-40 uppercase tracking-wider">No {title.toLowerCase()} refuelings</p>
        </div>
      );
    }
    return (
      <div className="space-y-2">
        <p className={`text-[8.5px] font-black uppercase tracking-[0.2em] opacity-60 flex items-center ${typeColor}`}>
          <span className="w-2.5 h-[1px] bg-current opacity-40 mr-1.5"></span>
          {title}
        </p>
        <div className="space-y-2">
          {jobs.map(job => renderFlightListCard(job, isCompleted))}
        </div>
      </div>
    );
  };

   const formatDateDisplay = (dateStr?: string) => {
    if (!dateStr) return '';
    const [y, m, d] = dateStr.split('-');
    if (!y || !m || !d) return dateStr;
    const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    const monthIdx = parseInt(m, 10) - 1;
    const monthName = months[monthIdx] || m;
    return `${d}-${monthName}-${y}`;
  };

  const renderItpDashboard = () => {
    // 1. Scheduled Flights calculation & category breakdown
    const allShiftJobs = [...intlJobs, ...domesticJobs, ...adhocJobs];
    const totalScheduledCount = allShiftJobs.length;
    const pendingCount = allShiftJobs.filter(j => j.status === 'PENDING' || j.status === 'SCHEDULED' || j.status === 'LANDED' || !j.status).length;
    const inProgressCount = allShiftJobs.filter(j => j.status === 'IN_PROGRESS' || j.status === 'ACTIVE').length;
    const completedCount = allShiftJobs.filter(j => j.status === 'COMPLETED').length;

    // 2. Total Volume calculation strictly for selectedBriefingDate (NO fallback to historical dates)
    const getLogDateStr = (log: any): string => {
      if (!log) return '';
      if (log.operationalDate) return log.operationalDate.split('T')[0];
      if (log.timestampFinalEnd) return log.timestampFinalEnd.split('T')[0];
      if (log.timestampStart) return log.timestampStart.split('T')[0];
      if (log.timestampClearance) return log.timestampClearance.split('T')[0];
      if (log.created_at) return String(log.created_at).split('T')[0];
      return '';
    };

    const logsForSelectedDate = (flightLogs || []).filter(log => {
      if (!log || log.status !== 'COMPLETED' || !log.volume) return false;
      const logDate = getLogDateStr(log);
      return logDate === selectedBriefingDate;
    });

    const totalVolumeLiters = logsForSelectedDate.reduce((sum, log) => sum + (log.volume || 0), 0);

    // Classification helpers for logs
    const isLogDomestic = (log: any): boolean => {
      if (log.isDomestic === true || log.intDom === 'DOM') return true;
      if (isDomesticFlight(log)) return true;
      const cleanNo = (log.flightNumber || '').replace(/\s+/g, '').toLowerCase();
      if (domesticJobs.some(j => (j.flightNumber || '').replace(/\s+/g, '').toLowerCase() === cleanNo)) return true;
      return false;
    };

    const getLogHourStr = (log: any): string | null => {
      const raw = log.timestampFinalEnd || log.timestampStart || log.timestampClearance || log.timestampArrived;
      if (raw) {
        const rawStr = typeof raw === 'object' && raw !== null && 'value' in raw ? String(raw.value) : String(raw);
        try {
          const d = new Date(rawStr);
          if (!isNaN(d.getTime())) {
            // Always convert to Maldives Local Time (MVT = UTC+5) regardless of client browser timezone
            const mvtMs = d.getTime() + 5 * 60 * 60 * 1000;
            const mvtHour = new Date(mvtMs).getUTCHours();
            return `${String(mvtHour).padStart(2, '0')}:00`;
          }
        } catch {}
        if (rawStr.includes(':')) {
          const timePart = rawStr.includes('T') ? rawStr.split('T')[1] : rawStr;
          const h = parseInt(timePart.split(':')[0], 10);
          if (!isNaN(h) && h >= 0 && h <= 23) {
            return `${String(h).padStart(2, '0')}:00`;
          }
        }
      }
      if (log.std && typeof log.std === 'string' && log.std.includes(':')) {
        const h = parseInt(log.std.split(':')[0], 10);
        if (!isNaN(h) && h >= 0 && h <= 23) {
          return `${String(h).padStart(2, '0')}:00`;
        }
      }
      return null;
    };

    const intlLogs = logsForSelectedDate.filter(l => !isLogDomestic(l));
    const domLogs = logsForSelectedDate.filter(l => isLogDomestic(l));
    const adhocLogs = intlLogs.filter(l => isAdhocFlight(l));
    const intlScheduledLogs = intlLogs.filter(l => !isAdhocFlight(l));

    const intlVolumeLiters = intlScheduledLogs.reduce((sum, l) => sum + (l.volume || 0), 0);
    const domVolumeLiters = domLogs.reduce((sum, l) => sum + (l.volume || 0), 0);
    const adhocVolumeLiters = adhocLogs.reduce((sum, l) => sum + (l.volume || 0), 0);

    const fmtCompactL = (val: number) => {
      if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M L`;
      if (val >= 1_000) return `${(val / 1_000).toFixed(1)}K L`;
      return `${val.toLocaleString()} L`;
    };

    // Next Hour Arrivals / Departures (live Maldives server clock window: now -> now + 60m)
    const todayMvtStr = serverTimeService.getServerDate();
    const mvtNowParts = serverTimeService.getMaldivesParts();
    const currentHourMvt = mvtNowParts.hour;
    const nowMinsMvt = mvtNowParts.hour * 60 + mvtNowParts.minute;
    const endMinsMvt = (nowMinsMvt + 60) % 1440;
    const fmtMinsHHMM = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    const nextHrWindowLabel = `${fmtMinsHHMM(nowMinsMvt)} – ${fmtMinsHHMM(endMinsMvt)}`;

    const isInNextHourWindow = (timeVal?: string): boolean => {
      const mins = parseToLocalMinutes(timeVal);
      if (mins === null) return false;
      let diff = mins - nowMinsMvt;
      if (diff < -720) diff += 1440;
      else if (diff > 720) diff -= 1440;
      return diff >= 0 && diff <= 60;
    };

    const nextHrArrSet = new Set<string>();
    const nextHrDepSet = new Set<string>();
    const candidateNextHrFlights: any[] = [
      ...(externalFlights || []),
      ...(flightJobs || []),
      ...(domesticFlights || []),
      ...allShiftJobs,
    ];
    candidateNextHrFlights.forEach(f => {
      if (!f || !f.flightNumber) return;
      if ((f.status || '').toUpperCase() === 'CANCELLED' || (f.fidsStatus || '').toUpperCase() === 'CANCELLED') return;
      const fDate = f.date ? String(f.date).split('T')[0] : '';
      if (fDate && fDate !== selectedBriefingDate) return;
      const key = `${(f.flightNumber || '').replace(/\s+/g, '').toUpperCase()}`;
      const arrTime = f.eta || f.sta || (f.type === 'arrival' ? f.scheduledTime : undefined);
      const depTime = f.tobt || f.std || (f.type === 'departure' ? f.scheduledTime : undefined);
      if (arrTime && isInNextHourWindow(arrTime)) nextHrArrSet.add(key);
      if (depTime && isInNextHourWindow(depTime)) nextHrDepSet.add(key);
    });
    const nextHrArrivalsCount = nextHrArrSet.size;
    const nextHrDeparturesCount = nextHrDepSet.size;

    // Hourly axis: Full 24h for whole-day roles (Fuel Management / Executive / Admin), shift hours for operational staff
    const hoursList = isWholeDayDashboard
      ? Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`)
      : [...getShiftHours(selectedBriefingShift)];

    if (!isWholeDayDashboard) {
      logsForSelectedDate.forEach(l => {
        const h = getLogHourStr(l);
        if (h && !hoursList.includes(h)) {
          hoursList.push(h);
        }
      });
      if (selectedBriefingShift === 'Night') {
        hoursList.sort((a, b) => {
          const hA = parseInt(a.split(':')[0], 10);
          const hB = parseInt(b.split(':')[0], 10);
          const adjA = hA >= 20 ? hA - 24 : hA;
          const adjB = hB >= 20 ? hB - 24 : hB;
          return adjA - adjB;
        });
      } else {
        hoursList.sort((a, b) => a.localeCompare(b));
      }
    }

    // Stop hourly line/dots at current Maldives hour when viewing today (leave future hours cleanly blank)
    const isHourInFuture = (hourLabel: string): boolean => {
      if (selectedBriefingDate > todayMvtStr) return true;
      if (selectedBriefingDate < todayMvtStr) return false;
      const hNum = parseInt(hourLabel.split(':')[0], 10);
      if (isNaN(hNum)) return false;
      if (!isWholeDayDashboard && selectedBriefingShift === 'Night') {
        const adjH = hNum >= 20 ? hNum - 24 : hNum;
        const adjNow = currentHourMvt >= 20 ? currentHourMvt - 24 : currentHourMvt;
        return adjH > adjNow;
      }
      return hNum > currentHourMvt;
    };

    const intlHourlyData = hoursList.map(hour => {
      const matching = intlLogs.filter(l => getLogHourStr(l) === hour);
      if (isHourInFuture(hour) && matching.length === 0) {
        return { hour, flights: null as number | null, volume: null as number | null };
      }
      const volume = matching.reduce((sum, l) => sum + (l.volume || 0), 0);
      return {
        hour,
        flights: matching.length,
        volume
      };
    });

    const domHourlyData = hoursList.map(hour => {
      const matching = domLogs.filter(l => getLogHourStr(l) === hour);
      if (isHourInFuture(hour) && matching.length === 0) {
        return { hour, flights: null as number | null, volume: null as number | null };
      }
      const volume = matching.reduce((sum, l) => sum + (l.volume || 0), 0);
      return {
        hour,
        flights: matching.length,
        volume
      };
    });

    const intlPeakEntry = intlHourlyData.reduce<{ hour: string; volume: number } | null>((best, d) => {
      if (d.volume === null || d.volume <= 0) return best;
      if (!best || d.volume > best.volume) return { hour: d.hour, volume: d.volume };
      return best;
    }, null);

    const domPeakEntry = domHourlyData.reduce<{ hour: string; volume: number } | null>((best, d) => {
      if (d.volume === null || d.volume <= 0) return best;
      if (!best || d.volume > best.volume) return { hour: d.hour, volume: d.volume };
      return best;
    }, null);

    // Turnaround Milestones (Stacked bar breakdown per completed flight — switchable INT vs DOM)
    const calcDurationMins = (startIso?: string, endIso?: string): number => {
      if (!startIso || !endIso) return 0;
      const s = new Date(startIso).getTime();
      const e = new Date(endIso).getTime();
      if (isNaN(s) || isNaN(e) || e <= s) return 0;
      const mins = Math.round((e - s) / 60000);
      return mins > 0 && mins < 360 ? mins : 0;
    };

    const buildTurnaroundRows = (sourceLogs: any[]) =>
      [...sourceLogs]
        .sort((a, b) => {
          const ta = new Date(a.timestampClearance || a.timestampFinalEnd || a.timestampStart || 0).getTime();
          const tb = new Date(b.timestampClearance || b.timestampFinalEnd || b.timestampStart || 0).getTime();
          return tb - ta;
        })
        .slice(0, 8)
        .map(log => {
          const fuelEnd = log.timestampFinalEnd || log.timestampInitialEnd;
          const positioning = calcDurationMins(log.timestampArrived, log.timestampPosition);
          const preFuelWait = log.timestampPosition
            ? calcDurationMins(log.timestampPosition, log.timestampStart)
            : calcDurationMins(log.timestampArrived, log.timestampStart);
          let fueling = calcDurationMins(log.timestampStart, fuelEnd);
          const clearance = calcDurationMins(fuelEnd || log.timestampStart, log.timestampClearance);
          const rawTotal = positioning + preFuelWait + fueling + clearance;
          if (rawTotal === 0) {
            const fallbackTotal = calcDurationMins(log.timestampArrived || log.timestampStart, log.timestampClearance || fuelEnd);
            fueling = fallbackTotal > 0 ? fallbackTotal : 0;
          }
          return {
            flight: (log.flightNumber || 'FLT').toUpperCase(),
            positioning,
            preFuelWait,
            fueling,
            clearance,
            total: positioning + preFuelWait + fueling + clearance,
          };
        })
        .filter(d => d.total > 0);

    const intlTurnaroundData = buildTurnaroundRows(intlLogs);
    const domTurnaroundData = buildTurnaroundRows(domLogs);
    const turnaroundMilestoneData = turnaroundScope === 'INT' ? intlTurnaroundData : domTurnaroundData;
    const turnaroundYAxisMax = Math.max(
      10,
      Math.ceil(Math.max(0, ...turnaroundMilestoneData.map(d => d.total)) / 10) * 10
    );

    // Equipment Performance (Dual-bar: Total Volume (L) + Flights Served per active RF/HD unit)
    const equipPerfMap = new Map<string, { unit: string; volume: number; flights: number }>();
    logsForSelectedDate.forEach(log => {
      const rawUnit = (log.vehicleId || '').trim().toUpperCase();
      if (!rawUnit) return;
      const prev = equipPerfMap.get(rawUnit) || { unit: rawUnit, volume: 0, flights: 0 };
      prev.volume += log.volume || 0;
      prev.flights += 1;
      equipPerfMap.set(rawUnit, prev);
    });
    const equipmentPerformanceData = Array.from(equipPerfMap.values())
      .sort((a, b) => b.volume - a.volume)
      .slice(0, 8);

    // Real-time On-Time Performance calculation
    let onTimeCount = 0;
    let delayedCount = 0;
    let criticalCount = 0;

    logsForSelectedDate.forEach(log => {
      const targetTime = log.tobt || log.std;
      const clearanceTime = log.timestampClearance || log.timestampFinalEnd;
      
      const cleanNo = (log.flightNumber || '').replace(/\s+/g, '').toUpperCase();
      const hasAoccDelay = (delayLogs || []).some(d => 
        d && (d.flightNumber || '').replace(/\s+/g, '').toUpperCase() === cleanNo
      );

      if (hasAoccDelay) {
        criticalCount++;
        return;
      }

      if (targetTime && clearanceTime) {
        const targetMin = parseToLocalMinutes(targetTime);
        const clearMin = parseToLocalMinutes(clearanceTime);
        if (targetMin !== null && clearMin !== null) {
          let diff = targetMin - clearMin;
          if (diff < -720) diff += 1440;
          else if (diff > 720) diff -= 1440;

          if (diff >= 0) {
            onTimeCount++;
          } else if (diff >= -15) {
            delayedCount++;
          } else {
            criticalCount++;
          }
          return;
        }
      }
      
      onTimeCount++;
    });

    const totalEvaluated = onTimeCount + delayedCount + criticalCount;
    const onTimeRate = totalEvaluated > 0 ? Math.round((onTimeCount / totalEvaluated) * 100) : null;

    // 3. Active Staff calculation (from Briefing module staffAssignments)
    const assignments = briefingInfo?.staffAssignments;
    const usersList = staff && staff.length > 0 ? staff : MOCK_USERS;
    const isValidStaff = (id?: string) => !!id && id.trim() !== '' && usersList.some(u => u.id === id);

    const activeOperatorsList = (assignments?.activeOperators || []).filter(isValidStaff);
    const activeOfficersList = (assignments?.activeOfficers || []).filter(isValidStaff);
    const hydrantOpsOfficersList = (assignments?.hydrantOpsOfficers || []).filter(isValidStaff);
    const dutySupervisorsList = ((assignments?.dutySupervisors && assignments.dutySupervisors.length > 0)
      ? assignments.dutySupervisors
      : (assignments?.dutySupervisor ? [assignments.dutySupervisor] : [])).filter(isValidStaff);
    const shiftInChargesList = ((assignments?.shiftInCharges && assignments.shiftInCharges.length > 0)
      ? assignments.shiftInCharges
      : (assignments?.shiftInCharge ? [assignments.shiftInCharge] : [])).filter(isValidStaff);

    const uniqueBriefingStaff = Array.from(new Set([
      ...activeOperatorsList,
      ...activeOfficersList,
      ...hydrantOpsOfficersList,
      ...dutySupervisorsList,
      ...shiftInChargesList
    ].filter(Boolean)));

    const totalActiveStaffCount = uniqueBriefingStaff.length;

    // Role breakdown
    const rfOpsCount = activeOperatorsList.length;
    const officerCount = activeOfficersList.length;
    const hdOpsCount = hydrantOpsOfficersList.length;
    const dutyManagerCount = shiftInChargesList.length;
    const supervisorCount = dutySupervisorsList.length;

    // 4. Avg Turnaround calculation (overall + INT / DOM split)
    const getLogTurnaroundMins = (log: any): number | null => {
      const startIso = log.timestampArrived || log.timestampStart;
      const endIso = log.timestampClearance || log.timestampFinalEnd || log.timestampInitialEnd;
      if (!startIso || !endIso) return null;
      const start = new Date(startIso).getTime();
      const end = new Date(endIso).getTime();
      const mins = (end - start) / 60000;
      return (mins > 0 && mins < 480) ? mins : null;
    };

    const durations = logsForSelectedDate.map(getLogTurnaroundMins).filter((m): m is number => m !== null);
    const intlDurations = intlLogs.map(getLogTurnaroundMins).filter((m): m is number => m !== null);
    const domDurations = domLogs.map(getLogTurnaroundMins).filter((m): m is number => m !== null);

    const avgTurnaroundMins = durations.length > 0 ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null;
    const avgIntlTurnaroundMins = intlDurations.length > 0 ? Math.round(intlDurations.reduce((a, b) => a + b, 0) / intlDurations.length) : null;
    const avgDomTurnaroundMins = domDurations.length > 0 ? Math.round(domDurations.reduce((a, b) => a + b, 0) / domDurations.length) : null;
    const diffVsTarget = avgTurnaroundMins !== null ? avgTurnaroundMins - 35 : null;
    const diffString = avgTurnaroundMins !== null 
      ? (diffVsTarget! <= 0 ? `${diffVsTarget}m vs Target` : `+${diffVsTarget}m vs Target`)
      : 'Target: 35m';

    const onTimePct = totalEvaluated > 0 ? (onTimeCount / totalEvaluated) * 100 : 0;
    const delayedPct = totalEvaluated > 0 ? (delayedCount / totalEvaluated) * 100 : 0;
    const criticalPct = totalEvaluated > 0 ? (criticalCount / totalEvaluated) * 100 : 0;

    return (
      <div className="space-y-6 sm:space-y-8 animate-in fade-in slide-in-from-left-4 duration-500 ease-out">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 sm:gap-4 px-0.5">
           <div>
              <h2 className="headline-lg text-on-surface">Into-Plane Operations Center</h2>
              <p className="text-on-surface-dim font-medium text-xs sm:text-sm">Real-time tactical flight refueling oversight</p>
           </div>
            {isWholeDayDashboard ? (
              <LiveDateTimeDisplay />
            ) : (
              <div className="px-4 sm:px-5 py-2 sm:py-2.5 badge-custom-primary rounded-2xl text-[10px] font-black uppercase tracking-[0.18em] w-fit flex items-center gap-2">
                <span>Shift: {selectedBriefingShift || 'Morning'} ({selectedBriefingShift === 'Evening' ? '15:00 - 23:30' : selectedBriefingShift === 'Night' ? '22:30 - 08:30' : '07:30 - 16:00'})</span>
                <span className="opacity-40">•</span>
                <span className="text-primary font-black">{formatDateDisplay(selectedBriefingDate)}</span>
              </div>
            )}
        </div>

        {/* Assigned Daily QC Tasks for logged-in staff (if assigned in Shift Briefing) */}
        {renderMyAssignedQcTasksSection()}

        {/* ITP KPI Stats — 5 compact, full-width mobile cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3 sm:gap-4 lg:gap-5">
          {/* Card 1: Scheduled Flights with INT / DOM / AD-HOC breakdown */}
          <div className="card-premium p-4 sm:p-5 lg:p-6 flex flex-col justify-between group hover:border-primary/30 animate-in fade-in slide-in-from-bottom-2 duration-500 stagger-1">
             <div className="flex justify-between items-start gap-2">
                <div className="min-w-0">
                   <p className="label-sm text-on-surface-dim font-bold opacity-60">Scheduled Flights</p>
                   <h3 className="text-3xl sm:text-4xl font-[900] text-on-surface mt-1.5 tracking-tighter">{totalScheduledCount}</h3>
                </div>
                <div className="p-2.5 bg-primary/10 rounded-xl group-hover:scale-110 transition-transform shrink-0"><Plane className="w-5 h-5 text-primary" /></div>
             </div>
             <div className="mt-3">
               <div className="flex items-center flex-wrap gap-1.5 text-[10.5px] font-black uppercase tracking-wider">
                 <span className="text-primary font-bold">{intlJobs.length} INT</span>
                 <span className="opacity-30 text-on-surface-dim">•</span>
                 <span className="text-success font-bold">{domesticJobs.length} DOM</span>
                 {adhocJobs.length > 0 && (
                   <>
                     <span className="opacity-30 text-on-surface-dim">•</span>
                     <span className="text-warning font-bold">{adhocJobs.length} AD-HOC</span>
                   </>
                 )}
               </div>
               <div className="mt-1 text-[9px] font-bold opacity-60 uppercase tracking-widest text-on-surface">
                 {pendingCount} Pending / {inProgressCount} Active / {completedCount} Done
               </div>
             </div>
          </div>

          {/* Card 2: Total Volume with Category Breakdown */}
          <div className="card-premium p-4 sm:p-5 lg:p-6 flex flex-col justify-between group hover:border-success/30 animate-in fade-in slide-in-from-bottom-2 duration-500 stagger-2">
             <div className="flex justify-between items-start gap-2">
                <div className="min-w-0">
                   <p className="label-sm text-on-surface-dim font-bold opacity-60 flex items-center">
                     Total Volume
                     <span className="ml-2 w-1.5 h-1.5 bg-success rounded-full animate-pulse"></span>
                   </p>
                   <h3 className="text-3xl sm:text-4xl font-[900] text-on-surface mt-1.5 tracking-tighter">
                     {fmtCompactL(totalVolumeLiters)}
                   </h3>
                </div>
                <div className="p-2.5 bg-success/10 rounded-xl group-hover:scale-110 transition-transform shrink-0"><Droplet className="w-5 h-5 text-success" /></div>
             </div>
             <div className="mt-3">
               <div className="flex items-center flex-wrap gap-1.5 text-[10px] font-black uppercase tracking-wider">
                 <span className="text-primary font-mono">{fmtCompactL(intlVolumeLiters)} INT</span>
                 <span className="opacity-30 text-on-surface-dim">•</span>
                 <span className="text-success font-mono">{fmtCompactL(domVolumeLiters)} DOM</span>
                 {adhocVolumeLiters > 0 && (
                   <>
                     <span className="opacity-30 text-on-surface-dim">•</span>
                     <span className="text-warning font-mono">{fmtCompactL(adhocVolumeLiters)} ADHOC</span>
                   </>
                 )}
               </div>
               <div className="mt-1 text-[9px] font-bold text-on-surface-dim opacity-60 uppercase tracking-widest">
                 From {logsForSelectedDate.length} Completed Flights
               </div>
             </div>
          </div>

          {/* Card 3: Next Hour Arrivals / Departures (Non-Ops) OR Active Staff (Operational Managers) */}
          {isWholeDayDashboard ? (
            <div className="card-premium p-4 sm:p-5 lg:p-6 flex flex-col justify-between group hover:border-primary/30 animate-in fade-in slide-in-from-bottom-2 duration-500 stagger-3">
               <div className="flex justify-between items-start gap-2">
                  <div className="min-w-0">
                     <p className="label-sm text-on-surface-dim font-bold opacity-60">Next Hr Arr / Dep</p>
                     <h3 className="text-3xl sm:text-4xl font-[900] text-on-surface mt-1.5 tracking-tighter flex items-baseline gap-1.5">
                       <span className="text-primary">{nextHrArrivalsCount}</span>
                       <span className="text-xl text-on-surface-dim opacity-30">/</span>
                       <span className="text-warning">{nextHrDeparturesCount}</span>
                     </h3>
                  </div>
                  <div className="p-2.5 bg-primary/10 rounded-xl group-hover:scale-110 transition-transform shrink-0">
                    <PlaneTakeoff className="w-5 h-5 text-primary" />
                  </div>
               </div>
               <div className="mt-3">
                 <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-wider">
                   <span className="text-primary flex items-center gap-1"><PlaneLanding className="w-3 h-3" /> {nextHrArrivalsCount} ARR</span>
                   <span className="opacity-30 text-on-surface-dim">•</span>
                   <span className="text-warning flex items-center gap-1"><PlaneTakeoff className="w-3 h-3" /> {nextHrDeparturesCount} DEP</span>
                 </div>
                 <div className="mt-1 text-[9px] font-bold opacity-60 uppercase tracking-widest text-on-surface font-mono">
                   Window: {nextHrWindowLabel} MVT
                 </div>
               </div>
            </div>
          ) : (
            <div className="card-premium p-4 sm:p-5 lg:p-6 flex flex-col justify-between group hover:border-primary/30 animate-in fade-in slide-in-from-bottom-2 duration-500 stagger-3">
               <div className="flex justify-between items-start gap-2">
                  <div className="min-w-0">
                     <p className="label-sm text-on-surface-dim font-bold opacity-60">Active Staff</p>
                     <h3 className="text-3xl sm:text-4xl font-[900] text-on-surface mt-1.5 tracking-tighter">{totalActiveStaffCount}</h3>
                  </div>
                  <div className="p-2.5 bg-primary/10 rounded-xl group-hover:scale-110 transition-transform shrink-0"><Users className="w-5 h-5 text-primary" /></div>
               </div>
               <div className="mt-3 text-[9px] font-black opacity-70 uppercase tracking-wider text-primary truncate" title={`${officerCount} Officer • ${rfOpsCount} RF Ops • ${hdOpsCount} HD Ops • ${dutyManagerCount} DM • ${supervisorCount} Sup`}>
                 {officerCount} OFF • {rfOpsCount} RF • {hdOpsCount} HD • {dutyManagerCount} DM • {supervisorCount} SUP
               </div>
            </div>
          )}

          {/* Card 4: On-Time Performance KPI Card */}
          <div className="card-premium p-4 sm:p-5 lg:p-6 flex flex-col justify-between group hover:border-success/30 animate-in fade-in slide-in-from-bottom-2 duration-500 stagger-4">
             <div className="flex justify-between items-start gap-2">
                <div className="min-w-0">
                   <p className="label-sm text-on-surface-dim font-bold opacity-60">On-Time Perf.</p>
                   <h3 className={`text-3xl sm:text-4xl font-[900] mt-1.5 tracking-tighter ${
                     onTimeRate === null ? 'text-on-surface' : onTimeRate >= 90 ? 'text-success' : onTimeRate >= 75 ? 'text-warning' : 'text-error'
                   }`}>
                     {onTimeRate !== null ? `${onTimeRate}%` : '--'}
                   </h3>
                </div>
                <div className="p-2.5 bg-success/10 rounded-xl group-hover:scale-110 transition-transform shrink-0"><ShieldCheck className="w-5 h-5 text-success" /></div>
             </div>
             <div className="mt-3 space-y-1.5">
               <div className="h-1.5 w-full bg-surface-dim rounded-full overflow-hidden flex border border-outline/30">
                 {totalEvaluated > 0 ? (
                   <>
                     <div className="bg-success h-full transition-all duration-700" style={{ width: `${onTimePct}%` }} />
                     <div className="bg-warning h-full transition-all duration-700" style={{ width: `${delayedPct}%` }} />
                     <div className="bg-error h-full transition-all duration-700" style={{ width: `${criticalPct}%` }} />
                   </>
                 ) : (
                   <div className="bg-outline/40 h-full w-full" />
                 )}
               </div>
               <div className="flex items-center flex-wrap gap-1.5 text-[9px] font-black uppercase tracking-wider">
                 <span className="text-success">{onTimeCount} ON-TIME</span>
                 <span className="opacity-30">•</span>
                 <span className="text-warning">{delayedCount} DLY</span>
                 <span className="opacity-30">•</span>
                 <span className="text-error">{criticalCount} CRIT</span>
               </div>
             </div>
          </div>

          {/* Card 5: Avg. Turnaround */}
          <div className="card-premium p-4 sm:p-5 lg:p-6 flex flex-col justify-between group hover:border-warning/30 animate-in fade-in slide-in-from-bottom-2 duration-500 stagger-4 sm:col-span-2 lg:col-span-1">
             <div className="flex justify-between items-start gap-2">
                <div className="min-w-0">
                   <p className="label-sm text-on-surface-dim font-bold opacity-60">Avg. Turnaround</p>
                   <h3 className="text-3xl sm:text-4xl font-[900] text-on-surface mt-1.5 tracking-tighter">
                     {avgTurnaroundMins !== null ? `${avgTurnaroundMins}m` : '--'}
                   </h3>
                </div>
                <div className="p-2.5 bg-warning/10 rounded-xl group-hover:scale-110 transition-transform shrink-0"><Clock className="w-5 h-5 text-warning" /></div>
             </div>
             <div className="mt-3">
               <div className={`text-[10px] font-black uppercase tracking-widest ${diffVsTarget !== null ? (diffVsTarget <= 0 ? 'text-success' : 'text-error') : 'text-on-surface-dim opacity-50'}`}>
                 {diffString}
               </div>
               <div className="mt-1 text-[9px] font-bold text-on-surface-dim opacity-60 uppercase tracking-wider">
                 INT {avgIntlTurnaroundMins !== null ? `${avgIntlTurnaroundMins}m` : '--'} • DOM {avgDomTurnaroundMins !== null ? `${avgDomTurnaroundMins}m` : '--'}
               </div>
             </div>
          </div>
        </div>

        {/* ── CHARTS SECTION 1: HOURLY ACTIVITY (Lines stop at current Maldives hour) ── */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 sm:gap-6 lg:gap-8">
           {/* International Flight Volume Chart */}
           <div className="card-premium p-3.5 sm:p-6 lg:p-7">
              <div className="flex items-start sm:items-center justify-between gap-2 mb-4 sm:mb-6">
                <div className="min-w-0">
                  <h3 className="text-base sm:text-xl font-[900] text-on-surface tracking-tighter">International Hourly Activity</h3>
                  <p className="text-[9px] sm:text-[10px] font-bold text-on-surface-dim uppercase tracking-widest mt-0.5 opacity-60">Real-time flight uplift &amp; volume pattern</p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                  {intlPeakEntry && (
                    <span className="text-[9px] font-black uppercase tracking-wider px-2.5 py-1 rounded-full bg-surface-dim text-warning border border-outline font-mono">
                      Peak {intlPeakEntry.hour}
                    </span>
                  )}
                  <span className="text-[9px] sm:text-[10px] font-black uppercase tracking-wider px-2.5 py-1 rounded-full bg-primary/10 text-primary border border-primary/20 whitespace-nowrap">
                    {intlLogs.length} Done
                  </span>
                </div>
              </div>
              <div className="h-64 sm:h-72 w-full">
                 <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={intlHourlyData} margin={{ top: 6, right: 2, left: -8, bottom: 0 }}>
                       <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline)" />
                       <XAxis dataKey="hour" interval="preserveStartEnd" minTickGap={18} axisLine={false} tickLine={false} tick={{fill: 'var(--color-on-surface-dim)', fontSize: 9, fontWeight: 700}} />
                       <YAxis yAxisId="left" width={30} axisLine={false} tickLine={false} allowDecimals={false} domain={[0, (dataMax: number) => Math.max(dataMax, 5)]} tick={{fill: 'var(--color-on-surface-dim)', fontSize: 9, fontWeight: 700}} />
                       <YAxis yAxisId="right" width={36} orientation="right" axisLine={false} tickLine={false} domain={[0, (dataMax: number) => Math.max(dataMax, 10000)]} tick={{fill: 'var(--color-primary)', fontSize: 9, fontWeight: 700}} tickFormatter={(v) => v >= 1000 ? `${Math.round(v / 1000)}k` : `${v}`} />
                       <Tooltip cursor={{fill: 'var(--color-surface-dim)'}} contentStyle={{backgroundColor: 'var(--color-surface-container)', borderRadius: '12px', border: '1px solid var(--color-outline)', color: 'var(--color-on-surface)', fontSize: '11px'}} />
                       <Legend verticalAlign="top" height={32} wrapperStyle={{ fontSize: '11px' }} />
                       <Bar yAxisId="left" dataKey="flights" fill="var(--color-primary)" fillOpacity={0.35} stroke="var(--color-primary)" strokeOpacity={0.6} radius={[4, 4, 0, 0]} maxBarSize={24} name="Flights Served" />
                       <Line yAxisId="right" type="monotone" dataKey="volume" connectNulls={false} stroke="#f59e0b" strokeWidth={2.5} dot={{fill: 'var(--color-surface)', stroke: '#f59e0b', strokeWidth: 2, r: 3.5}} activeDot={{r: 5.5, fill: '#f59e0b'}} name="Uplift (L)" />
                    </ComposedChart>
                 </ResponsiveContainer>
              </div>
           </div>

           {/* Domestic Flight Volume Chart */}
           <div className="card-premium p-3.5 sm:p-6 lg:p-7">
              <div className="flex items-start sm:items-center justify-between gap-2 mb-4 sm:mb-6">
                <div className="min-w-0">
                  <h3 className="text-base sm:text-xl font-[900] text-on-surface tracking-tighter">Domestic Hourly Activity</h3>
                  <p className="text-[9px] sm:text-[10px] font-bold text-on-surface-dim uppercase tracking-widest mt-0.5 opacity-60">Real-time flight uplift &amp; volume pattern</p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                  {domPeakEntry && (
                    <span className="text-[9px] font-black uppercase tracking-wider px-2.5 py-1 rounded-full bg-surface-dim text-warning border border-outline font-mono">
                      Peak {domPeakEntry.hour}
                    </span>
                  )}
                  <span className="text-[9px] sm:text-[10px] font-black uppercase tracking-wider px-2.5 py-1 rounded-full bg-success/10 text-success border border-success/20 whitespace-nowrap">
                    {domLogs.length} Done
                  </span>
                </div>
              </div>
              <div className="h-64 sm:h-72 w-full">
                 <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={domHourlyData} margin={{ top: 6, right: 2, left: -8, bottom: 0 }}>
                       <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline)" />
                       <XAxis dataKey="hour" interval="preserveStartEnd" minTickGap={18} axisLine={false} tickLine={false} tick={{fill: 'var(--color-on-surface-dim)', fontSize: 9, fontWeight: 700}} />
                       <YAxis yAxisId="left" width={30} axisLine={false} tickLine={false} allowDecimals={false} domain={[0, (dataMax: number) => Math.max(dataMax, 5)]} tick={{fill: 'var(--color-on-surface-dim)', fontSize: 9, fontWeight: 700}} />
                       <YAxis yAxisId="right" width={36} orientation="right" axisLine={false} tickLine={false} domain={[0, (dataMax: number) => Math.max(dataMax, 5000)]} tick={{fill: 'var(--color-success)', fontSize: 9, fontWeight: 700}} tickFormatter={(v) => v >= 1000 ? `${Math.round(v / 1000)}k` : `${v}`} />
                       <Tooltip cursor={{fill: 'var(--color-surface-dim)'}} contentStyle={{backgroundColor: 'var(--color-surface-container)', borderRadius: '12px', border: '1px solid var(--color-outline)', color: 'var(--color-on-surface)', fontSize: '11px'}} />
                       <Legend verticalAlign="top" height={32} wrapperStyle={{ fontSize: '11px' }} />
                       <Bar yAxisId="left" dataKey="flights" fill="var(--color-success)" fillOpacity={0.35} stroke="var(--color-success)" strokeOpacity={0.6} radius={[4, 4, 0, 0]} maxBarSize={24} name="Flights Served" />
                       <Line yAxisId="right" type="monotone" dataKey="volume" connectNulls={false} stroke="#f59e0b" strokeWidth={2.5} dot={{fill: 'var(--color-surface)', stroke: '#f59e0b', strokeWidth: 2, r: 3.5}} activeDot={{r: 5.5, fill: '#f59e0b'}} name="Uplift (L)" />
                    </ComposedChart>
                 </ResponsiveContainer>
              </div>
           </div>
        </div>

        {/* ── CHARTS SECTION 2: TURNAROUND MILESTONES & EQUIPMENT PERFORMANCE ── */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 sm:gap-6 lg:gap-8">
            {/* Turnaround Milestones Stacked Bar Chart (Switchable INT / DOM) */}
            <div className="card-premium p-3.5 sm:p-6 lg:p-7">
               <div className="flex items-start sm:items-center justify-between gap-2 mb-4 sm:mb-6 flex-wrap">
                 <div className="min-w-0">
                   <h3 className="text-base sm:text-xl font-[900] text-on-surface tracking-tighter">Turnaround Milestones</h3>
                   <p className="text-[9px] sm:text-[10px] font-bold text-on-surface-dim uppercase tracking-widest mt-0.5 opacity-60">
                     Phase duration breakdown (minutes) — {turnaroundScope === 'INT' ? 'International' : 'Domestic'}
                   </p>
                 </div>
                 <div className="flex items-center gap-2 shrink-0">
                   <div
                     ref={turnaroundPill.containerRef}
                     className="relative inline-flex items-center bg-surface-dim border border-outline p-1 rounded-xl shadow-inner"
                   >
                     <div
                       className="absolute top-1 bottom-1 rounded-lg kinetic-gradient-no-glow transition-all duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)] shadow-sm pointer-events-none"
                       style={{ left: turnaroundPill.style.left, width: turnaroundPill.style.width, opacity: turnaroundPill.style.opacity }}
                     />
                     <button
                       ref={turnaroundPill.setItemRef('INT')}
                       type="button"
                       onClick={() => setTurnaroundScope('INT')}
                       className={`relative z-10 px-3 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider transition-colors cursor-pointer ${
                         turnaroundScope === 'INT'
                           ? 'text-white'
                           : 'text-on-surface-dim hover:text-on-surface'
                       }`}
                     >
                       INT ({intlTurnaroundData.length})
                     </button>
                     <button
                       ref={turnaroundPill.setItemRef('DOM')}
                       type="button"
                       onClick={() => setTurnaroundScope('DOM')}
                       className={`relative z-10 px-3 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider transition-colors cursor-pointer ${
                         turnaroundScope === 'DOM'
                           ? 'text-white'
                           : 'text-on-surface-dim hover:text-on-surface'
                       }`}
                     >
                       DOM ({domTurnaroundData.length})
                     </button>
                   </div>
                 </div>
               </div>
               {turnaroundMilestoneData.length > 0 ? (
                 <div className="h-64 sm:h-72 w-full">
                   <ResponsiveContainer width="100%" height="100%">
                     <BarChart data={turnaroundMilestoneData} margin={{ top: 6, right: 6, left: -6, bottom: 0 }}>
                       <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline)" />
                       <XAxis dataKey="flight" axisLine={false} tickLine={false} tick={{fill: 'var(--color-on-surface-dim)', fontSize: 10, fontWeight: 800}} />
                       <YAxis width={38} axisLine={false} tickLine={false} allowDecimals={false} domain={[0, turnaroundYAxisMax]} tick={{fill: 'var(--color-on-surface-dim)', fontSize: 10, fontWeight: 700}} tickFormatter={(v) => `${Math.round(Number(v))}m`} />
                       <Tooltip cursor={{fill: 'var(--color-surface-dim)'}} contentStyle={{backgroundColor: 'var(--color-surface-container)', borderRadius: '12px', border: '1px solid var(--color-outline)', color: 'var(--color-on-surface)', fontSize: '11px'}} />
                       <Legend verticalAlign="top" height={34} wrapperStyle={{ fontSize: '10px' }} />
                       <Bar dataKey="positioning" stackId="a" fill="#3b82f6" fillOpacity={0.85} maxBarSize={42} name="Positioning (m)" />
                       <Bar dataKey="preFuelWait" stackId="a" fill="#d97706" fillOpacity={0.85} maxBarSize={42} name="Pre-Fuel Wait (m)" />
                       <Bar dataKey="fueling" stackId="a" fill="#10b981" fillOpacity={0.85} maxBarSize={42} name="Fueling (m)" />
                       <Bar dataKey="clearance" stackId="a" fill="#64748b" fillOpacity={0.85} radius={[4, 4, 0, 0]} maxBarSize={42} name="Clearance (m)" />
                     </BarChart>
                   </ResponsiveContainer>
                 </div>
               ) : (
                 <div className="h-64 sm:h-72 flex flex-col items-center justify-center rounded-2xl bg-surface-dim/25 border border-dashed border-outline/50 text-center px-4">
                   <Clock className="w-7 h-7 text-on-surface-dim opacity-25 mb-2" />
                   <p className="text-[10px] font-black uppercase tracking-widest text-on-surface-dim opacity-50">
                     No completed {turnaroundScope === 'INT' ? 'international' : 'domestic'} turnaround milestones yet today
                   </p>
                 </div>
               )}
            </div>

           {/* Equipment Performance Dual-Axis Bar Chart */}
           <div className="card-premium p-3.5 sm:p-6 lg:p-7">
              <div className="flex items-start sm:items-center justify-between gap-2 mb-4 sm:mb-6">
                <div className="min-w-0">
                  <h3 className="text-base sm:text-xl font-[900] text-on-surface tracking-tighter">Equipment Performance</h3>
                  <p className="text-[9px] sm:text-[10px] font-bold text-on-surface-dim uppercase tracking-widest mt-0.5 opacity-60">Total uplift volume (L) vs flights served per unit</p>
                </div>
                <span className="text-[9px] sm:text-[10px] font-black uppercase tracking-wider px-2.5 py-1 rounded-full bg-warning/10 text-warning border border-warning/20 shrink-0 whitespace-nowrap">
                  {equipmentPerformanceData.length} Units
                </span>
              </div>
              {equipmentPerformanceData.length > 0 ? (
                <div className="h-64 sm:h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={equipmentPerformanceData} margin={{ top: 6, right: 2, left: -4, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-outline)" />
                      <XAxis dataKey="unit" axisLine={false} tickLine={false} tick={{fill: 'var(--color-on-surface-dim)', fontSize: 9, fontWeight: 800}} />
                      <YAxis yAxisId="vol" width={36} axisLine={false} tickLine={false} tick={{fill: '#3b82f6', fontSize: 9, fontWeight: 700}} tickFormatter={(v) => v >= 1000 ? `${Math.round(v / 1000)}k` : `${v}`} />
                      <YAxis yAxisId="cnt" width={28} orientation="right" axisLine={false} tickLine={false} allowDecimals={false} tick={{fill: '#d97706', fontSize: 9, fontWeight: 700}} />
                      <Tooltip cursor={{fill: 'var(--color-surface-dim)'}} contentStyle={{backgroundColor: 'var(--color-surface-container)', borderRadius: '12px', border: '1px solid var(--color-outline)', color: 'var(--color-on-surface)', fontSize: '11px'}} />
                      <Legend verticalAlign="top" height={34} wrapperStyle={{ fontSize: '10px' }} />
                      <Bar yAxisId="vol" dataKey="volume" fill="#3b82f6" fillOpacity={0.85} radius={[4, 4, 0, 0]} maxBarSize={28} name="Volume (L)" />
                      <Bar yAxisId="cnt" dataKey="flights" fill="#d97706" fillOpacity={0.85} radius={[4, 4, 0, 0]} maxBarSize={28} name="Flights Served" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="h-64 sm:h-72 flex flex-col items-center justify-center rounded-2xl bg-surface-dim/25 border border-dashed border-outline/50 text-center px-4">
                  <BarChart3 className="w-7 h-7 text-on-surface-dim opacity-25 mb-2" />
                  <p className="text-[10px] font-black uppercase tracking-widest text-on-surface-dim opacity-50">No equipment uplift activity logged yet today</p>
                </div>
              )}
           </div>
        </div>

        {/* ── LIVE REFUELING TRACKING (Ongoing & Recently Completed) ── */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6 lg:gap-8 animate-in fade-in slide-in-from-bottom-2 duration-500">
           {/* Ongoing Refueling Column */}
           <div className="card-premium p-4 sm:p-6 lg:p-8 flex flex-col group">
              <div className="flex items-center justify-between mb-5 sm:mb-6">
                 <h3 className="text-xs sm:text-sm font-black text-on-surface uppercase tracking-[0.25em] flex items-center">
                    <Droplet className="w-4 h-4 mr-2.5 text-warning animate-pulse shrink-0" />
                    Ongoing Refueling
                 </h3>
                 <span className="px-2.5 py-1 rounded-full text-[9px] sm:text-[10px] font-black uppercase tracking-widest bg-warning/10 text-warning border border-warning/25 animate-pulse">
                    {(ongoingIntl.length + ongoingDom.length + ongoingAdhoc.length)} Active
                 </span>
              </div>
              <div className="space-y-5">
                 {renderCategoryList(ongoingIntl, "International Operations", false, "text-primary")}
                 {renderCategoryList(ongoingDom, "Domestic Operations", false, "text-success")}
                 {hasAdhoc && renderCategoryList(ongoingAdhoc, "Ad-Hoc Operations", false, "text-warning")}
              </div>
           </div>

           {/* Recently Completed Column */}
           <div className="card-premium p-4 sm:p-6 lg:p-8 flex flex-col group">
              <div className="flex items-center justify-between mb-5 sm:mb-6">
                 <h3 className="text-xs sm:text-sm font-black text-on-surface uppercase tracking-[0.25em] flex items-center">
                    <CheckCircle className="w-4 h-4 mr-2.5 text-success shrink-0" />
                    Recently Completed
                 </h3>
                 <span className="px-2.5 py-1 rounded-full text-[9px] sm:text-[10px] font-black uppercase tracking-widest bg-success/10 text-success border border-success/25">
                    {(completedIntl.length + completedDom.length + completedAdhoc.length)} Done
                 </span>
              </div>
              <div className="space-y-5">
                 {renderCategoryList(completedIntl, "International Operations", true, "text-primary")}
                 {renderCategoryList(completedDom, "Domestic Operations", true, "text-success")}
                 {hasAdhoc && renderCategoryList(completedAdhoc, "Ad-Hoc Operations", true, "text-warning")}
              </div>
           </div>
        </div>

        {/* ── OPERATIONAL ASSETS (Moved to bottom below charts & live tracking) ── */}
        {user.role !== UserRole.EXECUTIVE && equipment && equipment.length > 0 && (() => {
          const getStatusLabel = (status: EqStatus) => {
            if (status === EqStatus.AVAILABLE) return 'Standby';
            if (status === EqStatus.IN_USE) return 'In Use';
            if (status === EqStatus.REFUELLING) return 'Refuelling';
            return status;
          };

          const getStatusColor = (status: EqStatus) => {
            if (status === EqStatus.AVAILABLE) return 'text-success';
            if (status === EqStatus.IN_USE) return 'text-primary';
            if (status === EqStatus.REFUELLING) return 'text-warning';
            return 'text-on-surface-dim';
          };

          const active = equipment.filter(eq => 
            eq.status === EqStatus.AVAILABLE || 
            eq.status === EqStatus.IN_USE || 
            eq.status === EqStatus.REFUELLING
          );
          const rfUnits = active.filter(eq => eq.id.startsWith('RF')).sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true, sensitivity: 'base' }));
          const hdUnits = active.filter(eq => eq.id.startsWith('HD')).sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true, sensitivity: 'base' }));

          return (
            <div className="space-y-5 px-0.5 animate-in fade-in slide-in-from-bottom-2 duration-500">
              <div className="flex items-center">
                <h3 className="text-[11px] sm:text-[12px] font-black text-on-surface-dim uppercase tracking-[0.25em] sm:tracking-[0.3em]">Operational Assets</h3>
                <span className="w-8 h-[1px] bg-outline flex-1 mx-3 sm:mx-4"></span>
                <span className="text-[9px] sm:text-[10px] font-black text-success uppercase tracking-widest whitespace-nowrap">
                  {active.filter(eq => eq.status === EqStatus.AVAILABLE).length} Standby / {active.length} Operational
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5 sm:gap-6">
                {/* Refuellers */}
                {rfUnits.length > 0 && (
                  <div className="space-y-3">
                    <p className="text-[9px] font-black text-on-surface-dim uppercase tracking-[0.25em] opacity-50 flex items-center">
                      <span className="w-4 h-[1px] bg-primary/40 mr-2"></span>
                      Refuellers (RF)
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3">
                      {rfUnits.map((eq) => {
                        const isRequested = alerts.some(a => !a.acknowledged && a.message.includes(`Replenishment requested for unit ${eq.id}`));
                        
                        const replenishButton = (
                          <button 
                            onClick={async (e) => {
                              e.stopPropagation();
                              if (isRequested || pendingRequests.has(eq.id)) return;
                              
                              setPendingRequests(prev => new Set(prev).add(eq.id));
                              try {
                                const success = await createAlert({
                                  severity: 'medium',
                                  message: `Replenishment requested for unit ${eq.id}`,
                                  timestamp: serverTimeService.getServerTimeString(),
                                  acknowledged: false,
                                  targetRole: UserRole.DEPOT_MANAGER
                                });
                                if (success) {
                                  await updateEquipmentStatus(eq.id, EqStatus.REFUELLING);
                                  notify(`Refuel request sent for ${eq.id}`, 'success');
                                }
                              } catch (error) {
                                console.error("Failed to send refuel request", error);
                                notify(`Failed to send refuel request for ${eq.id}`, 'error');
                              } finally {
                                setPendingRequests(prev => {
                                    const next = new Set(prev);
                                    next.delete(eq.id);
                                    return next;
                                });
                              }
                            }}
                            disabled={isRequested || pendingRequests.has(eq.id)}
                            className={`w-8 h-8 rounded-xl transition-all shadow-premium flex items-center justify-center active:scale-95 shrink-0 ${
                              isRequested || pendingRequests.has(eq.id)
                              ? 'bg-surface-lowest text-on-surface-dim opacity-30 cursor-not-allowed border border-outline' 
                              : 'kinetic-gradient text-white border-none hover:scale-105'
                            }`}
                            title={isRequested ? 'Replenishment already requested' : pendingRequests.has(eq.id) ? 'Sending request...' : 'Request Replenishment'}
                          >
                            {isRequested || pendingRequests.has(eq.id) ? (
                              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Send className="w-3.5 h-3.5" />
                            )}
                          </button>
                        );

                        return (
                          <div key={eq.id} className="bg-surface-dim/40 border border-outline p-3 sm:p-4 rounded-2xl flex items-center justify-between group hover:border-primary/30 transition-all">
                            <div className="flex items-center space-x-2.5 flex-1 min-w-0 mr-2">
                              {(() => {
                                const badgeColorClass = getFuelBadgeColorClass(eq.currentVolume, eq.maxCapacity);
                                return (
                                  <div className={`flex flex-col items-center rounded-lg pt-1.5 pb-1 px-1.5 transition-transform group-hover:scale-110 min-w-[32px] shrink-0 ${badgeColorClass}`}>
                                    <Truck className="w-3.5 h-3.5 mb-0.5 text-current" />
                                    <span className="text-[7.5px] font-black font-mono leading-none text-current">
                                      {Math.round(eq.maxCapacity / 1000)}K
                                    </span>
                                  </div>
                                );
                              })()}
                              {/* Text Info */}
                              <div className="min-w-0 flex-1">
                                <p className="text-[11px] font-[900] text-on-surface tracking-tighter truncate">{eq.name}</p>
                                <div className="flex flex-col mt-0.5">
                                  <span className={`text-[8px] font-black uppercase tracking-widest ${getStatusColor(eq.status)} opacity-80`}>
                                    {getStatusLabel(eq.status)}
                                  </span>
                                  {eq.currentVolume !== undefined && (
                                    <span className={`text-[12px] sm:text-[13px] font-black font-mono mt-0.5 ${getFuelColorClass(eq.currentVolume, eq.maxCapacity)}`}>
                                      {eq.currentVolume.toLocaleString()} L
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                            
                            {isItpManager && (
                              <div className="shrink-0">
                                {replenishButton}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Hydrant Dispensers */}
                {hdUnits.length > 0 && (
                  <div className="space-y-3">
                    <p className="text-[9px] font-black text-on-surface-dim uppercase tracking-[0.25em] opacity-50 flex items-center">
                      <span className="w-4 h-[1px] bg-warning/40 mr-2"></span>
                      Hydrant Dispensers (HD)
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3">
                      {hdUnits.map((eq) => (
                        <div key={eq.id} className="bg-surface-dim/40 border border-outline p-3 sm:p-4 rounded-2xl flex items-center space-x-2.5 sm:space-x-3 group hover:border-warning/30 transition-all cursor-pointer">
                          <div className="p-2 bg-warning/10 rounded-lg group-hover:scale-110 transition-transform shrink-0">
                            <Droplet className="w-4 h-4 text-warning" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-[11px] font-[900] text-on-surface tracking-tighter truncate">{eq.name}</p>
                            <span className={`text-[8px] font-black uppercase tracking-widest ${getStatusColor(eq.status)} opacity-80 mt-0.5 block`}>
                              {getStatusLabel(eq.status)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })()}
      </div>
    );
  };

  // --- Sub-Component: Depot Dashboard (FUEL SERVICES Style) ---
  const renderDepotDashboard = () => {
    const totalJetA1 = (tanks || []).filter(t => t.type === FuelType.JET_A1).reduce((acc, t) => acc + t.currentLevel, 0);
    const totalDiesel = (tanks || []).filter(t => t.type === FuelType.DIESEL).reduce((acc, t) => acc + t.currentLevel, 0);
    const totalPetrol = (tanks || []).filter(t => t.type === FuelType.PETROL).reduce((acc, t) => acc + t.currentLevel, 0);

    const maxJetA1 = (tanks || []).filter(t => t.type === FuelType.JET_A1).reduce((acc, t) => acc + t.capacity, 0);
    const maxDiesel = (tanks || []).filter(t => t.type === FuelType.DIESEL).reduce((acc, t) => acc + t.capacity, 0);
    const maxPetrol = (tanks || []).filter(t => t.type === FuelType.PETROL).reduce((acc, t) => acc + t.capacity, 0);

    const jetA1Pct = maxJetA1 > 0 ? (totalJetA1 / maxJetA1) * 100 : 0;
    const dieselPct = maxDiesel > 0 ? (totalDiesel / maxDiesel) * 100 : 0;
    const petrolPct = maxPetrol > 0 ? (totalPetrol / maxPetrol) * 100 : 0;

    // Find refuelers currently in Refuelling status
    const refuelingVehicles = (equipment || []).filter(
      eq => eq.type === EquipmentType.REFUELLER && eq.status === EqStatus.REFUELLING
    );

    const refuelingRequests = refuelingVehicles.map(rf => {
      const matchingAlert = (alerts || [])
        .filter(a =>
          a &&
          a.message.toUpperCase().includes(rf.id.toUpperCase()) &&
          a.message.toLowerCase().includes('request') &&
          (a.message.toLowerCase().includes('replenish') || a.message.toLowerCase().includes('refuel'))
        )
        .sort((a, b) => b.timestamp.localeCompare(a.timestamp))[0];

      const currentVol = rf.currentVolume ?? 0;
      const maxCap = rf.maxCapacity ?? 0;

      return {
        id: matchingAlert ? matchingAlert.id : `synth-${rf.id}`,
        vehicleId: rf.id,
        message: `Replenishment requested for unit ${rf.id} (Balance: ${currentVol.toLocaleString()}L / ${maxCap.toLocaleString()}L)`,
        timestamp: matchingAlert ? matchingAlert.timestamp : (rf.lastUpdated || '--:--'),
        acknowledged: matchingAlert ? matchingAlert.acknowledged : false
      };
    });

    return (
      <div className="space-y-10 animate-in fade-in slide-in-from-right-4 duration-500 ease-out">
        {/* Metric Row: Jet A-1, Diesel, Petrol Stocks */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          {/* Jet A-1 Stock */}
          <div className="card-premium p-4 sm:p-8 group hover:border-primary/30 transition-all relative overflow-hidden">
            <p className="label-sm text-on-surface-dim opacity-40 mb-6 font-bold tracking-[0.2em]">Total Jet A-1 Stock</p>
            <div className="flex items-baseline space-x-3 mb-4">
              <h3 className="text-4xl font-[900] text-on-surface tracking-tighter">{(totalJetA1 / 1000000).toFixed(2)}M <span className="text-lg font-bold opacity-30">L</span></h3>
              <span className="text-[10px] font-black text-primary bg-primary/10 px-3 py-1 rounded-full border border-primary/10">
                {jetA1Pct.toFixed(1)}% Fill
              </span>
            </div>
            {/* Custom progress bar */}
            <div className="h-1.5 w-full bg-surface-dim rounded-full overflow-hidden border border-outline/30 mt-2">
              <div className="bg-primary h-full rounded-full transition-all duration-[1000ms]" style={{ width: `${jetA1Pct}%` }}></div>
            </div>
            <p className="text-[9px] font-black text-on-surface-dim uppercase tracking-[0.3em] opacity-30 mt-4">Capacity: {(maxJetA1 / 1000000).toFixed(1)}M L</p>
          </div>

          {/* Diesel Stock */}
          <div className="card-premium p-4 sm:p-8 group hover:border-amber-500/30 transition-all relative overflow-hidden">
            <p className="label-sm text-on-surface-dim opacity-40 mb-6 font-bold tracking-[0.2em]">Total Diesel Stock</p>
            <div className="flex items-baseline space-x-3 mb-4">
              <h3 className="text-4xl font-[900] text-amber-600 tracking-tighter">{(totalDiesel / 1000).toFixed(1)}K <span className="text-lg font-bold opacity-30">L</span></h3>
              <span className="text-[10px] font-black text-amber-600 bg-amber-500/10 px-3 py-1 rounded-full border border-amber-500/10">
                {dieselPct.toFixed(1)}% Fill
              </span>
            </div>
            {/* Custom progress bar */}
            <div className="h-1.5 w-full bg-surface-dim rounded-full overflow-hidden border border-outline/30 mt-2">
              <div className="bg-amber-500 h-full rounded-full transition-all duration-[1000ms]" style={{ width: `${dieselPct}%` }}></div>
            </div>
            <p className="text-[9px] font-black text-on-surface-dim uppercase tracking-[0.3em] opacity-30 mt-4">Capacity: {(maxDiesel / 1000).toFixed(0)}K L</p>
          </div>

          {/* Petrol Stock */}
          <div className="card-premium p-4 sm:p-8 group hover:border-emerald-500/30 transition-all relative overflow-hidden">
            <p className="label-sm text-on-surface-dim opacity-40 mb-6 font-bold tracking-[0.2em]">Total Petrol Stock</p>
            <div className="flex items-baseline space-x-3 mb-4">
              <h3 className="text-4xl font-[900] text-emerald-600 tracking-tighter">{(totalPetrol / 1000).toFixed(1)}K <span className="text-lg font-bold opacity-30">L</span></h3>
              <span className="text-[10px] font-black text-emerald-600 bg-emerald-500/10 px-3 py-1 rounded-full border border-emerald-500/10">
                {petrolPct.toFixed(1)}% Fill
              </span>
            </div>
            {/* Custom progress bar */}
            <div className="h-1.5 w-full bg-surface-dim rounded-full overflow-hidden border border-outline/30 mt-2">
              <div className="bg-emerald-500 h-full rounded-full transition-all duration-[1000ms]" style={{ width: `${petrolPct}%` }}></div>
            </div>
            <p className="text-[9px] font-black text-on-surface-dim uppercase tracking-[0.3em] opacity-30 mt-4">Capacity: {(maxPetrol / 1000).toFixed(0)}K L</p>
          </div>
        </div>

        {/* Refueling Requests Widget */}
        {user.role !== UserRole.EXECUTIVE && (
          <div className="card-premium p-4 sm:p-8 border border-outline relative overflow-hidden flex flex-col group">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
              <div>
                <h3 className="text-sm font-black text-on-surface uppercase tracking-[0.3em] flex items-center">
                  <Droplet className="w-4 h-4 mr-3 text-primary animate-pulse" />
                  Active ITP Refueling Requests
                </h3>
                <p className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest mt-1 opacity-50">Pending vehicle replenishments from Into-Plane duty managers</p>
              </div>
              <span className={`px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest whitespace-nowrap w-fit ${
                refuelingRequests.length > 0 ? 'bg-primary/10 text-primary border border-primary/20 animate-pulse' : 'bg-success/10 text-success border border-success/20'
              }`}>
                {refuelingRequests.length} Pending
              </span>
            </div>

            <div className="space-y-4 max-h-[280px] overflow-y-auto custom-scrollbar pr-2">
              {refuelingRequests.length === 0 ? (
                <div className="text-center py-10 opacity-30 flex flex-col items-center justify-center">
                  <CheckCircle className="w-10 h-10 text-success mb-3 opacity-60" />
                  <p className="text-[10px] font-black uppercase tracking-widest">All Vehicles Adequately Replenished</p>
                </div>
              ) : (
                refuelingRequests.map(request => {
                  const vehicleId = request.vehicleId;
                  return (
                    <div key={request.id} className="flex flex-col sm:flex-row items-start sm:items-center justify-between p-4 bg-surface-dim/60 border border-outline rounded-2xl gap-4 hover:bg-surface-container transition-all">
                      <div className="flex items-center space-x-4">
                        <div className="w-10 h-10 bg-primary/10 text-primary border border-primary/20 rounded-xl flex items-center justify-center shrink-0">
                          <Truck className="w-5 h-5" />
                        </div>
                        <div>
                          <p className="text-sm font-bold text-on-surface">{request.message}</p>
                          <p className="text-[9px] font-black text-on-surface-dim uppercase tracking-widest opacity-60 mt-1 flex items-center">
                            <Clock className="w-3 h-3 mr-1.5 text-primary/70 shrink-0" />
                            <span>Requested: {formatRequestedDateTime(request.timestamp)}</span>
                          </p>
                        </div>
                      </div>
                      <button
                        onClick={() => {
                          // Store the target vehicle in localStorage so Bridging can auto-fill it
                          if (vehicleId) localStorage.setItem('fms_initiate_loading_vehicle', vehicleId);
                          setActiveView('bridging');
                        }}
                        className="kinetic-gradient text-white rounded-xl text-[10px] font-black uppercase tracking-[0.15em] transition-all hover:scale-105 active:scale-95 shrink-0 shadow-premium px-6 py-2.5"
                      >
                        Dispatch Loading
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* Centerpiece: Infrastructure Asset Grid */}
        <div className="card-premium p-4 sm:p-10">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-10">
            <div>
              <h3 className="headline-lg text-on-surface tracking-tighter uppercase italic">Infrastructure Asset Grid</h3>
              <p className="text-[10px] font-black text-on-surface-dim uppercase tracking-[0.4em] mt-2 opacity-40">Live Tank Farm Telemetry</p>
            </div>
            <div className="px-4 py-2 bg-surface-dim border border-outline rounded-xl flex items-center space-x-3 w-fit">
              <StockIcon className="w-4 h-4 text-primary animate-pulse" />
              <span className="text-[10px] font-black text-on-surface-dim uppercase tracking-widest whitespace-nowrap">{(tanks || []).length} Units Online</span>
            </div>
          </div>
          
          <TankStatusGrid tanks={tanks || []} />
        </div>
      </div>
    );
  };

  const renderPendingQcBanner = () => {
    const isDutyReviewRole = [UserRole.ADMIN, UserRole.ITP_MANAGER, UserRole.ITP_SUPERVISOR, UserRole.FUEL_MANAGEMENT].includes(user.role);
    const pendingEq = (qcEquipmentChecks || []).filter(c => c.status === 'SUBMITTED').length;
    const pendingSamp = (qcSamplingLogs || []).filter(s => s.status === 'SUBMITTED').length;
    const totalPendingQc = pendingEq + pendingSamp;
    if (!isDutyReviewRole || totalPendingQc === 0) return null;
    return (
      <div className="mb-6 card-premium border-l-4 border-l-primary bg-primary/[0.04] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="p-3 rounded-2xl bg-primary/15 text-primary border border-primary/30 shrink-0">
            <ClipboardCheck className="w-5 h-5" />
          </div>
          <div>
            <div className="text-xs font-black uppercase tracking-wider text-on-surface">
              {totalPendingQc} Daily QC Form(s) Awaiting Duty Incharge Review
            </div>
            <div className="text-[10px] font-bold uppercase tracking-widest text-on-surface-dim opacity-60 mt-0.5">
              {pendingEq} Equipment Check(s) (OM-001) • {pendingSamp} Fuel Sampling Log(s) (O-003-I / O-003)
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onOpenQcForm ? onOpenQcForm(undefined, 'review') : setActiveView('qc-checks')}
          className="px-4 py-2.5 rounded-xl kinetic-gradient text-white text-[10px] font-black uppercase tracking-widest shadow-premium shrink-0 cursor-pointer active:scale-95 transition-all"
        >
          Open Review Desk
        </button>
      </div>
    );
  };

  return (
    <div className="px-2.5 py-4 sm:p-6 lg:p-10 max-w-[1600px] mx-auto pb-24">
      {/* ITP Manager: full ops center + all operator task boards */}
      {isItpManager ? (
        <div className="space-y-10">
          {renderPendingQcBanner()}
          {renderItpDashboard()}
        </div>
      ) : isItpOperator ? renderOperatorDashboard() : (
        <>
            {/* View Switcher for Admins/Execs */}
            {isDualRole && (
                <div className="mb-10 flex justify-start">
                        <div className="bg-surface-dim p-1.5 rounded-2xl border border-outline flex relative w-full sm:w-[320px] shadow-inner overflow-hidden">
                            <div 
                                className={`absolute top-1.5 bottom-1.5 left-1.5 w-[calc(50%-6px)] kinetic-gradient-no-glow rounded-xl transition-all duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)] shadow-premium pointer-events-none ${viewMode === 'DEPOT' ? 'translate-x-full' : 'translate-x-0'}`}
                            />
                            <button
                                onClick={() => setViewMode('ITP')}
                                className={`flex-1 py-3 px-6 rounded-xl text-[10px] font-black uppercase tracking-[0.2em] relative z-10 transition-colors duration-300 cursor-pointer ${viewMode === 'ITP' ? 'text-white' : 'text-on-surface-dim hover:text-on-surface'}`}
                            >
                                ITP Ops
                            </button>
                            <button
                                onClick={() => setViewMode('DEPOT')}
                                className={`flex-1 py-3 px-6 rounded-xl text-[10px] font-black uppercase tracking-[0.2em] relative z-10 transition-colors duration-300 cursor-pointer ${viewMode === 'DEPOT' ? 'text-white' : 'text-on-surface-dim hover:text-on-surface'}`}
                            >
                                Depot Ops
                            </button>
                        </div>
                </div>
            )}

            {/* Conditionally Render View */}
            <div key={viewMode}>
                {viewMode === 'ITP' && renderPendingQcBanner()}
                {viewMode === 'ITP' ? renderItpDashboard() : renderDepotDashboard()}
            </div>
        </>
      )}

      {/* Equipment Picker Modal for ITP Staff */}
      {equipPickerJob && createPortal(
        <div
          className="fixed inset-0 z-[9999] flex items-center justify-center p-4"
          style={{ backgroundColor: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(6px)' }}
          onClick={() => setEquipPickerJob(null)}
        >
          <div
            className="bg-surface border border-outline rounded-3xl shadow-2xl w-full max-w-sm max-h-[90dvh] flex flex-col overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-300"
            onClick={e => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between p-5 sm:p-6 border-b border-outline shrink-0">
              <div>
                <p className="text-[10px] font-black text-primary uppercase tracking-[0.2em] opacity-70 mb-1">Select Equipment</p>
                <h3 className="text-lg font-black text-on-surface tracking-tight">{equipPickerJob.flightNumber}</h3>
                <p className="text-[11px] text-on-surface-dim font-bold mt-0.5">{equipPickerJob.aircraftReg && equipPickerJob.aircraftReg !== '8Q-TBA' && !equipPickerJob.aircraftReg.startsWith('8Q-DOM') ? `${equipPickerJob.aircraftReg} • ` : ''}{equipPickerJob.stand}</p>
              </div>
              <div className="flex items-center gap-2">
                <EquipmentClaimButton
                  user={user}
                  iconOnly
                  className="w-11 h-11"
                  onClaimed={(eqId) => setEquipPickerSelected(eqId)}
                />
                <button
                  onClick={() => setEquipPickerJob(null)}
                  className="w-11 h-11 rounded-xl bg-surface-dim hover:bg-error/10 hover:text-error flex items-center justify-center transition-colors text-on-surface-dim"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Equipment List */}
            <div className="p-4 space-y-2 max-h-64 overflow-y-auto">
              {(equipment || [])
                .filter(eq => {
                  const isRf = eq.id.startsWith('RF');
                  const isHd = eq.id.startsWith('HD');
                  const isRfJob = equipPickerJob?.equipmentUsage?.toUpperCase() === 'REFUELLER' || equipPickerJob?.isDomestic || isDomesticFlight(equipPickerJob);
                  const isHdJob = equipPickerJob?.equipmentUsage?.toUpperCase() === 'HYDRANT';
                  
                  if (isRfJob) {
                    // RF Job / Domestic: only show RF equipment, and only if available (or currently selected), and has volume > 0
                    return isRf && (eq.currentVolume || 0) > 0 && (eq.status === EqStatus.AVAILABLE || eq.id === equipPickerSelected);
                  }
                  if (isHdJob) {
                    // HD Job: show ALL HD equipment
                    return isHd;
                  }
                  return (isRf && (eq.currentVolume || 0) > 0 && (eq.status === EqStatus.AVAILABLE || eq.id === equipPickerSelected)) || isHd;
                })
                .map(eq => {
                  const isRfJob = equipPickerJob?.equipmentUsage?.toUpperCase() === 'REFUELLER' || equipPickerJob?.isDomestic || isDomesticFlight(equipPickerJob);
                  const isActuallyInUse = eq.status === EqStatus.IN_USE;
                  const isMaint = eq.status === EqStatus.MAINTENANCE;
                  const isOos = eq.status === EqStatus.OUT_OF_SERVICE;
                  const activeJob = isActuallyInUse
                    ? (flightJobs || []).find(fj => fj.status === 'IN_PROGRESS' && fj.vehicleId?.toUpperCase() === eq.id.toUpperCase() && fj.flightNumber !== equipPickerJob?.flightNumber)
                    : null;
                  const isSelected = equipPickerSelected === eq.id;
                  const isDisabled = !isRfJob && (isMaint || isOos || (isActuallyInUse && !!activeJob));

                  const statusLabel = isMaint
                    ? 'Maintenance'
                    : isOos
                      ? 'Out of Service'
                      : activeJob
                        ? `In Use: ${activeJob.flightNumber}`
                        : isActuallyInUse
                          ? 'In Use'
                          : 'Available';
                  const statusClass = isMaint
                    ? 'text-amber-500'
                    : isOos
                      ? 'text-error'
                      : activeJob || isActuallyInUse
                        ? 'text-error animate-pulse'
                        : 'text-success';

                  return (
                    <button
                      key={eq.id}
                      disabled={isDisabled}
                      onClick={() => setEquipPickerSelected(eq.id)}
                      className={`w-full flex items-center justify-between p-4 rounded-2xl border-2 transition-all text-left ${
                        isSelected
                          ? 'border-primary bg-primary/10 shadow-sm'
                          : isDisabled
                            ? 'opacity-40 cursor-not-allowed border-outline bg-surface-dim'
                            : 'border-outline bg-surface-dim hover:border-primary/40'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${isSelected ? 'kinetic-gradient border-none text-white' : 'bg-surface border border-outline text-on-surface-dim'}`}>
                          <Truck className="w-4 h-4" />
                        </div>
                        <div>
                          <p className={`text-sm font-black ${isSelected ? 'text-primary' : 'text-on-surface'}`}>{eq.id}</p>
                          <p className="text-[10px] text-on-surface-dim font-bold uppercase tracking-widest">{eq.id.startsWith('RF') ? 'Refueller' : 'Hydrant'}</p>
                        </div>
                      </div>
                      <div className="text-right">
                        {isRfJob ? (
                          <>
                            <p className="text-[10px] text-on-surface-dim font-bold opacity-60 uppercase tracking-widest">Volume</p>
                            <p className={`text-sm font-black font-mono ${getFuelColorClass(eq.currentVolume, eq.maxCapacity)}`}>
                              {(eq.currentVolume || 0).toLocaleString()} L
                            </p>
                          </>
                        ) : (
                          <>
                            <p className="text-[10px] text-on-surface-dim font-bold opacity-60 uppercase tracking-widest">Status</p>
                            <p className={`text-sm font-black font-mono ${statusClass}`}>
                              {statusLabel}
                            </p>
                          </>
                        )}
                      </div>
                    </button>
                  );
                })}
               {(() => {
                const list = (equipment || []).filter(eq => {
                  const isRf = eq.id.startsWith('RF');
                  const isHd = eq.id.startsWith('HD');
                  const isRfJob = equipPickerJob?.equipmentUsage?.toUpperCase() === 'REFUELLER' || equipPickerJob?.isDomestic || isDomesticFlight(equipPickerJob);
                  const isHdJob = equipPickerJob?.equipmentUsage?.toUpperCase() === 'HYDRANT';
                  if (isRfJob) return isRf && (eq.currentVolume || 0) > 0 && (eq.status === EqStatus.AVAILABLE || eq.id === equipPickerSelected);
                  if (isHdJob) return isHd;
                  return (isRf && (eq.currentVolume || 0) > 0 && (eq.status === EqStatus.AVAILABLE || eq.id === equipPickerSelected)) || isHd;
                });
                return list.length === 0 ? (
                  <div className="p-6 text-center">
                    <p className="text-on-surface-dim font-bold text-sm">No matching equipment found.</p>
                  </div>
                ) : null;
              })()}
            </div>

            {/* Footer */}
            <div className="p-4 border-t border-outline flex gap-3">
              <button
                onClick={() => setEquipPickerJob(null)}
                className="flex-1 py-3 rounded-2xl border border-outline text-on-surface-dim font-black text-sm hover:bg-surface-dim transition-colors"
              >
                Cancel
              </button>
              <button
                disabled={!equipPickerSelected}
                onClick={() => {
                  if (equipPickerSelected && equipPickerJob) {
                    localStorage.setItem(`fms_last_selected_vehicle_${user.id}`, equipPickerSelected);
                    const jobWithVehicle = {
                      ...equipPickerJob,
                      originView: 'dashboard',
                      vehicleId: equipPickerSelected,
                      equipmentUsage: equipPickerJob.equipmentUsage || (equipPickerSelected.startsWith('HD') ? 'HYDRANT' : 'REFUELLER')
                    };
                    onStartJob?.(jobWithVehicle, equipPickerSelected);
                    setEquipPickerJob(null);
                  }
                }}
                className="flex-1 py-3 rounded-2xl kinetic-gradient text-white font-black text-sm shadow-premium hover:scale-[1.02] active:scale-95 transition-all disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:scale-100"
              >
                Start Job
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};
