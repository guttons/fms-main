import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  Users, Activity,
  Plus, Pencil, Trash2, X, Check, AlertTriangle,
  Truck, Fuel, ChevronDown, Phone, Mail, IdCard, UserCheck, UserX,
  RefreshCw, Anchor, Plane, Globe, ShieldCheck, FileText, KeyRound, Settings
} from 'lucide-react';
import { UserRole, EquipmentType, EquipmentStatus, FuelType } from '../types';
import type { StaffMember, Equipment, Tank, Vessel } from '../types';
import { MOCK_USERS } from '../constants';
import { OFFICIAL_ITP_DESIGNATION_OPTIONS } from '../constants/itpDesignations';
import { Logo } from './Logo';
import { useNotification, NotificationType } from '../context/NotificationContext';
import { useOperationalData } from '../context/OperationalDataContext';
import { supabaseService } from '../services/supabaseService';
import { staffAuthService, type StaffPasswordStatus } from '../services/staffAuthService';
import { serverTimeService } from '../services/serverTimeService';
import { activityLogService, LogModule, LogAction } from '../services/activityLogService';
import { FlightMasterTab } from './FlightMasterTab';
import { InternationalScheduleTab } from './InternationalScheduleTab';
import { ActivityLogTab } from './ActivityLogTab';
import { TicketSettingsTab } from './TicketSettingsTab';
import { RoleManagerTab } from './RoleManagerTab';
import { useSlidingPill } from '../hooks/useSlidingPill';

// ─── Types ────────────────────────────────────────────────────────────────────
type Tab = 'staff' | 'equipment' | 'tanks' | 'vessels' | 'flight-master' | 'intl-schedule' | 'activity-log' | 'ticket-settings' | 'role-manager';

interface ConfirmOptions {
  title?: string;
  subtitle?: string;
  confirmLabel?: string;
  variant?: 'danger' | 'primary';
}
interface ConfirmState extends ConfirmOptions { open: boolean; message: string; onConfirm: () => void; }

// ─── Helpers ──────────────────────────────────────────────────────────────────
const ROLE_LABELS: Record<UserRole, string> = {
  [UserRole.ADMIN]: 'System Admin',
  [UserRole.ITP_MANAGER]: 'ITP Manager',
  [UserRole.DEPOT_MANAGER]: 'Depot Manager',
  [UserRole.ITP_OFFICER]: 'ITP Officer',
  [UserRole.ITP_OPERATOR]: 'ITP Operator',
  [UserRole.ITP_HD_OPERATOR]: 'HD Operator',
  [UserRole.DEPOT_OPERATOR]: 'Depot Operator',
  [UserRole.ITP_SUPERVISOR]: 'ITP Supervisor',
  [UserRole.EXECUTIVE]: 'Executive',
  [UserRole.COMMERCIAL]: 'Commercial',
  [UserRole.FINANCE]: 'Finance Manager',
  [UserRole.FUEL_MANAGEMENT]: 'Fuel Management',
  [UserRole.CUSTOMER]: 'Aviation Customer',
  [UserRole.MACL_MANAGEMENT]: 'MACL Management',
  [UserRole.FUEL_ADMINISTRATION]: 'Fuel Administration',
};

const ROLE_COLORS: Record<UserRole, string> = {
  [UserRole.ADMIN]: 'bg-error/10 text-error border-error/20',
  [UserRole.ITP_MANAGER]: 'bg-primary/10 text-primary border-primary/20',
  [UserRole.DEPOT_MANAGER]: 'bg-primary/10 text-primary border-primary/20',
  [UserRole.ITP_OFFICER]: 'bg-warning/10 text-warning border-warning/20',
  [UserRole.ITP_OPERATOR]: 'bg-success/10 text-success border-success/20',
  [UserRole.ITP_HD_OPERATOR]: 'bg-success/10 text-success border-success/20',
  [UserRole.DEPOT_OPERATOR]: 'bg-success/10 text-success border-success/20',
  [UserRole.ITP_SUPERVISOR]: 'bg-success/10 text-success border-success/20',
  [UserRole.EXECUTIVE]: 'bg-surface-container-low text-on-surface-dim border-outline',
  [UserRole.COMMERCIAL]: 'bg-surface-container-low text-on-surface-dim border-outline',
  [UserRole.FINANCE]: 'bg-primary/10 text-primary border-primary/20',
  [UserRole.FUEL_MANAGEMENT]: 'bg-warning/10 text-warning border-warning/20',
  [UserRole.CUSTOMER]: 'bg-success/10 text-success border-success/20',
  [UserRole.MACL_MANAGEMENT]: 'bg-primary/10 text-primary border-primary/20',
  [UserRole.FUEL_ADMINISTRATION]: 'bg-warning/10 text-warning border-warning/20',
};

const EQ_TYPE_COLORS: Record<EquipmentType, string> = {
  [EquipmentType.REFUELLER]: 'bg-primary/10 text-primary border-primary/20',
  [EquipmentType.HYDRANT_DISPENSER]: 'bg-warning/10 text-warning border-warning/20',
  [EquipmentType.DIESEL_TRUCK]: 'bg-success/10 text-success border-success/20',
  [EquipmentType.HYDRANT_SERVICE]: 'bg-error/10 text-error border-error/20',
};

const STATUS_COLORS: Record<EquipmentStatus, string> = {
  [EquipmentStatus.AVAILABLE]: 'bg-success/10 text-success border-success/20',
  [EquipmentStatus.IN_USE]: 'bg-primary/10 text-primary border-primary/20',
  [EquipmentStatus.MAINTENANCE]: 'bg-warning/10 text-warning border-warning/20',
  [EquipmentStatus.OUT_OF_SERVICE]: 'bg-error/10 text-error border-error/20',
  [EquipmentStatus.REFUELLING]: 'bg-warning/10 text-warning border-warning/20',
};

function fuelFillColor(pct: number) {
  if (pct < 15) return 'bg-error';
  if (pct < 30) return 'bg-warning';
  return 'bg-success';
}

function fmtVol(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}ML`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}KL`;
  return `${n}L`;
}


// ─── Confirm Dialog ───────────────────────────────────────────────────────────
const ConfirmDialog: React.FC<{ state: ConfirmState; onClose: () => void }> = ({ state, onClose }) => {
  useEffect(() => {
    if (state.open) {
      document.documentElement.classList.add('modal-open');
    } else {
      document.documentElement.classList.remove('modal-open');
    }
    return () => {
      document.documentElement.classList.remove('modal-open');
    };
  }, [state.open]);

  if (!state.open) return null;
  const isPrimary = state.variant === 'primary';
  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto" onClick={onClose}>
      <div className="bg-surface rounded-3xl p-8 max-w-sm w-full mx-4 shadow-premium border border-outline my-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-4 mb-6">
          <div className={`p-3 rounded-2xl border ${isPrimary ? 'bg-primary/10 border-primary/20' : 'bg-error/10 border-error/20'}`}>
            {isPrimary ? <RefreshCw className="w-6 h-6 text-primary" /> : <AlertTriangle className="w-6 h-6 text-error" />}
          </div>
          <div>
            <p className="text-sm font-black text-on-surface uppercase tracking-tight">{state.title || 'Confirm Action'}</p>
            <p className="text-[11px] text-on-surface-dim opacity-60 uppercase tracking-widest mt-1">{state.subtitle || 'This cannot be undone'}</p>
          </div>
        </div>
        <p className="text-sm text-on-surface-dim mb-8">{state.message}</p>
        <div className="flex gap-3">
          <button onClick={onClose} className="flex-1 px-4 py-3 rounded-xl bg-surface-container-low hover:bg-surface-container border border-outline text-[11px] font-black uppercase tracking-widest text-on-surface hover:text-primary transition-all active:scale-95 shadow-sm">Cancel</button>
          <button onClick={() => { state.onConfirm(); onClose(); }} className={`flex-1 px-4 py-3 rounded-xl text-white text-[11px] font-black uppercase tracking-widest transition-all active:scale-95 ${isPrimary ? 'kinetic-gradient shadow-premium hover:opacity-90' : 'bg-error hover:bg-error/90'}`}>{state.confirmLabel || 'Delete'}</button>
        </div>
      </div>
      <style>{`
        .modal-open, .modal-open body {
          overflow: hidden !important;
          height: 100% !important;
        }
        @media (max-width: 767px) {
          .modal-open #bottom-nav {
            display: none !important;
          }
        }
      `}</style>
    </div>,
    document.body
  );
};

// ─── Modal Wrapper ─────────────────────────────────────────────────────────────
const Modal: React.FC<{ title: string; onClose: () => void; children: React.ReactNode }> = ({ title, onClose, children }) => {
  useEffect(() => {
    document.documentElement.classList.add('modal-open');
    return () => {
      document.documentElement.classList.remove('modal-open');
    };
  }, []);

  return createPortal(
    <div className="fixed inset-0 z-[9998] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto" onClick={onClose}>
      <div className="bg-surface border border-outline rounded-3xl w-full max-w-lg shadow-premium max-h-[90dvh] overflow-y-auto my-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-8 py-6 border-b border-outline/55">
          <h3 className="text-sm font-black text-on-surface uppercase tracking-[0.2em]">{title}</h3>
          <button onClick={onClose} className="p-2 rounded-xl hover:bg-surface-container-low transition-all active:scale-90"><X className="w-5 h-5 text-on-surface-dim" /></button>
        </div>
        <div className="p-8">{children}</div>
      </div>
      <style>{`
        .modal-open, .modal-open body {
          overflow: hidden !important;
          height: 100% !important;
        }
        @media (max-width: 767px) {
          .modal-open #bottom-nav {
            display: none !important;
          }
        }
      `}</style>
    </div>,
    document.body
  );
};

// ─── Form Field ────────────────────────────────────────────────────────────────
const Field: React.FC<{ label: string; children: React.ReactNode; required?: boolean }> = ({ label, children, required }) => (
  <div className="flex flex-col gap-2">
    <label className="text-[10px] font-black text-on-surface-dim uppercase tracking-widest">
      {label}{required && <span className="text-error ml-1">*</span>}
    </label>
    {children}
  </div>
);

const inputCls = "w-full bg-surface-container-low rounded-xl px-4 py-3 text-sm font-bold text-on-surface outline-none ring-2 ring-transparent focus:ring-primary/20 transition-all placeholder:text-on-surface-dim placeholder:opacity-40";
const selectCls = `${inputCls} appearance-none cursor-pointer`;

// ─── STAFF TAB ─────────────────────────────────────────────────────────────────
const StaffTab: React.FC<{ 
  push: (msg: string, type?: NotificationType) => void; 
  confirm: (msg: string, cb: () => void) => void;
  currentUser?: any;
}> = ({ push, confirm, currentUser }) => {
  const { staff, addStaff, updateStaff, deleteStaff, refreshData, isLoading } = useOperationalData();
  const loading = isLoading;
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<StaffMember | null>(null);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [filterRole, setFilterRole] = useState<string>('ALL');
  const [filterStatus, setFilterStatus] = useState<string>('ALL');

  const handleSyncStaff = async () => {
    setSyncing(true);
    try {
      await supabaseService.syncStaffWithCode();
      await refreshData();
      if (currentUser?.role === UserRole.ADMIN) {
        await loadPasswordStatuses();
      }
      activityLogService.logAction(currentUser, {
        module: LogModule.STAFF,
        action: LogAction.SYNC,
        description: 'Synchronized staff list with database definitions'
      });
      push('Staff list successfully refreshed from database!', 'success');
    } catch (e) {
      push('Failed to sync staff list.', 'error');
    } finally {
      setSyncing(false);
    }
  };

  const emptyForm: Omit<StaffMember, 'id'> = {
    name: '',
    role: UserRole.ITP_OPERATOR,
    employeeId: '',
    phone: '',
    email: '',
    designation: '',
    status: 'active',
    joinDate: serverTimeService.getServerIso(),
    avatar: ''
  };
  const [form, setForm] = useState<Omit<StaffMember, 'id'>>(emptyForm);

  // Password status tracking (shows admins which staff have configured a password)
  const [passwordStatusMap, setPasswordStatusMap] = useState<Record<string, StaffPasswordStatus>>({});

  const loadPasswordStatuses = useCallback(async () => {
    const map = await staffAuthService.getPasswordStatusMap();
    setPasswordStatusMap(map);
  }, []);

  useEffect(() => {
    if (currentUser?.role === UserRole.ADMIN) {
      loadPasswordStatuses();
    }
  }, [currentUser?.role, loadPasswordStatuses]);

  // Password Reset Modal state for System Admin (clears password; staff creates a new one on next sign-in)
  const [resetTarget, setResetTarget] = useState<StaffMember | null>(null);
  const [showResetModal, setShowResetModal] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [resetSuccess, setResetSuccess] = useState(false);

  const handleOpenReset = (s: StaffMember) => {
    const pwdStatus = passwordStatusMap[s.id];
    if (!pwdStatus?.hasPassword) {
      push(`${s.name} (${s.employeeId}) has no password set yet — they will create one on their next sign-in.`, 'info');
      return;
    }
    setResetTarget(s);
    setResetSuccess(false);
    setShowResetModal(true);
  };

  const handleConfirmReset = async () => {
    if (!resetTarget) return;
    setIsResetting(true);
    try {
      const res = await staffAuthService.resetStaffPassword(resetTarget.id);
      if (res.success) {
        setResetSuccess(true);
        setPasswordStatusMap(prev => {
          const next = { ...prev };
          delete next[resetTarget.id];
          return next;
        });
        activityLogService.logAction(currentUser, {
          module: LogModule.STAFF,
          action: LogAction.UPDATE,
          entity_type: 'staff_member',
          entity_id: resetTarget.id,
          entity_label: `${resetTarget.name} (${resetTarget.employeeId})`,
          description: `System Admin reset password for ${resetTarget.name} (${resetTarget.employeeId}) — staff will set a new password on next sign-in`
        });
        push(`Password for ${resetTarget.name} (${resetTarget.employeeId}) has been reset. They will create a new password on next sign-in.`, 'success');
        setTimeout(() => {
          setResetSuccess(false);
          setShowResetModal(false);
        }, 1200);
      } else {
        push(res.error || 'Failed to reset password', 'error');
      }
    } catch (e: any) {
      push(e?.message || 'Password reset failed', 'error');
    } finally {
      setIsResetting(false);
    }
  };

  const openAdd = () => { setEditing(null); setForm(emptyForm); setShowModal(true); };
  const openEdit = (s: StaffMember) => { 
    setEditing(s); 
    setForm({ 
      name: s.name, 
      role: s.role, 
      employeeId: s.employeeId, 
      phone: s.phone ?? '', 
      email: s.email ?? '', 
      designation: s.designation ?? '',
      status: s.status, 
      joinDate: s.joinDate, 
      avatar: s.avatar ?? '' 
    }); 
    setShowModal(true); 
  };

  const handleSave = async () => {
    const trimmedName = form.name.trim();
    if (!trimmedName) { push('Full Name is required', 'error'); return; }
    if (trimmedName.length < 2) { push('Full Name must be at least 2 characters long', 'error'); return; }

    const trimmedEmpId = form.employeeId.trim();
    if (!trimmedEmpId) { push('Employee ID is required', 'error'); return; }
    const empIdRegex = /^[a-zA-Z0-9-]+$/;
    if (!empIdRegex.test(trimmedEmpId)) { push('Employee ID must be alphanumeric and can only contain dashes (-)', 'error'); return; }

    const rawPhone = form.phone ? String(form.phone).trim() : '';
    if (rawPhone) {
      const sanitizedPhone = rawPhone.replace(/[\s-()]/g, '');
      const phoneRegex = /^\+?[0-9]{6,15}$/;
      if (!phoneRegex.test(sanitizedPhone)) {
        push('Invalid Phone format.', 'error');
        return;
      }
    }

    const trimmedEmail = form.email ? String(form.email).trim() : '';

    if (!editing) {
      const exists = staff.some(s => s.employeeId.toUpperCase().trim() === trimmedEmpId.toUpperCase());
      if (exists) {
        push(`Employee ID "${trimmedEmpId}" is already registered in the system.`, 'error');
        return;
      }
    }

    setSaving(true);
    try {
      const finalForm = {
        ...form,
        name: trimmedName,
        employeeId: trimmedEmpId,
        phone: form.phone ? form.phone.trim() : '',
        email: form.email ? form.email.trim() : '',
        designation: form.designation ? form.designation.trim() : ''
      };
      if (editing) {
        await updateStaff(editing.id, finalForm);
        const isRoleChanged = editing.role !== finalForm.role;
        activityLogService.logAction(currentUser, {
          module: LogModule.STAFF,
          action: isRoleChanged ? LogAction.ROLE_CHANGE : LogAction.UPDATE,
          entity_type: 'staff_member',
          entity_id: editing.id,
          entity_label: `${finalForm.name} (${finalForm.employeeId})`,
          description: isRoleChanged
            ? `Admin changed RBAC role for ${finalForm.name} (${finalForm.employeeId}) from ${editing.role} to ${finalForm.role}`
            : `Updated staff profile for ${finalForm.name} (${finalForm.employeeId}): designation="${finalForm.designation}", status=${finalForm.status}`,
          before_state: editing,
          after_state: finalForm
        });
        push('Staff member updated successfully', 'success');
      } else {
        await addStaff(finalForm);
        activityLogService.logAction(currentUser, {
          module: LogModule.STAFF,
          action: LogAction.CREATE,
          entity_type: 'staff_member',
          entity_label: `${finalForm.name} (${finalForm.employeeId})`,
          description: `Admin registered new personnel ${finalForm.name} (${finalForm.employeeId}) with role ${finalForm.role} and designation "${finalForm.designation}"`,
          after_state: finalForm
        });
        push('Staff member added successfully', 'success');
      }
      setShowModal(false);
    } catch (e) {
      push('Failed to save. Check Supabase connection and database permissions.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (s: StaffMember) => {
    if (currentUser && s.id === currentUser.id) {
      push('Security Protocol: Cannot remove your own active administrative account.', 'error');
      return;
    }

    confirm(`Remove ${s.name} (${s.employeeId}) from the system?`, async () => {
      try { 
        await deleteStaff(s.id); 
        activityLogService.logAction(currentUser, {
          module: LogModule.STAFF,
          action: LogAction.DELETE,
          entity_type: 'staff_member',
          entity_id: s.id,
          entity_label: `${s.name} (${s.employeeId})`,
          description: `Admin deleted staff record for ${s.name} (${s.employeeId})`,
          before_state: s
        });
        push('Staff member removed', 'success'); 
      }
      catch (error: any) { 
        console.error("Staff Deletion Failed:", error);
        const msg = error?.message?.includes('permission') 
          ? 'Permission Denied: Your account does not have authorization to delete records.' 
          : 'Failed to remove staff member. System error logged.';
        push(msg, 'error'); 
      }
    });
  };

  const handleToggleStatus = async (s: StaffMember) => {
    const newStatus = s.status === 'active' ? 'inactive' : 'active';
    try { 
      await updateStaff(s.id, { status: newStatus }); 
      activityLogService.logAction(currentUser, {
        module: LogModule.STAFF,
        action: LogAction.STATUS_CHANGE,
        entity_type: 'staff_member',
        entity_id: s.id,
        entity_label: `${s.name} (${s.employeeId})`,
        description: `Admin changed account status for ${s.name} (${s.employeeId}) from ${s.status} to ${newStatus}`,
        before_state: { status: s.status },
        after_state: { status: newStatus }
      });
      push(`${s.name} marked as ${newStatus}`, 'success'); 
    }
    catch { push('Failed to update status', 'error'); }
  };

  const [searchQuery, setSearchQuery] = useState('');

  const filtered = staff.filter(s => {
    const matchesRole = filterRole === 'ALL' || s.role === filterRole;
    const matchesStatus = filterStatus === 'ALL' || s.status === filterStatus;
    const q = searchQuery.trim().toLowerCase();
    const matchesSearch = !q || (
      s.name.toLowerCase().includes(q) ||
      s.employeeId.toLowerCase().includes(q) ||
      (s.email || '').toLowerCase().includes(q) ||
      (s.designation || '').toLowerCase().includes(q) ||
      s.role.toLowerCase().includes(q)
    );
    return matchesRole && matchesStatus && matchesSearch;
  });

  return (
    <>
      <div className="flex flex-col sm:flex-row gap-4 mb-6 items-start sm:items-center justify-between">
        <div className="flex gap-3 flex-wrap items-center w-full sm:w-auto">
          {/* Search Box */}
          <div className="relative flex-1 sm:w-64">
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search RC, Name, Email..."
              className="w-full text-[10px] font-bold bg-surface-container-low border-transparent rounded-xl pl-9 pr-4 py-2 text-on-surface focus:border-primary outline-none"
            />
            <IdCard className="w-3.5 h-3.5 text-on-surface-dim opacity-40 absolute left-3 top-1/2 -translate-y-1/2" />
          </div>
          <div className="relative">
            <select value={filterRole} onChange={e => setFilterRole(e.target.value)} className="text-[10px] font-black uppercase tracking-widest bg-surface-container-low border-transparent rounded-xl pl-4 pr-8 py-2 text-on-surface-dim appearance-none cursor-pointer focus:border-primary outline-none transition-all">
              <option value="ALL">All Roles</option>
              {Object.entries(ROLE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <ChevronDown className="w-3 h-3 text-on-surface-dim absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
          <div className="relative">
            <select value={filterStatus} onChange={e => setFilterStatus(e.target.value)} className="text-[10px] font-black uppercase tracking-widest bg-surface-container-low border-transparent rounded-xl pl-4 pr-8 py-2 text-on-surface-dim appearance-none cursor-pointer focus:border-primary outline-none transition-all">
              <option value="ALL">All Status</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
            <ChevronDown className="w-3 h-3 text-on-surface-dim absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        </div>
        <div className="flex items-center gap-2.5 flex-wrap">
          <button onClick={handleSyncStaff} disabled={syncing} title="Refresh staff list from database" className="flex items-center gap-2 px-4 py-2.5 bg-surface-container-low hover:bg-surface-container border border-outline rounded-xl text-[10px] font-black uppercase tracking-widest text-on-surface hover:text-primary transition-all active:scale-95 whitespace-nowrap cursor-pointer">
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} /> Refresh Staff
          </button>
          <button onClick={openAdd} className="flex items-center gap-2 px-5 py-2.5 kinetic-gradient text-white rounded-xl text-[10px] font-black uppercase tracking-widest active:scale-95 transition-all shadow-premium whitespace-nowrap cursor-pointer">
            <Plus className="w-4 h-4" /> Add Staff
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20"><Logo className="w-12 h-12 text-primary animate-pulse drop-shadow-[0_0_15px_rgba(1,155,201,0.5)]" /></div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-on-surface-dim opacity-40">
          <Users className="w-12 h-12 mb-4" />
          <p className="text-sm font-black uppercase tracking-widest">No staff records found</p>
          <p className="text-[10px] mt-1 uppercase tracking-widest">Try adjusting search or role filter</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border-transparent">
          <table className="min-w-full divide-y divide-outline">
            <thead className="bg-surface-container-low">
              <tr>
                {['Personnel', 'Role (RBAC)', 'Designation', 'Contact Email', 'Actions'].map(h => (
                  <th key={h} className="px-6 py-4 text-left text-[9px] font-black text-on-surface-dim uppercase tracking-[0.2em]">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="bg-surface-container-lowest divide-y divide-outline">
              {filtered.map(s => (
                <tr key={s.id} className="hover:bg-primary/[0.02] transition-colors group">
                  <td className="px-6 py-5 whitespace-nowrap">
                    <div className="flex items-center gap-4">
                      <div className="relative flex-shrink-0">
                        <img src={s.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(s.name)}`} alt="" className="w-10 h-10 rounded-2xl border-transparent object-cover" />
                        <div className={`absolute -bottom-1 -right-1 w-3 h-3 rounded-full border-2 border-surface ${s.status === 'active' ? 'bg-success' : 'bg-error'}`} />
                      </div>
                      <div>
                        <p className="text-sm font-black text-on-surface uppercase tracking-tight">{s.name}</p>
                        <div className="flex items-center gap-1.5 text-[10px] font-mono font-bold text-primary uppercase tracking-wider mt-0.5">
                          <IdCard className="w-3 h-3 text-primary opacity-80" />
                          <span>{s.employeeId || 'NO RC'}</span>
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-6 py-5 whitespace-nowrap">
                    <span className={`px-3 py-1 text-[9px] font-black rounded-xl border uppercase tracking-widest ${ROLE_COLORS[s.role]}`}>
                      {ROLE_LABELS[s.role]}
                    </span>
                  </td>
                  <td className="px-6 py-5 whitespace-nowrap">
                    <span className="text-[11px] font-bold text-on-surface">
                      {s.designation || <span className="text-on-surface-dim opacity-30 italic">Not set</span>}
                    </span>
                  </td>
                  <td className="px-6 py-5 whitespace-nowrap">
                    <div className="space-y-1">
                      {s.email && <p className="flex items-center gap-1.5 text-[10px] text-on-surface-dim opacity-60"><Mail className="w-3 h-3" />{s.email}</p>}
                      {!s.email && <span className="text-[10px] text-on-surface-dim opacity-30 uppercase tracking-widest">—</span>}
                    </div>
                  </td>
                  <td className="px-6 py-5 whitespace-nowrap">
                    <div className="flex items-center gap-2">
                      {currentUser?.role === UserRole.ADMIN && (() => {
                        const pwdStatus = passwordStatusMap[s.id];
                        const hasPwd = !!pwdStatus?.hasPassword;
                        const isPendingChange = hasPwd && !!pwdStatus?.mustChange;
                        const keyTitle = !hasPwd
                          ? 'No Password Set — Staff will create one on next sign-in'
                          : isPendingChange
                            ? 'Reset Pending — Click to Clear Password'
                            : 'Password Set — Click to Reset Password';
                        const keyClasses = !hasPwd
                          ? 'p-2 rounded-xl border border-transparent text-on-surface-dim/30 hover:text-on-surface-dim/55 hover:bg-surface-container-low transition-all'
                          : isPendingChange
                            ? 'relative p-2 rounded-xl bg-warning/10 border border-warning/25 text-warning hover:bg-warning/20 transition-all active:scale-90'
                            : 'relative p-2 rounded-xl bg-success/10 border border-success/25 text-success hover:bg-warning/15 hover:text-warning hover:border-warning/30 transition-all active:scale-90';
                        return (
                          <button
                            onClick={() => handleOpenReset(s)}
                            title={keyTitle}
                            aria-label={keyTitle}
                            className={keyClasses}
                          >
                            <KeyRound className="w-4 h-4" />
                            {hasPwd && (
                              <span
                                className={`absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full ring-2 ring-surface ${
                                  isPendingChange ? 'bg-warning' : 'bg-success'
                                }`}
                              />
                            )}
                          </button>
                        );
                      })()}
                      <button onClick={() => handleToggleStatus(s)} title={s.status === 'active' ? 'Deactivate Account' : 'Activate Account'} className="p-2 rounded-xl hover:bg-surface-container-low border border-transparent hover:border-outline transition-all active:scale-90">
                        {s.status === 'active' ? <UserX className="w-4 h-4 text-warning" /> : <UserCheck className="w-4 h-4 text-success" />}
                      </button>
                      <button onClick={() => openEdit(s)} title="Edit Staff Details & Role" className="p-2 rounded-xl hover:bg-primary/10 border border-transparent hover:border-primary/20 transition-all active:scale-90 flex items-center gap-1 text-[10px] font-bold text-primary">
                        <Pencil className="w-4 h-4" /> Edit
                      </button>
                      <button onClick={() => handleDelete(s)} title="Remove Staff Member" className="p-2 rounded-xl hover:bg-error/10 border border-transparent hover:border-error/20 transition-all active:scale-90">
                        <Trash2 className="w-4 h-4 text-error" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Staff Count & Password Status Legend */}
      <div className="flex flex-wrap items-center justify-between gap-3 mt-4">
        <p className="text-[10px] font-black text-on-surface-dim opacity-30 uppercase tracking-widest">
          Showing {filtered.length} of {staff.length} MACL personnel records
        </p>
        {currentUser?.role === UserRole.ADMIN && (
          <div className="flex items-center gap-4 text-[10px] font-bold text-on-surface-dim/60">
            <span className="inline-flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5 text-success" />
              <span>Password Set ({Object.values(passwordStatusMap).filter(p => p.hasPassword && !p.mustChange).length})</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5 text-on-surface-dim/35" />
              <span>Not Set ({Math.max(0, staff.length - Object.keys(passwordStatusMap).length)})</span>
            </span>
          </div>
        )}
      </div>

      {/* Add/Edit Modal: System Admin controls Full Profile, Designation, Role & Status */}
      {showModal && (
        <Modal 
          title={editing 
            ? (currentUser?.role === UserRole.ADMIN ? `Edit Staff Member (${editing.employeeId})` : `Manage Access Role & Status (${editing.employeeId})`) 
            : 'Add New Staff Member'
          } 
          onClose={() => setShowModal(false)}
        >
          <div className="space-y-4">
            {editing && currentUser?.role !== UserRole.ADMIN ? (
              <div className="bg-surface-container-low p-4 rounded-2xl border border-outline/40 space-y-1.5">
                <div className="text-xs font-black text-on-surface uppercase tracking-tight">{editing.name}</div>
                <div className="text-[10px] font-bold text-on-surface-dim opacity-60 flex items-center gap-3">
                  <span>RC Number: <strong className="text-on-surface">{editing.employeeId}</strong></span>
                  <span>Email: <strong className="text-on-surface">{editing.email || '—'}</strong></span>
                </div>
              </div>
            ) : (
              <>
                <Field label="Full Name" required>
                  <input className={inputCls} value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} />
                </Field>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Field label="RC Number / Employee ID" required>
                    <input className={inputCls} value={form.employeeId} onChange={e => setForm(p => ({ ...p, employeeId: e.target.value }))} />
                  </Field>
                  <Field label="Phone Number">
                    <input className={inputCls} placeholder="+960 7xxxxxx" value={form.phone || ''} onChange={e => setForm(p => ({ ...p, phone: e.target.value }))} />
                  </Field>
                </div>
                <Field label="Email Address">
                  <input className={inputCls} placeholder="name@macl.aero" value={form.email} onChange={e => setForm(p => ({ ...p, email: e.target.value }))} />
                </Field>
              </>
            )}

            <Field label="Designation (Job Title Across App, QC Forms & PDFs)">
              <input
                list="official-itp-designations"
                className={inputCls}
                placeholder="e.g. Operator, Refueller / Assistant Officer, Fueling / Senior Executive, Into-Plane"
                value={form.designation || ''}
                onChange={e => setForm(p => ({ ...p, designation: e.target.value }))}
              />
              <datalist id="official-itp-designations">
                {OFFICIAL_ITP_DESIGNATION_OPTIONS.map((title) => (
                  <option key={title} value={title} />
                ))}
              </datalist>
              <span className="text-[9.5px] text-on-surface-dim/70 mt-1 block">
                Modifying Designation updates the staff member&apos;s official job title across QC forms, Delivery Tickets (Form G-001), and PDFs without changing their assigned RBAC role.
              </span>
            </Field>

            <Field label="System Access Role (RBAC)" required>
              <div className="relative">
                <select className={selectCls} value={form.role} onChange={e => setForm(p => ({ ...p, role: e.target.value as UserRole }))}>
                  {Object.entries(ROLE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
                <ChevronDown className="w-4 h-4 text-on-surface-dim absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            </Field>

            <Field label="Account Status">
              <div className="relative">
                <select className={selectCls} value={form.status} onChange={e => setForm(p => ({ ...p, status: e.target.value as 'active' | 'inactive' }))}>
                  <option value="active">Active (Permit Sign In)</option>
                  <option value="inactive">Inactive (Block Sign In)</option>
                </select>
                <ChevronDown className="w-4 h-4 text-on-surface-dim absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            </Field>

            <div className="flex gap-3 pt-2">
              <button onClick={() => setShowModal(false)} className="flex-1 px-4 py-3 rounded-xl bg-surface-container-low hover:bg-surface-container border border-outline text-[11px] font-black uppercase tracking-widest text-on-surface hover:text-primary transition-all active:scale-95 shadow-sm">Cancel</button>
              <button onClick={handleSave} disabled={saving} className="flex-1 px-4 py-3 rounded-xl kinetic-gradient text-[11px] font-black uppercase tracking-widest text-white transition-all active:scale-95 disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer shadow-premium">
                {saving && <Logo className="w-4 h-4 animate-pulse" />}
                {editing ? 'Save Changes' : 'Add Staff'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Password Reset Modal (Admin Only) */}
      {showResetModal && resetTarget && (
        <Modal title={`Reset Password — ${resetTarget.name}`} onClose={() => setShowResetModal(false)}>
          <div className="space-y-4">
            <div className="bg-warning/10 border border-warning/20 p-4 rounded-2xl flex items-start gap-3">
              <KeyRound className="w-5 h-5 text-warning shrink-0 mt-0.5" />
              <div className="text-xs">
                <p className="font-black text-on-surface uppercase tracking-wide">System Admin Password Reset</p>
                <p className="text-on-surface-dim mt-1 leading-relaxed">
                  This will clear the current password for <strong className="text-on-surface">{resetTarget.name}</strong> ({resetTarget.employeeId}). No temporary password will be assigned — they will be prompted to create a new password on their next sign-in.
                </p>
              </div>
            </div>

            {resetSuccess ? (
              <div className="p-3 bg-success/10 border border-success/20 rounded-xl text-success text-xs font-bold flex items-center gap-2">
                <Check className="w-4 h-4" /> Password cleared! Staff will set a new password on next sign-in.
              </div>
            ) : (
              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowResetModal(false)}
                  className="flex-1 px-4 py-3 rounded-xl bg-surface-container-low hover:bg-surface-container border border-outline text-[11px] font-black uppercase tracking-widest text-on-surface hover:text-primary transition-all active:scale-95 shadow-sm"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmReset}
                  disabled={isResetting}
                  className="flex-1 px-4 py-3 rounded-xl kinetic-gradient text-[11px] font-black uppercase tracking-widest text-white transition-all active:scale-95 disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer shadow-premium"
                >
                  {isResetting ? <Logo className="w-4 h-4 animate-pulse" /> : <Check className="w-4 h-4" />}
                  {isResetting ? 'Resetting...' : 'Confirm Reset'}
                </button>
              </div>
            )}
          </div>
        </Modal>
      )}
    </>
  );
};

// ─── EQUIPMENT TAB ─────────────────────────────────────────────────────────────
const EquipmentTab: React.FC<{ push: (msg: string, type?: NotificationType) => void; confirm: (msg: string, cb: () => void) => void; currentUser?: any }> = ({ push, confirm, currentUser }) => {
  const { equipment, addEquipment, updateEquipment, deleteEquipment, isLoading } = useOperationalData();
  const loading = isLoading;
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<Equipment | null>(null);
  const [saving, setSaving] = useState(false);
  const [filterType, setFilterType] = useState<string>('ALL');

  const emptyForm = { name: '', type: EquipmentType.REFUELLER, status: EquipmentStatus.AVAILABLE, currentVolume: 0, maxCapacity: 0 };
  const [form, setForm] = useState(emptyForm);

  const openAdd = () => { setEditing(null); setForm(emptyForm); setShowModal(true); };
  const openEdit = (eq: Equipment) => {
    setEditing(eq);
    setForm({ name: eq.name, type: eq.type, status: eq.status, currentVolume: eq.currentVolume, maxCapacity: eq.maxCapacity });
    setShowModal(true);
  };

  const handleSave = async () => {
    const trimmedName = form.name.toUpperCase().trim();
    if (!trimmedName) { push('Equipment name/ID is required', 'error'); return; }

    if (form.type === EquipmentType.REFUELLER) {
      if (!/^RF-\d+$/i.test(trimmedName)) {
        push('Invalid Refueller ID pattern. Must match RF-xx.', 'error');
        return;
      }
    } else if (form.type === EquipmentType.HYDRANT_DISPENSER) {
      if (!/^HD-\d+$/i.test(trimmedName)) {
        push('Invalid Hydrant Dispenser ID pattern. Must match HD-xx.', 'error');
        return;
      }
    } else if (form.type === EquipmentType.DIESEL_TRUCK) {
      if (!/^DT-\d+$/i.test(trimmedName)) {
        push('Invalid Diesel Truck ID pattern. Must match DT-xx.', 'error');
        return;
      }
    } else if (form.type === EquipmentType.HYDRANT_SERVICE) {
      if (!/^HS-\d+$/i.test(trimmedName)) {
        push('Invalid Hydrant Service ID pattern. Must match HS-xx.', 'error');
        return;
      }
    }

    let finalVolume = form.currentVolume;
    let finalCapacity = form.maxCapacity;

    if (form.type === EquipmentType.REFUELLER || form.type === EquipmentType.DIESEL_TRUCK) {
      if (finalCapacity <= 0) { push('Bowsers and Diesel trucks require a Max Capacity greater than 0 L', 'error'); return; }
      if (finalVolume < 0) { push('Current Volume cannot be negative', 'error'); return; }
      if (finalVolume > finalCapacity) { push(`Current Volume (${finalVolume} L) cannot exceed Max Capacity (${finalCapacity} L)`, 'error'); return; }
    } else {
      finalVolume = 0;
      finalCapacity = 0;
    }

    if (!editing) {
      const exists = equipment.some(eq => eq.id.toUpperCase().trim() === trimmedName);
      if (exists) {
        push(`Equipment ID "${trimmedName}" is already registered in the system.`, 'error');
        return;
      }
    }

    setSaving(true);
    try {
      const finalForm = {
        name: trimmedName,
        type: form.type,
        status: form.status,
        currentVolume: finalVolume,
        maxCapacity: finalCapacity,
        maintenanceDetails: editing?.maintenanceDetails || null
      };

      if (editing) {
        await updateEquipment(editing.id, finalForm);
        activityLogService.logAction(currentUser, {
          module: LogModule.EQUIPMENT,
          action: LogAction.UPDATE,
          entity_type: 'equipment',
          entity_id: editing.id,
          entity_label: finalForm.name,
          description: `Admin updated equipment ${finalForm.name} (${finalForm.type}): status=${finalForm.status}, volume=${finalForm.currentVolume}L`,
          before_state: editing,
          after_state: finalForm
        });
        push('Equipment updated successfully', 'success');
      } else {
        await addEquipment(finalForm);
        activityLogService.logAction(currentUser, {
          module: LogModule.EQUIPMENT,
          action: LogAction.CREATE,
          entity_type: 'equipment',
          entity_label: finalForm.name,
          description: `Admin registered new equipment ${finalForm.name} (${finalForm.type}) with capacity ${finalForm.maxCapacity}L`,
          after_state: finalForm
        });
        push('Equipment added successfully', 'success');
      }
      setShowModal(false);
    } catch (e: any) {
      const msg = e?.message?.includes('permission') ? 'Permission Denied: Unauthorized to modify equipment.' : 'Failed to save. Check Supabase connection and database permissions.';
      push(msg, 'error');
    }
    finally { setSaving(false); }
  };

  const handleDelete = (eq: Equipment) => {
    confirm(`Remove ${eq.name} from the fleet registry?`, async () => {
      try { 
        await deleteEquipment(eq.id); 
        activityLogService.logAction(currentUser, {
          module: LogModule.EQUIPMENT,
          action: LogAction.DELETE,
          entity_type: 'equipment',
          entity_id: eq.id,
          entity_label: eq.name,
          description: `Admin removed equipment ${eq.name} (${eq.type}) from registry`,
          before_state: eq
        });
        push('Equipment removed', 'success'); 
      }
      catch (e: any) { 
        const msg = e?.message?.includes('permission') ? 'Permission Denied: Unauthorized to delete records.' : 'Failed to remove equipment.';
        push(msg, 'error'); 
      }
    });
  };

  const grouped = Object.values(EquipmentType).reduce<Record<string, Equipment[]>>((acc, t) => {
    const items = equipment.filter(e => e.type === t && (filterType === 'ALL' || e.type === filterType));
    if (items.length) acc[t] = items;
    return acc;
  }, {});

  return (
    <>
      <div className="flex flex-col sm:flex-row gap-4 mb-6 items-start sm:items-center justify-between">
        <div className="relative">
          <select value={filterType} onChange={e => setFilterType(e.target.value)} className="text-[10px] font-black uppercase tracking-widest bg-surface-container-low border-transparent rounded-xl pl-4 pr-8 py-2 text-on-surface-dim appearance-none cursor-pointer focus:border-primary outline-none transition-all">
            <option value="ALL">All Types</option>
            {Object.values(EquipmentType).map(t => <option key={t} value={t}>{t}</option>)}
          </select>
          <ChevronDown className="w-3 h-3 text-on-surface-dim absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        </div>
        <button onClick={openAdd} className="flex items-center gap-2 px-5 py-2.5 kinetic-gradient text-white rounded-xl text-[10px] font-black uppercase tracking-widest active:scale-95 transition-all shadow-premium whitespace-nowrap cursor-pointer">
          <Plus className="w-4 h-4" /> Add Equipment
        </button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20"><Logo className="w-12 h-12 text-primary animate-pulse drop-shadow-[0_0_15px_rgba(1,155,201,0.5)]" /></div>
      ) : Object.keys(grouped).length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-on-surface-dim opacity-40">
          <Truck className="w-12 h-12 mb-4" />
          <p className="text-sm font-black uppercase tracking-widest">No equipment records found</p>
          <p className="text-[10px] mt-1 uppercase tracking-widest">Add your first vehicle above</p>
        </div>
      ) : (
        <div className="space-y-8">
          {Object.entries(grouped).map(([type, items]) => (
            <div key={type}>
              <div className="flex items-center gap-3 mb-4">
                <span className={`px-3 py-1 text-[9px] font-black rounded-xl border uppercase tracking-widest ${EQ_TYPE_COLORS[type as EquipmentType]}`}>{type}</span>
                <span className="text-[10px] font-black text-on-surface-dim opacity-30 uppercase tracking-widest">{items.length} units</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {items.map(eq => (
                  <div key={eq.id} className="card-premium p-5 group hover:scale-[1.01] transition-all">
                    <div className="flex items-start justify-between mb-4">
                      <div>
                        <p className="text-sm font-black text-on-surface uppercase tracking-tight">{eq.name}</p>
                        {eq.id !== eq.name && !eq.id.startsWith('eq-') && (
                          <p className="text-[10px] text-on-surface-dim opacity-40 uppercase tracking-widest mt-0.5">{eq.id}</p>
                        )}
                      </div>
                      <span className={`px-2.5 py-1 text-[8px] font-black rounded-lg border uppercase tracking-widest ${STATUS_COLORS[eq.status]}`}>
                        {eq.status}
                      </span>
                    </div>
                    {eq.maxCapacity > 0 && (
                      <div className="mb-4">
                        <div className="flex justify-between text-[9px] font-black uppercase tracking-widest text-on-surface-dim opacity-50 mb-1.5">
                          <span>Volume</span>
                          <span>{fmtVol(eq.currentVolume)} / {fmtVol(eq.maxCapacity)}</span>
                        </div>
                        <div className="h-1.5 bg-surface-container-low rounded-full overflow-hidden">
                          <div className={`h-full rounded-full transition-all ${fuelFillColor(eq.currentVolume / eq.maxCapacity * 100)}`} style={{ width: `${Math.min(100, (eq.currentVolume / eq.maxCapacity) * 100)}%` }} />
                        </div>
                      </div>
                    )}
                    <div className="flex items-center gap-2 justify-end pt-2 border-t border-outline">
                      <button onClick={() => openEdit(eq)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg hover:bg-primary/10 text-primary text-[9px] font-black uppercase tracking-widest transition-all">
                        <Pencil className="w-3.5 h-3.5" /> Edit
                      </button>
                      <button onClick={() => handleDelete(eq)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg hover:bg-error/10 text-error text-[9px] font-black uppercase tracking-widest transition-all">
                        <Trash2 className="w-3.5 h-3.5" /> Remove
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      <p className="text-[10px] font-black text-on-surface-dim opacity-30 uppercase tracking-widest mt-4">{equipment.length} total fleet assets</p>

      {showModal && (
        <Modal title={editing ? 'Edit Equipment' : 'Add Equipment'} onClose={() => setShowModal(false)}>
          <div className="space-y-5">
            <Field label="Equipment ID / Name" required>
              <input className={inputCls} value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} />
            </Field>
            <Field label="Type" required>
              <div className="relative">
                <select className={selectCls} value={form.type} onChange={e => setForm(p => ({ ...p, type: e.target.value as EquipmentType }))}>
                  {Object.values(EquipmentType).map(t => <option key={t} value={t}>{t}</option>)}
                </select>
                <ChevronDown className="w-4 h-4 text-on-surface-dim absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            </Field>
            <Field label="Status">
              <div className="relative">
                <select className={selectCls} value={form.status} onChange={e => setForm(p => ({ ...p, status: e.target.value as EquipmentStatus }))}>
                  {Object.values(EquipmentStatus).map(s => <option key={s} value={s}>{s}</option>)}
                </select>
                <ChevronDown className="w-4 h-4 text-on-surface-dim absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            </Field>
            {(form.type === EquipmentType.REFUELLER || form.type === EquipmentType.DIESEL_TRUCK) && (
              <div className="grid grid-cols-2 gap-4 animate-in fade-in duration-300">
                <Field label="Current Volume (L)">
                  <input type="number" className={inputCls} placeholder="0" min={0} value={form.currentVolume} onChange={e => setForm(p => ({ ...p, currentVolume: Number(e.target.value) }))} />
                </Field>
                <Field label="Max Capacity (L)">
                  <input type="number" className={inputCls} placeholder="0" min={0} value={form.maxCapacity} onChange={e => setForm(p => ({ ...p, maxCapacity: Number(e.target.value) }))} />
                </Field>
              </div>
            )}
            <div className="flex gap-3 pt-2">
              <button onClick={() => setShowModal(false)} className="flex-1 px-4 py-3 rounded-xl bg-surface-container-low hover:bg-surface-container border border-outline text-[11px] font-black uppercase tracking-widest text-on-surface hover:text-primary transition-all active:scale-95 shadow-sm">Cancel</button>
              <button onClick={handleSave} disabled={saving} className="flex-1 px-4 py-3 rounded-xl kinetic-gradient text-white text-[11px] font-black uppercase tracking-widest transition-all active:scale-95 disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer shadow-premium">
                {saving && <Logo className="w-4 h-4 animate-pulse" />}
                {editing ? 'Save Changes' : 'Add Equipment'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
};

// ─── TANKS TAB ─────────────────────────────────────────────────────────────────
const TanksTab: React.FC<{ push: (msg: string, type?: NotificationType) => void; confirm: (msg: string, cb: () => void) => void; currentUser?: any }> = ({ push, confirm, currentUser }) => {
  const { tanks, addTank, updateTank, deleteTank, isLoading } = useOperationalData();
  const loading = isLoading;
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<Tank | null>(null);
  const [saving, setSaving] = useState(false);
  const [filterType, setFilterType] = useState<string>('ALL');

  const emptyForm = { name: '', type: FuelType.JET_A1, capacity: 0, currentLevel: 0, safeMinLevel: 0 };
  const [form, setForm] = useState(emptyForm);

  const openAdd = () => { setEditing(null); setForm(emptyForm); setShowModal(true); };
  const openEdit = (t: Tank) => {
    setEditing(t);
    setForm({ name: t.name, type: t.type, capacity: t.capacity, currentLevel: t.currentLevel, safeMinLevel: t.safeMinLevel });
    setShowModal(true);
  };

  const handleSave = async () => {
    const trimmedName = form.name.trim();
    if (!trimmedName) { push('Tank name is required', 'error'); return; }
    if (form.capacity <= 0) { push('Capacity must be greater than 0 L', 'error'); return; }
    if (form.currentLevel < 0) { push('Current Level cannot be negative', 'error'); return; }
    if (form.currentLevel > form.capacity) { push('Current Level cannot exceed Max Capacity', 'error'); return; }
    if (form.safeMinLevel < 0) { push('Safe Minimum Level cannot be negative', 'error'); return; }
    if (form.safeMinLevel > form.capacity) { push('Safe Minimum Level cannot exceed Max Capacity', 'error'); return; }

    if (!editing) {
      const exists = tanks.some(t => t.id.toUpperCase().trim() === trimmedName);
      if (exists) {
        push(`Tank ID/Name "${trimmedName}" is already registered in the system.`, 'error');
        return;
      }
    }

    setSaving(true);
    try {
      const finalForm = {
        name: trimmedName,
        type: form.type,
        capacity: form.capacity,
        currentLevel: form.currentLevel,
        safeMinLevel: form.safeMinLevel
      };
      if (editing) {
        await updateTank(editing.id, finalForm);
        activityLogService.logAction(currentUser, {
          module: LogModule.TANKS,
          action: LogAction.UPDATE,
          entity_type: 'tank',
          entity_id: editing.id,
          entity_label: finalForm.name,
          description: `Admin updated tank ${finalForm.name} (${finalForm.type}): level=${finalForm.currentLevel}L, capacity=${finalForm.capacity}L`,
          before_state: editing,
          after_state: finalForm
        });
        push('Tank updated successfully', 'success');
      } else {
        await addTank(finalForm);
        activityLogService.logAction(currentUser, {
          module: LogModule.TANKS,
          action: LogAction.CREATE,
          entity_type: 'tank',
          entity_label: finalForm.name,
          description: `Admin registered new storage tank ${finalForm.name} (${finalForm.type}) with capacity ${finalForm.capacity}L`,
          after_state: finalForm
        });
        push('Tank added successfully', 'success');
      }
      setShowModal(false);
    } catch (e: any) {
      const msg = e?.message?.includes('permission') ? 'Permission Denied: Unauthorized to modify tanks.' : 'Failed to save. Check Supabase connection and database permissions.';
      push(msg, 'error');
    }
    finally { setSaving(false); }
  };

  const handleDelete = (t: Tank) => {
    confirm(`Remove tank "${t.name}" from the inventory?`, async () => {
      try { 
        await deleteTank(t.id); 
        activityLogService.logAction(currentUser, {
          module: LogModule.TANKS,
          action: LogAction.DELETE,
          entity_type: 'tank',
          entity_id: t.id,
          entity_label: t.name,
          description: `Admin removed tank ${t.name} from inventory`,
          before_state: t
        });
        push('Tank removed', 'success'); 
      }
      catch (e: any) { 
        const msg = e?.message?.includes('permission') ? 'Permission Denied: Unauthorized to delete records.' : 'Failed to remove tank.';
        push(msg, 'error'); 
      }
    });
  };

  const filtered = tanks.filter(t => filterType === 'ALL' || t.type === filterType);

  return (
    <>
      <div className="flex flex-col sm:flex-row gap-4 mb-6 items-start sm:items-center justify-between">
        <div className="relative">
          <select value={filterType} onChange={e => setFilterType(e.target.value)} className="text-[10px] font-black uppercase tracking-widest bg-surface-container-low border-transparent rounded-xl pl-4 pr-8 py-2 text-on-surface-dim appearance-none cursor-pointer focus:border-primary outline-none transition-all">
            <option value="ALL">All Fuel Types</option>
            {Object.values(FuelType).map(t => <option key={t} value={t}>{t}</option>)}
          </select>
          <ChevronDown className="w-3 h-3 text-on-surface-dim absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        </div>
        <button onClick={openAdd} className="flex items-center gap-2 px-5 py-2.5 kinetic-gradient text-white rounded-xl text-[10px] font-black uppercase tracking-widest active:scale-95 transition-all shadow-premium whitespace-nowrap cursor-pointer">
          <Plus className="w-4 h-4" /> Add Tank
        </button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20"><Logo className="w-12 h-12 text-primary animate-pulse drop-shadow-[0_0_15px_rgba(1,155,201,0.5)]" /></div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-on-surface-dim opacity-40">
          <Fuel className="w-12 h-12 mb-4" />
          <p className="text-sm font-black uppercase tracking-widest">No tank records found</p>
          <p className="text-[10px] mt-1 uppercase tracking-widest">Add your first tank above</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border-transparent">
          <table className="min-w-full divide-y divide-outline">
            <thead className="bg-surface-container-low">
              <tr>
                {['Tank', 'Fuel Type', 'Fill Level', 'Capacity', 'Safe Min', 'Last Updated', 'Actions'].map(h => (
                  <th key={h} className="px-6 py-4 text-left text-[9px] font-black text-on-surface-dim uppercase tracking-[0.2em]">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="bg-surface-container-lowest divide-y divide-outline">
              {filtered.map(t => {
                const pct = t.capacity > 0 ? (t.currentLevel / t.capacity) * 100 : 0;
                const isCritical = t.currentLevel <= t.safeMinLevel;
                return (
                  <tr key={t.id} className={`hover:bg-primary/[0.02] transition-colors group ${isCritical ? 'border-l-2 border-error' : ''}`}>
                    <td className="px-6 py-5 whitespace-nowrap">
                      <div>
                        <p className="text-sm font-black text-on-surface uppercase tracking-tight">{t.name}</p>
                        <p className="text-[10px] text-on-surface-dim opacity-40 uppercase tracking-widest">{t.id}</p>
                      </div>
                    </td>
                    <td className="px-6 py-5 whitespace-nowrap">
                      <span className={`px-3 py-1 text-[9px] font-black rounded-xl border uppercase tracking-widest
                        ${t.type === FuelType.JET_A1 ? 'bg-primary/10 text-primary border-primary/20' :
                          t.type === FuelType.DIESEL ? 'bg-warning/10 text-warning border-warning/20' :
                          'bg-success/10 text-success border-success/20'}`}>
                        {t.type}
                      </span>
                    </td>
                    <td className="px-6 py-5 min-w-[140px]">
                      <div>
                        <div className="flex justify-between text-[9px] font-black uppercase tracking-widest mb-1.5">
                          <span className={isCritical ? 'text-error' : 'text-on-surface-dim opacity-50'}>{pct.toFixed(1)}%</span>
                          {isCritical && <span className="text-error pulse-critical px-2 rounded font-bold bg-error/10 border-l-2 border-error">CRITICAL</span>}
                        </div>
                        <div className="h-2 bg-surface-container-low rounded-full overflow-hidden">
                          <div className={`h-full rounded-full transition-all ${fuelFillColor(pct)}`} style={{ width: `${Math.min(100, pct)}%` }} />
                        </div>
                        <p className="text-[9px] text-on-surface-dim opacity-40 mt-1 uppercase">{fmtVol(t.currentLevel)}</p>
                      </div>
                    </td>
                    <td className="px-6 py-5 whitespace-nowrap text-sm font-black text-on-surface">{fmtVol(t.capacity)}</td>
                    <td className="px-6 py-5 whitespace-nowrap">
                      <span className={`text-sm font-black ${isCritical ? 'text-error' : 'text-on-surface-dim opacity-60'}`}>{fmtVol(t.safeMinLevel)}</span>
                    </td>
                    <td className="px-6 py-5 whitespace-nowrap text-[10px] font-black text-on-surface-dim opacity-40 uppercase tracking-widest">
                      {t.lastUpdated ? new Date(t.lastUpdated).toLocaleString() : '—'}
                    </td>
                    <td className="px-6 py-5 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <button onClick={() => openEdit(t)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg hover:bg-primary/10 text-primary text-[9px] font-black uppercase tracking-widest transition-all">
                          <Pencil className="w-3.5 h-3.5" /> Edit
                        </button>
                        <button onClick={() => handleDelete(t)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg hover:bg-error/10 text-error text-[9px] font-black uppercase tracking-widest transition-all">
                          <Trash2 className="w-3.5 h-3.5" /> Remove
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-[10px] font-black text-on-surface-dim opacity-30 uppercase tracking-widest mt-4">{filtered.length} tank records • {tanks.length} total</p>

      {showModal && (
        <Modal title={editing ? 'Edit Tank' : 'Add Tank'} onClose={() => setShowModal(false)}>
          <div className="space-y-5">
            <Field label="Tank Name / ID" required>
              <input className={inputCls} value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} />
            </Field>
            <Field label="Fuel Type" required>
              <div className="relative">
                <select className={selectCls} value={form.type} onChange={e => setForm(p => ({ ...p, type: e.target.value as FuelType }))}>
                  {Object.values(FuelType).map(f => <option key={f} value={f}>{f}</option>)}
                </select>
                <ChevronDown className="w-4 h-4 text-on-surface-dim absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            </Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Max Capacity (L)" required>
                <input type="number" className={inputCls} placeholder="1000000" min={1} value={form.capacity || ''} onChange={e => setForm(p => ({ ...p, capacity: Number(e.target.value) }))} />
              </Field>
              <Field label="Current Level (L)">
                <input type="number" className={inputCls} placeholder="0" min={0} value={form.currentLevel || ''} onChange={e => setForm(p => ({ ...p, currentLevel: Number(e.target.value) }))} />
              </Field>
            </div>
            <Field label="Safe Minimum Level (L)">
              <input type="number" className={inputCls} placeholder="100000" min={0} value={form.safeMinLevel || ''} onChange={e => setForm(p => ({ ...p, safeMinLevel: Number(e.target.value) }))} />
            </Field>
            <div className="flex gap-3 pt-2">
              <button onClick={() => setShowModal(false)} className="flex-1 px-4 py-3 rounded-xl bg-surface-container-low hover:bg-surface-container border border-outline text-[11px] font-black uppercase tracking-widest text-on-surface hover:text-primary transition-all active:scale-95 shadow-sm">Cancel</button>
              <button onClick={handleSave} disabled={saving} className="flex-1 px-4 py-3 rounded-xl kinetic-gradient text-white text-[11px] font-black uppercase tracking-widest transition-all active:scale-95 disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer shadow-premium">
                {saving && <Logo className="w-4 h-4 animate-pulse" />}
                {editing ? 'Save Changes' : 'Add Tank'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
};

// ─── VESSELS TAB ───────────────────────────────────────────────────────────────
const VesselsTab: React.FC<{ push: (msg: string, type?: NotificationType) => void; confirm: (msg: string, cb: () => void) => void; currentUser?: any }> = ({ push, confirm, currentUser }) => {
  const { vessels, addVessel, updateVessel, deleteVessel, isLoading } = useOperationalData();
  const loading = isLoading;
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<Vessel | null>(null);
  const [saving, setSaving] = useState(false);
  const [filterStatus, setFilterStatus] = useState<string>('ALL');

  const emptyForm: Omit<Vessel, 'id' | 'created_at'> = { name: '', imo: '', flag: '', status: 'active' };
  const [form, setForm] = useState<Omit<Vessel, 'id' | 'created_at'>>(emptyForm);

  const openAdd = () => { setEditing(null); setForm(emptyForm); setShowModal(true); };
  const openEdit = (v: Vessel) => {
    setEditing(v);
    setForm({ name: v.name, imo: v.imo || '', flag: v.flag || '', status: v.status });
    setShowModal(true);
  };

  const handleSave = async () => {
    const trimmedName = form.name.trim();
    if (!trimmedName) { push('Vessel name is required', 'error'); return; }
    if (trimmedName.length < 2) { push('Vessel name must be at least 2 characters long', 'error'); return; }

    const trimmedImo = (form.imo || '').trim();
    if (trimmedImo && !/^\d{7}$/.test(trimmedImo)) {
      push('IMO number must be exactly 7 digits.', 'error');
      return;
    }

    if (!editing) {
      const exists = vessels.some(v => v.name.toUpperCase().trim() === trimmedName.toUpperCase());
      if (exists) {
        push(`Vessel "${trimmedName}" is already registered in the system.`, 'error');
        return;
      }
    }

    setSaving(true);
    try {
      const finalForm = {
        name: trimmedName.toUpperCase(),
        imo: trimmedImo || undefined,
        flag: (form.flag || '').trim() || undefined,
        status: form.status,
      };
      if (editing) {
        await updateVessel(editing.id, finalForm);
        activityLogService.logAction(currentUser, {
          module: LogModule.VESSELS,
          action: LogAction.UPDATE,
          entity_type: 'vessel',
          entity_id: editing.id,
          entity_label: finalForm.name,
          description: `Admin updated vessel ${finalForm.name} (IMO: ${finalForm.imo || 'N/A'}, status: ${finalForm.status})`,
          before_state: editing,
          after_state: finalForm
        });
        push('Vessel updated successfully', 'success');
      } else {
        await addVessel(finalForm as Omit<Vessel, 'id' | 'created_at'>);
        activityLogService.logAction(currentUser, {
          module: LogModule.VESSELS,
          action: LogAction.CREATE,
          entity_type: 'vessel',
          entity_label: finalForm.name,
          description: `Admin registered new vessel ${finalForm.name} (IMO: ${finalForm.imo || 'N/A'})`,
          after_state: finalForm
        });
        push('Vessel added successfully', 'success');
      }
      setShowModal(false);
    } catch (e: any) {
      const msg = e?.message?.includes('permission') ? 'Permission Denied: Unauthorized to modify vessels.' : 'Failed to save. Check Supabase connection and database permissions.';
      push(msg, 'error');
    }
    finally { setSaving(false); }
  };

  const handleDelete = (v: Vessel) => {
    confirm(`Remove vessel "${v.name}" from the registry?`, async () => {
      try { 
        await deleteVessel(v.id); 
        activityLogService.logAction(currentUser, {
          module: LogModule.VESSELS,
          action: LogAction.DELETE,
          entity_type: 'vessel',
          entity_id: v.id,
          entity_label: v.name,
          description: `Admin removed vessel ${v.name} from registry`,
          before_state: v
        });
        push('Vessel removed', 'success'); 
      }
      catch (e: any) {
        const msg = e?.message?.includes('permission') ? 'Permission Denied: Unauthorized to delete records.' : 'Failed to remove vessel.';
        push(msg, 'error');
      }
    });
  };

  const filtered = vessels.filter(v => filterStatus === 'ALL' || v.status === filterStatus);

  return (
    <>
      <div className="flex flex-col sm:flex-row gap-4 mb-6 items-start sm:items-center justify-between">
        <div className="relative">
          <select value={filterStatus} onChange={e => setFilterStatus(e.target.value)} className="text-[10px] font-black uppercase tracking-widest bg-surface-container-low border-transparent rounded-xl pl-4 pr-8 py-2 text-on-surface-dim appearance-none cursor-pointer focus:border-primary outline-none transition-all">
            <option value="ALL">All Statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
          <ChevronDown className="w-3 h-3 text-on-surface-dim absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        </div>
        <button onClick={openAdd} className="flex items-center gap-2 px-5 py-2.5 kinetic-gradient text-white rounded-xl text-[10px] font-black uppercase tracking-widest active:scale-95 transition-all shadow-premium whitespace-nowrap cursor-pointer">
          <Plus className="w-4 h-4" /> Add Vessel
        </button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20"><Logo className="w-12 h-12 text-primary animate-pulse drop-shadow-[0_0_15px_rgba(1,155,201,0.5)]" /></div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-on-surface-dim opacity-40">
          <Anchor className="w-12 h-12 mb-4" />
          <p className="text-sm font-black uppercase tracking-widest">No vessel records found</p>
          <p className="text-[10px] mt-1 uppercase tracking-widest">Add your first vessel above</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border-transparent">
          <table className="min-w-full divide-y divide-outline">
            <thead className="bg-surface-container-low">
              <tr>
                {['Vessel Name', 'IMO Number', 'Flag State', 'Status', 'Actions'].map(h => (
                  <th key={h} className="px-6 py-4 text-left text-[9px] font-black text-on-surface-dim uppercase tracking-[0.2em]">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="bg-surface-container-lowest divide-y divide-outline">
              {filtered.map(v => (
                <tr key={v.id} className="hover:bg-primary/[0.02] transition-colors group">
                  <td className="px-6 py-5 whitespace-nowrap">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-primary/10 flex items-center justify-center">
                        <Anchor className="w-4 h-4 text-primary" />
                      </div>
                      <div>
                        <p className="text-sm font-black text-on-surface uppercase tracking-tight">{v.name}</p>
                        <p className="text-[10px] text-on-surface-dim opacity-40 uppercase tracking-widest">{v.id}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-6 py-5 whitespace-nowrap">
                    <span className="text-sm font-bold text-on-surface font-mono">{v.imo || '—'}</span>
                  </td>
                  <td className="px-6 py-5 whitespace-nowrap">
                    <span className="text-sm font-bold text-on-surface-dim">{v.flag || '—'}</span>
                  </td>
                  <td className="px-6 py-5 whitespace-nowrap">
                    <span className={`px-3 py-1 text-[9px] font-black rounded-xl border uppercase tracking-widest
                      ${v.status === 'active' 
                        ? 'bg-success/10 text-success border-success/20' 
                        : 'bg-on-surface-dim/10 text-on-surface-dim border-on-surface-dim/20'}`}>
                      {v.status}
                    </span>
                  </td>
                  <td className="px-6 py-5 whitespace-nowrap">
                    <div className="flex items-center gap-2">
                      <button onClick={() => openEdit(v)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg hover:bg-primary/10 text-primary text-[9px] font-black uppercase tracking-widest transition-all">
                        <Pencil className="w-3.5 h-3.5" /> Edit
                      </button>
                      <button onClick={() => handleDelete(v)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg hover:bg-error/10 text-error text-[9px] font-black uppercase tracking-widest transition-all">
                        <Trash2 className="w-3.5 h-3.5" /> Remove
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-[10px] font-black text-on-surface-dim opacity-30 uppercase tracking-widest mt-4">{filtered.length} vessel records • {vessels.length} total</p>

      {showModal && (
        <Modal title={editing ? 'Edit Vessel' : 'Add Vessel'} onClose={() => setShowModal(false)}>
          <div className="space-y-5">
            <Field label="Vessel Name" required>
              <input className={inputCls} value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} />
            </Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label="IMO Number">
                <input className={inputCls} maxLength={7} value={form.imo || ''} onChange={e => setForm(p => ({ ...p, imo: e.target.value.replace(/\D/g, '').slice(0, 7) }))} />
              </Field>
              <Field label="Flag State">
                <input className={inputCls} value={form.flag || ''} onChange={e => setForm(p => ({ ...p, flag: e.target.value }))} />
              </Field>
            </div>
            <Field label="Status" required>
              <div className="relative">
                <select className={selectCls} value={form.status} onChange={e => setForm(p => ({ ...p, status: e.target.value as 'active' | 'inactive' }))}>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
                <ChevronDown className="w-4 h-4 text-on-surface-dim absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>
            </Field>
            <div className="flex gap-3 pt-2">
              <button onClick={() => setShowModal(false)} className="flex-1 px-4 py-3 rounded-xl bg-surface-container-low hover:bg-surface-container border border-outline text-[11px] font-black uppercase tracking-widest text-on-surface hover:text-primary transition-all active:scale-95 shadow-sm">Cancel</button>
              <button onClick={handleSave} disabled={saving} className="flex-1 px-4 py-3 rounded-xl kinetic-gradient text-white text-[11px] font-black uppercase tracking-widest transition-all active:scale-95 disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer shadow-premium">
                {saving && <Logo className="w-4 h-4 animate-pulse" />}
                {editing ? 'Save Changes' : 'Add Vessel'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
};

// ─── MAIN COMPONENT ────────────────────────────────────────────────────────────
export const SystemAdmin: React.FC<{ currentUser?: any }> = ({ currentUser }) => {
  const [activeTab, setActiveTab] = useState<Tab>('staff');
  const { notify } = useNotification();
  const [confirm, setConfirm] = useState<ConfirmState>({ open: false, message: '', onConfirm: () => {} });
  const [isLive, setIsLive] = useState(true);

  const [activeTooltip, setActiveTooltip] = useState<string | null>(null);
  const tooltipTimeoutRef = React.useRef<NodeJS.Timeout | null>(null);

  const triggerTooltip = (tabKey: string) => {
    setActiveTooltip(tabKey);
    if (tooltipTimeoutRef.current) {
      clearTimeout(tooltipTimeoutRef.current);
    }
    tooltipTimeoutRef.current = setTimeout(() => {
      setActiveTooltip(null);
    }, 2000);
  };

  useEffect(() => {
    return () => {
      if (tooltipTimeoutRef.current) {
        clearTimeout(tooltipTimeoutRef.current);
      }
    };
  }, []);

  const confirmAction = useCallback((message: string, onConfirm: () => void, options?: ConfirmOptions) => {
    setConfirm({ open: true, message, onConfirm, ...options });
  }, []);

  const navPill = useSlidingPill(activeTab);

  const tabs: { key: Tab; label: string; icon: React.ReactNode }[] = [
    { key: 'staff', label: 'Staff Management', icon: <Users className="w-4 h-4" /> },
    { key: 'role-manager', label: 'Role Manager', icon: <ShieldCheck className="w-4 h-4" /> },
    { key: 'equipment', label: 'Fleet Registry', icon: <Truck className="w-4 h-4" /> },
    { key: 'tanks', label: 'Tank Inventory', icon: <Fuel className="w-4 h-4" /> },
    { key: 'vessels', label: 'Vessel Registry', icon: <Anchor className="w-4 h-4" /> },
    { key: 'flight-master', label: 'Airline Master', icon: <Plane className="w-4 h-4" /> },
    { key: 'intl-schedule', label: 'Flight Schedule', icon: <Globe className="w-4 h-4" /> },
    { key: 'activity-log', label: 'Activity Tracker', icon: <Activity className="w-4 h-4" /> },
    { key: 'ticket-settings', label: 'Ticket Numbering', icon: <FileText className="w-4 h-4" /> },
  ];

  return (
    <div className="p-3 sm:p-6 lg:p-8 space-y-6 lg:space-y-10">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 sm:gap-8 border-b border-outline pb-5 sm:pb-6">
        <div className="flex items-center gap-3 sm:gap-4 min-w-0">
          <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl sm:rounded-2xl kinetic-gradient text-white shadow-premium flex items-center justify-center shrink-0">
            <Settings className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl lg:text-3xl font-[900] text-on-surface tracking-tighter uppercase leading-tight mb-1">
              SYSTEM <span className="font-medium italic text-primary">SETTINGS</span>
            </h1>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="text-[10px] font-black text-on-surface-dim opacity-50 uppercase tracking-[0.2em] font-mono">Platform Administration Center</span>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-4">
          <div className="flex items-center space-x-3 bg-success/10 text-success px-4 sm:px-6 py-2.5 sm:py-3 rounded-xl border border-success/20 font-black text-[10px] uppercase tracking-widest">
            <Activity className="w-4 h-4 animate-pulse" />
            <span>System Status: OPERATIONAL</span>
          </div>
        </div>
      </div>

      {/* Responsive Tab Navigation: Icon-only with tooltips on mobile; Centered Icon+Label on desktop */}
      <div className="bg-surface-container-lowest rounded-2xl border border-outline/40 shadow-sm">
        <div className="border-b border-outline p-1.5 sm:p-3 bg-surface-container-low/40 w-full rounded-t-2xl">
          <div ref={navPill.containerRef} className="relative grid grid-cols-9 md:flex md:items-center md:justify-center gap-1 md:gap-1.5">
            <div
              className="absolute top-0 bottom-0 rounded-lg kinetic-gradient-no-glow transition-all duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)] shadow-premium pointer-events-none"
              style={{ left: navPill.style.left, width: navPill.style.width, opacity: navPill.style.opacity }}
            />
            {tabs.map((tab, idx) => {
              const isSelected = activeTab === tab.key;
              const isFirst = idx === 0;
              const isLast = idx === tabs.length - 1;
              const bubblePos = isFirst ? 'left-0' : isLast ? 'right-0' : '';
              const arrowPos = isFirst
                ? 'left-4'
                : isLast
                ? 'right-4'
                : 'left-1/2 -translate-x-1/2';

              return (
                <button
                  key={tab.key}
                  ref={navPill.setItemRef(tab.key)}
                  type="button"
                  title={tab.label}
                  aria-label={tab.label}
                  onClick={() => {
                    setActiveTab(tab.key);
                    triggerTooltip(tab.key);
                  }}
                  className={`relative z-10 shrink-0 min-h-[42px] flex items-center justify-center gap-1.5 px-1 md:px-3 lg:px-3.5 py-2 text-[10.5px] font-black uppercase tracking-wider transition-colors rounded-lg whitespace-nowrap cursor-pointer ${
                    isSelected
                      ? 'text-white'
                      : 'text-on-surface-dim hover:text-on-surface'
                  }`}
                >
                  {activeTooltip === tab.key && (
                    <div
                      className={`absolute bottom-full mb-3 ${bubblePos} bg-surface-container border border-outline px-2.5 py-1.5 rounded-xl text-[9px] font-black text-on-surface uppercase tracking-widest shadow-premium z-50 whitespace-nowrap animate-in fade-in slide-in-from-bottom-1 duration-200 pointer-events-none md:hidden`}
                    >
                      {tab.label}
                      <div className={`absolute top-full ${arrowPos} w-0 h-0 border-x-4 border-x-transparent border-t-4 border-t-surface-container`} />
                      <div className={`absolute top-full ${arrowPos} w-0 h-0 border-x-4 border-x-transparent border-t-4 border-t-outline -z-10 mt-[1px]`} />
                    </div>
                  )}
                  <span className="flex items-center justify-center shrink-0">{tab.icon}</span>
                  <span className="hidden md:inline">{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Dynamic Content */}
        <div className="p-3 sm:p-6 lg:p-8 overflow-x-hidden">
          {activeTab === 'staff' && (
            <div key="staff" className="animate-in fade-in slide-in-from-left-4 duration-500">
              <StaffTab push={notify} confirm={confirmAction} currentUser={currentUser} />
            </div>
          )}
          {activeTab === 'role-manager' && (
            <div key="role-manager" className="animate-in fade-in slide-in-from-right-4 duration-500">
              <RoleManagerTab push={notify} confirm={confirmAction} currentUser={currentUser} />
            </div>
          )}
          {activeTab === 'equipment' && (
            <div key="equipment" className="animate-in fade-in slide-in-from-right-4 duration-500">
              <EquipmentTab push={notify} confirm={confirmAction} currentUser={currentUser} />
            </div>
          )}
          {activeTab === 'tanks' && (
            <div key="tanks" className="animate-in fade-in slide-in-from-right-4 duration-500">
              <TanksTab push={notify} confirm={confirmAction} currentUser={currentUser} />
            </div>
          )}
          {activeTab === 'vessels' && (
            <div key="vessels" className="animate-in fade-in slide-in-from-right-4 duration-500">
              <VesselsTab push={notify} confirm={confirmAction} currentUser={currentUser} />
            </div>
          )}
          {activeTab === 'flight-master' && (
            <div key="flight-master" className="animate-in fade-in slide-in-from-right-4 duration-500">
              <FlightMasterTab push={notify} confirm={confirmAction} currentUser={currentUser} />
            </div>
          )}
          {activeTab === 'intl-schedule' && (
            <div key="intl-schedule" className="animate-in fade-in slide-in-from-right-4 duration-500">
              <InternationalScheduleTab push={notify} confirm={confirmAction} currentUser={currentUser} />
            </div>
          )}
          {activeTab === 'activity-log' && (
            <div key="activity-log" className="animate-in fade-in slide-in-from-right-4 duration-500">
              <ActivityLogTab currentUser={currentUser} pushNotification={notify} />
            </div>
          )}
          {activeTab === 'ticket-settings' && (
            <div key="ticket-settings" className="animate-in fade-in slide-in-from-right-4 duration-500">
              <TicketSettingsTab currentUser={currentUser} pushNotification={notify} />
            </div>
          )}
        </div>
      </div>


      {/* Confirm dialog */}
      <ConfirmDialog state={confirm} onClose={() => setConfirm(p => ({ ...p, open: false }))} />
    </div>
  );
};

