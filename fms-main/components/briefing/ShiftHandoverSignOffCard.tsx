import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ShieldCheck,
  CheckCircle2,
  PenTool,
  Download,
  Printer,
  Archive,
  Bell,
  Lock,
  AlertTriangle,
  Eye,
  RotateCcw,
  KeyRound,
  UserCheck,
  X,
  FileCheck2,
  Clock,
  Loader2,
} from 'lucide-react';
import {
  Alert,
  BriefingHandoverSigner,
  BriefingHandoverStatus,
  BriefingHandoverSummary,
  BriefingSnapshotData,
  CarriedForwardFlight,
  ShiftBriefingHandoverRecord,
  ShiftName,
  StaffMember,
} from '../../types';
import { SignatureAcknowledgment } from '../SignatureAcknowledgment';
import {
  briefingHandoverService,
  buildHandoverSummary,
  formatShiftBadge,
  getEligibleIncharges,
  getPreviousShiftSource,
  isHandoversTableUnavailable,
} from '../../services/briefingHandoverService';
import {
  downloadPdfFromBase64,
  generateSignedBriefingPdf,
  openBriefingPrintView,
  openPdfPreviewFromBase64,
} from '../../services/briefingPdfService';
import { staffSignatureService } from '../../services/staffSignatureService';
import { serverTimeService } from '../../services/serverTimeService';
import { useMySignature } from '../../hooks/useMySignature';

interface ShiftHandoverSignOffCardProps {
  user?: any;
  operationalDate: string;
  shift: ShiftName;
  activeStaff: StaffMember[];
  previousShiftBriefing: {
    date: string;
    shift: ShiftName;
    briefing: { info: any[]; dieselNeeds: string[]; staffAssignments: any };
  } | null;
  currentShiftInCharges: string[];
  currentDutySupervisors: string[];
  carriedForwardOut: CarriedForwardFlight[];
  handoverRecord: ShiftBriefingHandoverRecord | null;
  handoverSummary?: BriefingHandoverSummary | null;
  isHistoricalView: boolean;
  canSignHandover: boolean;
  isAdmin: boolean;
  onBuildSnapshot: () => BriefingSnapshotData;
  onHandoverUpdated: (record: ShiftBriefingHandoverRecord, summary: BriefingHandoverSummary) => Promise<void>;
  onOpenArchive: () => void;
  createAlert: (alert: Omit<Alert, 'id'>) => Promise<boolean>;
  notify: (message: string, type?: 'success' | 'error' | 'warning' | 'info') => void;
}

type SignSlot = 'outgoing' | 'incoming';
type SignMode = 'self' | 'countersign';

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatMvt(iso?: string): string {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    if (!isNaN(d.getTime())) {
      const p = serverTimeService.getMaldivesParts(d.getTime());
      return `${String(p.day).padStart(2, '0')}-${MONTHS_SHORT[p.month - 1]}-${p.year} ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')} MVT`;
    }
  } catch { /* ignore */ }
  return iso;
}

export const ShiftHandoverSignOffCard: React.FC<ShiftHandoverSignOffCardProps> = ({
  user,
  operationalDate,
  shift,
  activeStaff,
  previousShiftBriefing,
  currentShiftInCharges,
  currentDutySupervisors,
  carriedForwardOut,
  handoverRecord,
  handoverSummary,
  isHistoricalView,
  canSignHandover,
  isAdmin,
  onBuildSnapshot,
  onHandoverUpdated,
  onOpenArchive,
  createAlert,
  notify,
}) => {
  const prevShiftInfo = useMemo(
    () => getPreviousShiftSource(operationalDate, shift),
    [operationalDate, shift]
  );

  const prevInCharges: string[] = useMemo(() => {
    const sa = previousShiftBriefing?.briefing?.staffAssignments;
    if (!sa) return [];
    if (Array.isArray(sa.shiftInCharges)) return sa.shiftInCharges.filter(Boolean);
    return sa.shiftInCharge ? [sa.shiftInCharge] : [];
  }, [previousShiftBriefing]);

  const prevSupervisors: string[] = useMemo(() => {
    const sa = previousShiftBriefing?.briefing?.staffAssignments;
    if (!sa) return [];
    if (Array.isArray(sa.dutySupervisors)) return sa.dutySupervisors.filter(Boolean);
    return sa.dutySupervisor ? [sa.dutySupervisor] : [];
  }, [previousShiftBriefing]);

  const outgoingOptions = useMemo(
    () => getEligibleIncharges(activeStaff, prevInCharges, prevSupervisors),
    [activeStaff, prevInCharges, prevSupervisors]
  );

  const incomingOptions = useMemo(
    () => getEligibleIncharges(activeStaff, currentShiftInCharges, currentDutySupervisors),
    [activeStaff, currentShiftInCharges, currentDutySupervisors]
  );

  const effectiveOutgoing = handoverRecord?.outgoing || handoverSummary?.outgoing;
  const effectiveIncoming = handoverRecord?.incoming || handoverSummary?.incoming;
  const effectiveStatus: BriefingHandoverStatus =
    handoverRecord?.status ||
    handoverSummary?.status ||
    (effectiveOutgoing && effectiveIncoming
      ? 'SIGNED'
      : effectiveOutgoing
      ? 'PENDING_INCOMING'
      : effectiveIncoming
      ? 'PENDING_OUTGOING'
      : 'DRAFT');

  const effectiveRevision = handoverRecord?.revision || handoverSummary?.revision || 1;
  const effectiveFilename = handoverRecord?.pdfFilename || handoverSummary?.pdfFilename;
  const effectiveSizeBytes = handoverRecord?.pdfSizeBytes || handoverSummary?.pdfSizeBytes;
  const effectiveSha256 = handoverRecord?.pdfSha256 || handoverSummary?.pdfSha256;
  const effectiveSavedToDb = handoverSummary?.savedToDb ?? !isHandoversTableUnavailable();

  const { signature: myVaultSignature } = useMySignature(user?.id || null);

  // Modal states
  const [signingSlot, setSigningSlot] = useState<SignSlot | null>(null);
  const [signMode, setSignMode] = useState<SignMode>('self');
  const [selectedCounterSignerId, setSelectedCounterSignerId] = useState<string>('');
  const [counterPassword, setCounterPassword] = useState<string>('');
  const [counterVerified, setCounterVerified] = useState<boolean>(false);
  const [counterVerifiedVia, setCounterVerifiedVia] = useState<'COUNTER_SIGN_PASSWORD' | 'COUNTER_SIGN_CANVAS'>('COUNTER_SIGN_PASSWORD');
  const [counterRpcMissing, setCounterRpcMissing] = useState<boolean>(false);
  const [isVerifyingPassword, setIsVerifyingPassword] = useState<boolean>(false);
  const [verifyError, setVerifyError] = useState<string>('');

  const [signerName, setSignerName] = useState<string>('');
  const [signerDesignation, setSignerDesignation] = useState<string>('');
  const [signatureDataUrl, setSignatureDataUrl] = useState<string | null>(null);
  const [handoverNotes, setHandoverNotes] = useState<string>('');
  const [declarationChecked, setDeclarationChecked] = useState<boolean>(true);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [isLoadingPdf, setIsLoadingPdf] = useState<boolean>(false);
  const [isNotifyingCounterpart, setIsNotifyingCounterpart] = useState<boolean>(false);
  const [isReopenConfirmOpen, setIsReopenConfirmOpen] = useState<boolean>(false);
  const [undoTarget, setUndoTarget] = useState<'outgoing' | 'incoming' | 'both' | null>(null);

  const currentUserStaff = useMemo(
    () => activeStaff.find((s) => s.id === user?.id),
    [activeStaff, user?.id]
  );

  const isUserEligibleForSlot = (slot: SignSlot) => {
    if (!user?.id) return false;
    const list = slot === 'outgoing' ? outgoingOptions : incomingOptions;
    return list.some((opt) => opt.staff.id === user.id);
  };

  const openSignModal = (slot: SignSlot, preferredMode?: SignMode) => {
    const otherSigner = slot === 'outgoing' ? effectiveIncoming : effectiveOutgoing;
    const isSelfBlocked =
      Boolean(otherSigner && user?.id && otherSigner.staffId === user.id) ||
      !isUserEligibleForSlot(slot);
    const mode: SignMode = isSelfBlocked ? 'countersign' : preferredMode || 'self';

    setSigningSlot(slot);
    setSignMode(mode);
    setCounterPassword('');
    setCounterVerified(false);
    setCounterRpcMissing(false);
    setVerifyError('');
    setHandoverNotes('');
    setDeclarationChecked(true);

    if (mode === 'self') {
      const name = currentUserStaff?.name || user?.name || '';
      const desig =
        currentUserStaff?.designation ||
        user?.designation ||
        (user?.role ? String(user.role).replace(/_/g, ' ') : 'Shift Duty In-Charge');
      setSignerName(name.toUpperCase());
      setSignerDesignation(desig);
      setSignatureDataUrl(myVaultSignature || null);
      setSelectedCounterSignerId('');
    } else {
      const candidates = (slot === 'outgoing' ? outgoingOptions : incomingOptions).filter(
        (opt) => !otherSigner || opt.staff.id !== otherSigner.staffId
      );
      const first = candidates[0]?.staff;
      setSelectedCounterSignerId(first?.id || '');
      setSignerName((first?.name || '').toUpperCase());
      setSignerDesignation(
        first?.designation || (first?.role ? String(first?.role).replace(/_/g, ' ') : 'Shift Duty In-Charge')
      );
      setSignatureDataUrl(null);
    }
  };

  const handleSwitchMode = (mode: SignMode) => {
    if (!signingSlot) return;
    openSignModal(signingSlot, mode);
  };

  const handleSelectCounterSigner = (staffId: string) => {
    setSelectedCounterSignerId(staffId);
    setCounterVerified(false);
    setCounterPassword('');
    setVerifyError('');
    setSignatureDataUrl(null);
    const st = activeStaff.find((s) => s.id === staffId);
    if (st) {
      setSignerName((st.name || '').toUpperCase());
      setSignerDesignation(st.designation || String(st.role || '').replace(/_/g, ' '));
    }
  };

  const handleVerifyCounterPassword = async () => {
    if (!selectedCounterSignerId) {
      setVerifyError('Please select a Duty In-Charge.');
      return;
    }
    if (!counterPassword.trim()) {
      setVerifyError('Please enter the selected Duty In-Charge password.');
      return;
    }
    setIsVerifyingPassword(true);
    setVerifyError('');
    try {
      const res = await briefingHandoverService.verifyCounterSignerPassword(
        selectedCounterSignerId,
        counterPassword
      );
      if (res.rpcMissing) {
        setCounterRpcMissing(true);
        setCounterVerified(true);
        setCounterVerifiedVia('COUNTER_SIGN_CANVAS');
        const cachedSig = await staffSignatureService.fetch(selectedCounterSignerId);
        if (cachedSig) setSignatureDataUrl(cachedSig);
        setVerifyError(
          'Server password verification RPC is not yet migrated. Please sign directly on the signature pad below.'
        );
        return;
      }
      if (!res.success) {
        setVerifyError(res.error || 'Password verification failed.');
        return;
      }
      setCounterVerified(true);
      setCounterVerifiedVia('COUNTER_SIGN_PASSWORD');
      if (res.signature) {
        setSignatureDataUrl(res.signature);
      } else {
        const fetched = await staffSignatureService.fetch(selectedCounterSignerId);
        setSignatureDataUrl(fetched || null);
      }
      notify('Duty In-Charge credentials verified!', 'success');
    } finally {
      setIsVerifyingPassword(false);
    }
  };

  const handleConfirmSignOff = async () => {
    if (!signingSlot) return;
    const otherSigner = signingSlot === 'outgoing' ? effectiveIncoming : effectiveOutgoing;
    const targetStaffId = signMode === 'self' ? user?.id : selectedCounterSignerId;
    const targetStaff = activeStaff.find((s) => s.id === targetStaffId);

    if (!targetStaffId) {
      notify('Unable to resolve Duty In-Charge profile.', 'error');
      return;
    }
    if (otherSigner && otherSigner.staffId === targetStaffId) {
      notify(
        'The same Duty In-Charge cannot sign both Outgoing and Incoming slots. Two distinct in-charges are required.',
        'error'
      );
      return;
    }
    if (signMode === 'countersign' && !counterVerified && !counterRpcMissing) {
      notify('Please verify the counter-signing Duty In-Charge password first.', 'warning');
      return;
    }
    if (!declarationChecked) {
      notify('Please confirm the handover acknowledgment declaration.', 'warning');
      return;
    }
    if (!signatureDataUrl) {
      notify('Digital signature is required before signing off.', 'warning');
      return;
    }

    setIsSubmitting(true);
    try {
      const nowIso = serverTimeService.getServerIso();
      const shiftLabel =
        signingSlot === 'outgoing'
          ? formatShiftBadge(prevShiftInfo.date, prevShiftInfo.shift)
          : formatShiftBadge(operationalDate, shift);

      const newSigner: BriefingHandoverSigner = {
        staffId: targetStaffId,
        name: signerName.trim() || targetStaff?.name || user?.name || 'Duty In-Charge',
        employeeId: targetStaff?.employeeId || (signMode === 'self' ? user?.employeeId : undefined),
        designation: signerDesignation.trim() || targetStaff?.designation || undefined,
        role: targetStaff?.role || (signMode === 'self' ? user?.role : undefined),
        signatureDataUrl,
        signedAt: nowIso,
        notes: handoverNotes.trim() || undefined,
        shiftLabel,
        verifiedVia: signMode === 'self' ? 'SESSION' : counterVerifiedVia,
      };

      const nextOutgoing = signingSlot === 'outgoing' ? newSigner : effectiveOutgoing;
      const nextIncoming = signingSlot === 'incoming' ? newSigner : effectiveIncoming;
      const bothSigned = Boolean(nextOutgoing && nextIncoming);
      const nextStatus: BriefingHandoverStatus = bothSigned
        ? 'SIGNED'
        : nextOutgoing
        ? 'PENDING_INCOMING'
        : 'PENDING_OUTGOING';

      const snapshot = onBuildSnapshot();
      const docId = `${operationalDate}_${shift}`;

      let record: ShiftBriefingHandoverRecord = {
        id: docId,
        operationalDate,
        shift,
        previousShiftDate: prevShiftInfo.date,
        previousShift: prevShiftInfo.shift,
        status: nextStatus,
        revision: effectiveRevision,
        outgoing: nextOutgoing,
        incoming: nextIncoming,
        briefingSnapshot: snapshot,
        carriedForwardFlights: carriedForwardOut,
        createdAt: handoverRecord?.createdAt || nowIso,
        updatedAt: nowIso,
      };

      if (bothSigned) {
        const pdfResult = await generateSignedBriefingPdf({
          id: docId,
          operationalDate,
          shift,
          previousShiftDate: prevShiftInfo.date,
          previousShift: prevShiftInfo.shift,
          status: 'SIGNED',
          revision: effectiveRevision,
          outgoing: nextOutgoing,
          incoming: nextIncoming,
          snapshot,
          carriedForwardFlights: carriedForwardOut,
        });

        record = {
          ...record,
          pdfFilename: pdfResult.filename,
          pdfBase64: pdfResult.base64,
          pdfSizeBytes: pdfResult.sizeBytes,
          pdfSha256: pdfResult.sha256,
          pdfGeneratedAt: nowIso,
        };
      }

      const saveRes = await briefingHandoverService.saveHandover(record);
      const summary = buildHandoverSummary(saveRes.record, saveRes.savedToDb);
      await onHandoverUpdated(saveRes.record, summary);

      if (bothSigned) {
        const kb = saveRes.record.pdfSizeBytes
          ? `${Math.max(1, Math.round(saveRes.record.pdfSizeBytes / 1024))} KB`
          : '';
        if (saveRes.savedToDb) {
          notify(
            `Shift handover completed! Signed PDF (${kb}) saved to database archive.`,
            'success'
          );
        } else {
          notify(
            `Shift handover signed & PDF (${kb}) cached locally. Run the handover SQL migration to archive in Supabase DB.`,
            'warning'
          );
        }
      } else {
        const counterpartIds =
          signingSlot === 'outgoing'
            ? Array.from(new Set([...currentShiftInCharges, ...currentDutySupervisors].filter(Boolean)))
            : Array.from(new Set([...prevInCharges, ...prevSupervisors].filter(Boolean)));

        for (const recipientId of counterpartIds) {
          if (recipientId === targetStaffId) continue;
          try {
            await createAlert({
              severity: 'medium',
              message: `Shift Handover Awaiting Sign-Off (${shift} Shift • ${operationalDate}): ${newSigner.name} signed as ${
                signingSlot === 'outgoing' ? 'Outgoing' : 'Incoming'
              } Duty In-Charge. Please acknowledge & counter-sign.`,
              timestamp: nowIso,
              acknowledged: false,
              alertType: 'BRIEFING_HANDOVER',
              assignedStaffId: recipientId,
              flightDate: operationalDate,
              senderId: user?.id,
              senderName: user?.name,
              metadata: { operationalDate, shift, handoverId: docId },
            });
          } catch { /* ignore notification errors */ }
        }

        notify(
          `${signingSlot === 'outgoing' ? 'Outgoing' : 'Incoming'} Duty In-Charge sign-off recorded! Awaiting ${
            signingSlot === 'outgoing' ? 'Incoming' : 'Outgoing'
          } In-Charge counter-signature.`,
          'success'
        );
      }

      setSigningSlot(null);
    } catch (err) {
      console.error('[ShiftHandoverSignOffCard] Sign-off failed:', err);
      notify('Failed to complete handover sign-off.', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleNotifyCounterpart = async (targetRole: 'incoming' | 'outgoing') => {
    const ids =
      targetRole === 'incoming'
        ? Array.from(new Set([...currentShiftInCharges, ...currentDutySupervisors].filter(Boolean)))
        : Array.from(new Set([...prevInCharges, ...prevSupervisors].filter(Boolean)));

    if (ids.length === 0) {
      notify(
        `No ${targetRole === 'incoming' ? 'Incoming' : 'Outgoing'} Shift In-Charge or Duty Supervisor assigned on roster yet.`,
        'warning'
      );
      return;
    }

    setIsNotifyingCounterpart(true);
    try {
      const nowIso = serverTimeService.getServerIso();
      let sent = 0;
      for (const id of ids) {
        if (id === user?.id) continue;
        await createAlert({
          severity: 'medium',
          message: `Shift Handover Sign-Off Requested (${shift} Shift • ${operationalDate}): Please review the shift briefing & complete ${
            targetRole === 'incoming' ? 'Incoming' : 'Outgoing'
          } Duty In-Charge sign-off.`,
          timestamp: nowIso,
          acknowledged: false,
          alertType: 'BRIEFING_HANDOVER',
          assignedStaffId: id,
          flightDate: operationalDate,
          senderId: user?.id,
          senderName: user?.name,
          metadata: { operationalDate, shift, handoverId: `${operationalDate}_${shift}` },
        });
        sent++;
      }
      if (sent > 0) {
        notify(`Handover sign-off alert sent to ${sent} Duty In-Charge(s).`, 'success');
      } else {
        notify('You are the only assigned Duty In-Charge on that shift roster.', 'info');
      }
    } finally {
      setIsNotifyingCounterpart(false);
    }
  };

  const resolvePdfBase64 = async (): Promise<{ pdfBase64: string; pdfFilename: string } | null> => {
    if (handoverRecord?.pdfBase64) {
      return {
        pdfBase64: handoverRecord.pdfBase64,
        pdfFilename: handoverRecord.pdfFilename || `MACL_ShiftBriefing_${operationalDate}_${shift}.pdf`,
      };
    }
    const fetched = await briefingHandoverService.getHandoverPdf(`${operationalDate}_${shift}`);
    if (fetched?.pdfBase64) {
      return { pdfBase64: fetched.pdfBase64, pdfFilename: fetched.pdfFilename };
    }
    const snapshot = handoverRecord?.briefingSnapshot?.operationalDate
      ? handoverRecord.briefingSnapshot
      : onBuildSnapshot();
    const regenerated = await generateSignedBriefingPdf({
      id: `${operationalDate}_${shift}`,
      operationalDate,
      shift,
      previousShiftDate: prevShiftInfo.date,
      previousShift: prevShiftInfo.shift,
      status: effectiveStatus,
      revision: effectiveRevision,
      outgoing: effectiveOutgoing,
      incoming: effectiveIncoming,
      snapshot,
      carriedForwardFlights: handoverRecord?.carriedForwardFlights || carriedForwardOut,
      pdfSha256: effectiveSha256,
    });
    return { pdfBase64: regenerated.base64, pdfFilename: regenerated.filename };
  };

  const handleDownloadPdf = async () => {
    setIsLoadingPdf(true);
    try {
      const pdf = await resolvePdfBase64();
      if (!pdf) {
        notify('Unable to load signed PDF copy.', 'error');
        return;
      }
      downloadPdfFromBase64(pdf.pdfBase64, pdf.pdfFilename);
    } finally {
      setIsLoadingPdf(false);
    }
  };

  const handlePreviewPdf = async () => {
    setIsLoadingPdf(true);
    try {
      const pdf = await resolvePdfBase64();
      if (!pdf) {
        notify('Unable to load signed PDF copy.', 'error');
        return;
      }
      openPdfPreviewFromBase64(pdf.pdfBase64, pdf.pdfFilename);
    } finally {
      setIsLoadingPdf(false);
    }
  };

  const handlePrintSheet = () => {
    const snapshot = handoverRecord?.briefingSnapshot?.operationalDate
      ? handoverRecord.briefingSnapshot
      : onBuildSnapshot();
    openBriefingPrintView({
      id: `${operationalDate}_${shift}`,
      operationalDate,
      shift,
      previousShiftDate: prevShiftInfo.date,
      previousShift: prevShiftInfo.shift,
      status: effectiveStatus,
      revision: effectiveRevision,
      outgoing: effectiveOutgoing,
      incoming: effectiveIncoming,
      snapshot,
      carriedForwardFlights: handoverRecord?.carriedForwardFlights || carriedForwardOut,
      pdfSha256: effectiveSha256,
    });
  };

  const handleAdminUndoSign = async (target: 'outgoing' | 'incoming' | 'both') => {
    if (!isAdmin) return;
    setUndoTarget(null);
    setIsReopenConfirmOpen(false);
    const nowIso = serverTimeService.getServerIso();
    const docId = `${operationalDate}_${shift}`;
    const wasSigned = effectiveStatus === 'SIGNED';

    const nextOutgoing =
      target === 'outgoing' || target === 'both' ? undefined : effectiveOutgoing;
    const nextIncoming =
      target === 'incoming' || target === 'both' ? undefined : effectiveIncoming;

    const nextStatus: BriefingHandoverStatus =
      nextOutgoing && nextIncoming
        ? 'SIGNED'
        : nextOutgoing
        ? 'PENDING_INCOMING'
        : nextIncoming
        ? 'PENDING_OUTGOING'
        : 'DRAFT';

    const nextRevision =
      wasSigned || target === 'both' ? effectiveRevision + 1 : effectiveRevision;

    const resetRecord: ShiftBriefingHandoverRecord = {
      id: docId,
      operationalDate,
      shift,
      previousShiftDate: prevShiftInfo.date,
      previousShift: prevShiftInfo.shift,
      status: nextStatus,
      revision: nextRevision,
      outgoing: nextOutgoing,
      incoming: nextIncoming,
      briefingSnapshot: onBuildSnapshot(),
      carriedForwardFlights: carriedForwardOut,
      pdfFilename: undefined,
      pdfBase64: undefined,
      pdfStoragePath: undefined,
      pdfSizeBytes: undefined,
      pdfSha256: undefined,
      pdfGeneratedAt: undefined,
      createdAt: handoverRecord?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    await briefingHandoverService.clearLocalPdf(docId);
    const saveRes = await briefingHandoverService.saveHandover(resetRecord);
    const summary = buildHandoverSummary(saveRes.record, saveRes.savedToDb);
    await onHandoverUpdated(saveRes.record, summary);

    if (target === 'both') {
      notify(
        `Handover reopened for Revision ${nextRevision}. Both Duty In-Charges must re-sign.`,
        'info'
      );
    } else {
      notify(
        `${target === 'outgoing' ? 'Outgoing' : 'Incoming'} Duty In-Charge sign-off undone.${
          wasSigned ? ` Reopened as Revision ${nextRevision}.` : ''
        }`,
        'info'
      );
    }
  };

  const renderSignerCard = (slot: SignSlot) => {
    const isOut = slot === 'outgoing';
    const signer = isOut ? effectiveOutgoing : effectiveIncoming;
    const otherSigner = isOut ? effectiveIncoming : effectiveOutgoing;
    const shiftBadge = isOut
      ? formatShiftBadge(prevShiftInfo.date, prevShiftInfo.shift)
      : formatShiftBadge(operationalDate, shift);
    const assignedNames = (isOut ? [...prevInCharges, ...prevSupervisors] : [...currentShiftInCharges, ...currentDutySupervisors])
      .filter(Boolean)
      .map((id) => activeStaff.find((s) => s.id === id)?.name)
      .filter(Boolean);
    const canSignThisSlot = canSignHandover && !signer && (!isHistoricalView || isAdmin);
    const isSelfSameAsOther =
      Boolean(otherSigner && user?.id && otherSigner.staffId === user.id) ||
      !isUserEligibleForSlot(slot);

    return (
      <div
        className={`rounded-2xl border p-5 sm:p-6 flex flex-col justify-between space-y-4 transition-all ${
          signer
            ? 'bg-emerald-500/5 border-emerald-500/35 shadow-sm'
            : 'bg-surface-dim border-outline'
        }`}
      >
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[9px] font-black uppercase tracking-[0.2em] text-on-surface-dim opacity-60">
                {isOut ? 'Handed Over By' : 'Received & Acknowledged By'}
              </div>
              <h4 className="text-xs sm:text-sm font-black uppercase tracking-wider text-on-surface mt-0.5">
                {isOut ? 'Outgoing Shift Duty In-Charge' : 'Incoming Shift Duty In-Charge'}
              </h4>
              <div className="text-[10px] font-bold text-primary mt-0.5">{shiftBadge}</div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {signer ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 text-[9px] font-black uppercase tracking-wider shrink-0">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Signed
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/30 text-[9px] font-black uppercase tracking-wider shrink-0">
                  <Clock className="w-3.5 h-3.5" /> Pending
                </span>
              )}
              {isAdmin && signer && (
                <button
                  type="button"
                  onClick={() => setUndoTarget(slot)}
                  title={`Admin: Undo ${isOut ? 'Outgoing' : 'Incoming'} sign-off`}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-rose-500/10 hover:bg-rose-500 hover:text-white text-rose-400 border border-rose-500/30 text-[9px] font-black uppercase tracking-wider transition-all cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Undo</span>
                </button>
              )}
            </div>
          </div>

          {!signer && assignedNames.length > 0 && (
            <div className="text-[10px] font-semibold text-on-surface-dim opacity-75 bg-surface px-3 py-2 rounded-xl border border-outline/60">
              <span className="uppercase tracking-wider font-black opacity-60 mr-1.5">Rostered:</span>
              {Array.from(new Set(assignedNames)).join(', ')}
            </div>
          )}

          {signer ? (
            <div className="space-y-3 pt-1">
              <div className="grid grid-cols-2 gap-2 text-[10px]">
                <div className="bg-surface px-3 py-2 rounded-xl border border-outline/60">
                  <div className="text-[8px] font-black uppercase tracking-widest opacity-50">Name</div>
                  <div className="font-black text-on-surface uppercase truncate mt-0.5">{signer.name}</div>
                </div>
                <div className="bg-surface px-3 py-2 rounded-xl border border-outline/60">
                  <div className="text-[8px] font-black uppercase tracking-widest opacity-50">RC No &amp; Role</div>
                  <div className="font-bold text-on-surface truncate mt-0.5">
                    {signer.employeeId || '—'} {signer.designation ? `• ${signer.designation}` : ''}
                  </div>
                </div>
              </div>

              <div className="h-20 rounded-xl bg-surface border border-emerald-500/25 px-4 py-2 flex items-center justify-center relative overflow-hidden">
                {signer.signatureDataUrl ? (
                  <img
                    src={signer.signatureDataUrl}
                    alt={`${signer.name} signature`}
                    className="max-h-16 max-w-full object-contain signature-ink-adaptive pointer-events-none select-none"
                  />
                ) : (
                  <span className="text-[10px] italic text-on-surface-dim opacity-50">Digitally Signed</span>
                )}
              </div>

              <div className="flex items-center justify-between text-[9px] font-bold text-on-surface-dim opacity-70">
                <span>Signed: {formatMvt(signer.signedAt)}</span>
                <span className="uppercase text-emerald-400 font-black">
                  {signer.verifiedVia === 'COUNTER_SIGN_PASSWORD'
                    ? 'Desk Verified'
                    : signer.verifiedVia === 'COUNTER_SIGN_CANVAS'
                    ? 'Desk Signed'
                    : 'Session Verified'}
                </span>
              </div>

              {signer.notes && (
                <div className="text-[10px] bg-surface px-3 py-2 rounded-xl border border-outline/50 text-on-surface-dim italic">
                  "{signer.notes}"
                </div>
              )}
            </div>
          ) : (
            <div className="py-5 px-4 rounded-xl border border-dashed border-outline text-center text-[10px] text-on-surface-dim opacity-65">
              {isOut
                ? 'Awaiting outgoing shift Duty In-Charge to confirm handover of operations, defects, and carried-forward flights.'
                : 'Awaiting incoming shift Duty In-Charge to acknowledge receipt of briefing and carried-forward flights.'}
            </div>
          )}
        </div>

        {canSignThisSlot && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-outline/40">
            {!isSelfSameAsOther ? (
              <button
                type="button"
                onClick={() => openSignModal(slot, 'self')}
                className="flex-1 min-w-[160px] py-2.5 px-4 rounded-xl kinetic-gradient text-white text-[10px] font-black uppercase tracking-wider flex items-center justify-center gap-2 hover:brightness-110 active:scale-[0.98] transition-all cursor-pointer shadow-sm"
              >
                <PenTool className="w-3.5 h-3.5" />
                <span>{isOut ? 'Sign as Outgoing In-Charge' : 'Acknowledge & Sign Off'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => openSignModal(slot, 'countersign')}
                className="flex-1 min-w-[160px] py-2.5 px-4 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-[10px] font-black uppercase tracking-wider flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer shadow-sm"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Counter-Sign on Desk</span>
              </button>
            )}

            {!isSelfSameAsOther && (
              <button
                type="button"
                onClick={() => openSignModal(slot, 'countersign')}
                title="Allow another Duty In-Charge present at this desk to counter-sign"
                className="py-2.5 px-3 rounded-xl bg-surface hover:bg-surface-container border border-outline text-on-surface-dim hover:text-on-surface text-[9px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Desk Sign</span>
              </button>
            )}

            <button
              type="button"
              disabled={isNotifyingCounterpart}
              onClick={() => handleNotifyCounterpart(slot)}
              title={`Notify ${isOut ? 'Outgoing' : 'Incoming'} Duty In-Charges to sign on their device`}
              className="py-2.5 px-3 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-amber-400 text-[9px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer"
            >
              <Bell className="w-3.5 h-3.5" />
              <span>Notify</span>
            </button>
          </div>
        )}
      </div>
    );
  };

  const modalOtherSigner = signingSlot === 'outgoing' ? effectiveIncoming : effectiveOutgoing;
  const modalCandidates = useMemo(() => {
    if (!signingSlot) return [];
    const base = signingSlot === 'outgoing' ? outgoingOptions : incomingOptions;
    return base.filter((opt) => !modalOtherSigner || opt.staff.id !== modalOtherSigner.staffId);
  }, [signingSlot, outgoingOptions, incomingOptions, modalOtherSigner]);

  return (
    <div className="card-premium p-5 sm:p-8 space-y-6 relative z-10 border border-outline hover-glow-primary">
      {/* Header & Progress Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-outline pb-5">
        <div className="flex items-center gap-4">
          <div
            className={`p-3.5 rounded-2xl shrink-0 flex items-center justify-center ${
              effectiveStatus === 'SIGNED'
                ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                : 'badge-custom-primary'
            }`}
          >
            {effectiveStatus === 'SIGNED' ? (
              <FileCheck2 className="w-6 h-6" />
            ) : (
              <ShieldCheck className="w-6 h-6" />
            )}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-xs sm:text-sm font-black uppercase tracking-[0.22em] text-on-surface">
                Shift Handover Sign-Off &amp; PDF Archive
              </h3>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest border ${
                  effectiveStatus === 'SIGNED'
                    ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                    : effectiveStatus === 'DRAFT'
                    ? 'bg-slate-500/10 text-on-surface-dim border-outline'
                    : 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                }`}
              >
                {effectiveStatus === 'SIGNED'
                  ? `SIGNED & ARCHIVED (REV ${effectiveRevision})`
                  : effectiveStatus === 'PENDING_INCOMING'
                  ? 'AWAITING INCOMING IN-CHARGE'
                  : effectiveStatus === 'PENDING_OUTGOING'
                  ? 'AWAITING OUTGOING IN-CHARGE'
                  : 'AWAITING DUAL SIGN-OFF'}
              </span>
            </div>
            <p className="text-[10px] text-on-surface-dim opacity-65 mt-1">
              Requires sign-off from one Outgoing ({prevShiftInfo.shift}) and one Incoming ({shift}) Duty In-Charge. Signed PDF is automatically saved to the database.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handlePrintSheet}
            className="px-3.5 py-2 rounded-xl bg-surface-dim hover:bg-surface-container border border-outline text-on-surface-dim hover:text-on-surface text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print Sheet</span>
          </button>
          <button
            type="button"
            onClick={onOpenArchive}
            className="px-3.5 py-2 rounded-xl bg-primary/10 hover:bg-primary/20 border border-primary/30 text-primary text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer"
          >
            <Archive className="w-3.5 h-3.5" />
            <span>Signed Archive</span>
          </button>
        </div>
      </div>

      {/* Migration notice if DB table is not created yet */}
      {isHandoversTableUnavailable() && (
        <div className="flex items-start gap-3 p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-[11px]">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
          <div>
            <span className="font-black uppercase tracking-wider">Database Migration Pending: </span>
            Run <code className="font-mono text-amber-200">migrations/20261220_shift_briefing_handover_and_carryover.sql</code> in Supabase SQL Editor to persist signed PDF copies centrally. Handovers are safely cached locally in IndexedDB meanwhile.
          </div>
        </div>
      )}

      {/* Dual Sign-Off Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {renderSignerCard('outgoing')}
        {renderSignerCard('incoming')}
      </div>

      {/* Archived Signed PDF Bar */}
      {effectiveStatus === 'SIGNED' && (
        <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/35 p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center justify-center shrink-0">
              <FileCheck2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-black uppercase tracking-wider text-emerald-400">
                  Signed Briefing Sheet PDF Archived
                </span>
                <span className="px-2 py-0.5 rounded-full text-[8.5px] font-black uppercase tracking-widest bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                  {effectiveSavedToDb ? 'SAVED IN DATABASE' : 'CACHED LOCALLY'}
                </span>
              </div>
              <div className="text-[10px] text-on-surface-dim mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono">
                <span className="truncate">{effectiveFilename || `MACL_ShiftBriefing_${operationalDate}_${shift}.pdf`}</span>
                {effectiveSizeBytes && <span>• {Math.max(1, Math.round(effectiveSizeBytes / 1024))} KB</span>}
                {effectiveSha256 && <span>• SHA-256: {effectiveSha256.slice(0, 14)}…</span>}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isLoadingPdf}
              onClick={handlePreviewPdf}
              className="px-3.5 py-2.5 rounded-xl bg-surface hover:bg-surface-container border border-outline text-on-surface text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer"
            >
              {isLoadingPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Eye className="w-3.5 h-3.5" />}
              <span>Preview PDF</span>
            </button>
            <button
              type="button"
              disabled={isLoadingPdf}
              onClick={handleDownloadPdf}
              className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer shadow-sm"
            >
              {isLoadingPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              <span>Download Signed PDF</span>
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={() => setUndoTarget('both')}
                className="px-3 py-2.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-400 text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer"
                title="Admin only: undo signed handover and issue a new revision"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Undo Signed</span>
              </button>
            )}
          </div>
        </div>
      )}

      {!canSignHandover && effectiveStatus !== 'SIGNED' && (
        <div className="flex items-center gap-2 text-[10px] font-bold text-on-surface-dim opacity-65 pt-1">
          <Lock className="w-3.5 h-3.5 text-amber-400" />
          <span>Only Shift In-Charges, Duty Supervisors, or Admins can sign off shift handovers.</span>
        </div>
      )}

      {/* ─── Sign-Off Modal ─────────────────────────────────────────────────────── */}
      {signingSlot &&
        createPortal(
          <div className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-5">
            <div
              className="absolute inset-0 bg-surface-lowest/75 backdrop-blur-md"
              onClick={() => !isSubmitting && setSigningSlot(null)}
            />
            <div className="card-premium p-5 sm:p-7 max-w-2xl w-full max-h-[92dvh] overflow-y-auto relative z-10 border border-outline shadow-2xl space-y-5 custom-scrollbar">
              <div className="flex items-start justify-between gap-3 border-b border-outline pb-4">
                <div>
                  <span className="text-[9px] font-black uppercase tracking-[0.2em] text-primary">
                    {signingSlot === 'outgoing'
                      ? `Outgoing Shift Handover • ${formatShiftBadge(prevShiftInfo.date, prevShiftInfo.shift)}`
                      : `Incoming Shift Acknowledgment • ${formatShiftBadge(operationalDate, shift)}`}
                  </span>
                  <h2 className="text-base sm:text-lg font-black uppercase tracking-wider text-on-surface mt-1">
                    {signingSlot === 'outgoing'
                      ? 'Outgoing Duty In-Charge Sign-Off'
                      : 'Incoming Duty In-Charge Sign-Off'}
                  </h2>
                </div>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setSigningSlot(null)}
                  className="p-2 rounded-lg hover:bg-surface-container border border-outline/60 text-on-surface-dim cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2 bg-surface-dim p-1 rounded-xl border border-outline">
                <button
                  type="button"
                  disabled={
                    Boolean(modalOtherSigner && user?.id && modalOtherSigner.staffId === user.id) ||
                    (signingSlot ? !isUserEligibleForSlot(signingSlot) : false)
                  }
                  onClick={() => handleSwitchMode('self')}
                  className={`py-2 px-3 rounded-lg text-[10px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    signMode === 'self'
                      ? 'kinetic-gradient text-white shadow-sm'
                      : 'text-on-surface-dim hover:text-on-surface'
                  }`}
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>Sign With My Account</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchMode('countersign')}
                  className={`py-2 px-3 rounded-lg text-[10px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                    signMode === 'countersign'
                      ? 'bg-sky-600 text-white shadow-sm'
                      : 'text-on-surface-dim hover:text-on-surface'
                  }`}
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Desk Counter-Sign</span>
                </button>
              </div>

              {modalOtherSigner && user?.id && modalOtherSigner.staffId === user.id && (
                <div className="p-3 rounded-xl bg-sky-500/10 border border-sky-500/30 text-[10px] font-bold text-sky-300">
                  You already signed the {signingSlot === 'outgoing' ? 'Incoming' : 'Outgoing'} slot. Select the counterpart Duty In-Charge below to counter-sign on this desk, or notify them to sign on their own device.
                </div>
              )}

              {signMode === 'countersign' && (
                <div className="p-4 rounded-2xl bg-surface-dim border border-outline space-y-3">
                  <div>
                    <label className="block text-[9px] font-black uppercase tracking-[0.2em] text-on-surface-dim opacity-65 mb-1.5">
                      Select {signingSlot === 'outgoing' ? 'Outgoing' : 'Incoming'} Duty In-Charge *
                    </label>
                    <select
                      value={selectedCounterSignerId}
                      onChange={(e) => handleSelectCounterSigner(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-outline text-xs font-bold text-on-surface outline-none focus:border-primary"
                    >
                      <option value="">-- Choose Duty In-Charge --</option>
                      {modalCandidates.map((opt) => (
                        <option key={opt.staff.id} value={opt.staff.id}>
                          {opt.staff.name} ({opt.staff.employeeId || opt.staff.role})
                          {opt.isAssignedToShift ? ` ★ ${opt.shiftRoleLabel}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  {!counterVerified && (
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="password"
                        value={counterPassword}
                        onChange={(e) => setCounterPassword(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleVerifyCounterPassword();
                        }}
                        placeholder="Enter Duty In-Charge FMS Password to verify"
                        className="flex-1 px-3.5 py-2.5 rounded-xl bg-surface border border-outline text-xs font-bold text-on-surface outline-none focus:border-primary"
                      />
                      <button
                        type="button"
                        disabled={isVerifyingPassword || !selectedCounterSignerId}
                        onClick={handleVerifyCounterPassword}
                        className="px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-[10px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                      >
                        {isVerifyingPassword ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <KeyRound className="w-3.5 h-3.5" />
                        )}
                        <span>Verify Credentials</span>
                      </button>
                    </div>
                  )}

                  {counterVerified && (
                    <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-wider text-emerald-400">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        {counterRpcMissing
                          ? 'Desk Signature Mode Enabled — Sign on Pad Below'
                          : 'Credentials Verified — Signature Unlocked'}
                      </span>
                    </div>
                  )}

                  {verifyError && (
                    <div className="text-[10px] font-bold text-amber-400">{verifyError}</div>
                  )}
                </div>
              )}

              {(signMode === 'self' || counterVerified) && (
                <SignatureAcknowledgment
                  signerName={signerName}
                  onSignerNameChange={setSignerName}
                  signerDesignation={signerDesignation}
                  onSignerDesignationChange={setSignerDesignation}
                  signatureDataUrl={signatureDataUrl}
                  onSignatureChange={setSignatureDataUrl}
                  lockSignerInfo={true}
                  required={true}
                  staffSignerId={
                    signMode === 'self' && myVaultSignature ? user?.id : undefined
                  }
                  title={
                    signingSlot === 'outgoing'
                      ? 'Outgoing Shift Handover Certification'
                      : 'Incoming Shift Handover Acknowledgment'
                  }
                  subtitle={`MACL Fuel Services • ${operationalDate} • ${shift} Shift`}
                  declarationText={
                    signingSlot === 'outgoing'
                      ? `I hereby certify that all ${prevShiftInfo.shift} Shift operational updates, fleet/QC readiness statuses, safety points, and ${carriedForwardOut.length} carried-forward flight(s) have been accurately briefed and handed over to the incoming ${shift} Shift.`
                      : `I hereby acknowledge and accept handover of the ${shift} Shift briefing, staffing roster, fleet status, task remarks, and all carried-forward flights from the outgoing ${prevShiftInfo.shift} Shift.`
                  }
                />
              )}

              <div>
                <label className="block text-[9px] font-black uppercase tracking-[0.2em] text-on-surface-dim opacity-65 mb-1.5">
                  Handover / Acknowledgment Remarks (Optional)
                </label>
                <textarea
                  value={handoverNotes}
                  onChange={(e) => setHandoverNotes(e.target.value)}
                  rows={2}
                  placeholder={
                    signingSlot === 'outgoing'
                      ? 'e.g., RF-04 awaiting brake inspection; EK653 delayed to 16:40 carried forward...'
                      : 'e.g., Briefing received and acknowledged with all crew briefed...'
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl bg-surface-dim border border-outline text-xs font-semibold text-on-surface outline-none focus:border-primary resize-none"
                />
              </div>

              <label className="flex items-start gap-2.5 cursor-pointer select-none p-3 rounded-xl bg-surface-dim border border-outline/70">
                <input
                  type="checkbox"
                  checked={declarationChecked}
                  onChange={(e) => setDeclarationChecked(e.target.checked)}
                  className="mt-0.5 accent-sky-500 w-4 h-4 cursor-pointer"
                />
                <span className="text-[11px] font-bold text-on-surface-dim">
                  I confirm my identity and authorize this digital signature to be permanently embedded in the official Shift Briefing &amp; Handover PDF archived in the database.
                </span>
              </label>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-outline">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setSigningSlot(null)}
                  className="px-5 py-2.5 rounded-xl border border-outline text-[10px] font-black uppercase tracking-wider text-on-surface-dim hover:bg-surface-dim cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={
                    isSubmitting ||
                    !declarationChecked ||
                    !signatureDataUrl ||
                    (signMode === 'countersign' && !counterVerified)
                  }
                  onClick={handleConfirmSignOff}
                  className="btn-command px-6 py-2.5 rounded-xl text-white text-[10px] font-black uppercase tracking-wider flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>
                        {modalOtherSigner ? 'Generating & Archiving PDF...' : 'Saving Sign-Off...'}
                      </span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-4 h-4" />
                      <span>
                        {modalOtherSigner
                          ? 'Complete Handover & Save PDF to DB'
                          : 'Confirm & Record Sign-Off'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

              {/* ─── Admin Undo Sign-Off Confirmation Modal ──────────────────────── */}
      {(undoTarget || isReopenConfirmOpen) &&
        createPortal(
          <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
            <div
              className="absolute inset-0 bg-surface-lowest/75 backdrop-blur-md"
              onClick={() => {
                setUndoTarget(null);
                setIsReopenConfirmOpen(false);
              }}
            />
            <div className="card-premium p-6 max-w-md w-full relative z-10 border border-outline space-y-4">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-rose-500/15 text-rose-400 border border-rose-500/30">
                  <RotateCcw className="w-5 h-5" />
                </div>
                <h3 className="text-sm font-black uppercase tracking-wider text-on-surface">
                  {undoTarget === 'outgoing'
                    ? 'Undo Outgoing Sign-Off?'
                    : undoTarget === 'incoming'
                    ? 'Undo Incoming Sign-Off?'
                    : 'Undo Signed Handover?'}
                </h3>
              </div>
              <p className="text-xs text-on-surface-dim leading-relaxed">
                {undoTarget === 'outgoing' || undoTarget === 'incoming' ? (
                  <>
                    This will remove the{' '}
                    <strong>{undoTarget === 'outgoing' ? 'Outgoing' : 'Incoming'} Duty In-Charge</strong>{' '}
                    signature{effectiveStatus === 'SIGNED' ? ` and clear the archived PDF (reopening as Revision ${effectiveRevision + 1})` : ''}. The other signature will remain intact.
                  </>
                ) : (
                  <>
                    This will increment the document to <strong>Revision {effectiveRevision + 1}</strong>, clear the archived PDF, and remove both signatures so Outgoing and Incoming Duty In-Charges can re-sign.
                  </>
                )}
              </p>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setUndoTarget(null);
                    setIsReopenConfirmOpen(false);
                  }}
                  className="px-4 py-2 rounded-xl border border-outline text-[10px] font-black uppercase tracking-wider cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handleAdminUndoSign(undoTarget || 'both')}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-[10px] font-black uppercase tracking-wider cursor-pointer"
                >
                  {undoTarget === 'outgoing'
                    ? 'Undo Outgoing Sign'
                    : undoTarget === 'incoming'
                    ? 'Undo Incoming Sign'
                    : `Yes, Undo & Reopen Rev ${effectiveRevision + 1}`}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
