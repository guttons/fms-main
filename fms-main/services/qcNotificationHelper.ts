import { Alert, StaffMember, User, UserRole } from '../types';
import { serverTimeService } from './serverTimeService';

type CreateAlertFn = (alert: Omit<Alert, 'id'>) => Promise<boolean>;

export interface QcNotifyAssignmentParams {
  equipmentId: string;
  isHd: boolean;
  operatorId?: string;
  officerId?: string;
  operationalDate: string;
  shift: string;
  sender?: User | null;
  staffList: StaffMember[];
  createAlert: CreateAlertFn;
}

/**
 * Dispatches targeted in-app + native Web Push notifications to assigned staff
 * for Daily Equipment Checks (OM-001) and Daily Sampling QC (O-003-I / O-003).
 */
export async function notifyAssignedDailyQcStaff({
  equipmentId,
  isHd,
  operatorId,
  officerId,
  operationalDate,
  shift,
  sender,
  staffList,
  createAlert,
}: QcNotifyAssignmentParams): Promise<number> {
  const nowIso = serverTimeService.getServerIso();
  let sentCount = 0;

  const findStaff = (id?: string) => staffList.find((s) => s.id === id);

  if (isHd) {
    if (operatorId) {
      const target = findStaff(operatorId);
      const ok = await createAlert({
        severity: 'medium',
        alertType: 'QC_ASSIGNED',
        flightDate: operationalDate,
        assignedStaffId: operatorId,
        targetRole: target?.role || UserRole.ITP_HD_OPERATOR,
        senderId: sender?.id,
        senderName: sender?.name,
        message: `Daily QC Assigned (${equipmentId}): Complete HD Daily Check (OM-001) & Jet A-1 Sampling (O-003) for ${shift} Shift.`,
        timestamp: nowIso,
        acknowledged: false,
        metadata: {
          vehicleId: equipmentId,
          qcForm: 'hd-daily',
          operationalDate,
          shift,
        },
      });
      if (ok) sentCount++;
    }
  } else {
    if (operatorId) {
      const target = findStaff(operatorId);
      const ok = await createAlert({
        severity: 'medium',
        alertType: 'QC_ASSIGNED',
        flightDate: operationalDate,
        assignedStaffId: operatorId,
        targetRole: target?.role || UserRole.ITP_OPERATOR,
        senderId: sender?.id,
        senderName: sender?.name,
        message: `Daily QC Assigned (${equipmentId}): Complete RF Equipment Check Log (OM-001) for ${shift} Shift.`,
        timestamp: nowIso,
        acknowledged: false,
        metadata: {
          vehicleId: equipmentId,
          qcForm: 'rf-daily',
          operationalDate,
          shift,
        },
      });
      if (ok) sentCount++;
    }

    if (officerId) {
      const target = findStaff(officerId);
      const ok = await createAlert({
        severity: 'medium',
        alertType: 'QC_ASSIGNED',
        flightDate: operationalDate,
        assignedStaffId: officerId,
        targetRole: target?.role || UserRole.ITP_OFFICER,
        senderId: sender?.id,
        senderName: sender?.name,
        message: `Daily Sampling Assigned (${equipmentId}): Complete Officer Sampling & QC Log (O-003-I) for ${shift} Shift.`,
        timestamp: nowIso,
        acknowledged: false,
        metadata: {
          vehicleId: equipmentId,
          qcForm: 'rf-sampling',
          operationalDate,
          shift,
        },
      });
      if (ok) sentCount++;
    }
  }

  return sentCount;
}

/**
 * Notifies Supervisors / Duty Incharges when a staff member submits a QC check
 * or flags a critical defect / fuel hold.
 */
export async function notifySupervisorsOfQcSubmission(params: {
  equipmentId: string;
  formLabel: string;
  qcFormKey: 'rf-daily' | 'hd-daily' | 'rf-sampling' | 'hd-sampling';
  operationalDate: string;
  submittedBy: User;
  hasCriticalDefect?: boolean;
  defectSummary?: string;
  shiftInChargeIds?: string[];
  dutySupervisorIds?: string[];
  createAlert: CreateAlertFn;
}): Promise<void> {
  const {
    equipmentId,
    formLabel,
    qcFormKey,
    operationalDate,
    submittedBy,
    hasCriticalDefect,
    defectSummary,
    shiftInChargeIds = [],
    dutySupervisorIds = [],
    createAlert,
  } = params;

  const nowIso = serverTimeService.getServerIso();
  const alertType = hasCriticalDefect ? 'QC_DEFECT_ALERT' : 'QC_REVIEW_REQUIRED';
  const severity: Alert['severity'] = hasCriticalDefect ? 'critical' : 'medium';

  const msg = hasCriticalDefect
    ? `QC DEFECT / HOLD (${equipmentId}): ${formLabel} submitted by ${submittedBy.name} with issues (${defectSummary || 'Action required'}). Immediate Duty Incharge review required.`
    : `QC Review Pending (${equipmentId}): ${formLabel} submitted by ${submittedBy.name}. Tap to review and sign off.`;

  const specificReviewers = Array.from(
    new Set([...shiftInChargeIds, ...dutySupervisorIds].filter((id) => Boolean(id) && id !== submittedBy.id))
  );

  if (specificReviewers.length > 0) {
    await Promise.all(
      specificReviewers.map((reviewerId) =>
        createAlert({
          severity,
          alertType,
          flightDate: operationalDate,
          assignedStaffId: reviewerId,
          targetRole: UserRole.ITP_SUPERVISOR,
          senderId: submittedBy.id,
          senderName: submittedBy.name,
          message: msg,
          timestamp: nowIso,
          acknowledged: false,
          metadata: {
            vehicleId: equipmentId,
            qcForm: 'review',
            reviewQueue: qcFormKey,
            operationalDate,
          },
        })
      )
    );
  } else {
    // Fallback broadcast to Supervisor / ITP Manager roles if shift incharges aren't populated yet
    await createAlert({
      severity,
      alertType,
      flightDate: operationalDate,
      targetRole: UserRole.ITP_SUPERVISOR,
      senderId: submittedBy.id,
      senderName: submittedBy.name,
      message: msg,
      timestamp: nowIso,
      acknowledged: false,
      metadata: {
        vehicleId: equipmentId,
        qcForm: 'review',
        reviewQueue: qcFormKey,
        operationalDate,
      },
    });
  }
}

/**
 * Notifies the submitting staff member when Supervisor / Duty Incharge approves or returns a form.
 */
export async function notifyStaffOfQcReviewDecision(params: {
  equipmentId: string;
  formLabel: string;
  qcFormKey: 'rf-daily' | 'hd-daily' | 'rf-sampling' | 'hd-sampling';
  operationalDate: string;
  targetStaffId?: string;
  targetStaffRole?: UserRole;
  decision: 'APPROVED' | 'REJECTED';
  reviewer: User;
  notes?: string;
  createAlert: CreateAlertFn;
}): Promise<void> {
  const {
    equipmentId,
    formLabel,
    qcFormKey,
    operationalDate,
    targetStaffId,
    targetStaffRole,
    decision,
    reviewer,
    notes,
    createAlert,
  } = params;

  if (!targetStaffId || targetStaffId === reviewer.id) return;

  const isApproved = decision === 'APPROVED';
  await createAlert({
    severity: isApproved ? 'low' : 'critical',
    alertType: isApproved ? 'QC_APPROVED' : 'QC_REJECTED',
    flightDate: operationalDate,
    assignedStaffId: targetStaffId,
    targetRole: targetStaffRole,
    senderId: reviewer.id,
    senderName: reviewer.name,
    message: isApproved
      ? `QC Approved (${equipmentId}): ${formLabel} verified & signed off by ${reviewer.name}.`
      : `QC Returned (${equipmentId}): ${formLabel} requires correction (${notes || 'See supervisor review notes'}).`,
    timestamp: serverTimeService.getServerIso(),
    acknowledged: false,
    metadata: {
      vehicleId: equipmentId,
      qcForm: qcFormKey,
      operationalDate,
    },
  });
}
