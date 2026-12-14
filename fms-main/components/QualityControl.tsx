import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileText,
  FlaskConical,
  LayoutGrid,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Truck,
  UserCheck,
} from 'lucide-react';
import {
  EquipmentStatus as EqStatus,
  EquipmentType,
  QcEquipmentCheck,
  QcSamplingLog,
  User,
  UserRole,
} from '../types';
import { useOperationalData } from '../context/OperationalDataContext';
import { useNotification } from '../context/NotificationContext';
import { supabaseService } from '../services/supabaseService';
import { serverTimeService } from '../services/serverTimeService';
import { MOCK_USERS } from '../constants';
import { EquipmentCheckForm } from './qc/EquipmentCheckForm';
import { SamplingQcForm } from './qc/SamplingQcForm';
import { QcReviewDesk, ReviewQueueTab } from './qc/QcReviewDesk';
import {
  notifyAssignedDailyQcStaff,
  notifyStaffOfQcReviewDecision,
  notifySupervisorsOfQcSubmission,
} from '../services/qcNotificationHelper';
import { qcPdfService } from '../services/qcPdfService';
import { haptic } from '../utils/haptics';
import { useSlidingPill } from '../hooks/useSlidingPill';

export type QcModuleTab =
  | 'my-tasks'
  | 'equipment-check'
  | 'fuel-sampling'
  | 'review'
  | 'matrix'
  // Legacy deep-link aliases normalized automatically:
  | 'rf-daily'
  | 'hd-daily'
  | 'rf-sampling'
  | 'hd-sampling';

interface QualityControlProps {
  user: User;
  initialVehicleId?: string | null;
  initialTab?: QcModuleTab | null;
  initialForm?: QcModuleTab | string | null;
  onClearInitialIntent?: () => void;
  onClearInitialTarget?: () => void;
}

export const QualityControl: React.FC<QualityControlProps> = ({
  user,
  initialVehicleId,
  initialTab,
  initialForm,
  onClearInitialIntent,
  onClearInitialTarget,
}) => {
  const { notify } = useNotification();
  const {
    equipment,
    staff,
    briefingInfo,
    selectedBriefingDate,
    selectedBriefingShift,
    qcEquipmentChecks,
    qcSamplingLogs,
    saveQcEquipmentCheck,
    saveQcSamplingLog,
    deleteQcEquipmentCheck,
    deleteQcSamplingLog,
    refreshQcData,
    getDailyQcStatus,
    createAlert,
  } = useOperationalData();

  const isAdmin = user.role === UserRole.ADMIN;

  const activeStaff = staff && staff.length > 0 ? staff : MOCK_USERS.map((u) => ({ ...u, employeeId: '', status: 'active' as const, joinDate: '' }));

  const [operationalDate, setOperationalDate] = useState<string>(
    selectedBriefingDate || serverTimeService.getServerDate()
  );
  const activeShift = selectedBriefingShift || 'Morning';

  const rfVehicles = useMemo(
    () =>
      (equipment || [])
        .filter((e) => e && e.type === EquipmentType.REFUELLER)
        .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true })),
    [equipment]
  );

  const hdVehicles = useMemo(
    () =>
      (equipment || [])
        .filter((e) => e && e.type === EquipmentType.HYDRANT_DISPENSER)
        .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true })),
    [equipment]
  );

  const allRfHdVehicles = useMemo(() => [...rfVehicles, ...hdVehicles], [rfVehicles, hdVehicles]);

  // Determine reviewer privileges (Supervisors, ITP Managers, Admins, OR staff listed as Shift Incharge / Duty Supervisor in today's briefing)
  const canReview = useMemo(() => {
    const roleEligible = [
      UserRole.ADMIN,
      UserRole.ITP_MANAGER,
      UserRole.ITP_SUPERVISOR,
      UserRole.FUEL_MANAGEMENT,
    ].includes(user.role);
    const inShiftIncharges = (briefingInfo?.staffAssignments?.shiftInCharges || []).includes(user.id);
    const inDutySupervisors = (briefingInfo?.staffAssignments?.dutySupervisors || []).includes(user.id);
    return roleEligible || inShiftIncharges || inDutySupervisors;
  }, [user.role, user.id, briefingInfo]);

  // Default smart tab based on role (normalizing legacy rf-daily/hd-daily/rf-sampling/hd-sampling aliases)
  type ActiveQcTab = 'my-tasks' | 'equipment-check' | 'fuel-sampling' | 'review' | 'matrix';
  const normalizeTab = (raw?: QcModuleTab | string | null): ActiveQcTab | null => {
    if (!raw) return null;
    if (raw === 'overview') return 'matrix';
    if (raw === 'rf-daily' || raw === 'hd-daily' || raw === 'equipment-check') return 'equipment-check';
    if (raw === 'rf-sampling' || raw === 'hd-sampling' || raw === 'fuel-sampling') return 'fuel-sampling';
    const valid: ActiveQcTab[] = ['my-tasks', 'equipment-check', 'fuel-sampling', 'review', 'matrix'];
    return valid.includes(raw as ActiveQcTab) ? (raw as ActiveQcTab) : null;
  };
  const resolvedInitialTab = normalizeTab(initialTab || initialForm);
  const getDefaultTab = (): ActiveQcTab => {
    if (resolvedInitialTab) return resolvedInitialTab;
    if (initialVehicleId) {
      const upper = initialVehicleId.toUpperCase();
      if (upper.startsWith('HD')) return 'equipment-check';
      return user.role === UserRole.ITP_OFFICER ? 'fuel-sampling' : 'equipment-check';
    }
    if (canReview && ![UserRole.ITP_OPERATOR, UserRole.ITP_OFFICER, UserRole.ITP_HD_OPERATOR].includes(user.role)) {
      return 'review';
    }
    return 'my-tasks';
  };

  const [activeTab, setActiveTab] = useState<ActiveQcTab>(getDefaultTab);
  const qcTabPill = useSlidingPill(activeTab);
  const [selectedEquipmentId, setSelectedEquipmentId] = useState<string>(
    initialVehicleId ? initialVehicleId.toUpperCase() : ''
  );
  const [matrixConfirmDeleteId, setMatrixConfirmDeleteId] = useState<string | null>(null);
  const [mobileTooltipTab, setMobileTooltipTab] = useState<ActiveQcTab | null>(null);
  const [reviewInitialQueue, setReviewInitialQueue] = useState<ReviewQueueTab>('rf-daily');
  const [dbDailyAssignments, setDbDailyAssignments] = useState<Record<string, { op1: string; op2: string }>>({});
  const [isNotifyingAll, setIsNotifyingAll] = useState(false);

  const isSelectedHd = selectedEquipmentId.toUpperCase().startsWith('HD');

  // Sync deep-link intent when arriving from notification, Shift Briefing, Equipment Status, or Dashboard
  useEffect(() => {
    if (initialVehicleId || resolvedInitialTab) {
      if (initialVehicleId) {
        setSelectedEquipmentId(initialVehicleId.toUpperCase());
      }
      if (resolvedInitialTab) {
        setActiveTab(resolvedInitialTab);
      } else if (initialVehicleId) {
        const up = initialVehicleId.toUpperCase();
        if (up.startsWith('HD')) setActiveTab('equipment-check');
        else setActiveTab(user.role === UserRole.ITP_OFFICER ? 'fuel-sampling' : 'equipment-check');
      }
      onClearInitialIntent?.();
      onClearInitialTarget?.();
    }
  }, [initialVehicleId, resolvedInitialTab]);

  // Load authoritative daily equipment assignments (combining Shift Briefing + equipment_assignments table)
  useEffect(() => {
    let mounted = true;
    const loadAssignments = async () => {
      try {
        const rows = await supabaseService.getEquipmentAssignments(operationalDate, 'DAILY');
        if (!mounted) return;
        const map: Record<string, { op1: string; op2: string }> = {};
        const briefingEq = briefingInfo?.staffAssignments?.equipmentAssignments || {};
        Object.entries(briefingEq).forEach(([eqId, val]: [string, any]) => {
          if (val && (val.op1 || val.op2)) {
            map[eqId.toUpperCase()] = { op1: val.op1 || '', op2: val.op2 || '' };
          }
        });
        (rows || []).forEach((r: any) => {
          if (r.equipment_id && (r.operator1_id || r.operator2_id)) {
            map[String(r.equipment_id).toUpperCase()] = {
              op1: r.operator1_id || '',
              op2: r.operator2_id || '',
            };
          }
        });
        setDbDailyAssignments(map);
      } catch {}
    };
    void loadAssignments();
    return () => {
      mounted = false;
    };
  }, [operationalDate, briefingInfo]);

  const getStaffName = (id?: string) => {
    if (!id) return 'Unassigned';
    return activeStaff.find((s) => s.id === id)?.name || id;
  };

  // Current user identity tokens (matches by user.id, RC employeeId, or name)
  const myIdentityTokens = useMemo(() => {
    const rec = activeStaff.find(
      (s) => s.id === user.id || s.name.toLowerCase() === (user.name || '').toLowerCase()
    );
    return new Set(
      [user.id, rec?.id, rec?.employeeId, user.name]
        .filter(Boolean)
        .map((t) => String(t).trim().toLowerCase())
    );
  }, [activeStaff, user.id, user.name]);

  const matchesCurrentUser = (val?: string | null) =>
    Boolean(val && myIdentityTokens.has(String(val).trim().toLowerCase()));

  // Compute user's assigned daily units
  const myAssignedUnits = useMemo(() => {
    return allRfHdVehicles
      .map((eq) => {
        const assign = dbDailyAssignments[eq.id.toUpperCase()];
        const isOp1 = matchesCurrentUser(assign?.op1);
        const isOp2 = matchesCurrentUser(assign?.op2);
        if (!isOp1 && !isOp2) return null;
        return {
          equipment: eq,
          isHd: eq.type === EquipmentType.HYDRANT_DISPENSER,
          isOperatorSlot: isOp1,
          isOfficerSlot: isOp2,
          summary: getDailyQcStatus(eq.id, operationalDate),
        };
      })
      .filter(Boolean) as Array<{
      equipment: (typeof allRfHdVehicles)[number];
      isHd: boolean;
      isOperatorSlot: boolean;
      isOfficerSlot: boolean;
      summary: ReturnType<typeof getDailyQcStatus>;
    }>;
  }, [allRfHdVehicles, dbDailyAssignments, myIdentityTokens, getDailyQcStatus, operationalDate]);

  const myAssignedEquipmentIds = useMemo(
    () => myAssignedUnits.map((u) => u.equipment.id),
    [myAssignedUnits]
  );

  // Enforce assigned-staff-only editing among normal ITP staff (Admins & Supervisors/Managers can always assist)
  const getEditPermission = (
    eqId: string,
    mode: 'equipment' | 'sampling'
  ): { canEdit: boolean; reason?: string } => {
    if (!eqId) return { canEdit: true };
    if (isAdmin || canReview) return { canEdit: true };

    const up = eqId.toUpperCase();
    const isHdEq = up.startsWith('HD');
    const assign = dbDailyAssignments[up];

    if (mode === 'equipment') {
      if (matchesCurrentUser(assign?.op1)) return { canEdit: true };
      const assignedName = assign?.op1 ? getStaffName(assign.op1) : 'Unassigned';
      return {
        canEdit: false,
        reason: `Read-Only: Only the assigned ${isHdEq ? 'HD Operator' : 'RF Operator'} (${assignedName}) can edit OM-001 for ${up}.`,
      };
    }

    // Sampling mode: RF -> op2 (RF Officer); HD -> op1 or op2 (HD Operator)
    if (isHdEq) {
      if (matchesCurrentUser(assign?.op1) || matchesCurrentUser(assign?.op2)) return { canEdit: true };
      const assignedName = assign?.op1 ? getStaffName(assign.op1) : 'Unassigned';
      return {
        canEdit: false,
        reason: `Read-Only: Only the assigned HD Operator (${assignedName}) can edit O-003 sampling for ${up}.`,
      };
    }

    if (matchesCurrentUser(assign?.op2)) return { canEdit: true };
    const assignedName = assign?.op2 ? getStaffName(assign.op2) : 'Unassigned';
    return {
      canEdit: false,
      reason: `Read-Only: Only the assigned RF Officer (${assignedName}) can edit O-003-I sampling for ${up}.`,
    };
  };

  const eqCheckPerm = getEditPermission(selectedEquipmentId, 'equipment');
  const samplingPerm = getEditPermission(selectedEquipmentId, 'sampling');

  // Fleet-wide daily metrics
  const metrics = useMemo(() => {
    const activeRf = rfVehicles.filter((v) => v.status !== EqStatus.OUT_OF_SERVICE);
    const activeHd = hdVehicles.filter((v) => v.status !== EqStatus.OUT_OF_SERVICE);

    const dayEq = qcEquipmentChecks.filter((c) => c.operationalDate === operationalDate);
    const daySamp = qcSamplingLogs.filter((l) => l.operationalDate === operationalDate);

    const rfEqApproved = dayEq.filter((c) => c.equipmentCategory === 'RF' && c.status === 'APPROVED').length;
    const hdEqApproved = dayEq.filter((c) => c.equipmentCategory === 'HD' && c.status === 'APPROVED').length;
    const rfSampApproved = daySamp.filter((l) => l.formType === 'RF_OFFICER_O003I' && l.status === 'APPROVED').length;
    const hdSampApproved = daySamp.filter((l) => l.formType === 'HD_OPERATOR_O003' && l.status === 'APPROVED').length;

    const pendingReviews =
      dayEq.filter((c) => c.status === 'SUBMITTED').length +
      daySamp.filter((l) => l.status === 'SUBMITTED').length;

    const completedUnits = allRfHdVehicles.filter((v) => getDailyQcStatus(v.id, operationalDate).isFullyCompleted).length;

    return {
      activeRfCount: activeRf.length,
      activeHdCount: activeHd.length,
      rfEqApproved,
      hdEqApproved,
      rfSampApproved,
      hdSampApproved,
      pendingReviews,
      completedUnits,
      totalActiveUnits: activeRf.length + activeHd.length,
    };
  }, [rfVehicles, hdVehicles, allRfHdVehicles, qcEquipmentChecks, qcSamplingLogs, operationalDate, getDailyQcStatus]);

  // Existing records for active selected unit (RF or HD)
  const existingEquipmentCheck = useMemo(
    () =>
      selectedEquipmentId
        ? qcEquipmentChecks.find(
            (c) =>
              c.operationalDate === operationalDate &&
              c.equipmentId.toUpperCase() === selectedEquipmentId.toUpperCase()
          )
        : undefined,
    [qcEquipmentChecks, operationalDate, selectedEquipmentId]
  );

  const existingSamplingLog = useMemo(
    () =>
      selectedEquipmentId
        ? qcSamplingLogs.find(
            (l) =>
              l.formType === (isSelectedHd ? 'HD_OPERATOR_O003' : 'RF_OFFICER_O003I') &&
              l.operationalDate === operationalDate &&
              l.equipmentId.toUpperCase() === selectedEquipmentId.toUpperCase()
          )
        : undefined,
    [qcSamplingLogs, operationalDate, selectedEquipmentId, isSelectedHd]
  );

  // Handlers
  const handleSaveEqCheck = async (check: QcEquipmentCheck, isSubmit: boolean) => {
    const saved = await saveQcEquipmentCheck(check);
    if (isSubmit) {
      await notifySupervisorsOfQcSubmission({
        equipmentId: saved.equipmentId,
        formLabel: `${saved.equipmentCategory} Daily Equipment Check (OM-001)`,
        qcFormKey: saved.equipmentCategory === 'HD' ? 'hd-daily' : 'rf-daily',
        operationalDate: saved.operationalDate,
        submittedBy: user,
        hasCriticalDefect: saved.overallStatus === 'HOLD' || saved.defectCount > 0,
        defectSummary: saved.defectSummary,
        shiftInChargeIds: briefingInfo?.staffAssignments?.shiftInCharges || [],
        dutySupervisorIds: briefingInfo?.staffAssignments?.dutySupervisors || [],
        createAlert,
      });
      notify(
        saved.defectCount > 0
          ? `${saved.equipmentId} submitted with ${saved.defectCount} defect(s) — Supervisor alerted immediately!`
          : `${saved.equipmentId} Daily Check (OM-001) submitted for ${saved.equipmentCategory} Supervisor review!`,
        saved.defectCount > 0 ? 'warning' : 'success'
      );
    } else {
      notify(`${saved.equipmentId} Daily Check draft saved.`, 'info');
    }
  };

  const handleSaveSampling = async (log: QcSamplingLog, isSubmit: boolean) => {
    const saved = await saveQcSamplingLog(log);
    if (isSubmit) {
      await notifySupervisorsOfQcSubmission({
        equipmentId: saved.equipmentId,
        formLabel:
          saved.formType === 'RF_OFFICER_O003I'
            ? 'Officer Daily Sampling QC (O-003-I)'
            : 'HD Operator Jet A-1 Sampling QC (O-003)',
        qcFormKey: saved.formType === 'RF_OFFICER_O003I' ? 'rf-sampling' : 'hd-sampling',
        operationalDate: saved.operationalDate,
        submittedBy: user,
        hasCriticalDefect: saved.overallResult === 'FAILED_HOLD',
        defectSummary: saved.overallResult === 'FAILED_HOLD' ? saved.remarks || 'Failed C&B / SWD / Spec Check' : undefined,
        shiftInChargeIds: briefingInfo?.staffAssignments?.shiftInCharges || [],
        dutySupervisorIds: briefingInfo?.staffAssignments?.dutySupervisors || [],
        createAlert,
      });
      notify(
        saved.overallResult === 'FAILED_HOLD'
          ? `${saved.equipmentId} HOLD alert raised — Duty Incharge notified immediately!`
          : `${saved.equipmentId} Daily Sampling (${saved.formNumber}) submitted for Duty Incharge review!`,
        saved.overallResult === 'FAILED_HOLD' ? 'warning' : 'success'
      );
    } else {
      notify(`${saved.equipmentId} Sampling draft saved.`, 'info');
    }
  };

  const handleReviewEqCheck = async (
    check: QcEquipmentCheck,
    decision: 'APPROVED' | 'REJECTED',
    meta: { name: string; rc: string; role: string; signature: string; notes: string }
  ) => {
    const updated: QcEquipmentCheck = {
      ...check,
      status: decision,
      reviewedById: user.id,
      reviewedByName: meta.name,
      reviewedByRc: meta.rc,
      reviewedByRole: meta.role,
      reviewedBySignature: meta.signature || check.reviewedBySignature,
      reviewedAt: serverTimeService.getServerIso(),
      reviewNotes: meta.notes || undefined,
    };
    await saveQcEquipmentCheck(updated);
    await notifyStaffOfQcReviewDecision({
      equipmentId: updated.equipmentId,
      formLabel: `${updated.equipmentCategory} Daily Check (OM-001)`,
      qcFormKey: updated.equipmentCategory === 'HD' ? 'hd-daily' : 'rf-daily',
      operationalDate: updated.operationalDate,
      targetStaffId: updated.checkedById || updated.assignedOperatorId,
      targetStaffRole: updated.equipmentCategory === 'HD' ? UserRole.ITP_HD_OPERATOR : UserRole.ITP_OPERATOR,
      decision,
      reviewer: user,
      notes: meta.notes,
      createAlert,
    });
    notify(
      decision === 'APPROVED'
        ? `${updated.equipmentId} OM-001 approved! Daily & Fleet Status automatically updated.`
        : `${updated.equipmentId} OM-001 returned to ${updated.checkedByName || 'operator'} for correction.`,
      decision === 'APPROVED' ? 'success' : 'warning'
    );
  };

  const handleReviewSampling = async (
    log: QcSamplingLog,
    decision: 'APPROVED' | 'REJECTED',
    meta: { name: string; rc: string; role: string; signature: string; notes: string }
  ) => {
    const updated: QcSamplingLog = {
      ...log,
      status: decision,
      reviewedById: user.id,
      reviewedByName: meta.name,
      reviewedByRc: meta.rc,
      reviewedByRole: meta.role,
      reviewedBySignature: meta.signature || log.reviewedBySignature,
      reviewedAt: serverTimeService.getServerIso(),
      reviewNotes: meta.notes || undefined,
    };
    await saveQcSamplingLog(updated);
    await notifyStaffOfQcReviewDecision({
      equipmentId: updated.equipmentId,
      formLabel: `Daily Sampling QC (${updated.formNumber})`,
      qcFormKey: updated.formType === 'RF_OFFICER_O003I' ? 'rf-sampling' : 'hd-sampling',
      operationalDate: updated.operationalDate,
      targetStaffId: updated.doneById || updated.assignedStaffId,
      targetStaffRole: updated.formType === 'RF_OFFICER_O003I' ? UserRole.ITP_OFFICER : UserRole.ITP_HD_OPERATOR,
      decision,
      reviewer: user,
      notes: meta.notes,
      createAlert,
    });
    notify(
      decision === 'APPROVED'
        ? `${updated.equipmentId} ${updated.formNumber} approved! Fleet & Equipment Status synced.`
        : `${updated.equipmentId} ${updated.formNumber} returned to ${updated.doneByName || 'staff'} for correction.`,
      decision === 'APPROVED' ? 'success' : 'warning'
    );
  };

  const handleDeleteEqCheck = async (check: QcEquipmentCheck) => {
    if (!isAdmin) return;
    await deleteQcEquipmentCheck(check.id);
    notify(`Deleted OM-001 QC record for ${check.equipmentId} (${check.operationalDate}).`, 'success');
  };

  const handleDeleteSampling = async (log: QcSamplingLog) => {
    if (!isAdmin) return;
    await deleteQcSamplingLog(log.id);
    notify(`Deleted ${log.formNumber} sampling QC record for ${log.equipmentId} (${log.operationalDate}).`, 'success');
  };

  const handleAdminEditEq = (check: QcEquipmentCheck) => {
    setSelectedEquipmentId(check.equipmentId.toUpperCase());
    setActiveTab('equipment-check');
    notify(`Opened ${check.equipmentId} OM-001 form. Click "Admin Edit" if record is certified.`, 'info');
  };

  const handleAdminEditSampling = (log: QcSamplingLog) => {
    setSelectedEquipmentId(log.equipmentId.toUpperCase());
    setActiveTab('fuel-sampling');
    notify(`Opened ${log.equipmentId} ${log.formNumber} form. Click "Admin Edit" if record is certified.`, 'info');
  };

  const handleNotifyAllPending = async () => {
    setIsNotifyingAll(true);
    try {
      let totalNotified = 0;
      for (const eq of allRfHdVehicles) {
        if (eq.status === EqStatus.OUT_OF_SERVICE) continue;
        const summary = getDailyQcStatus(eq.id, operationalDate);
        if (summary.isFullyCompleted) continue;
        const assign = dbDailyAssignments[eq.id.toUpperCase()];
        if (!assign || (!assign.op1 && !assign.op2)) continue;

        const isHd = eq.type === EquipmentType.HYDRANT_DISPENSER;
        const needOp1 = !summary.equipmentCheck || summary.equipmentCheck.status === 'DRAFT' || summary.equipmentCheck.status === 'REJECTED' || (isHd && (!summary.samplingLog || summary.samplingLog.status === 'DRAFT' || summary.samplingLog.status === 'REJECTED'));
        const needOp2 = !isHd && (!summary.samplingLog || summary.samplingLog.status === 'DRAFT' || summary.samplingLog.status === 'REJECTED');

        const sent = await notifyAssignedDailyQcStaff({
          equipmentId: eq.id,
          isHd,
          operatorId: needOp1 ? assign.op1 : undefined,
          officerId: needOp2 ? assign.op2 : undefined,
          operationalDate,
          shift: activeShift,
          sender: user,
          staffList: activeStaff,
          createAlert,
        });
        totalNotified += sent;
      }

      if (totalNotified > 0) {
        notify(`Dispatched ${totalNotified} push & in-app QC notification(s) to assigned staff!`, 'success');
      } else {
        notify('No pending assigned staff found for this date (assign staff in Shift Briefing → Daily first).', 'info');
      }
    } finally {
      setIsNotifyingAll(false);
    }
  };

  const handleNotifySingleUnit = async (eqId: string, isHd: boolean) => {
    const assign = dbDailyAssignments[eqId.toUpperCase()];
    if (!assign || (!assign.op1 && !assign.op2)) {
      notify(`No staff assigned to ${eqId} in Shift Briefing → Daily yet.`, 'warning');
      return;
    }
    const sent = await notifyAssignedDailyQcStaff({
      equipmentId: eqId,
      isHd,
      operatorId: assign.op1,
      officerId: isHd ? undefined : assign.op2,
      operationalDate,
      shift: activeShift,
      sender: user,
      staffList: activeStaff,
      createAlert,
    });
    if (sent > 0) {
      notify(`Notification sent to assigned staff for ${eqId}!`, 'success');
    }
  };

  const stageBadge = (stage: ReturnType<typeof getDailyQcStatus>['stage']) => {
    switch (stage) {
      case 'COMPLETED':
        return { label: 'COMPLETED ✓', cls: 'bg-success/15 text-success border-success/30' };
      case 'AWAITING_REVIEW':
        return { label: 'AWAITING REVIEW', cls: 'bg-amber-500/15 text-amber-400 border-amber-500/30' };
      case 'IN_PROGRESS':
        return { label: '1/2 DONE', cls: 'bg-sky-500/15 text-sky-400 border-sky-500/30' };
      case 'DEFECT_HOLD':
        return { label: 'DEFECT / HOLD', cls: 'bg-error/15 text-error border-error/30' };
      case 'REJECTED':
        return { label: 'ACTION REQUIRED', cls: 'bg-error/15 text-error border-error/30' };
      default:
        return { label: 'PENDING', cls: 'bg-surface-dim text-on-surface-dim border-outline' };
    }
  };

  const tabs: Array<{ id: ActiveQcTab; label: string; icon: React.ElementType; badge?: number }> = [
    { id: 'my-tasks', label: 'My QC Tasks', icon: UserCheck, badge: myAssignedUnits.filter((u) => !u.summary.isFullyCompleted).length },
    { id: 'equipment-check', label: 'Equipment Check', icon: Truck },
    { id: 'fuel-sampling', label: 'Fuel Sampling', icon: FlaskConical },
    { id: 'review', label: 'Supervisor Review', icon: ShieldCheck, badge: metrics.pendingReviews },
    { id: 'matrix', label: 'Fleet QC Matrix', icon: LayoutGrid },
  ];

  return (
    <div className="p-3 sm:p-6 lg:p-10 space-y-6 animate-in fade-in duration-500 max-w-[1600px] mx-auto">
      {/* Module Header */}
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4 border-b border-outline pb-5">
        <div className="space-y-2">
          <div className="flex items-center gap-3">
            <div className="p-3 rounded-2xl kinetic-gradient text-white shadow-premium shrink-0">
              <ClipboardCheck className="w-6 h-6" />
            </div>
            <div>
              <h1 className="headline-lg tracking-tighter uppercase leading-none">
                QUALITY CONTROL <span className="text-primary italic font-medium">CHECKS</span>
              </h1>
              <p className="text-[10px] font-black uppercase tracking-[0.22em] text-on-surface-dim opacity-60 mt-1">
                MACL Aviation Fuel Services • JIG / IATA IGOM • OM-001, O-003-I &amp; O-003
              </p>
            </div>
          </div>
        </div>

        {/* Date + Refresh + Resend Reminder on ONE single row on mobile & desktop */}
        <div className="flex flex-nowrap items-center gap-2 w-full xl:w-auto">
          <div className="relative flex items-center bg-surface-dim border border-outline rounded-xl px-2.5 sm:px-3 py-2 gap-1.5 sm:gap-2 flex-1 xl:flex-none min-w-0">
            <Calendar className="w-4 h-4 text-primary shrink-0" />
            <input
              type="date"
              value={operationalDate}
              onChange={(e) => setOperationalDate(e.target.value)}
              className="bg-transparent text-xs font-black text-on-surface outline-none cursor-pointer w-full min-w-0"
            />
          </div>

          <button
            type="button"
            onClick={() => {
              haptic('TAP');
              void refreshQcData();
              notify('QC records synchronized.', 'info');
            }}
            className="p-2.5 rounded-xl bg-surface-dim border border-outline hover:border-primary/40 text-on-surface-dim hover:text-primary transition-all cursor-pointer shrink-0"
            title="Sync QC Data"
          >
            <RefreshCw className="w-4 h-4" />
          </button>

          {canReview && (
            <button
              type="button"
              disabled={isNotifyingAll}
              onClick={handleNotifyAllPending}
              title="Resend QC reminder notifications to pending assigned staff (notifications are already sent automatically on assignment)"
              className="px-3 sm:px-4 py-2.5 rounded-xl bg-amber-600 hover:brightness-110 text-white text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 shadow-sm transition-all active:scale-95 cursor-pointer shrink-0 whitespace-nowrap"
            >
              <Bell className={`w-3.5 h-3.5 ${isNotifyingAll ? 'animate-bounce' : ''}`} />
              <span className="hidden sm:inline">{isNotifyingAll ? 'Sending...' : 'Remind Staff'}</span>
              <span className="sm:hidden">{isNotifyingAll ? '...' : 'Remind'}</span>
            </button>
          )}
        </div>
      </div>

      {/* KPI Readiness Ribbon */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="card-premium p-4 border border-outline">
          <div className="text-[9px] font-black uppercase tracking-widest text-on-surface-dim opacity-60">Fleet Daily Ready</div>
          <div className="text-2xl font-[900] text-success mt-1">
            {metrics.completedUnits} <span className="text-xs font-bold text-on-surface-dim">/ {metrics.totalActiveUnits}</span>
          </div>
          <div className="text-[9px] font-bold text-on-surface-dim opacity-60 uppercase mt-0.5">Auto-synced to Fleet Status</div>
        </div>
        <div className="card-premium p-4 border border-outline">
          <div className="text-[9px] font-black uppercase tracking-widest text-sky-400">RF Checks (OM-001)</div>
          <div className="text-2xl font-[900] text-on-surface mt-1">
            {metrics.rfEqApproved} <span className="text-xs font-bold text-on-surface-dim">/ {metrics.activeRfCount}</span>
          </div>
          <div className="text-[9px] font-bold text-on-surface-dim opacity-60 uppercase mt-0.5">Refuellers</div>
        </div>
        <div className="card-premium p-4 border border-outline">
          <div className="text-[9px] font-black uppercase tracking-widest text-amber-400">HD Checks (OM-001)</div>
          <div className="text-2xl font-[900] text-on-surface mt-1">
            {metrics.hdEqApproved} <span className="text-xs font-bold text-on-surface-dim">/ {metrics.activeHdCount}</span>
          </div>
          <div className="text-[9px] font-bold text-on-surface-dim opacity-60 uppercase mt-0.5">Hydrant Dispensers</div>
        </div>
        <div className="card-premium p-4 border border-outline">
          <div className="text-[9px] font-black uppercase tracking-widest text-cyan-400">Daily Sampling QC</div>
          <div className="text-2xl font-[900] text-on-surface mt-1">
            {metrics.rfSampApproved + metrics.hdSampApproved}{' '}
            <span className="text-xs font-bold text-on-surface-dim">/ {metrics.totalActiveUnits}</span>
          </div>
          <div className="text-[9px] font-bold text-on-surface-dim opacity-60 uppercase mt-0.5">O-003-I &amp; O-003</div>
        </div>
        <button
          type="button"
          onClick={() => setActiveTab('review')}
          className={`card-premium p-4 border text-left transition-all cursor-pointer col-span-2 lg:col-span-1 ${
            metrics.pendingReviews > 0 ? 'border-amber-500/50 bg-amber-500/5 hover:bg-amber-500/10' : 'border-outline'
          }`}
        >
          <div className="text-[9px] font-black uppercase tracking-widest text-amber-400">Pending Reviews</div>
          <div className="text-2xl font-[900] text-amber-400 mt-1">{metrics.pendingReviews}</div>
          <div className="text-[9px] font-bold text-on-surface-dim opacity-70 uppercase mt-0.5">Separate RF &amp; HD Queues →</div>
        </button>
      </div>

      {/* Sub-Navigation Tabs — Squircle segmented bar with sliding indicator; Icon-only with tooltips on mobile; Icon + Label on sm+ */}
      <div
        ref={qcTabPill.containerRef}
        className="relative bg-surface-dim p-1.5 rounded-2xl border border-outline shadow-inner grid grid-cols-5 sm:inline-flex sm:items-center gap-1 w-full sm:w-auto"
      >
        <div
          className="absolute top-1.5 bottom-1.5 rounded-xl kinetic-gradient-no-glow transition-all duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)] shadow-premium pointer-events-none"
          style={{ left: qcTabPill.style.left, width: qcTabPill.style.width, opacity: qcTabPill.style.opacity }}
        />
        {tabs.map((tab, idx) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          const showMobileTip = mobileTooltipTab === tab.id;
          const isFirst = idx === 0;
          const isLast = idx === tabs.length - 1;
          const bubblePos = isFirst ? 'left-0' : isLast ? 'right-0' : '';
          const arrowPos = isFirst
            ? 'left-5'
            : isLast
            ? 'right-5'
            : 'left-1/2 -translate-x-1/2';

          return (
            <button
              key={tab.id}
              ref={qcTabPill.setItemRef(tab.id)}
              type="button"
              title={tab.label}
              aria-label={tab.label}
              onClick={() => {
                haptic('TAP');
                setActiveTab(tab.id);
                setMobileTooltipTab(tab.id);
                window.setTimeout(() => {
                  setMobileTooltipTab((prev) => (prev === tab.id ? null : prev));
                }, 1500);
              }}
              className={`relative z-10 flex items-center justify-center sm:justify-start gap-2 px-2 sm:px-4 py-2.5 rounded-xl text-[10.5px] font-black uppercase tracking-wider whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                active
                  ? 'text-white'
                  : 'text-on-surface-dim hover:text-on-surface'
              }`}
            >
              {showMobileTip && (
                <div
                  className={`sm:hidden absolute bottom-full mb-3 ${bubblePos} bg-surface-container border border-outline px-2.5 py-1.5 rounded-xl text-[9px] font-black text-on-surface uppercase tracking-widest shadow-premium z-50 whitespace-nowrap animate-in fade-in slide-in-from-bottom-1 duration-200 pointer-events-none`}
                >
                  {tab.label}
                  <div className={`absolute top-full ${arrowPos} w-0 h-0 border-x-4 border-x-transparent border-t-4 border-t-surface-container`} />
                  <div className={`absolute top-full ${arrowPos} w-0 h-0 border-x-4 border-x-transparent border-t-4 border-t-outline -z-10 mt-[1px]`} />
                </div>
              )}
              <Icon className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
              <span className="hidden sm:inline">{tab.label}</span>
              {tab.badge !== undefined && tab.badge > 0 && (
                <span
                  className={`sm:static absolute -top-1 -right-1 px-1.5 py-0.5 rounded-full text-[9px] font-black leading-none ${
                    active ? 'bg-white/25 text-white' : 'bg-amber-500 text-white'
                  }`}
                >
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* TAB CONTENT */}
      {activeTab === 'my-tasks' && (
        <div className="space-y-5">
          <div className="card-premium p-5 border border-outline space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-outline/40 pb-3">
              <div>
                <h2 className="text-sm font-[900] uppercase tracking-wider text-on-surface">
                  My Assigned Daily QC Checks — {user.name}
                </h2>
                <p className="text-[10px] font-bold uppercase tracking-wider text-on-surface-dim opacity-60">
                  Units assigned to you in Shift Briefing ({operationalDate} • {activeShift} Shift)
                </p>
              </div>
              {canReview && metrics.pendingReviews > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveTab('review')}
                  className="px-4 py-2 rounded-xl bg-amber-500/15 text-amber-400 border border-amber-500/30 hover:bg-amber-500 hover:text-white text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer"
                >
                  Open {metrics.pendingReviews} Pending Review(s) →
                </button>
              )}
            </div>

            {myAssignedUnits.length === 0 ? (
              <div className="p-8 rounded-2xl bg-surface-dim/40 border border-dashed border-outline text-center space-y-3">
                <Clock className="w-9 h-9 text-on-surface-dim opacity-30 mx-auto" />
                <div className="text-sm font-black uppercase text-on-surface">
                  No specific unit assigned to your ID for {operationalDate}
                </div>
                <p className="text-xs text-on-surface-dim max-w-md mx-auto">
                  You can still open any RF or HD daily check or sampling form directly using the tabs above.
                </p>
                <div className="flex flex-wrap justify-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setActiveTab('equipment-check')}
                    className="px-4 py-2 rounded-xl bg-primary/10 text-primary border border-primary/30 hover-kinetic-gradient text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer"
                  >
                    Open Equipment Check
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('fuel-sampling')}
                    className="px-4 py-2 rounded-xl bg-primary/10 text-primary border border-primary/30 hover-kinetic-gradient text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer"
                  >
                    Open Fuel Sampling
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {myAssignedUnits.map(({ equipment: eq, isHd, isOperatorSlot, isOfficerSlot, summary }) => {
                  const badge = stageBadge(summary.stage);
                  return (
                    <div key={eq.id} className="p-5 rounded-2xl bg-surface-dim border border-outline space-y-4">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-2xl font-[900] text-on-surface italic">{eq.id}</div>
                          <div className="text-[10px] font-bold text-on-surface-dim uppercase tracking-wider">
                            {isHd
                              ? 'Hydrant Dispenser • OM-001 & O-003'
                              : isOperatorSlot && isOfficerSlot
                              ? 'Refueller • Operator & Officer'
                              : isOperatorSlot
                              ? 'Refueller • Operator (OM-001)'
                              : 'Refueller • Officer (O-003-I)'}
                          </div>
                        </div>
                        <span className={`px-2.5 py-1 rounded-xl text-[9px] font-black uppercase border ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-[10px] font-bold">
                        <div className="p-2.5 rounded-xl bg-surface-lowest border border-outline/60">
                          <span className="opacity-50 uppercase block text-[8.5px]">OM-001 Check</span>
                          <span className="text-on-surface">{summary.equipmentCheck?.status || 'PENDING'}</span>
                        </div>
                        <div className="p-2.5 rounded-xl bg-surface-lowest border border-outline/60">
                          <span className="opacity-50 uppercase block text-[8.5px]">
                            {isHd ? 'Sampling O-003' : 'Sampling O-003-I'}
                          </span>
                          <span className="text-on-surface">{summary.samplingLog?.status || 'PENDING'}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {(isHd || isOperatorSlot) && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedEquipmentId(eq.id);
                              setActiveTab('equipment-check');
                            }}
                            className="flex-1 py-2.5 px-3 rounded-xl kinetic-gradient text-white text-[10px] font-black uppercase tracking-wider cursor-pointer text-center"
                          >
                            {summary.equipmentCheck?.status === 'APPROVED' ? 'View Check' : 'Fill Check'}
                          </button>
                        )}
                        {(isHd || isOfficerSlot) && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedEquipmentId(eq.id);
                              setActiveTab('fuel-sampling');
                            }}
                            className="flex-1 py-2.5 px-3 rounded-xl bg-primary/15 text-primary border border-primary/30 hover-kinetic-gradient text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer text-center"
                          >
                            {summary.samplingLog?.status === 'APPROVED' ? 'View Sampling' : 'Fill Sampling'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'equipment-check' && (
        <EquipmentCheckForm
          category={isSelectedHd ? 'HD' : 'RF'}
          vehicles={allRfHdVehicles}
          selectedEquipmentId={selectedEquipmentId}
          onSelectEquipmentId={setSelectedEquipmentId}
          operationalDate={operationalDate}
          shift={activeShift}
          user={user}
          staffList={activeStaff}
          existingCheck={existingEquipmentCheck}
          assignedOperatorId={selectedEquipmentId ? dbDailyAssignments[selectedEquipmentId.toUpperCase()]?.op1 : undefined}
          assignedEquipmentIds={myAssignedEquipmentIds}
          isAdmin={isAdmin}
          canEditForm={eqCheckPerm.canEdit}
          readOnlyReason={eqCheckPerm.reason}
          onSaveCheck={handleSaveEqCheck}
          onDeleteCheck={handleDeleteEqCheck}
          notify={notify}
        />
      )}

      {activeTab === 'fuel-sampling' && (
        <SamplingQcForm
          formType={isSelectedHd ? 'HD_OPERATOR_O003' : 'RF_OFFICER_O003I'}
          vehicles={allRfHdVehicles}
          selectedEquipmentId={selectedEquipmentId}
          onSelectEquipmentId={setSelectedEquipmentId}
          operationalDate={operationalDate}
          shift={activeShift}
          user={user}
          staffList={activeStaff}
          existingLog={existingSamplingLog}
          allSamplingLogs={qcSamplingLogs}
          assignedStaffId={
            selectedEquipmentId
              ? isSelectedHd
                ? dbDailyAssignments[selectedEquipmentId.toUpperCase()]?.op1
                : dbDailyAssignments[selectedEquipmentId.toUpperCase()]?.op2
              : undefined
          }
          assignedEquipmentIds={myAssignedEquipmentIds}
          isAdmin={isAdmin}
          canToggleRequired={isAdmin || canReview}
          canEditForm={samplingPerm.canEdit}
          readOnlyReason={samplingPerm.reason}
          onSaveLog={handleSaveSampling}
          onDeleteLog={handleDeleteSampling}
          notify={notify}
        />
      )}

      {activeTab === 'review' && (
        <QcReviewDesk
          operationalDate={operationalDate}
          user={user}
          staffList={activeStaff}
          canReview={canReview}
          isAdmin={isAdmin}
          equipmentChecks={qcEquipmentChecks}
          samplingLogs={qcSamplingLogs}
          initialQueue={reviewInitialQueue}
          onReviewEquipmentCheck={handleReviewEqCheck}
          onReviewSamplingLog={handleReviewSampling}
          onAdminEditEquipment={handleAdminEditEq}
          onAdminEditSampling={handleAdminEditSampling}
          onAdminDeleteEquipment={handleDeleteEqCheck}
          onAdminDeleteSampling={handleDeleteSampling}
          onStampQcUnitEquipment={async (check) => {
            await saveQcEquipmentCheck({
              ...check,
              qcUnitReviewedBy: user.name,
              qcUnitReviewedAt: serverTimeService.getServerIso(),
            });
            notify(`QC Unit stamp applied to ${check.equipmentId} (OM-001).`, 'success');
          }}
          onStampQcUnitSampling={async (log) => {
            await saveQcSamplingLog({
              ...log,
              qcUnitReviewedBy: user.name,
              qcUnitReviewedAt: serverTimeService.getServerIso(),
            });
            notify(`QC Unit stamp applied to ${log.equipmentId} (${log.formNumber}).`, 'success');
          }}
          notify={notify}
        />
      )}

      {activeTab === 'matrix' && (
        <div className="card-premium p-4 sm:p-6 border border-outline space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-outline/40 pb-3">
            <div>
              <h3 className="text-sm font-[900] uppercase tracking-wider text-on-surface">
                Fleet Daily QC Matrix &amp; PDF Archive — {operationalDate}
              </h3>
              <p className="text-[10px] font-bold text-on-surface-dim opacity-60 uppercase tracking-wider">
                Live sync across Daily Section, Fleet Status &amp; Equipment Status
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                const dayRfLogs = qcSamplingLogs.filter(
                  (l) => l.formType === 'RF_OFFICER_O003I' && l.operationalDate === operationalDate
                );
                const ok = qcPdfService.printO003I(dayRfLogs, operationalDate);
                if (!ok) notify('Allow pop-ups to print O-003-I consolidated daily sheet.', 'warning');
              }}
              className="px-3.5 py-2 rounded-xl bg-primary/10 text-primary border border-primary/30 hover-kinetic-gradient text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Export Consolidated O-003-I PDF</span>
            </button>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-outline">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-surface-dim text-[10px] font-black uppercase tracking-wider text-on-surface-dim border-b border-outline">
                  <th className="p-3">Equipment</th>
                  <th className="p-3">Assigned Staff</th>
                  <th className="p-3">Equip Check (OM-001)</th>
                  <th className="p-3">Daily Sampling QC</th>
                  <th className="p-3">Overall Daily Status</th>
                  <th className="p-3 text-right">Actions &amp; PDFs</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline/40">
                {allRfHdVehicles.map((eq) => {
                  const isHd = eq.type === EquipmentType.HYDRANT_DISPENSER;
                  const summary = getDailyQcStatus(eq.id, operationalDate);
                  const badge = stageBadge(summary.stage);
                  const assign = dbDailyAssignments[eq.id.toUpperCase()];

                  return (
                    <tr key={eq.id} className="hover:bg-surface-dim/40 transition-colors">
                      <td className="p-3">
                        <div className="flex items-center gap-2">
                          <span className="font-[900] text-sm text-on-surface">{eq.id}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[8.5px] font-black uppercase ${
                              isHd ? 'bg-amber-500/10 text-amber-400' : 'bg-sky-500/10 text-sky-400'
                            }`}
                          >
                            {isHd ? 'HD' : 'RF'}
                          </span>
                        </div>
                        <div
                          className={`text-[9.5px] font-mono mt-0.5 ${
                            eq.status === EqStatus.OUT_OF_SERVICE || eq.status === EqStatus.MAINTENANCE
                              ? 'text-error font-black uppercase'
                              : eq.status === EqStatus.REFUELLING || eq.status === EqStatus.IN_USE
                              ? 'text-amber-400 font-bold'
                              : eq.status === EqStatus.AVAILABLE
                              ? 'text-success font-bold'
                              : 'opacity-60'
                          }`}
                        >
                          {eq.status}
                        </div>
                      </td>

                      <td className="p-3 text-[11px] font-semibold text-on-surface-dim">
                        {isHd ? (
                          <div>HD Op: <span className="text-on-surface">{getStaffName(assign?.op1)}</span></div>
                        ) : (
                          <>
                            <div>Op: <span className="text-on-surface">{getStaffName(assign?.op1)}</span></div>
                            <div>Off: <span className="text-on-surface">{getStaffName(assign?.op2)}</span></div>
                          </>
                        )}
                      </td>

                      <td className="p-3">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedEquipmentId(eq.id);
                            setActiveTab('equipment-check');
                          }}
                          className="text-[10px] font-black uppercase px-2.5 py-1 rounded-lg border border-outline bg-surface-lowest hover:border-primary cursor-pointer"
                        >
                          {summary.equipmentCheck ? `${summary.equipmentCheck.status}${summary.equipmentCheck.defectCount > 0 ? ` (${summary.equipmentCheck.defectCount} DEF)` : ''}` : 'PENDING'}
                        </button>
                      </td>

                      <td className="p-3">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedEquipmentId(eq.id);
                            setActiveTab('fuel-sampling');
                          }}
                          className="text-[10px] font-black uppercase px-2.5 py-1 rounded-lg border border-outline bg-surface-lowest hover:border-primary cursor-pointer"
                        >
                          {summary.samplingLog ? `${summary.samplingLog.status} (${summary.samplingLog.formNumber})` : isHd ? 'PENDING (O-003)' : 'PENDING (O-003-I)'}
                        </button>
                      </td>

                      <td className="p-3">
                        <span className={`px-2.5 py-1 rounded-xl text-[9.5px] font-black uppercase border inline-flex items-center gap-1 ${badge.cls}`}>
                          {summary.stage === 'COMPLETED' && <CheckCircle2 className="w-3 h-3" />}
                          {summary.stage === 'DEFECT_HOLD' && <AlertTriangle className="w-3 h-3" />}
                          {badge.label}
                        </span>
                      </td>

                      <td className="p-3 text-right">
                        <div className="flex items-center justify-end gap-1.5 flex-wrap">
                          {canReview && !summary.isFullyCompleted && (assign?.op1 || assign?.op2) && (
                            <button
                              type="button"
                              onClick={() => handleNotifySingleUnit(eq.id, isHd)}
                              className="p-1.5 rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/20 hover:bg-amber-500 hover:text-white transition-all cursor-pointer"
                              title="Notify Assigned Staff"
                            >
                              <Bell className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {summary.equipmentCheck && (
                            <button
                              type="button"
                              onClick={() => qcPdfService.printOm001(summary.equipmentCheck!)}
                              className="px-2 py-1 rounded-lg bg-primary/10 text-primary border border-primary/20 text-[9.5px] font-black uppercase cursor-pointer"
                              title="Export OM-001 PDF"
                            >
                              OM-001 PDF
                            </button>
                          )}
                          {isHd && (
                            <button
                              type="button"
                              onClick={() => qcPdfService.printO003Monthly(eq.id, operationalDate.slice(0, 7), qcSamplingLogs)}
                              className="px-2 py-1 rounded-lg bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[9.5px] font-black uppercase cursor-pointer"
                              title="Export Monthly O-003 PDF"
                            >
                              O-003 PDF
                            </button>
                          )}
                          {isAdmin && (summary.equipmentCheck || summary.samplingLog) && (
                            matrixConfirmDeleteId === eq.id ? (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    if (summary.equipmentCheck) await deleteQcEquipmentCheck(summary.equipmentCheck.id);
                                    if (summary.samplingLog) await deleteQcSamplingLog(summary.samplingLog.id);
                                    setMatrixConfirmDeleteId(null);
                                    notify(`Deleted all QC results for ${eq.id} (${operationalDate}).`, 'success');
                                  }}
                                  className="px-2 py-1 rounded-lg bg-error text-white text-[9px] font-black uppercase cursor-pointer"
                                >
                                  Delete All
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setMatrixConfirmDeleteId(null)}
                                  className="px-2 py-1 rounded-lg bg-surface-dim border border-outline text-[9px] font-black uppercase text-on-surface-dim cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setMatrixConfirmDeleteId(eq.id)}
                                className="p-1.5 rounded-lg bg-error/10 text-error border border-error/20 hover:bg-error hover:text-white transition-all cursor-pointer"
                                title={`Admin: Delete QC records for ${eq.id}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
