import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Award,
  Beaker,
  CheckCircle2,
  Clock,
  Droplets,
  Eye,
  FileText,
  Pencil,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Truck,
  X,
  XCircle,
} from 'lucide-react';
import {
  QcEquipmentCheck,
  QcSamplingLog,
  StaffMember,
  User,
} from '../../types';
import { SignatureAcknowledgment } from '../SignatureAcknowledgment';
import { qcPdfService } from '../../services/qcPdfService';
import { serverTimeService } from '../../services/serverTimeService';
import { haptic } from '../../utils/haptics';

export type ReviewQueueTab = 'rf-daily' | 'hd-daily' | 'rf-sampling' | 'hd-sampling';

interface QcReviewDeskProps {
  operationalDate: string;
  user: User;
  staffList: StaffMember[];
  canReview: boolean;
  isAdmin?: boolean;
  equipmentChecks: QcEquipmentCheck[];
  samplingLogs: QcSamplingLog[];
  initialQueue?: ReviewQueueTab;
  onReviewEquipmentCheck: (
    check: QcEquipmentCheck,
    decision: 'APPROVED' | 'REJECTED',
    reviewerMeta: { name: string; rc: string; role: string; signature: string; notes: string }
  ) => Promise<void>;
  onReviewSamplingLog: (
    log: QcSamplingLog,
    decision: 'APPROVED' | 'REJECTED',
    reviewerMeta: { name: string; rc: string; role: string; signature: string; notes: string }
  ) => Promise<void>;
  onStampQcUnitEquipment?: (check: QcEquipmentCheck) => Promise<void>;
  onStampQcUnitSampling?: (log: QcSamplingLog) => Promise<void>;
  onAdminEditEquipment?: (check: QcEquipmentCheck) => void;
  onAdminEditSampling?: (log: QcSamplingLog) => void;
  onAdminDeleteEquipment?: (check: QcEquipmentCheck) => Promise<void>;
  onAdminDeleteSampling?: (log: QcSamplingLog) => Promise<void>;
  notify: (msg: string, type?: 'success' | 'error' | 'warning' | 'info') => void;
}

export const QcReviewDesk: React.FC<QcReviewDeskProps> = ({
  operationalDate,
  user,
  staffList,
  canReview,
  isAdmin = false,
  equipmentChecks,
  samplingLogs,
  initialQueue = 'rf-daily',
  onReviewEquipmentCheck,
  onReviewSamplingLog,
  onStampQcUnitEquipment,
  onStampQcUnitSampling,
  onAdminEditEquipment,
  onAdminEditSampling,
  onAdminDeleteEquipment,
  onAdminDeleteSampling,
  notify,
}) => {
  const [queueTab, setQueueTab] = useState<ReviewQueueTab>(initialQueue);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'SUBMITTED' | 'APPROVED' | 'REJECTED'>('ALL');
  const [inspectingEq, setInspectingEq] = useState<QcEquipmentCheck | null>(null);
  const [inspectingSampling, setInspectingSampling] = useState<QcSamplingLog | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const currentStaff = useMemo(
    () => staffList.find((s) => s.id === user.id || s.name.toLowerCase() === user.name.toLowerCase()),
    [staffList, user.id, user.name]
  );

  const [reviewerName, setReviewerName] = useState(user.name || '');
  const [reviewerRc, setReviewerRc] = useState(currentStaff?.employeeId || '');
  const [reviewerRole, setReviewerRole] = useState(user.designation || String(user.role).replace(/_/g, ' '));
  const [reviewerSig, setReviewerSig] = useState<string | null>(null);
  const [reviewNotes, setReviewNotes] = useState('');
  const [isSubmittingReview, setIsSubmittingReview] = useState(false);

  const dayEqChecks = useMemo(
    () => equipmentChecks.filter((c) => c.operationalDate === operationalDate && c.status !== 'DRAFT'),
    [equipmentChecks, operationalDate]
  );
  const daySamplingLogs = useMemo(
    () => samplingLogs.filter((l) => l.operationalDate === operationalDate && l.status !== 'DRAFT'),
    [samplingLogs, operationalDate]
  );

  const rfChecks = useMemo(() => dayEqChecks.filter((c) => c.equipmentCategory === 'RF'), [dayEqChecks]);
  const hdChecks = useMemo(() => dayEqChecks.filter((c) => c.equipmentCategory === 'HD'), [dayEqChecks]);
  const officerSampling = useMemo(
    () => daySamplingLogs.filter((l) => l.formType === 'RF_OFFICER_O003I'),
    [daySamplingLogs]
  );
  const hdSampling = useMemo(
    () => daySamplingLogs.filter((l) => l.formType === 'HD_OPERATOR_O003'),
    [daySamplingLogs]
  );

  const pendingCounts = {
    'rf-daily': rfChecks.filter((c) => c.status === 'SUBMITTED').length,
    'hd-daily': hdChecks.filter((c) => c.status === 'SUBMITTED').length,
    'rf-sampling': officerSampling.filter((l) => l.status === 'SUBMITTED').length,
    'hd-sampling': hdSampling.filter((l) => l.status === 'SUBMITTED').length,
  };

  const openEqModal = (check: QcEquipmentCheck) => {
    setInspectingEq(check);
    setInspectingSampling(null);
    setReviewerName(check.reviewedByName || user.name || '');
    setReviewerRc(check.reviewedByRc || currentStaff?.employeeId || '');
    setReviewerRole(check.reviewedByRole || user.designation || 'Shift Incharge / Duty Supervisor');
    setReviewerSig(check.reviewedBySignature || null);
    setReviewNotes(check.reviewNotes || '');
  };

  const openSamplingModal = (log: QcSamplingLog) => {
    setInspectingSampling(log);
    setInspectingEq(null);
    setReviewerName(log.reviewedByName || user.name || '');
    setReviewerRc(log.reviewedByRc || currentStaff?.employeeId || '');
    setReviewerRole(log.reviewedByRole || user.designation || 'Duty Incharge / Supervisor');
    setReviewerSig(log.reviewedBySignature || null);
    setReviewNotes(log.reviewNotes || '');
  };

  const submitDecision = async (decision: 'APPROVED' | 'REJECTED') => {
    if (!canReview) {
      notify('Only Supervisors, Duty Incharges, ITP Managers, or Admins can review QC forms.', 'error');
      return;
    }
    if (decision === 'REJECTED' && !reviewNotes.trim()) {
      notify('Please provide correction notes explaining why this form is being returned.', 'warning');
      return;
    }
    if (decision === 'APPROVED' && !reviewerSig) {
      notify('Please sign digitally to approve and certify this QC form.', 'warning');
      return;
    }

    setIsSubmittingReview(true);
    try {
      const meta = {
        name: reviewerName.trim() || user.name,
        rc: reviewerRc.trim() || currentStaff?.employeeId || '',
        role: reviewerRole.trim() || 'Duty Incharge',
        signature: reviewerSig || '',
        notes: reviewNotes.trim(),
      };
      if (inspectingEq) {
        await onReviewEquipmentCheck(inspectingEq, decision, meta);
        setInspectingEq(null);
      } else if (inspectingSampling) {
        await onReviewSamplingLog(inspectingSampling, decision, meta);
        setInspectingSampling(null);
      }
      haptic(decision === 'APPROVED' ? 'SUCCESS' : 'WARNING');
    } finally {
      setIsSubmittingReview(false);
    }
  };

  const filteredEqList = (queueTab === 'rf-daily' ? rfChecks : hdChecks).filter(
    (c) => statusFilter === 'ALL' || c.status === statusFilter
  );
  const filteredSamplingList = (queueTab === 'rf-sampling' ? officerSampling : hdSampling).filter(
    (l) => statusFilter === 'ALL' || l.status === statusFilter
  );

  const statusPill = (status: string) => {
    switch (status) {
      case 'APPROVED':
        return 'bg-success/15 text-success border-success/30';
      case 'SUBMITTED':
        return 'bg-amber-500/15 text-amber-400 border-amber-500/30';
      case 'REJECTED':
        return 'bg-error/15 text-error border-error/30';
      default:
        return 'bg-surface-dim text-on-surface-dim border-outline';
    }
  };

  const formatTimeShort = (iso?: string) => {
    if (!iso) return '—';
    try {
      const p = serverTimeService.getMaldivesParts(new Date(iso).getTime());
      return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')} MVT`;
    } catch {
      return iso;
    }
  };

  return (
    <div className="space-y-6">
      {/* 4 Separate Review Queues Header */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        {(
          [
            {
              id: 'rf-daily',
              title: 'RF Daily Checks',
              sub: 'OM-001 • Refueller Operators',
              icon: Truck,
              count: rfChecks.length,
              pending: pendingCounts['rf-daily'],
              accent: 'text-sky-400 bg-sky-500/10 border-sky-400/30',
            },
            {
              id: 'hd-daily',
              title: 'HD Daily Checks',
              sub: 'OM-001 • Hydrant Operators',
              icon: Droplets,
              count: hdChecks.length,
              pending: pendingCounts['hd-daily'],
              accent: 'text-amber-400 bg-amber-500/10 border-amber-400/30',
            },
            {
              id: 'rf-sampling',
              title: 'RF Sampling QC',
              sub: 'O-003-I • Refueller Drains',
              icon: Beaker,
              count: officerSampling.length,
              pending: pendingCounts['rf-sampling'],
              accent: 'text-cyan-400 bg-cyan-500/10 border-cyan-400/30',
            },
            {
              id: 'hd-sampling',
              title: 'HD Sampling QC',
              sub: 'O-003 • Jet A-1 Dispenser',
              icon: ShieldCheck,
              count: hdSampling.length,
              pending: pendingCounts['hd-sampling'],
              accent: 'text-emerald-400 bg-emerald-500/10 border-emerald-400/30',
            },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = queueTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                haptic('TAP');
                setQueueTab(tab.id);
              }}
              className={`p-4 rounded-2xl border text-left transition-all cursor-pointer ${
                active
                  ? 'bg-surface-lowest border-primary shadow-premium ring-1 ring-primary/30'
                  : 'bg-surface-dim/50 border-outline hover:border-primary/30'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className={`p-2 rounded-xl border ${tab.accent}`}>
                  <Icon className="w-4 h-4" />
                </div>
                {tab.pending > 0 ? (
                  <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-amber-500 text-white animate-pulse">
                    {tab.pending} Pending
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-surface-lowest text-on-surface-dim border border-outline">
                    {tab.count} Total
                  </span>
                )}
              </div>
              <div className="mt-3">
                <div className="text-xs font-[900] uppercase tracking-wider text-on-surface">{tab.title}</div>
                <div className="text-[10px] font-bold text-on-surface-dim opacity-60 mt-0.5">{tab.sub}</div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Filter Bar — Color-coded status filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-surface-dim/60 p-3.5 rounded-2xl border border-outline">
        <div className="flex items-center gap-2 flex-wrap">
          {(['ALL', 'SUBMITTED', 'APPROVED', 'REJECTED'] as const).map((st) => {
            const active = statusFilter === st;
            const cls =
              st === 'SUBMITTED'
                ? active
                  ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-white border-amber-400/50 shadow-sm'
                  : 'bg-amber-500/10 text-amber-400 border-amber-500/30 hover:bg-amber-500/20'
                : st === 'APPROVED'
                ? active
                  ? 'bg-gradient-to-r from-emerald-500 to-green-600 text-white border-emerald-400/50 shadow-sm'
                  : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/20'
                : st === 'REJECTED'
                ? active
                  ? 'bg-gradient-to-r from-rose-500 to-red-600 text-white border-rose-400/50 shadow-sm'
                  : 'bg-error/10 text-error border-error/30 hover:bg-error/20'
                : active
                ? 'kinetic-gradient text-white border-transparent shadow-sm'
                : 'bg-surface-lowest text-on-surface-dim border-outline hover:text-on-surface';

            return (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3.5 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider border transition-all cursor-pointer ${cls}`}
              >
                {st === 'SUBMITTED' ? 'Pending Review' : st}
              </button>
            );
          })}
        </div>

        <div className="text-[10px] font-black uppercase tracking-widest text-on-surface-dim opacity-60">
          Separate RF &amp; HD Duty Incharge Sign-Off • {operationalDate}
        </div>
      </div>

      {/* Queue List */}
      {(queueTab === 'rf-daily' || queueTab === 'hd-daily') ? (
        filteredEqList.length === 0 ? (
          <div className="card-premium p-10 text-center border border-outline space-y-2">
            <CheckCircle2 className="w-10 h-10 text-success/40 mx-auto" />
            <div className="text-sm font-black uppercase tracking-wider text-on-surface">
              No {queueTab === 'rf-daily' ? 'RF' : 'HD'} Daily Check submissions in this filter
            </div>
            <p className="text-xs text-on-surface-dim opacity-60">
              Submitted OM-001 forms from {queueTab === 'rf-daily' ? 'Refueller Operators' : 'HD Operators'} for {operationalDate} appear here automatically.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredEqList.map((check) => (
              <div
                key={check.id}
                className={`card-premium p-5 border transition-all space-y-4 ${
                  check.defectCount > 0 ? 'border-error/40 bg-error/[0.02]' : 'border-outline'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xl font-[900] text-on-surface italic">{check.equipmentId}</span>
                      <span className="px-2 py-0.5 rounded-lg text-[9px] font-black uppercase bg-primary/10 text-primary border border-primary/20">
                        OM-001 • {check.shift}
                      </span>
                      <span className={`px-2 py-0.5 rounded-lg text-[9px] font-black uppercase border ${statusPill(check.status)}`}>
                        {check.status === 'SUBMITTED' ? 'PENDING REVIEW' : check.status}
                      </span>
                    </div>
                    <div className="text-[11px] font-bold text-on-surface-dim mt-1">
                      Filled by: <span className="text-on-surface">{check.checkedByName || '—'}</span> ({check.checkedByRc || 'N/A'}) • {formatTimeShort(check.checkedAt)}
                    </div>
                  </div>
                  {check.defectCount > 0 ? (
                    <span className="px-2.5 py-1 rounded-xl text-[10px] font-black uppercase bg-error/15 text-error border border-error/30 flex items-center gap-1 shrink-0">
                      <AlertTriangle className="w-3.5 h-3.5" /> {check.defectCount} Defect(s)
                    </span>
                  ) : (
                    <span className="px-2.5 py-1 rounded-xl text-[10px] font-black uppercase bg-success/15 text-success border border-success/30 shrink-0">
                      All OK
                    </span>
                  )}
                </div>

                {check.defectSummary && (
                  <div className="p-3 rounded-xl bg-error/10 border border-error/25 text-xs font-semibold text-error">
                    <strong>Defects:</strong> {check.defectSummary}
                  </div>
                )}

                {check.reviewedByName && (
                  <div className="text-[11px] font-bold text-on-surface-dim border-t border-outline/40 pt-2.5 flex items-center justify-between">
                    <span>
                      Reviewed by: <strong className="text-on-surface">{check.reviewedByName}</strong> ({formatTimeShort(check.reviewedAt)})
                    </span>
                    {check.qcUnitReviewedBy && (
                      <span className="text-[9px] font-black text-primary uppercase">QC Unit ✓</span>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  {isAdmin && onAdminEditEquipment && (
                    <button
                      type="button"
                      onClick={() => onAdminEditEquipment(check)}
                      className="px-3 py-2 rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/30 hover:bg-amber-500 hover:text-white text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer"
                      title="Admin Edit"
                    >
                      <Pencil className="w-3.5 h-3.5" /> Edit
                    </button>
                  )}
                  {isAdmin && onAdminDeleteEquipment && (
                    confirmDeleteId === check.id ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={async () => {
                            await onAdminDeleteEquipment(check);
                            setConfirmDeleteId(null);
                          }}
                          className="px-2.5 py-2 rounded-xl bg-error text-white text-[10px] font-black uppercase cursor-pointer"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2.5 py-2 rounded-xl bg-surface-dim border border-outline text-[10px] font-black uppercase text-on-surface-dim cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(check.id)}
                        className="p-2 rounded-xl bg-error/10 text-error border border-error/30 hover:bg-error hover:text-white transition-all cursor-pointer"
                        title="Admin Delete"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )
                  )}
                  <button
                    type="button"
                    onClick={() => qcPdfService.printOm001(check)}
                    className="px-3 py-2 rounded-xl bg-surface-dim border border-outline hover:border-primary text-[10px] font-black uppercase tracking-wider text-on-surface flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5" /> PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => openEqModal(check)}
                    className="px-4 py-2 rounded-xl kinetic-gradient text-white text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 cursor-pointer shadow-sm"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>{check.status === 'SUBMITTED' && canReview ? 'Review & Sign Off' : 'Inspect Log'}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )
      ) : filteredSamplingList.length === 0 ? (
        <div className="card-premium p-10 text-center border border-outline space-y-2">
          <CheckCircle2 className="w-10 h-10 text-success/40 mx-auto" />
          <div className="text-sm font-black uppercase tracking-wider text-on-surface">
            No {queueTab === 'rf-sampling' ? 'Officer O-003-I' : 'HD Operator O-003'} sampling submissions in this filter
          </div>
          <p className="text-xs text-on-surface-dim opacity-60">
            Submitted fuel sampling QC logs for {operationalDate} appear here for Duty Incharge sign-off.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredSamplingList.map((log) => (
            <div
              key={log.id}
              className={`card-premium p-5 border transition-all space-y-4 ${
                log.overallResult === 'FAILED_HOLD' ? 'border-error/40 bg-error/[0.02]' : 'border-outline'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xl font-[900] text-on-surface italic">{log.equipmentId}</span>
                    <span className="px-2 py-0.5 rounded-lg text-[9px] font-black uppercase bg-slate-900 text-white">
                      {log.formNumber} • Code {log.checkCode}
                    </span>
                    <span className={`px-2 py-0.5 rounded-lg text-[9px] font-black uppercase border ${statusPill(log.status)}`}>
                      {log.status === 'SUBMITTED' ? 'PENDING REVIEW' : log.status}
                    </span>
                  </div>
                  <div className="text-[11px] font-bold text-on-surface-dim mt-1">
                    Done by: <span className="text-on-surface">{log.doneByName || '—'}</span> ({log.doneByRc || 'N/A'}) • {log.checkTime} MVT
                  </div>
                </div>

                <span
                  className={`px-2.5 py-1 rounded-xl text-[10px] font-black uppercase border shrink-0 ${
                    log.overallResult === 'FAILED_HOLD'
                      ? 'bg-error/15 text-error border-error/30'
                      : log.overallResult === 'REFLUSHED_PASS'
                      ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                      : 'bg-success/15 text-success border-success/30'
                  }`}
                >
                  {log.overallResult === 'FAILED_HOLD' ? 'HOLD / FAIL' : 'C&B PASS'}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 text-[10px] font-bold bg-surface-dim/60 p-3 rounded-xl border border-outline/40">
                <div>
                  <span className="opacity-50 uppercase block text-[8.5px]">Density Obs / 15°C</span>
                  <span className="text-on-surface font-mono">
                    {log.observedDensity ?? '—'} / {log.densityAt15C ?? '—'}
                  </span>
                </div>
                <div>
                  <span className="opacity-50 uppercase block text-[8.5px]">Temp °C</span>
                  <span className="text-on-surface font-mono">{log.observedTempC ?? '—'}°C</span>
                </div>
                <div>
                  <span className="opacity-50 uppercase block text-[8.5px]">
                    {log.formNumber === 'O-003' ? 'Conductivity' : 'Drains'}
                  </span>
                  <span className="text-on-surface font-mono">
                    {log.formNumber === 'O-003'
                      ? `${log.conductivityCu ?? '—'} CU`
                      : `${log.tankDrain?.applicable ? 'Tank' : ''}${log.tankDrain?.applicable && log.filterDrain?.applicable ? '+' : ''}${log.filterDrain?.applicable ? 'Filter' : ''}`}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                {isAdmin && onAdminEditSampling && (
                  <button
                    type="button"
                    onClick={() => onAdminEditSampling(log)}
                    className="px-3 py-2 rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/30 hover:bg-amber-500 hover:text-white text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer"
                    title="Admin Edit"
                  >
                    <Pencil className="w-3.5 h-3.5" /> Edit
                  </button>
                )}
                {isAdmin && onAdminDeleteSampling && (
                  confirmDeleteId === log.id ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          await onAdminDeleteSampling(log);
                          setConfirmDeleteId(null);
                        }}
                        className="px-2.5 py-2 rounded-xl bg-error text-white text-[10px] font-black uppercase cursor-pointer"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2.5 py-2 rounded-xl bg-surface-dim border border-outline text-[10px] font-black uppercase text-on-surface-dim cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(log.id)}
                      className="p-2 rounded-xl bg-error/10 text-error border border-error/30 hover:bg-error hover:text-white transition-all cursor-pointer"
                      title="Admin Delete"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (log.formType === 'RF_OFFICER_O003I') {
                      qcPdfService.printO003I(officerSampling, operationalDate, log.qcUnitReviewedBy);
                    } else {
                      qcPdfService.printO003Monthly(log.equipmentId, log.monthKey, samplingLogs);
                    }
                  }}
                  className="px-3 py-2 rounded-xl bg-surface-dim border border-outline hover:border-primary text-[10px] font-black uppercase tracking-wider text-on-surface flex items-center gap-1.5 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" /> PDF
                </button>
                <button
                  type="button"
                  onClick={() => openSamplingModal(log)}
                  className="px-4 py-2 rounded-xl kinetic-gradient text-white text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 cursor-pointer shadow-sm"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>{log.status === 'SUBMITTED' && canReview ? 'Review & Sign Off' : 'Inspect Log'}</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Full Review & Certification Modal */}
      {(inspectingEq || inspectingSampling) &&
        createPortal(
          <div className="fixed inset-0 z-[9999] bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 overflow-y-auto animate-in fade-in duration-200">
            <div className="bg-surface border border-outline rounded-3xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl my-auto">
              {/* Modal Header */}
              <div className="p-5 border-b border-outline bg-surface-lowest flex items-center justify-between gap-4 shrink-0">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-lg font-[900] uppercase tracking-tight text-on-surface italic">
                      {inspectingEq
                        ? `${inspectingEq.equipmentId} — ${inspectingEq.equipmentCategory} Daily Check (OM-001)`
                        : `${inspectingSampling!.equipmentId} — ${inspectingSampling!.formNumber} Daily Sampling QC`}
                    </h3>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase border ${statusPill(
                        (inspectingEq || inspectingSampling)!.status
                      )}`}
                    >
                      {(inspectingEq || inspectingSampling)!.status}
                    </span>
                  </div>
                  <p className="text-[10px] font-bold uppercase tracking-widest text-on-surface-dim opacity-60 mt-1">
                    Date: {(inspectingEq || inspectingSampling)!.operationalDate} • Shift: {(inspectingEq || inspectingSampling)!.shift}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setInspectingEq(null);
                    setInspectingSampling(null);
                  }}
                  className="p-2 rounded-xl hover:bg-surface-dim text-on-surface-dim cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Modal Body */}
              <div className="p-5 overflow-y-auto space-y-5 flex-1 custom-scrollbar">
                {/* Equipment Check Review Breakdown */}
                {inspectingEq && (
                  <div className="space-y-4">
                    {inspectingEq.defectCount > 0 && (
                      <div className="p-4 rounded-2xl bg-error/10 border border-error/30 space-y-2">
                        <div className="text-xs font-black uppercase text-error flex items-center gap-2">
                          <AlertTriangle className="w-4 h-4" /> Flagged Defects ({inspectingEq.defectCount})
                        </div>
                        {inspectingEq.items
                          .filter((i) => i.status === 'DEFECTIVE')
                          .map((d) => (
                            <div key={d.key} className="text-xs font-semibold text-on-surface bg-surface-lowest p-2.5 rounded-xl border border-error/20">
                              <span className="font-black text-error">
                                [{d.section}-{d.srNo}] {d.labelEn}:
                              </span>{' '}
                              {d.remark || 'No remarks provided'}
                            </div>
                          ))}
                      </div>
                    )}

                    <div className="rounded-2xl border border-outline overflow-hidden">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="bg-surface-dim text-[10px] font-black uppercase text-on-surface-dim border-b border-outline">
                            <th className="p-2.5 w-12 text-center">#</th>
                            <th className="p-2.5">Description</th>
                            <th className="p-2.5 w-24 text-center">Result</th>
                            <th className="p-2.5">Remarks / Meta</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-outline/40">
                          {inspectingEq.items.map((it) => (
                            <tr key={it.key} className={it.status === 'DEFECTIVE' ? 'bg-error/5' : ''}>
                              <td className="p-2 text-center font-mono font-bold text-on-surface-dim">
                                {it.section}-{it.srNo}
                              </td>
                              <td className="p-2">
                                <div className="font-bold text-on-surface">{it.labelEn}</div>
                                {inspectingEq.equipmentCategory === 'RF' && it.labelDv && (
                                  <div className="font-faruma text-xs text-on-surface-dim">{it.labelDv}</div>
                                )}
                              </td>
                              <td className="p-2 text-center">
                                <span
                                  className={`px-2 py-0.5 rounded-lg text-[9.5px] font-black uppercase ${
                                    it.status === 'OK'
                                      ? 'bg-success/15 text-success'
                                      : it.status === 'DEFECTIVE'
                                      ? 'bg-error/15 text-error'
                                      : 'bg-surface-dim text-on-surface-dim'
                                  }`}
                                >
                                  {it.status}
                                </span>
                              </td>
                              <td className="p-2 text-[11px] text-on-surface-dim">
                                {it.meta?.interlockTested && (
                                  <div className="font-bold text-primary">Interlock: {it.meta.interlockTested}</div>
                                )}
                                {it.meta?.warningLights && (
                                  <div className="text-[10px]">
                                    Lights:{' '}
                                    {Object.entries(it.meta.warningLights)
                                      .map(([k, v]) => `${k} ${v ? '✓' : '✗'}`)
                                      .join(' • ')}
                                  </div>
                                )}
                                {it.meta?.bondingReels && Object.keys(it.meta.bondingReels).length > 0 && (
                                  <div className="text-[10px]">
                                    Reels:{' '}
                                    {Object.entries(it.meta.bondingReels)
                                      .map(([k, v]) => `${k} ${v ? '✓' : '✗'}`)
                                      .join(' • ')}
                                  </div>
                                )}
                                {it.remark && <div className="text-on-surface font-medium">{it.remark}</div>}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {/* Submitter Certification Summary */}
                    <div className="p-4 rounded-2xl bg-surface-dim/60 border border-outline flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <div className="text-[9px] font-black uppercase tracking-widest text-on-surface-dim opacity-60">
                          Checked By ({inspectingEq.equipmentCategory} Operator)
                        </div>
                        <div className="text-sm font-black text-on-surface mt-0.5">
                          {inspectingEq.checkedByName} ({inspectingEq.checkedByRc || 'N/A'})
                        </div>
                        <div className="text-[10px] font-bold text-on-surface-dim">
                          {inspectingEq.checkedByDesignation} • {formatTimeShort(inspectingEq.checkedAt)}
                        </div>
                      </div>
                      {inspectingEq.checkedBySignature && (
                        <img
                          src={inspectingEq.checkedBySignature}
                          alt="Operator Signature"
                          className="h-12 bg-surface-lowest rounded-xl border border-outline px-3 py-1 object-contain"
                        />
                      )}
                    </div>
                  </div>
                )}

                {/* Sampling Log Review Breakdown */}
                {inspectingSampling && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="p-3 rounded-2xl bg-surface-dim border border-outline">
                        <div className="text-[9px] font-black uppercase opacity-50">Check Code / Time</div>
                        <div className="text-sm font-black text-on-surface mt-0.5">
                          Code {inspectingSampling.checkCode} • {inspectingSampling.checkTime}
                        </div>
                      </div>
                      <div className="p-3 rounded-2xl bg-surface-dim border border-outline">
                        <div className="text-[9px] font-black uppercase opacity-50">Observed Density</div>
                        <div className="text-sm font-black font-mono text-on-surface mt-0.5">
                          {inspectingSampling.observedDensity ?? '—'}
                        </div>
                      </div>
                      <div className="p-3 rounded-2xl bg-surface-dim border border-outline">
                        <div className="text-[9px] font-black uppercase opacity-50">Temp / @15°C</div>
                        <div className="text-sm font-black font-mono text-primary mt-0.5">
                          {inspectingSampling.observedTempC ?? '—'}°C / {inspectingSampling.densityAt15C ?? '—'}
                        </div>
                      </div>
                      <div className="p-3 rounded-2xl bg-surface-dim border border-outline">
                        <div className="text-[9px] font-black uppercase opacity-50">
                          {inspectingSampling.formNumber === 'O-003' ? 'Conductivity (CU)' : 'Overall Verdict'}
                        </div>
                        <div className="text-sm font-black text-on-surface mt-0.5">
                          {inspectingSampling.formNumber === 'O-003'
                            ? `${inspectingSampling.conductivityCu ?? '—'} pS/m`
                            : inspectingSampling.overallResult}
                        </div>
                      </div>
                    </div>

                    {inspectingSampling.formType === 'RF_OFFICER_O003I' ? (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {[
                          { label: 'Tank Drain', data: inspectingSampling.tankDrain },
                          { label: 'Filter Vessel Drain', data: inspectingSampling.filterDrain },
                        ].map(({ label, data }) => (
                          <div key={label} className="p-4 rounded-2xl bg-surface-dim/60 border border-outline space-y-2 text-xs">
                            <div className="font-black uppercase text-primary">{label}</div>
                            {!data?.applicable ? (
                              <div className="opacity-50 italic">Not applicable for Check Code {inspectingSampling.checkCode}</div>
                            ) : (
                              <div className="grid grid-cols-2 gap-2">
                                <div>Source: <strong>{data.sampleSource}</strong></div>
                                <div>Water: <strong>{data.water}</strong></div>
                                <div>Sediments: <strong>{data.sediments}</strong></div>
                                <div>SWD: <strong>{data.swdCheck}</strong></div>
                                <div>Qty Flushed: <strong>{data.qtyFlushedLtrs || 0} L</strong></div>
                                <div>Final C&amp;B: <strong className={data.finalSampleCB === 'OK' ? 'text-success' : 'text-error'}>{data.finalSampleCB}</strong></div>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="p-4 rounded-2xl bg-surface-dim/60 border border-outline grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                        <div>Source: <strong>{inspectingSampling.hdSample?.sampleSource}</strong></div>
                        <div>Water: <strong>{inspectingSampling.hdSample?.water}</strong></div>
                        <div>Sediments: <strong>{inspectingSampling.hdSample?.sediments}</strong></div>
                        <div>SWD: <strong>{inspectingSampling.hdSample?.swdCheck}</strong></div>
                        <div>Flushed: <strong>{inspectingSampling.hdSample?.qtyFlushedLtrs || 0} L</strong></div>
                        <div>Final C&amp;B: <strong className={inspectingSampling.hdSample?.finalSampleCB === 'OK' ? 'text-success' : 'text-error'}>{inspectingSampling.hdSample?.finalSampleCB}</strong></div>
                        <div>Settling: <strong>{inspectingSampling.hdSample?.settlingFrom || '—'} - {inspectingSampling.hdSample?.settlingTo || '—'}</strong></div>
                      </div>
                    )}

                    {inspectingSampling.remarks && (
                      <div className="p-3.5 rounded-xl bg-surface-dim border border-outline text-xs">
                        <strong>Remarks:</strong> {inspectingSampling.remarks}
                      </div>
                    )}

                    <div className="p-4 rounded-2xl bg-surface-dim/60 border border-outline flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <div className="text-[9px] font-black uppercase tracking-widest opacity-60">
                          Done By ({inspectingSampling.formType === 'RF_OFFICER_O003I' ? 'ITP Officer' : 'HD Operator'})
                        </div>
                        <div className="text-sm font-black text-on-surface mt-0.5">
                          {inspectingSampling.doneByName} ({inspectingSampling.doneByRc || 'N/A'})
                        </div>
                        <div className="text-[10px] font-bold text-on-surface-dim">
                          {inspectingSampling.doneByDesignation} • {formatTimeShort(inspectingSampling.doneAt)}
                        </div>
                      </div>
                      {inspectingSampling.doneBySignature && (
                        <img
                          src={inspectingSampling.doneBySignature}
                          alt="Submitter Signature"
                          className="h-12 bg-surface-lowest rounded-xl border border-outline px-3 py-1 object-contain"
                        />
                      )}
                    </div>
                  </div>
                )}

                {/* Supervisor / Duty Incharge Sign-Off Controls */}
                {canReview && (inspectingEq || inspectingSampling)!.status !== 'APPROVED' && (
                  <div className="space-y-4 pt-3 border-t border-outline">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[9px] font-black uppercase tracking-[0.2em] text-on-surface-dim opacity-60 mb-1">
                          Supervisor / Duty Incharge RC No
                        </label>
                        <input
                          type="text"
                          value={reviewerRc}
                          onChange={(e) => setReviewerRc(e.target.value.toUpperCase())}
                          className="w-full px-3.5 py-2.5 bg-surface-dim border border-outline rounded-xl text-xs font-black text-on-surface uppercase outline-none focus:border-primary"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] font-black uppercase tracking-[0.2em] text-on-surface-dim opacity-60 mb-1">
                          Supervisor Review Notes / Correction Instructions
                        </label>
                        <input
                          type="text"
                          value={reviewNotes}
                          onChange={(e) => setReviewNotes(e.target.value)}
                          placeholder="Optional on approve; required if returning for correction..."
                          className="w-full px-3.5 py-2.5 bg-surface-dim border border-outline rounded-xl text-xs font-semibold text-on-surface outline-none focus:border-primary"
                        />
                      </div>
                    </div>

                    <SignatureAcknowledgment
                      title="Reviewed By — Supervisor / Duty Incharge Sign-Off"
                      subtitle="Official Quality Control Review Certification"
                      declarationText="I have reviewed all quality control observations, defect remarks, and compliance checks recorded on this form and certify its operational status."
                      signerName={reviewerName}
                      onSignerNameChange={setReviewerName}
                      signerDesignation={reviewerRole}
                      onSignerDesignationChange={setReviewerRole}
                      designationPresets={[]}
                      signatureDataUrl={reviewerSig}
                      onSignatureChange={setReviewerSig}
                      lockSignerInfo
                      required
                    />
                  </div>
                )}
              </div>

              {/* Modal Footer */}
              <div className="p-4 border-t border-outline bg-surface-lowest flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2">
                  {inspectingEq && onStampQcUnitEquipment && inspectingEq.status === 'APPROVED' && !inspectingEq.qcUnitReviewedBy && canReview && (
                    <button
                      type="button"
                      onClick={async () => {
                        await onStampQcUnitEquipment(inspectingEq);
                        setInspectingEq(null);
                      }}
                      className="px-3.5 py-2 rounded-xl bg-primary/10 text-primary border border-primary/30 text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
                    >
                      <Award className="w-3.5 h-3.5" /> Stamp QC Unit Verified
                    </button>
                  )}
                  {inspectingSampling && onStampQcUnitSampling && inspectingSampling.status === 'APPROVED' && !inspectingSampling.qcUnitReviewedBy && canReview && (
                    <button
                      type="button"
                      onClick={async () => {
                        await onStampQcUnitSampling(inspectingSampling);
                        setInspectingSampling(null);
                      }}
                      className="px-3.5 py-2 rounded-xl bg-primary/10 text-primary border border-primary/30 text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
                    >
                      <Award className="w-3.5 h-3.5" /> Stamp QC Unit Verified
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2.5 ml-auto">
                  {canReview && (inspectingEq || inspectingSampling)!.status !== 'APPROVED' && (
                    <>
                      <button
                        type="button"
                        disabled={isSubmittingReview}
                        onClick={() => submitDecision('REJECTED')}
                        className="px-4 py-2.5 rounded-xl bg-error/10 text-error border border-error/30 hover:bg-error hover:text-white text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Return for Correction</span>
                      </button>
                      <button
                        type="button"
                        disabled={isSubmittingReview}
                        onClick={() => submitDecision('APPROVED')}
                        className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-green-600 hover:brightness-110 text-white text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{isSubmittingReview ? 'Signing Off...' : 'Approve & Sign Off'}</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
