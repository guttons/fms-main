import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Beaker,
  CheckCircle2,
  ChevronDown,
  Droplets,
  FileText,
  Gauge,
  Lock,
  Pencil,
  Save,
  Send,
  ShieldAlert,
  Thermometer,
  Trash2,
  Unlock,
  Zap,
} from 'lucide-react';
import {
  Equipment,
  QcDrainSample,
  QcHdSampleData,
  QcPassFailNa,
  QcSamplingFormType,
  QcSamplingLog,
  QcSedimentObservation,
  QcWaterObservation,
  StaffMember,
  User,
} from '../../types';
import {
  O003I_CHECK_CODES,
  O003_HD_CHECK_CODES,
  calculateJetA1DensityAt15C,
  validateJetA1Conductivity,
  validateJetA1Density,
} from '../../constants/qcChecklists';
import { SignatureAcknowledgment } from '../SignatureAcknowledgment';
import { ManualTimeInput } from '../ManualTimeInput';
import { qcPdfService } from '../../services/qcPdfService';
import { serverTimeService } from '../../services/serverTimeService';
import { haptic } from '../../utils/haptics';

interface SamplingQcFormProps {
  formType: QcSamplingFormType; // 'RF_OFFICER_O003I' | 'HD_OPERATOR_O003'
  vehicles: Equipment[];
  selectedEquipmentId: string;
  onSelectEquipmentId: (id: string) => void;
  operationalDate: string;
  shift: 'Morning' | 'Evening' | 'Night';
  user: User;
  staffList: StaffMember[];
  existingLog?: QcSamplingLog;
  allSamplingLogs: QcSamplingLog[];
  assignedStaffId?: string;
  assignedEquipmentIds?: string[];
  isAdmin?: boolean;
  canToggleRequired?: boolean;
  canEditForm?: boolean;
  readOnlyReason?: string;
  onSaveLog: (log: QcSamplingLog, isSubmit: boolean) => Promise<void>;
  onDeleteLog?: (log: QcSamplingLog) => Promise<void>;
  notify: (msg: string, type?: 'success' | 'error' | 'warning' | 'info') => void;
}

const DEFAULT_DRAIN = (source: string, applicable = true): QcDrainSample => ({
  applicable,
  sampleSource: source,
  water: 'Bright',
  sediments: 'Clean',
  swdCheck: 'OK',
  qtyFlushedLtrs: '',
  finalSampleCB: 'OK',
});

const DEFAULT_HD_SAMPLE: QcHdSampleData = {
  sampleSource: 'Filter Sump',
  water: 'Bright',
  sediments: 'Clean',
  swdCheck: 'OK',
  qtyFlushedLtrs: '',
  finalSampleCB: 'OK',
  settlingFrom: '',
  settlingTo: '',
};

export const SamplingQcForm: React.FC<SamplingQcFormProps> = ({
  formType,
  vehicles,
  selectedEquipmentId,
  onSelectEquipmentId,
  operationalDate,
  shift,
  user,
  staffList,
  existingLog,
  allSamplingLogs,
  assignedStaffId,
  assignedEquipmentIds = [],
  isAdmin = false,
  canToggleRequired = false,
  canEditForm = true,
  readOnlyReason,
  onSaveLog,
  onDeleteLog,
  notify,
}) => {
  const isOfficerForm = formType === 'RF_OFFICER_O003I';
  const formNumber = isOfficerForm ? 'O-003-I' : 'O-003';
  const checkCodes = isOfficerForm ? O003I_CHECK_CODES : O003_HD_CHECK_CODES;
  const hasSelection = Boolean(selectedEquipmentId);
  const selectedVehicle = useMemo(
    () => vehicles.find((v) => v.id.toUpperCase() === selectedEquipmentId.toUpperCase()),
    [vehicles, selectedEquipmentId]
  );
  const assignedSet = useMemo(
    () => new Set(assignedEquipmentIds.map((id) => id.toUpperCase())),
    [assignedEquipmentIds]
  );
  const rfOptions = useMemo(() => vehicles.filter((v) => v.id.toUpperCase().startsWith('RF')), [vehicles]);
  const hdOptions = useMemo(() => vehicles.filter((v) => v.id.toUpperCase().startsWith('HD')), [vehicles]);

  const [checkCode, setCheckCode] = useState(existingLog?.checkCode || (isOfficerForm ? '1' : '10'));
  const [checkTime, setCheckTime] = useState(existingLog?.checkTime || serverTimeService.getServerTimeString().slice(0, 5));

  // Officer O-003-I state
  const [tankDrain, setTankDrain] = useState<QcDrainSample>(
    existingLog?.tankDrain || DEFAULT_DRAIN('Tank Sump', true)
  );
  const [filterDrain, setFilterDrain] = useState<QcDrainSample>(
    existingLog?.filterDrain || DEFAULT_DRAIN('FWS Sump / Inlet', true)
  );

  // HD Operator O-003 state
  const [hdSample, setHdSample] = useState<QcHdSampleData>(existingLog?.hdSample || DEFAULT_HD_SAMPLE);

  // Shared Control Checks
  const [observedDensity, setObservedDensity] = useState<string>(
    existingLog?.observedDensity !== null && existingLog?.observedDensity !== undefined
      ? String(existingLog.observedDensity)
      : ''
  );
  const [observedTempC, setObservedTempC] = useState<string>(
    existingLog?.observedTempC !== null && existingLog?.observedTempC !== undefined
      ? String(existingLog.observedTempC)
      : ''
  );
  const [manualDensity15, setManualDensity15] = useState<string>(
    existingLog?.densityAt15C !== null && existingLog?.densityAt15C !== undefined
      ? String(existingLog.densityAt15C)
      : ''
  );
  const [conductivityCu, setConductivityCu] = useState<string>(
    existingLog?.conductivityCu !== null && existingLog?.conductivityCu !== undefined
      ? String(existingLog.conductivityCu)
      : ''
  );
  const [remarks, setRemarks] = useState(existingLog?.remarks || '');

  const currentStaffRecord = useMemo(
    () => staffList.find((s) => s.id === user.id || s.name.toLowerCase() === user.name.toLowerCase()),
    [staffList, user.id, user.name]
  );

  const [signerName, setSignerName] = useState(existingLog?.doneByName || user.name || '');
  const [signerRc, setSignerRc] = useState(existingLog?.doneByRc || currentStaffRecord?.employeeId || '');
  const [signerDesignation, setSignerDesignation] = useState(
    existingLog?.doneByDesignation || user.designation || currentStaffRecord?.designation || (isOfficerForm ? 'Assistant Officer, Fueling' : 'Operator, Refueller')
  );
  const [signatureDataUrl, setSignatureDataUrl] = useState<string | null>(existingLog?.doneBySignature || null);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [adminEditUnlocked, setAdminEditUnlocked] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Sync on vehicle/existingLog switch
  useEffect(() => {
    setAdminEditUnlocked(false);
    setConfirmDelete(false);
    if (!selectedEquipmentId) return;
    if (existingLog && existingLog.equipmentId.toUpperCase() === selectedEquipmentId.toUpperCase()) {
      setCheckCode(existingLog.checkCode || (isOfficerForm ? '1' : '10'));
      setCheckTime(existingLog.checkTime || serverTimeService.getServerTimeString().slice(0, 5));
      setTankDrain(existingLog.tankDrain || DEFAULT_DRAIN('Tank Sump', true));
      setFilterDrain(existingLog.filterDrain || DEFAULT_DRAIN('FWS Sump / Inlet', true));
      setHdSample(existingLog.hdSample || DEFAULT_HD_SAMPLE);
      setObservedDensity(existingLog.observedDensity != null ? String(existingLog.observedDensity) : '');
      setObservedTempC(existingLog.observedTempC != null ? String(existingLog.observedTempC) : '');
      setManualDensity15(existingLog.densityAt15C != null ? String(existingLog.densityAt15C) : '');
      setConductivityCu(existingLog.conductivityCu != null ? String(existingLog.conductivityCu) : '');
      setRemarks(existingLog.remarks || '');
      setSignerName(existingLog.doneByName || user.name || '');
      setSignerRc(existingLog.doneByRc || currentStaffRecord?.employeeId || '');
      setSignerDesignation(
        existingLog.doneByDesignation || user.designation || currentStaffRecord?.designation || (isOfficerForm ? 'Assistant Officer, Fueling' : 'Operator, Refueller')
      );
      setSignatureDataUrl(existingLog.doneBySignature || null);
    } else {
      setCheckCode(isOfficerForm ? '1' : '10');
      setCheckTime(serverTimeService.getServerTimeString().slice(0, 5));
      setTankDrain(DEFAULT_DRAIN('Tank Sump', true));
      setFilterDrain(DEFAULT_DRAIN('FWS Sump / Inlet', true));
      setHdSample({ ...DEFAULT_HD_SAMPLE });
      setObservedDensity('');
      setObservedTempC('');
      setManualDensity15('');
      setConductivityCu('');
      setRemarks('');
      setSignerName(user.name || '');
      setSignerRc(currentStaffRecord?.employeeId || '');
      setSignerDesignation(user.designation || currentStaffRecord?.designation || (isOfficerForm ? 'Assistant Officer, Fueling' : 'Operator, Refueller'));
      setSignatureDataUrl(null);
    }
  }, [existingLog?.id, existingLog?.updatedAt, selectedEquipmentId, isOfficerForm]);

  const isApprovedLocked = existingLog?.status === 'APPROVED' && !(isAdmin && adminEditUnlocked);
  const isLocked = !canEditForm || isApprovedLocked;

  // Auto-toggle Tank/Filter applicability when Officer changes Check Code
  const handleCheckCodeChange = (newCode: string) => {
    setCheckCode(newCode);
    if (isOfficerForm) {
      const def = O003I_CHECK_CODES.find((c) => c.code === newCode);
      if (def) {
        setTankDrain((prev) => ({ ...prev, applicable: def.tankRequired }));
        setFilterDrain((prev) => ({ ...prev, applicable: def.filterRequired }));
      }
    }
  };

  // ASTM D1250 Auto Density @ 15°C
  const parsedObsDensity = observedDensity.trim() ? parseFloat(observedDensity) : null;
  const parsedTempC = observedTempC.trim() ? parseFloat(observedTempC) : null;
  const autoDensity15 = useMemo(
    () => calculateJetA1DensityAt15C(parsedObsDensity, parsedTempC),
    [parsedObsDensity, parsedTempC]
  );
  const effectiveDensity15 = manualDensity15.trim()
    ? parseFloat(manualDensity15)
    : autoDensity15;
  const parsedConductivity = conductivityCu.trim() ? parseFloat(conductivityCu) : null;

  const densitySpec = useMemo(() => validateJetA1Density(effectiveDensity15), [effectiveDensity15]);
  const conductivitySpec = useMemo(() => validateJetA1Conductivity(parsedConductivity), [parsedConductivity]);

  // JIG Repeat-Flush & Overall Result Evaluator
  const qcAnalysis = useMemo(() => {
    const issues: string[] = [];
    let needsReflush = false;
    let isFailedHold = false;

    const inspectSample = (label: string, s: { water: string; sediments: string; swdCheck: string; qtyFlushedLtrs?: any; finalSampleCB: string }) => {
      const initialContam = (s.water && s.water !== 'Bright') || (s.sediments && s.sediments !== 'Clean');
      if (initialContam) {
        needsReflush = true;
        if (!s.qtyFlushedLtrs || Number(s.qtyFlushedLtrs) <= 0) {
          issues.push(`${label}: Initial contamination detected — record Qty Flushed (Litres).`);
        }
      }
      if (s.swdCheck === 'NOT_OK') {
        isFailedHold = true;
        issues.push(`${label}: SWD / Chemical Water Detector FAILED.`);
      }
      if (s.finalSampleCB === 'NOT_OK') {
        isFailedHold = true;
        issues.push(`${label}: Final sample is NOT Clear & Bright (C&B) — Equipment HOLD required.`);
      }
    };

    if (isOfficerForm) {
      if (tankDrain.applicable) inspectSample('Tank Drain', tankDrain);
      if (filterDrain.applicable) inspectSample('Filter Vessel Drain', filterDrain);
    } else {
      inspectSample('HD Sample', hdSample);
    }

    if (densitySpec && !densitySpec.valid) {
      isFailedHold = true;
      issues.push(densitySpec.message);
    }
    if (!isOfficerForm && conductivitySpec && conductivitySpec.level === 'critical') {
      isFailedHold = true;
      issues.push(conductivitySpec.message);
    }

    const overallResult: QcSamplingLog['overallResult'] = isFailedHold
      ? 'FAILED_HOLD'
      : needsReflush
      ? 'REFLUSHED_PASS'
      : 'C&B_PASS';

    return { issues, needsReflush, isFailedHold, overallResult };
  }, [isOfficerForm, tankDrain, filterDrain, hdSample, densitySpec, conductivitySpec]);

  const buildPayload = (isSubmit: boolean, preserveStatus = false): QcSamplingLog => {
    const docId =
      existingLog?.id ||
      `${isOfficerForm ? 'o003i' : 'o003'}_${operationalDate}_${selectedEquipmentId.toUpperCase()}`;

    return {
      ...existingLog,
      id: docId,
      formType,
      formNumber,
      operationalDate,
      monthKey: operationalDate.slice(0, 7),
      dayOfMonth: parseInt(operationalDate.slice(8, 10), 10) || 1,
      shift,
      checkTime: checkTime || serverTimeService.getServerTimeString().slice(0, 5),
      equipmentId: selectedEquipmentId.toUpperCase(),
      equipmentCategory: isOfficerForm ? 'RF' : 'HD',
      checkCode,
      tankDrain: isOfficerForm ? tankDrain : undefined,
      filterDrain: isOfficerForm ? filterDrain : undefined,
      hdSample: !isOfficerForm ? hdSample : undefined,
      observedDensity: parsedObsDensity,
      observedTempC: parsedTempC,
      densityAt15C: effectiveDensity15,
      conductivityCu: !isOfficerForm ? parsedConductivity : null,
      overallResult: qcAnalysis.overallResult,
      remarks: remarks.trim() || undefined,
      status: preserveStatus && existingLog?.status
        ? existingLog.status
        : isSubmit
        ? 'SUBMITTED'
        : existingLog?.status === 'REJECTED'
        ? 'DRAFT'
        : existingLog?.status || 'DRAFT',
      assignedStaffId: assignedStaffId || existingLog?.assignedStaffId || user.id,
      doneById: existingLog?.doneById || user.id,
      doneByName: signerName.trim() || user.name,
      doneByRc: signerRc.trim() || currentStaffRecord?.employeeId || '',
      doneByDesignation: signerDesignation.trim() || currentStaffRecord?.designation || (isOfficerForm ? 'Assistant Officer, Fueling' : 'Operator, Refueller'),
      doneBySignature: signatureDataUrl || undefined,
      doneAt: isSubmit ? (existingLog?.doneAt || serverTimeService.getServerIso()) : existingLog?.doneAt,
    };
  };

  const handleSaveOrSubmit = async (isSubmit: boolean, preserveStatus = false) => {
    if (isLocked || !hasSelection) return;

    if (isSubmit) {
      if (isOfficerForm) {
        if (!tankDrain.applicable && !filterDrain.applicable) {
          notify('At least one drain (Tank Drain or Filter Vessel Drain) must be recorded.', 'warning');
          return;
        }
        if (tankDrain.applicable && (!tankDrain.water || !tankDrain.sediments || !tankDrain.finalSampleCB)) {
          notify('Please complete all Tank Drain observations and Final C&B result.', 'warning');
          return;
        }
        if (filterDrain.applicable && (!filterDrain.water || !filterDrain.sediments || !filterDrain.finalSampleCB)) {
          notify('Please complete all Filter Vessel Drain observations and Final C&B result.', 'warning');
          return;
        }
      } else {
        if (!hdSample.water || !hdSample.sediments || !hdSample.finalSampleCB) {
          notify('Please complete Water, Sediments, and Final Sample (C&B) observations.', 'warning');
          return;
        }
      }

      if (qcAnalysis.needsReflush) {
        const missingFlush = isOfficerForm
          ? (tankDrain.applicable && (tankDrain.water !== 'Bright' || tankDrain.sediments !== 'Clean') && !Number(tankDrain.qtyFlushedLtrs)) ||
            (filterDrain.applicable && (filterDrain.water !== 'Bright' || filterDrain.sediments !== 'Clean') && !Number(filterDrain.qtyFlushedLtrs))
          : (hdSample.water !== 'Bright' || hdSample.sediments !== 'Clean') && !Number(hdSample.qtyFlushedLtrs);
        if (missingFlush) {
          notify('JIG Protocol: Enter Estimated Quantity Flushed (Litres) when initial water/sediment is detected.', 'warning');
          return;
        }
      }

      if (!signerName.trim()) {
        notify('Please enter your Full Name before submitting.', 'warning');
        return;
      }
      if (!signatureDataUrl) {
        notify('Please sign digitally before submitting for Duty Incharge review.', 'warning');
        return;
      }
    }

    setIsSaving(true);
    try {
      const payload = buildPayload(isSubmit, preserveStatus);
      await onSaveLog(payload, isSubmit && !preserveStatus);
      if (preserveStatus) {
        setAdminEditUnlocked(false);
        notify(`${payload.equipmentId} ${formNumber} record updated by Admin.`, 'success');
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!existingLog || !onDeleteLog) return;
    setIsDeleting(true);
    try {
      await onDeleteLog(existingLog);
      setConfirmDelete(false);
      setAdminEditUnlocked(false);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleExportPdf = () => {
    if (isOfficerForm) {
      // Consolidated daily O-003-I log sheet across all RF entries for operationalDate (merging unsaved draft if current)
      const currentDraft = buildPayload(false);
      const dayLogs = [
        currentDraft,
        ...allSamplingLogs.filter(
          (l) => l.formType === 'RF_OFFICER_O003I' && l.operationalDate === operationalDate && l.id !== currentDraft.id
        ),
      ];
      const ok = qcPdfService.printO003I(dayLogs, operationalDate, existingLog?.qcUnitReviewedBy);
      if (!ok) notify('Please allow pop-ups to generate O-003-I PDF.', 'warning');
    } else {
      // Monthly O-003 log sheet (Days 1..31) for selected HD unit & month
      const monthKey = operationalDate.slice(0, 7);
      const currentDraft = buildPayload(false);
      const monthLogs = [
        currentDraft,
        ...allSamplingLogs.filter(
          (l) =>
            l.formType === 'HD_OPERATOR_O003' &&
            l.equipmentId.toUpperCase() === selectedEquipmentId.toUpperCase() &&
            l.monthKey === monthKey &&
            l.id !== currentDraft.id
        ),
      ];
      const ok = qcPdfService.printO003Monthly(selectedEquipmentId, monthKey, monthLogs);
      if (!ok) notify('Please allow pop-ups to generate O-003 PDF.', 'warning');
    }
  };

  const renderObservationSelector = <T extends string>(
    label: string,
    options: { value: T; label: string; tone: 'ok' | 'warn' | 'fail' }[],
    current: T | '',
    onChange: (val: T) => void
  ) => (
    <div className="space-y-1.5">
      <label className="block text-[9px] font-black uppercase tracking-[0.18em] text-on-surface-dim opacity-60">
        {label}
      </label>
      <div className="grid grid-cols-3 gap-1.5">
        {options.map((opt) => {
          const active = current === opt.value;
          const activeStyle =
            opt.tone === 'ok'
              ? 'bg-emerald-600 text-white border-emerald-400/50 shadow-sm'
              : opt.tone === 'warn'
              ? 'bg-amber-600 text-white border-amber-400/50 shadow-sm'
              : 'bg-rose-600 text-white border-rose-400/50 shadow-sm';
          return (
            <button
              key={opt.value}
              type="button"
              disabled={isLocked}
              onClick={() => {
                haptic('TAP');
                onChange(opt.value);
              }}
              className={`py-2 px-2 rounded-xl text-[10px] font-black uppercase tracking-wider border transition-all cursor-pointer active:scale-95 ${
                active ? activeStyle : 'bg-surface-lowest text-on-surface-dim border-outline hover:text-on-surface'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );

  const renderDrainCard = (
    title: string,
    subtitle: string,
    drain: QcDrainSample,
    setDrain: React.Dispatch<React.SetStateAction<QcDrainSample>>,
    sourcePresets: string[]
  ) => {
    const hasInitialIssue = (drain.water && drain.water !== 'Bright') || (drain.sediments && drain.sediments !== 'Clean');
    return (
      <div className={`card-premium p-4 sm:p-5 border transition-all space-y-4 ${drain.applicable ? 'border-outline' : 'border-outline/40 opacity-55'}`}>
        <div className="flex items-center justify-between gap-2 border-b border-outline/40 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-sky-500/10 text-sky-400 border border-sky-400/20">
              <Droplets className="w-4 h-4" />
            </div>
            <div>
              <h4 className="text-xs font-[900] uppercase tracking-wider text-on-surface">{title}</h4>
              <p className="text-[9.5px] font-bold text-on-surface-dim opacity-60">{subtitle}</p>
            </div>
          </div>

          {canToggleRequired && (
            <label className="inline-flex items-center gap-2 cursor-pointer text-[10px] font-black uppercase tracking-wider text-on-surface-dim">
              <input
                type="checkbox"
                disabled={isLocked}
                checked={drain.applicable}
                onChange={(e) => setDrain((prev) => ({ ...prev, applicable: e.target.checked }))}
                className="rounded accent-primary w-4 h-4"
              />
              <span>Required</span>
            </label>
          )}
        </div>

        {drain.applicable && (
          <div className="space-y-4">
            {/* Sample Source */}
            <div>
              <label className="block text-[9px] font-black uppercase tracking-[0.18em] text-on-surface-dim opacity-60 mb-1.5">
                Sample Source
              </label>
              <div className="flex flex-wrap gap-1.5 mb-1.5">
                {sourcePresets.map((src) => (
                  <button
                    key={src}
                    type="button"
                    disabled={isLocked}
                    onClick={() => setDrain((prev) => ({ ...prev, sampleSource: src }))}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border cursor-pointer ${
                      drain.sampleSource === src
                        ? 'bg-primary/15 text-primary border-primary/40'
                        : 'bg-surface-lowest text-on-surface-dim border-outline'
                    }`}
                  >
                    {src}
                  </button>
                ))}
              </div>
              <input
                type="text"
                disabled={isLocked}
                value={drain.sampleSource}
                onChange={(e) => setDrain((prev) => ({ ...prev, sampleSource: e.target.value }))}
                className="w-full px-3 py-2 bg-surface-dim border border-outline rounded-xl text-xs font-bold text-on-surface outline-none focus:border-primary"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {renderObservationSelector<QcWaterObservation>(
                'Water Observation',
                [
                  { value: 'Bright', label: 'Bright', tone: 'ok' },
                  { value: 'Traces', label: 'Traces', tone: 'warn' },
                  { value: 'Cloudy', label: 'Cloudy', tone: 'fail' },
                ],
                drain.water,
                (val) => setDrain((prev) => ({ ...prev, water: val }))
              )}

              {renderObservationSelector<QcSedimentObservation>(
                'Sediments Observation',
                [
                  { value: 'Clean', label: 'Clean', tone: 'ok' },
                  { value: 'Slight', label: 'Slight', tone: 'warn' },
                  { value: 'Particulate', label: 'Particulate', tone: 'fail' },
                ],
                drain.sediments,
                (val) => setDrain((prev) => ({ ...prev, sediments: val }))
              )}
            </div>

            {hasInitialIssue && (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] font-bold text-amber-400 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>JIG Repeat-Flush Required: Record flushed volume (Litres) and confirm final sample is Clear &amp; Bright (C&amp;B).</span>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {renderObservationSelector<QcPassFailNa>(
                'SWD / CWD Check',
                [
                  { value: 'OK', label: 'OK ✓', tone: 'ok' },
                  { value: 'NOT_OK', label: 'Fail ✗', tone: 'fail' },
                  { value: 'NA', label: 'N/A', tone: 'warn' },
                ],
                drain.swdCheck,
                (val) => setDrain((prev) => ({ ...prev, swdCheck: val }))
              )}

              <div>
                <label className="block text-[9px] font-black uppercase tracking-[0.18em] text-on-surface-dim opacity-60 mb-1.5">
                  Total Qty Flushed (Ltrs) {hasInitialIssue && <span className="text-error">*</span>}
                </label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  disabled={isLocked}
                  value={drain.qtyFlushedLtrs ?? ''}
                  onChange={(e) => setDrain((prev) => ({ ...prev, qtyFlushedLtrs: e.target.value }))}
                  placeholder="e.g. 4"
                  className="w-full px-3 py-2 bg-surface-dim border border-outline rounded-xl text-xs font-black text-on-surface outline-none focus:border-primary"
                />
              </div>

              <div>
                <label className="block text-[9px] font-black uppercase tracking-[0.18em] text-on-surface-dim opacity-60 mb-1.5">
                  Final Sample (C&amp;B) *
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={isLocked}
                    onClick={() => setDrain((prev) => ({ ...prev, finalSampleCB: 'OK' }))}
                    className={`py-2 rounded-xl text-[10px] font-black uppercase border cursor-pointer disabled:opacity-60 ${
                      drain.finalSampleCB === 'OK'
                        ? 'bg-emerald-600 text-white border-emerald-400/50 shadow-sm'
                        : 'bg-surface-lowest text-on-surface-dim border-outline'
                    }`}
                  >
                    C&amp;B ✓
                  </button>
                  <button
                    type="button"
                    disabled={isLocked}
                    onClick={() => setDrain((prev) => ({ ...prev, finalSampleCB: 'NOT_OK' }))}
                    className={`py-2 rounded-xl text-[10px] font-black uppercase border cursor-pointer disabled:opacity-60 ${
                      drain.finalSampleCB === 'NOT_OK'
                        ? 'bg-rose-600 text-white border-rose-400/50 shadow-sm'
                        : 'bg-surface-lowest text-on-surface-dim border-outline'
                    }`}
                  >
                    Not OK ✗
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header Controls: Equipment + Time side-by-side, Widened Check Code on Mobile & Desktop */}
      <div className="card-premium p-4 sm:p-6 border border-outline space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-3.5">
          <div className="flex flex-col lg:flex-row lg:items-end gap-3 flex-1 min-w-0">
            {/* Row/Group 1: Equipment + Time (MVT) right next to each other */}
            <div className="flex items-end gap-2.5 shrink-0">
              <div className="flex-1 sm:flex-none min-w-[145px] sm:min-w-[175px]">
                <label className="block text-[9px] font-black uppercase tracking-[0.2em] text-on-surface-dim opacity-60 mb-1">
                  Equipment (RF / HD)
                </label>
                <div className="relative">
                  <select
                    value={selectedEquipmentId}
                    onChange={(e) => onSelectEquipmentId(e.target.value)}
                    className="peer absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                  >
                    <option value="" className="bg-surface-dim text-on-surface-dim">
                      -- Select Equipment --
                    </option>
                    {rfOptions.length > 0 && (
                      <optgroup label="Refuellers (RF) — O-003-I">
                        {rfOptions.map((v) => (
                          <option key={v.id} value={v.id} className="bg-surface-dim text-on-surface">
                            {v.id} — {v.status}{assignedSet.has(v.id.toUpperCase()) ? ' ★' : ''}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {hdOptions.length > 0 && (
                      <optgroup label="Hydrant Dispensers (HD) — O-003">
                        {hdOptions.map((v) => (
                          <option key={v.id} value={v.id} className="bg-surface-dim text-on-surface">
                            {v.id} — {v.status}{assignedSet.has(v.id.toUpperCase()) ? ' ★' : ''}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                  <div className="w-full bg-surface-dim border border-outline peer-focus:border-primary rounded-xl px-3.5 py-2.5 text-sm font-black text-on-surface flex items-center justify-between gap-2 pointer-events-none transition-colors">
                    <span className={selectedEquipmentId ? 'text-on-surface' : 'text-on-surface-dim'}>
                      {selectedEquipmentId || '-- Select Equipment --'}
                    </span>
                    <ChevronDown className="w-4 h-4 text-on-surface-dim shrink-0" />
                  </div>
                </div>
              </div>

              {hasSelection && (
                <div className="w-[125px] sm:w-[138px] shrink-0">
                  <label className="block text-[9px] font-black uppercase tracking-[0.2em] text-on-surface-dim opacity-60 mb-1">
                    Time (MVT)
                  </label>
                  <ManualTimeInput
                    disabled={isLocked}
                    value={checkTime}
                    onChange={(val) => setCheckTime(val)}
                    className="w-full bg-surface-dim border border-outline rounded-xl px-3 py-2 text-xs sm:text-sm font-mono font-black tracking-wider text-on-surface placeholder:text-on-surface-dim/40 outline-none focus:border-primary disabled:opacity-60"
                  />
                </div>
              )}
            </div>

            {/* Widened Check Code Field (full width on mobile, generous flex-1 on desktop) */}
            {hasSelection && (
              <div className="flex-1 min-w-0 lg:min-w-[340px]">
                <label className="block text-[9px] font-black uppercase tracking-[0.2em] text-on-surface-dim opacity-60 mb-1">
                  Check Code
                </label>
                <select
                  value={checkCode}
                  disabled={isLocked}
                  onChange={(e) => handleCheckCodeChange(e.target.value)}
                  className="w-full bg-surface-dim border border-outline rounded-xl px-3.5 py-2.5 text-xs font-black text-on-surface outline-none focus:border-primary cursor-pointer disabled:opacity-60"
                >
                  {checkCodes.map((c) => (
                    <option key={c.code} value={c.code} className="bg-surface-dim text-on-surface">
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {hasSelection && (
              <span className="px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider bg-slate-900 text-white border border-white/15">
                JET A-1 • {formNumber}
              </span>
            )}
            {hasSelection && selectedVehicle && (
              <span
                className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider border ${
                  selectedVehicle.status === 'Available'
                    ? 'bg-success/15 text-success border-success/30'
                    : selectedVehicle.status === 'Maintenance' || selectedVehicle.status === 'Out of Service'
                    ? 'bg-error/15 text-error border-error/30'
                    : 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                }`}
              >
                {selectedVehicle.status}
              </span>
            )}
            {hasSelection && existingLog && (
              <span
                className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider border ${
                  existingLog.status === 'APPROVED'
                    ? 'bg-success/15 text-success border-success/30'
                    : existingLog.status === 'SUBMITTED'
                    ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                    : existingLog.status === 'REJECTED'
                    ? 'bg-error/15 text-error border-error/30'
                    : 'bg-surface-dim text-on-surface-dim border-outline'
                }`}
              >
                QC: {existingLog.status}
              </span>
            )}
            {hasSelection && (
              <button
                type="button"
                onClick={handleExportPdf}
                className="px-3 py-1.5 rounded-xl bg-primary/10 text-primary border border-primary/30 hover-kinetic-gradient text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>{isOfficerForm ? 'O-003-I PDF' : 'O-003 PDF'}</span>
              </button>
            )}
            {hasSelection && isAdmin && existingLog && (
              <>
                {existingLog.status === 'APPROVED' && !adminEditUnlocked ? (
                  <button
                    type="button"
                    onClick={() => {
                      haptic('TAP');
                      setAdminEditUnlocked(true);
                      notify('Admin Edit Mode unlocked. Make edits and click "Save Admin Changes".', 'info');
                    }}
                    className="px-3 py-1.5 rounded-xl bg-amber-500/15 text-amber-400 border border-amber-500/30 hover:bg-amber-500 hover:text-white text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Admin Edit</span>
                  </button>
                ) : adminEditUnlocked ? (
                  <button
                    type="button"
                    onClick={() => setAdminEditUnlocked(false)}
                    className="px-3 py-1.5 rounded-xl bg-surface-dim text-on-surface-dim border border-outline hover:text-on-surface text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>Cancel</span>
                  </button>
                ) : null}

                {onDeleteLog && (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="px-3 py-1.5 rounded-xl bg-error/10 text-error border border-error/30 hover:bg-error hover:text-white text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Read-Only Notice for Non-Assigned Normal ITP Staff */}
        {hasSelection && !canEditForm && (
          <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center gap-2.5 text-xs font-bold text-amber-400">
            <Lock className="w-4 h-4 shrink-0" />
            <span>
              {readOnlyReason || `Read-Only: Only the assigned ${isOfficerForm ? 'RF Officer' : 'HD Operator'} for ${selectedEquipmentId} can edit this sampling form.`}
            </span>
          </div>
        )}

        {/* Admin Delete Confirmation */}
        {confirmDelete && existingLog && isAdmin && (
          <div className="p-4 rounded-2xl bg-error/10 border border-error/40 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs font-bold text-error">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                Permanently delete {formNumber} sampling QC record for <strong>{existingLog.equipmentId}</strong> ({existingLog.operationalDate})?
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setConfirmDelete(false)}
                className="px-3 py-1.5 rounded-xl bg-surface-lowest border border-outline text-[10px] font-black uppercase text-on-surface cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
                className="px-3.5 py-1.5 rounded-xl bg-error text-white text-[10px] font-black uppercase flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isDeleting ? 'Deleting...' : 'Confirm Delete'}</span>
              </button>
            </div>
          </div>
        )}

        {isAdmin && adminEditUnlocked && existingLog && (
          <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/35 flex items-center gap-2.5 text-xs font-bold text-amber-400">
            <Unlock className="w-4 h-4 shrink-0" />
            <span>Admin Edit Override active on certified sampling record ({existingLog.equipmentId}). Save below to update.</span>
          </div>
        )}

        {hasSelection && existingLog?.status === 'REJECTED' && (
          <div className="p-4 rounded-2xl bg-error/10 border border-error/30 flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-error shrink-0 mt-0.5" />
            <div>
              <div className="text-xs font-black text-error uppercase tracking-wider">
                Returned by Duty Incharge ({existingLog.reviewedByName})
              </div>
              <p className="text-xs font-semibold text-on-surface mt-0.5">
                {existingLog.reviewNotes || 'Please repeat fuel sampling and re-submit.'}
              </p>
            </div>
          </div>
        )}

        {hasSelection && isApprovedLocked && (
          <div className="p-4 rounded-2xl bg-success/10 border border-success/30 flex items-center gap-3">
            <Lock className="w-5 h-5 text-success shrink-0" />
            <div>
              <div className="text-xs font-black text-success uppercase tracking-wider">
                Verified by Duty Incharge: {existingLog?.reviewedByName} ({existingLog?.reviewedByRc || 'Supervisor'})
              </div>
              <div className="text-[11px] font-semibold text-on-surface-dim">
                Sampling record certified &amp; locked for 6-month aviation retention.
              </div>
            </div>
          </div>
        )}
      </div>

      {!hasSelection ? (
        <div className="card-premium p-10 text-center border border-dashed border-outline space-y-2">
          <Beaker className="w-10 h-10 text-primary/40 mx-auto" />
          <div className="text-sm font-black uppercase tracking-wider text-on-surface">
            Select an Equipment (RF or HD) above
          </div>
          <p className="text-xs text-on-surface-dim opacity-70 max-w-md mx-auto">
            The daily Jet A-1 sampling form automatically switches between RF Sampling (O-003-I) and HD Sampling (O-003) based on the selected unit.
          </p>
        </div>
      ) : (
        <>

      {/* FORM BODY: Officer O-003-I (Tank Drain + Filter Drain) vs HD Operator O-003 */}
      {isOfficerForm ? (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          {renderDrainCard(
            'Tank Drain Sampling',
            'Full-flow drain from low point of vehicle fuel tank',
            tankDrain,
            setTankDrain,
            ['Tank Sump', 'Low Point', 'Comp 1']
          )}
          {renderDrainCard(
            'Filter Vessel Drain Sampling',
            'Under pressure from FWS sump / inlet side of DDF+EWS',
            filterDrain,
            setFilterDrain,
            ['FWS Sump', 'Inlet Side', 'DDF+EWS']
          )}
        </div>
      ) : (
        <div className="card-premium p-4 sm:p-6 border border-outline space-y-5">
          <div className="flex items-center gap-3 border-b border-outline/40 pb-3">
            <div className="p-2.5 rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/20">
              <Beaker className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-[900] uppercase tracking-wider text-on-surface">
                Hydrant Dispenser Jet A-1 Fuel Sample Observations (Note 1)
              </h3>
              <p className="text-[10px] font-bold text-on-surface-dim opacity-60 uppercase tracking-wider">
                {selectedEquipmentId} • Day {parseInt(operationalDate.slice(8, 10), 10)} ({operationalDate.slice(0, 7)})
              </p>
            </div>
          </div>

          <div>
            <label className="block text-[9px] font-black uppercase tracking-[0.18em] text-on-surface-dim opacity-60 mb-1.5">
              Sample Source
            </label>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {['Filter Sump', 'Downstream Filter', 'Upstream Filter', 'Millipore Point'].map((src) => (
                <button
                  key={src}
                  type="button"
                  disabled={isLocked}
                  onClick={() => setHdSample((prev) => ({ ...prev, sampleSource: src }))}
                  className={`px-3 py-1 rounded-lg text-[10px] font-bold border cursor-pointer ${
                    hdSample.sampleSource === src
                      ? 'bg-primary/15 text-primary border-primary/40'
                      : 'bg-surface-lowest text-on-surface-dim border-outline'
                  }`}
                >
                  {src}
                </button>
              ))}
            </div>
            <input
              type="text"
              disabled={isLocked}
              value={hdSample.sampleSource}
              onChange={(e) => setHdSample((prev) => ({ ...prev, sampleSource: e.target.value }))}
              className="w-full px-3.5 py-2.5 bg-surface-dim border border-outline rounded-xl text-xs font-bold text-on-surface outline-none focus:border-primary"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {renderObservationSelector<QcWaterObservation>(
              'Initial Water',
              [
                { value: 'Bright', label: 'Bright', tone: 'ok' },
                { value: 'Traces', label: 'Traces', tone: 'warn' },
                { value: 'Cloudy', label: 'Cloudy', tone: 'fail' },
              ],
              hdSample.water,
              (val) => setHdSample((prev) => ({ ...prev, water: val }))
            )}

            {renderObservationSelector<QcSedimentObservation>(
              'Initial Sediments',
              [
                { value: 'Clean', label: 'Clean', tone: 'ok' },
                { value: 'Slight', label: 'Slight', tone: 'warn' },
                { value: 'Particulate', label: 'Particulate', tone: 'fail' },
              ],
              hdSample.sediments,
              (val) => setHdSample((prev) => ({ ...prev, sediments: val }))
            )}

            {renderObservationSelector<QcPassFailNa>(
              'SWD / CWD Check',
              [
                { value: 'OK', label: 'OK ✓', tone: 'ok' },
                { value: 'NOT_OK', label: 'Fail ✗', tone: 'fail' },
                { value: 'NA', label: 'N/A', tone: 'warn' },
              ],
              hdSample.swdCheck,
              (val) => setHdSample((prev) => ({ ...prev, swdCheck: val }))
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-2 border-t border-outline/30">
            <div>
              <label className="block text-[9px] font-black uppercase tracking-[0.18em] text-on-surface-dim opacity-60 mb-1.5">
                Est. Qty Flushed (Litres)
              </label>
              <input
                type="number"
                step="0.5"
                min="0"
                disabled={isLocked}
                value={hdSample.qtyFlushedLtrs ?? ''}
                onChange={(e) => setHdSample((prev) => ({ ...prev, qtyFlushedLtrs: e.target.value }))}
                placeholder="e.g. 5"
                className="w-full px-3 py-2.5 bg-surface-dim border border-outline rounded-xl text-xs font-black text-on-surface outline-none focus:border-primary"
              />
            </div>

            <div>
              <label className="block text-[9px] font-black uppercase tracking-[0.18em] text-on-surface-dim opacity-60 mb-1.5">
                Note 2: Final Sample (C&amp;B) *
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={isLocked}
                  onClick={() => setHdSample((prev) => ({ ...prev, finalSampleCB: 'OK' }))}
                  className={`py-2.5 rounded-xl text-[10px] font-black uppercase border cursor-pointer disabled:opacity-60 ${
                    hdSample.finalSampleCB === 'OK'
                      ? 'bg-emerald-600 text-white border-emerald-400/50 shadow-sm'
                      : 'bg-surface-lowest text-on-surface-dim border-outline'
                  }`}
                >
                  C&amp;B ✓
                </button>
                <button
                  type="button"
                  disabled={isLocked}
                  onClick={() => setHdSample((prev) => ({ ...prev, finalSampleCB: 'NOT_OK' }))}
                  className={`py-2.5 rounded-xl text-[10px] font-black uppercase border cursor-pointer disabled:opacity-60 ${
                    hdSample.finalSampleCB === 'NOT_OK'
                      ? 'bg-rose-600 text-white border-rose-400/50 shadow-sm'
                      : 'bg-surface-lowest text-on-surface-dim border-outline'
                  }`}
                >
                  Not OK ✗
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[9px] font-black uppercase tracking-[0.18em] text-on-surface-dim opacity-60 mb-1.5">
                Settling Time — From
              </label>
              <ManualTimeInput
                disabled={isLocked}
                value={hdSample.settlingFrom || ''}
                onChange={(val) => setHdSample((prev) => ({ ...prev, settlingFrom: val }))}
                className="w-full px-3 py-2 bg-surface-dim border border-outline rounded-xl text-xs font-mono font-black tracking-wider text-on-surface placeholder:text-on-surface-dim/40 outline-none focus:border-primary"
              />
            </div>

            <div>
              <label className="block text-[9px] font-black uppercase tracking-[0.18em] text-on-surface-dim opacity-60 mb-1.5">
                Settling Time — To
              </label>
              <ManualTimeInput
                disabled={isLocked}
                value={hdSample.settlingTo || ''}
                onChange={(val) => setHdSample((prev) => ({ ...prev, settlingTo: val }))}
                className="w-full px-3 py-2 bg-surface-dim border border-outline rounded-xl text-xs font-mono font-black tracking-wider text-on-surface placeholder:text-on-surface-dim/40 outline-none focus:border-primary"
              />
            </div>
          </div>
        </div>
      )}

      {/* CONTROL CHECKS (ASTM D1250 Density @ 15°C + ASTM D1655 Conductivity) */}
      <div className="card-premium p-4 sm:p-6 border border-outline space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-outline/40 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-primary/10 text-primary border border-primary/20">
              <Gauge className="w-4 h-4" />
            </div>
            <div>
              <h4 className="text-xs font-[900] uppercase tracking-wider text-on-surface">
                Control Checks — ASTM D1250 / D1655 Aviation Verification
              </h4>
              <p className="text-[9.5px] font-bold text-on-surface-dim opacity-60">
                Enter observed hydrometer density (kg/m³ e.g. 798.5 or kg/L e.g. 0.7985) &amp; fuel temperature
              </p>
            </div>
          </div>

          <span
            className={`px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider border ${
              qcAnalysis.isFailedHold
                ? 'bg-error/15 text-error border-error/30'
                : qcAnalysis.needsReflush
                ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                : 'bg-success/15 text-success border-success/30'
            }`}
          >
            {qcAnalysis.isFailedHold
              ? 'FAILED — EQUIPMENT HOLD'
              : qcAnalysis.needsReflush
              ? 'RE-FLUSHED & CLEAR'
              : 'CLEAR & BRIGHT (C&B)'}
          </span>
        </div>

        <div className={`grid grid-cols-1 sm:grid-cols-2 ${isOfficerForm ? 'lg:grid-cols-3' : 'lg:grid-cols-4'} gap-4`}>
          <div>
            <label className="block text-[9px] font-black uppercase tracking-[0.18em] text-on-surface-dim opacity-60 mb-1.5">
              Observed Density
            </label>
            <input
              type="number"
              step="0.0001"
              disabled={isLocked}
              value={observedDensity}
              onChange={(e) => setObservedDensity(e.target.value)}
              placeholder="e.g. 798.5 or 0.7985"
              className="w-full px-3.5 py-2.5 bg-surface-dim border border-outline rounded-xl text-xs font-black text-on-surface outline-none focus:border-primary"
            />
          </div>

          <div>
            <label className="block text-[9px] font-black uppercase tracking-[0.18em] text-on-surface-dim opacity-60 mb-1.5 flex items-center gap-1">
              <Thermometer className="w-3 h-3" /> Observed Temp (°C)
            </label>
            <input
              type="number"
              step="0.1"
              disabled={isLocked}
              value={observedTempC}
              onChange={(e) => setObservedTempC(e.target.value)}
              placeholder="e.g. 29.5"
              className="w-full px-3.5 py-2.5 bg-surface-dim border border-outline rounded-xl text-xs font-black text-on-surface outline-none focus:border-primary"
            />
          </div>

          <div>
            <label className="block text-[9px] font-black uppercase tracking-[0.18em] text-primary mb-1.5">
              Density @ 15°C (Auto ASTM D1250)
            </label>
            <input
              type="number"
              step="0.0001"
              disabled={isLocked}
              value={manualDensity15}
              onChange={(e) => setManualDensity15(e.target.value)}
              placeholder={autoDensity15 !== null ? `Auto: ${autoDensity15}` : 'Auto-calculated'}
              className="w-full px-3.5 py-2.5 bg-primary/5 border border-primary/30 rounded-xl text-xs font-black text-primary outline-none focus:border-primary"
            />
            {densitySpec && (
              <div className={`text-[9.5px] font-bold mt-1 ${densitySpec.valid ? 'text-success' : 'text-error'}`}>
                {densitySpec.message}
              </div>
            )}
          </div>

          {!isOfficerForm && (
            <div>
              <label className="block text-[9px] font-black uppercase tracking-[0.18em] text-on-surface-dim opacity-60 mb-1.5 flex items-center gap-1">
                <Zap className="w-3 h-3 text-amber-400" /> Conductivity (pS/m : CU)
              </label>
              <input
                type="number"
                step="1"
                min="0"
                disabled={isLocked}
                value={conductivityCu}
                onChange={(e) => setConductivityCu(e.target.value)}
                placeholder="50 – 600 CU"
                className="w-full px-3.5 py-2.5 bg-surface-dim border border-outline rounded-xl text-xs font-black text-on-surface outline-none focus:border-primary"
              />
              {conductivitySpec && (
                <div
                  className={`text-[9.5px] font-bold mt-1 ${
                    conductivitySpec.level === 'ok'
                      ? 'text-success'
                      : conductivitySpec.level === 'warning'
                      ? 'text-warning'
                      : 'text-error'
                  }`}
                >
                  {conductivitySpec.message}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Remarks */}
        <div>
          <label className="block text-[9px] font-black uppercase tracking-[0.18em] text-on-surface-dim opacity-60 mb-1.5">
            {isOfficerForm ? 'Action Taken / Remarks' : 'Remarks (Details of unusual results & reasons, including breakdowns)'}
          </label>
          <textarea
            rows={2}
            disabled={isLocked}
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            placeholder="Record clear & bright confirmation, flushing details, or any unusual observations..."
            className="w-full px-3.5 py-2.5 bg-surface-dim border border-outline rounded-xl text-xs font-semibold text-on-surface outline-none focus:border-primary resize-none"
          />
        </div>

        {qcAnalysis.issues.length > 0 && (
          <div className="p-3.5 rounded-2xl bg-error/10 border border-error/30 space-y-1">
            <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-wider text-error">
              <AlertOctagon className="w-4 h-4" /> Aviation QC Warnings / Non-Conformances
            </div>
            {qcAnalysis.issues.map((msg, i) => (
              <div key={i} className="text-xs font-semibold text-on-surface pl-6">
                • {msg}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Sign-off */}
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="card-premium p-4 border border-outline">
            <label className="block text-[9px] font-black uppercase tracking-[0.2em] text-on-surface-dim opacity-60 mb-1.5">
              Staff RC Number
            </label>
            <input
              type="text"
              disabled={isLocked}
              value={signerRc}
              onChange={(e) => setSignerRc(e.target.value.toUpperCase())}
              placeholder="e.g. A-5438"
              className="w-full px-3.5 py-2.5 bg-surface-dim border border-outline rounded-xl text-sm font-black text-on-surface uppercase outline-none focus:border-primary"
            />
          </div>
          <div className="card-premium p-4 border border-outline flex items-center justify-between">
            <div>
              <div className="text-[9px] font-black uppercase tracking-[0.2em] text-on-surface-dim opacity-60">
                Sample Release Status
              </div>
              <div className={`text-sm font-[900] uppercase mt-1 ${qcAnalysis.isFailedHold ? 'text-error' : 'text-success'}`}>
                {qcAnalysis.isFailedHold ? 'DO NOT RELEASE — HOLD' : 'APPROVED FOR FUELING (C&B)'}
              </div>
            </div>
            <CheckCircle2 className={`w-7 h-7 ${qcAnalysis.isFailedHold ? 'text-error' : 'text-success'}`} />
          </div>
        </div>

        <SignatureAcknowledgment
          title={isOfficerForm ? 'Done By — ITP Officer Certification' : 'Checked By — HD Operator Certification'}
          subtitle={`${formNumber} Aviation Fuel Quality Control • ${selectedEquipmentId}`}
          declarationText="I certify that fuel sampling and control checks were performed at full flow in accordance with JIG & MACL Fuel Services Quality Control procedures and the final sample observations recorded above are accurate."
          signerName={signerName}
          onSignerNameChange={setSignerName}
          signerDesignation={signerDesignation}
          onSignerDesignationChange={setSignerDesignation}
          designationPresets={[]}
          signatureDataUrl={signatureDataUrl}
          onSignatureChange={setSignatureDataUrl}
          staffSignerId={user.id}
          disabled={isLocked}
          lockSignerInfo
          required
        />

        {!isLocked && (
          <div className="flex flex-nowrap items-center justify-end gap-2 sm:gap-3 pt-2">
            {isAdmin && adminEditUnlocked && existingLog ? (
              <button
                type="button"
                disabled={isSaving}
                onClick={() => handleSaveOrSubmit(false, true)}
                className="w-full sm:w-auto justify-center px-6 py-3 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-black uppercase tracking-wider flex items-center gap-2 shadow-premium active:scale-95 transition-all cursor-pointer"
              >
                <Save className="w-4 h-4" />
                <span>{isSaving ? 'Saving...' : 'Save Admin Changes'}</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => handleSaveOrSubmit(false)}
                  className="px-3.5 sm:px-5 py-3 rounded-xl bg-surface-dim border border-outline hover:border-primary/40 text-on-surface text-[11px] sm:text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 sm:gap-2 transition-all cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <Save className="w-4 h-4 shrink-0" />
                  <span>Save Draft</span>
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => handleSaveOrSubmit(true)}
                  className="flex-1 sm:flex-none px-4 sm:px-6 py-3 rounded-xl kinetic-gradient text-white text-[11px] sm:text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 sm:gap-2 shadow-premium hover:brightness-110 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
                >
                  <Send className="w-4 h-4 shrink-0" />
                  <span className="sm:hidden">{isSaving ? 'Submitting...' : 'Submit Review'}</span>
                  <span className="hidden sm:inline">{isSaving ? 'Submitting...' : 'Submit for Duty Incharge Review'}</span>
                </button>
              </>
            )}
          </div>
        )}
      </div>
        </>
      )}
    </div>
  );
};
