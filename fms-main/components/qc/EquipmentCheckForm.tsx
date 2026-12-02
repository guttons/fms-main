import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCheck,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  Globe,
  Info,
  Lock,
  Save,
  Send,
  ShieldAlert,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import {
  Equipment,
  QcEquipmentCheck,
  QcEquipmentCheckItem,
  QcItemState,
  QcLanguageMode,
  StaffMember,
  User,
} from '../../types';
import {
  HD_DAILY_NOTES,
  HD_INTERLOCK_PRESETS,
  RF_DAILY_NOTES,
  RF_INTERLOCK_PRESETS,
  buildInitialQcItems,
  getVehicleQcProfile,
} from '../../constants/qcChecklists';
import { SignatureAcknowledgment } from '../SignatureAcknowledgment';
import { qcPdfService } from '../../services/qcPdfService';
import { serverTimeService } from '../../services/serverTimeService';
import { haptic } from '../../utils/haptics';

interface EquipmentCheckFormProps {
  category: 'RF' | 'HD';
  vehicles: Equipment[];
  selectedEquipmentId: string;
  onSelectEquipmentId: (id: string) => void;
  operationalDate: string;
  shift: 'Morning' | 'Evening' | 'Night';
  user: User;
  staffList: StaffMember[];
  existingCheck?: QcEquipmentCheck;
  assignedOperatorId?: string;
  onSaveCheck: (check: QcEquipmentCheck, isSubmit: boolean) => Promise<void>;
  notify: (msg: string, type?: 'success' | 'error' | 'warning' | 'info') => void;
}

export const EquipmentCheckForm: React.FC<EquipmentCheckFormProps> = ({
  category,
  vehicles,
  selectedEquipmentId,
  onSelectEquipmentId,
  operationalDate,
  shift,
  user,
  staffList,
  existingCheck,
  assignedOperatorId,
  onSaveCheck,
  notify,
}) => {
  const isHd = category === 'HD';
  const profile = useMemo(() => getVehicleQcProfile(selectedEquipmentId), [selectedEquipmentId]);

  const [languageMode, setLanguageMode] = useState<QcLanguageMode>(() =>
    existingCheck?.languageMode || (isHd ? 'en' : 'bilingual')
  );
  const [items, setItems] = useState<QcEquipmentCheckItem[]>(() =>
    existingCheck?.items && existingCheck.items.length > 0
      ? existingCheck.items
      : buildInitialQcItems(selectedEquipmentId)
  );

  const currentStaffRecord = useMemo(
    () => staffList.find((s) => s.id === user.id || s.name.toLowerCase() === user.name.toLowerCase()),
    [staffList, user.id, user.name]
  );

  const [signerName, setSignerName] = useState(existingCheck?.checkedByName || user.name || '');
  const [signerRc, setSignerRc] = useState(existingCheck?.checkedByRc || currentStaffRecord?.employeeId || '');
  const [signerDesignation, setSignerDesignation] = useState(
    existingCheck?.checkedByDesignation || user.designation || (isHd ? 'HD Operator' : 'ITP Operator')
  );
  const [signatureDataUrl, setSignatureDataUrl] = useState<string | null>(
    existingCheck?.checkedBySignature || null
  );
  const [isSaving, setIsSaving] = useState(false);

  // Sync form state whenever vehicle, date, or remote record updates
  useEffect(() => {
    if (existingCheck && existingCheck.equipmentId.toUpperCase() === selectedEquipmentId.toUpperCase()) {
      setItems(existingCheck.items?.length ? existingCheck.items : buildInitialQcItems(selectedEquipmentId));
      setLanguageMode(existingCheck.languageMode || (isHd ? 'en' : 'bilingual'));
      setSignerName(existingCheck.checkedByName || user.name || '');
      setSignerRc(existingCheck.checkedByRc || currentStaffRecord?.employeeId || '');
      setSignerDesignation(
        existingCheck.checkedByDesignation || user.designation || (isHd ? 'HD Operator' : 'ITP Operator')
      );
      setSignatureDataUrl(existingCheck.checkedBySignature || null);
    } else {
      setItems(buildInitialQcItems(selectedEquipmentId));
      setLanguageMode(isHd ? 'en' : 'bilingual');
      setSignerName(user.name || '');
      setSignerRc(currentStaffRecord?.employeeId || '');
      setSignerDesignation(user.designation || (isHd ? 'HD Operator' : 'ITP Operator'));
      setSignatureDataUrl(null);
    }
  }, [existingCheck?.id, existingCheck?.updatedAt, selectedEquipmentId, isHd]);

  const isLocked = existingCheck?.status === 'APPROVED';

  const autoItems = useMemo(() => items.filter((i) => i.section === 'A'), [items]);
  const refuelItems = useMemo(() => items.filter((i) => i.section === 'B'), [items]);

  const stats = useMemo(() => {
    const total = items.length;
    const checked = items.filter((i) => i.status !== 'PENDING').length;
    const okCount = items.filter((i) => i.status === 'OK').length;
    const defectCount = items.filter((i) => i.status === 'DEFECTIVE').length;
    const criticalDefects = items.filter((i) => i.status === 'DEFECTIVE' && i.critical);
    return { total, checked, okCount, defectCount, criticalDefects, pct: total > 0 ? Math.round((checked / total) * 100) : 0 };
  }, [items]);

  const updateItem = (key: string, patch: Partial<QcEquipmentCheckItem>) => {
    if (isLocked) return;
    setItems((prev) => prev.map((it) => (it.key === key ? { ...it, ...patch } : it)));
  };

  const setItemStatus = (key: string, status: QcItemState) => {
    if (isLocked) return;
    haptic('TAP');
    setItems((prev) =>
      prev.map((it) => {
        if (it.key !== key) return it;
        const nextMeta = it.meta ? { ...it.meta } : undefined;
        // If marking warning lights or bonding reels OK and none ticked yet, auto-tick all for convenience
        if (status === 'OK' && nextMeta?.warningLights) {
          const anyTicked = Object.values(nextMeta.warningLights).some(Boolean);
          if (!anyTicked) {
            nextMeta.warningLights = Object.fromEntries(
              Object.keys(nextMeta.warningLights).map((k) => [k, true])
            );
          }
        }
        if (status === 'OK' && nextMeta?.bondingReels) {
          const anyTicked = Object.values(nextMeta.bondingReels).some(Boolean);
          if (!anyTicked) {
            nextMeta.bondingReels = Object.fromEntries(
              Object.keys(nextMeta.bondingReels).map((k) => [k, true])
            );
          }
        }
        return { ...it, status, meta: nextMeta };
      })
    );
  };

  const markSectionAllOk = (section: 'A' | 'B') => {
    if (isLocked) return;
    haptic('SUCCESS');
    setItems((prev) =>
      prev.map((it) => {
        if (it.section !== section) return it;
        if (it.status === 'DEFECTIVE') return it; // never overwrite flagged defects
        const nextMeta = it.meta ? { ...it.meta } : undefined;
        if (nextMeta?.warningLights) {
          nextMeta.warningLights = Object.fromEntries(
            Object.keys(nextMeta.warningLights).map((k) => [k, true])
          );
        }
        if (nextMeta?.bondingReels) {
          nextMeta.bondingReels = Object.fromEntries(
            Object.keys(nextMeta.bondingReels).map((k) => [k, true])
          );
        }
        return { ...it, status: 'OK', meta: nextMeta };
      })
    );
    notify(`Section (${section}) marked OK. Please verify any defects or interlock point before submitting.`, 'info');
  };

  const toggleMetaCheckbox = (
    key: string,
    field: 'warningLights' | 'bondingReels',
    optionLabel: string
  ) => {
    if (isLocked) return;
    haptic('TAP');
    setItems((prev) =>
      prev.map((it) => {
        if (it.key !== key) return it;
        const currentGroup = it.meta?.[field] || {};
        return {
          ...it,
          meta: {
            ...it.meta,
            [field]: {
              ...currentGroup,
              [optionLabel]: !currentGroup[optionLabel],
            },
          },
        };
      })
    );
  };

  const setInterlockTested = (key: string, value: string) => {
    if (isLocked) return;
    setItems((prev) =>
      prev.map((it) =>
        it.key === key
          ? {
              ...it,
              meta: { ...it.meta, interlockTested: value },
              remark: it.remark || (value ? `Tested: ${value}` : ''),
            }
          : it
      )
    );
  };

  const buildPayload = (isSubmit: boolean): QcEquipmentCheck => {
    const defectiveItems = items.filter((i) => i.status === 'DEFECTIVE');
    const hasCritical = defectiveItems.some((i) => i.critical);
    const overallStatus: QcEquipmentCheck['overallStatus'] = hasCritical
      ? 'HOLD'
      : defectiveItems.length > 0
      ? 'DEFECT_REPORTED'
      : 'PASS';
    const defectSummary = defectiveItems.map((d) => `${d.labelEn}${d.remark ? ` (${d.remark})` : ''}`).join('; ');

    const assignedStaff = staffList.find((s) => s.id === assignedOperatorId);
    const docId = existingCheck?.id || `om001_${operationalDate}_${selectedEquipmentId.toUpperCase()}`;

    return {
      ...existingCheck,
      id: docId,
      operationalDate,
      shift,
      equipmentId: selectedEquipmentId.toUpperCase(),
      equipmentCategory: category,
      formNumber: 'OM-001',
      languageMode,
      items,
      overallStatus,
      defectCount: defectiveItems.length,
      defectSummary: defectSummary || undefined,
      status: isSubmit ? 'SUBMITTED' : existingCheck?.status === 'REJECTED' ? 'DRAFT' : existingCheck?.status || 'DRAFT',
      assignedOperatorId: assignedOperatorId || existingCheck?.assignedOperatorId || user.id,
      assignedOperatorName: assignedStaff?.name || existingCheck?.assignedOperatorName || user.name,
      checkedById: user.id,
      checkedByName: signerName.trim() || user.name,
      checkedByRc: signerRc.trim() || currentStaffRecord?.employeeId || '',
      checkedByDesignation: signerDesignation.trim() || (isHd ? 'HD Operator' : 'ITP Operator'),
      checkedBySignature: signatureDataUrl || undefined,
      checkedAt: isSubmit ? serverTimeService.getServerIso() : existingCheck?.checkedAt,
    };
  };

  const handleSaveOrSubmit = async (isSubmit: boolean) => {
    if (isLocked) return;

    if (isSubmit) {
      const unchecked = items.filter((i) => i.status === 'PENDING');
      if (unchecked.length > 0) {
        notify(`Please complete all ${unchecked.length} remaining check item(s) before submitting.`, 'warning');
        return;
      }

      const defectWithoutRemark = items.find((i) => i.status === 'DEFECTIVE' && !(i.remark || '').trim());
      if (defectWithoutRemark) {
        notify(`Please enter a defect remark for "${defectWithoutRemark.labelEn}".`, 'warning');
        return;
      }

      const interlockItem = items.find((i) => i.key.includes('random_interlock'));
      if (interlockItem && interlockItem.status === 'OK' && !(interlockItem.meta?.interlockTested || interlockItem.remark || '').trim()) {
        notify('JIG Requirement: Please specify which Random Interlock point was tested.', 'warning');
        return;
      }

      if (!signerName.trim()) {
        notify('Please enter your name in the Checked By section.', 'warning');
        return;
      }
      if (!signatureDataUrl) {
        notify('Please provide your digital signature before submitting for supervisor review.', 'warning');
        return;
      }
    }

    setIsSaving(true);
    try {
      const payload = buildPayload(isSubmit);
      await onSaveCheck(payload, isSubmit);
    } finally {
      setIsSaving(false);
    }
  };

  const handleExportPdf = (overrideLang?: QcLanguageMode) => {
    const ok = qcPdfService.printOm001(buildPayload(false), overrideLang || languageMode);
    if (!ok) {
      notify('Please allow pop-ups in your browser to preview/save the PDF.', 'warning');
    }
  };

  const interlockPresets = isHd ? HD_INTERLOCK_PRESETS : RF_INTERLOCK_PRESETS;
  const notes = isHd ? HD_DAILY_NOTES : RF_DAILY_NOTES;

  const renderChecklistRow = (item: QcEquipmentCheckItem) => {
    const showEn = isHd || languageMode === 'en' || languageMode === 'bilingual';
    const showDv = !isHd && (languageMode === 'dv' || languageMode === 'bilingual') && Boolean(item.labelDv);
    const isAdBlue = item.key === 'rf_auto_adblue';

    return (
      <div
        key={item.key}
        className={`p-3.5 sm:p-4 rounded-2xl border transition-all ${
          item.status === 'DEFECTIVE'
            ? 'bg-error/5 border-error/40 shadow-sm'
            : item.status === 'OK'
            ? 'bg-surface-dim/60 border-success/20'
            : isAdBlue
            ? 'bg-sky-500/5 border-sky-400/40'
            : 'bg-surface-dim/40 border-outline/60 hover:border-outline'
        }`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Item Label */}
          <div className="flex items-start gap-3 flex-1 min-w-0">
            <span
              className={`w-7 h-7 rounded-xl text-[11px] font-black flex items-center justify-center shrink-0 border ${
                item.status === 'OK'
                  ? 'bg-success/15 text-success border-success/30'
                  : item.status === 'DEFECTIVE'
                  ? 'bg-error/15 text-error border-error/30'
                  : 'bg-surface-lowest text-on-surface-dim border-outline'
              }`}
            >
              {item.srNo}
            </span>
            <div className="flex-1 min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                {showEn && (
                  <span className="text-xs sm:text-[13px] font-extrabold text-on-surface leading-snug">
                    {item.labelEn}
                  </span>
                )}
                {isAdBlue && (
                  <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-sky-500/15 text-sky-400 border border-sky-400/30">
                    RF-16/17 AdBlue Point
                  </span>
                )}
                {item.critical && (
                  <span className="px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-wider bg-amber-500/10 text-amber-400 border border-amber-500/20">
                    Safety Critical
                  </span>
                )}
              </div>

              {showDv && (
                <div className="font-faruma text-sm sm:text-[15px] text-on-surface/90 pt-0.5">
                  {item.labelDv}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 text-[10px] font-bold text-on-surface-dim opacity-70">
                {showEn && <span className="uppercase tracking-wider">Action: {item.actionEn}</span>}
                {showDv && item.actionDv && (
                  <span className="font-faruma text-xs text-primary/90">{item.actionDv}</span>
                )}
              </div>
            </div>
          </div>

          {/* OK / DEFECTIVE / N/A Buttons */}
          <div className="flex items-center gap-1.5 shrink-0 self-end lg:self-center">
            <button
              type="button"
              disabled={isLocked}
              onClick={() => setItemStatus(item.key, 'OK')}
              className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider border transition-all flex items-center gap-1.5 cursor-pointer active:scale-95 ${
                item.status === 'OK'
                  ? 'bg-success text-white border-success shadow-sm'
                  : 'bg-surface-lowest text-on-surface-dim border-outline hover:border-success/50 hover:text-success'
              }`}
            >
              <Check className="w-3.5 h-3.5" />
              <span>OK</span>
            </button>

            <button
              type="button"
              disabled={isLocked}
              onClick={() => setItemStatus(item.key, 'DEFECTIVE')}
              className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider border transition-all flex items-center gap-1.5 cursor-pointer active:scale-95 ${
                item.status === 'DEFECTIVE'
                  ? 'bg-error text-white border-error shadow-sm'
                  : 'bg-surface-lowest text-on-surface-dim border-outline hover:border-error/50 hover:text-error'
              }`}
            >
              <X className="w-3.5 h-3.5" />
              <span>Defect</span>
            </button>

            <button
              type="button"
              disabled={isLocked}
              onClick={() => setItemStatus(item.key, 'NA')}
              className={`min-h-[38px] px-2.5 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider border transition-all cursor-pointer active:scale-95 ${
                item.status === 'NA'
                  ? 'bg-slate-600 text-white border-slate-500'
                  : 'bg-surface-lowest text-on-surface-dim border-outline hover:text-on-surface'
              }`}
            >
              N/A
            </button>
          </div>
        </div>

        {/* Special Widgets: Warning Lights / Bonding Reels / Random Interlock */}
        {item.meta?.warningLights && (
          <div className="mt-3 pt-2.5 border-t border-outline/30 flex flex-wrap items-center gap-2">
            <span className="text-[9px] font-black uppercase tracking-wider text-on-surface-dim opacity-60">
              Verify Indicator Lights:
            </span>
            {Object.entries(item.meta.warningLights).map(([label, checked]) => (
              <button
                key={label}
                type="button"
                disabled={isLocked}
                onClick={() => toggleMetaCheckbox(item.key, 'warningLights', label)}
                className={`px-2.5 py-1 rounded-lg text-[10px] font-black border flex items-center gap-1.5 transition-all cursor-pointer ${
                  checked
                    ? 'bg-primary/15 text-primary border-primary/40'
                    : 'bg-surface-lowest text-on-surface-dim border-outline'
                }`}
              >
                <span
                  className={`w-3.5 h-3.5 rounded flex items-center justify-center border text-[9px] ${
                    checked ? 'bg-primary text-white border-primary' : 'border-outline'
                  }`}
                >
                  {checked ? '✓' : ''}
                </span>
                {label}
              </button>
            ))}
          </div>
        )}

        {item.meta?.bondingReels && Object.keys(item.meta.bondingReels).length > 0 && (
          <div className="mt-3 pt-2.5 border-t border-outline/30 flex flex-wrap items-center gap-2">
            <span className="text-[9px] font-black uppercase tracking-wider text-on-surface-dim opacity-60">
              Bonding Cable Reels ({selectedEquipmentId}):
            </span>
            {Object.entries(item.meta.bondingReels).map(([reel, checked]) => (
              <button
                key={reel}
                type="button"
                disabled={isLocked}
                onClick={() => toggleMetaCheckbox(item.key, 'bondingReels', reel)}
                className={`px-2.5 py-1 rounded-lg text-[10px] font-black border flex items-center gap-1.5 transition-all cursor-pointer ${
                  checked
                    ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
                    : 'bg-surface-lowest text-on-surface-dim border-outline'
                }`}
              >
                <span
                  className={`w-3.5 h-3.5 rounded flex items-center justify-center border text-[9px] ${
                    checked ? 'bg-emerald-500 text-white border-emerald-500' : 'border-outline'
                  }`}
                >
                  {checked ? '✓' : ''}
                </span>
                {reel}
              </button>
            ))}
          </div>
        )}

        {item.key.includes('random_interlock') && (
          <div className="mt-3 pt-2.5 border-t border-outline/30 space-y-2">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="text-[9px] font-black uppercase tracking-wider text-primary">
                JIG Mandatory — Select Random Interlock Tested:
              </span>
              {item.meta?.interlockTested && (
                <span className="text-[10px] font-black text-success">
                  Selected: {item.meta.interlockTested}
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {interlockPresets.map((preset) => {
                const active = item.meta?.interlockTested === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    disabled={isLocked}
                    onClick={() => setInterlockTested(item.key, preset)}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-all cursor-pointer ${
                      active
                        ? 'bg-primary text-white border-primary'
                        : 'bg-surface-lowest text-on-surface-dim border-outline hover:border-primary/40 hover:text-on-surface'
                    }`}
                  >
                    {preset}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Remark input (always visible if Defective, or compact optional note) */}
        {(item.status === 'DEFECTIVE' || item.key.includes('random_interlock') || (item.remark && item.remark.length > 0)) && (
          <div className="mt-2.5">
            <input
              type="text"
              disabled={isLocked}
              value={item.remark || ''}
              onChange={(e) => updateItem(item.key, { remark: e.target.value })}
              placeholder={
                item.status === 'DEFECTIVE'
                  ? 'REQUIRED: Describe defect, broken seal ID, or leak location...'
                  : 'Optional remarks / observations...'
              }
              className={`w-full px-3 py-2 rounded-xl text-xs font-semibold outline-none border transition-all ${
                item.status === 'DEFECTIVE'
                  ? 'bg-error/5 border-error/40 text-on-surface placeholder:text-error/60 focus:border-error'
                  : 'bg-surface-lowest border-outline text-on-surface focus:border-primary'
              }`}
            />
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Top Bar: Vehicle Picker + Language Switcher (RF) + Status */}
      <div className="card-premium p-4 sm:p-6 space-y-4 border border-outline">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <label className="block text-[9px] font-black uppercase tracking-[0.2em] text-on-surface-dim opacity-60 mb-1">
                {isHd ? 'Select Hydrant Dispenser' : 'Select Refueller'}
              </label>
              <select
                value={selectedEquipmentId}
                onChange={(e) => onSelectEquipmentId(e.target.value)}
                className="bg-surface-dim border border-outline rounded-xl px-4 py-2.5 text-sm font-black text-on-surface outline-none focus:border-primary cursor-pointer min-w-[160px]"
              >
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id} className="bg-surface-dim text-on-surface">
                    {v.id} {['RF-16', 'RF-17'].includes(v.id.toUpperCase()) ? '(+ AdBlue)' : ''} — {v.status}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-4">
              <span className="px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider bg-primary/10 text-primary border border-primary/20">
                FORM NO: OM-001
              </span>
              {!isHd && profile.hasAdBlue && (
                <span className="px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider bg-sky-500/15 text-sky-400 border border-sky-400/30 flex items-center gap-1.5">
                  <Sparkles className="w-3 h-3" /> AdBlue Level Enabled
                </span>
              )}
              {existingCheck && (
                <span
                  className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider border ${
                    existingCheck.status === 'APPROVED'
                      ? 'bg-success/15 text-success border-success/30'
                      : existingCheck.status === 'SUBMITTED'
                      ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                      : existingCheck.status === 'REJECTED'
                      ? 'bg-error/15 text-error border-error/30'
                      : 'bg-surface-dim text-on-surface-dim border-outline'
                  }`}
                >
                  Status: {existingCheck.status}
                </span>
              )}
            </div>
          </div>

          {/* Language Switcher for RF Daily Check Forms (Faruma Dhivehi / English / Bilingual) */}
          <div className="flex flex-wrap items-center gap-2">
            {!isHd && (
              <div className="flex items-center bg-surface-dim p-1 rounded-xl border border-outline">
                <Globe className="w-3.5 h-3.5 text-primary mx-2 shrink-0" />
                {(
                  [
                    { id: 'bilingual', label: 'EN + ދިވެހި' },
                    { id: 'en', label: 'English' },
                    { id: 'dv', label: 'ދިވެހި (Faruma)' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      haptic('TAP');
                      setLanguageMode(opt.id);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-[10px] font-black transition-all cursor-pointer ${
                      opt.id === 'dv' ? 'font-faruma text-xs' : ''
                    } ${
                      languageMode === opt.id
                        ? 'kinetic-gradient text-white shadow-sm'
                        : 'text-on-surface-dim hover:text-on-surface'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={() => handleExportPdf()}
              className="px-3.5 py-2.5 rounded-xl bg-primary/10 text-primary border border-primary/30 hover:bg-primary hover:text-white text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Export OM-001 PDF</span>
            </button>
          </div>
        </div>

        {/* Rejected Review Feedback Banner */}
        {existingCheck?.status === 'REJECTED' && (
          <div className="p-4 rounded-2xl bg-error/10 border border-error/30 flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-error shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="text-xs font-black text-error uppercase tracking-wider">
                Returned by Duty Incharge ({existingCheck.reviewedByName || 'Supervisor'}) — Correction Required
              </div>
              <p className="text-xs font-semibold text-on-surface">
                {existingCheck.reviewNotes || 'Please re-verify flagged points and resubmit.'}
              </p>
            </div>
          </div>
        )}

        {/* Approved Locked Banner */}
        {isLocked && (
          <div className="p-4 rounded-2xl bg-success/10 border border-success/30 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Lock className="w-5 h-5 text-success shrink-0" />
              <div>
                <div className="text-xs font-black text-success uppercase tracking-wider">
                  Verified &amp; Signed Off by {existingCheck?.reviewedByName} ({existingCheck?.reviewedByRc || 'Supervisor'})
                </div>
                <div className="text-[11px] font-semibold text-on-surface-dim">
                  This daily inspection log is certified and locked for audit retention.
                </div>
              </div>
            </div>
            {!isHd && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleExportPdf('bilingual')}
                  className="px-3 py-1.5 rounded-xl bg-surface-lowest border border-outline text-[10px] font-black text-on-surface hover:border-primary cursor-pointer"
                >
                  PDF (Bilingual)
                </button>
                <button
                  type="button"
                  onClick={() => handleExportPdf('en')}
                  className="px-3 py-1.5 rounded-xl bg-surface-lowest border border-outline text-[10px] font-black text-on-surface hover:border-primary cursor-pointer"
                >
                  PDF (English)
                </button>
                <button
                  type="button"
                  onClick={() => handleExportPdf('dv')}
                  className="px-3 py-1.5 rounded-xl bg-surface-lowest border border-outline text-xs font-faruma text-on-surface hover:border-primary cursor-pointer"
                >
                  PDF (ދިވެހި)
                </button>
              </div>
            )}
          </div>
        )}

        {/* Progress Bar */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider">
            <span className="text-on-surface-dim">
              Inspection Progress: {stats.checked} / {stats.total} Points ({stats.pct}%)
            </span>
            <div className="flex items-center gap-3">
              <span className="text-success">{stats.okCount} OK</span>
              {stats.defectCount > 0 && (
                <span className="text-error flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3" /> {stats.defectCount} Defect(s)
                </span>
              )}
            </div>
          </div>
          <div className="w-full h-2 bg-surface-dim rounded-full overflow-hidden border border-outline/40">
            <div
              className={`h-full transition-all duration-500 ${
                stats.defectCount > 0 ? 'bg-amber-500' : stats.pct === 100 ? 'bg-success' : 'bg-primary'
              }`}
              style={{ width: `${stats.pct}%` }}
            />
          </div>
        </div>
      </div>

      {/* SECTION (A) AUTOMOTIVE */}
      <div className="card-premium p-4 sm:p-6 space-y-4 border border-outline">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-outline/50 pb-3">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-primary/10 text-primary border border-primary/20">
              <Wrench className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-[900] uppercase tracking-wider text-on-surface">
                (A) Automotive Inspection — {selectedEquipmentId}
              </h3>
              <p className="text-[10px] font-bold uppercase tracking-widest text-on-surface-dim opacity-60">
                {autoItems.length} Mechanical, Fluid &amp; Chassis Points
              </p>
            </div>
          </div>
          {!isLocked && (
            <button
              type="button"
              onClick={() => markSectionAllOk('A')}
              className="px-3 py-1.5 rounded-xl bg-success/10 text-success border border-success/30 hover:bg-success hover:text-white text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              <span>Mark Section A OK</span>
            </button>
          )}
        </div>

        <div className="space-y-2.5">{autoItems.map(renderChecklistRow)}</div>
      </div>

      {/* SECTION (B) REFUELING */}
      <div className="card-premium p-4 sm:p-6 space-y-4 border border-outline">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-outline/50 pb-3">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/20">
              <ClipboardCheck className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-[900] uppercase tracking-wider text-on-surface">
                (B) Refueling &amp; Aviation Safety Systems — {selectedEquipmentId}
              </h3>
              <p className="text-[10px] font-bold uppercase tracking-widest text-on-surface-dim opacity-60">
                {refuelItems.length} Interlocks, Seals, Deadman, Bonding &amp; Emergency Points
              </p>
            </div>
          </div>
          {!isLocked && (
            <button
              type="button"
              onClick={() => markSectionAllOk('B')}
              className="px-3 py-1.5 rounded-xl bg-success/10 text-success border border-success/30 hover:bg-success hover:text-white text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              <span>Mark Section B OK</span>
            </button>
          )}
        </div>

        <div className="space-y-2.5">{refuelItems.map(renderChecklistRow)}</div>
      </div>

      {/* Bilingual Safety Notes */}
      <div className="p-4 sm:p-5 rounded-2xl bg-surface-dim/70 border border-outline space-y-2.5">
        <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-primary">
          <Info className="w-3.5 h-3.5" />
          <span>Mandatory Operational Notes (OM-001)</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {notes.map((n, idx) => (
            <div key={idx} className="p-3 rounded-xl bg-surface-lowest border border-outline/60 space-y-1">
              <div className="text-[11px] font-semibold text-on-surface">{n.en}</div>
              <div className="font-faruma text-xs text-on-surface-dim">{n.dv}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Digital Sign-Off (Checked By) */}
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
              placeholder="e.g. A-6600"
              className="w-full px-3.5 py-2.5 bg-surface-dim border border-outline rounded-xl text-sm font-black text-on-surface uppercase outline-none focus:border-primary"
            />
          </div>
          <div className="card-premium p-4 border border-outline flex items-center justify-between">
            <div>
              <div className="text-[9px] font-black uppercase tracking-[0.2em] text-on-surface-dim opacity-60">
                Overall Readiness Verdict
              </div>
              <div
                className={`text-base font-[900] uppercase mt-1 ${
                  stats.criticalDefects.length > 0
                    ? 'text-error'
                    : stats.defectCount > 0
                    ? 'text-warning'
                    : 'text-success'
                }`}
              >
                {stats.criticalDefects.length > 0
                  ? `CRITICAL HOLD (${stats.defectCount} DEFECTS)`
                  : stats.defectCount > 0
                  ? `DEFECT REPORTED (${stats.defectCount})`
                  : 'SERVICEABLE / ALL CLEAR'}
              </div>
            </div>
            <CheckCircle2
              className={`w-7 h-7 ${
                stats.defectCount > 0 ? 'text-warning' : 'text-success'
              }`}
            />
          </div>
        </div>

        <SignatureAcknowledgment
          title={`Checked By — ${isHd ? 'HD Operator' : 'RF Operator'} Certification`}
          subtitle={`Daily Equipment Check Log (OM-001) • ${selectedEquipmentId}`}
          declarationText="I certify that I have physically inspected all automotive and aviation refueling safety items above in accordance with MACL Fuel Services & JIG operational standards. Any defects or broken seals have been accurately recorded."
          signerName={signerName}
          onSignerNameChange={setSignerName}
          signerDesignation={signerDesignation}
          onSignerDesignationChange={setSignerDesignation}
          designationPresets={isHd ? ['HD Operator', 'Hydrant Ops Officer', 'Senior HD Operator'] : ['ITP Operator', 'Senior ITP Operator', 'Refueller Operator']}
          signatureDataUrl={signatureDataUrl}
          onSignatureChange={setSignatureDataUrl}
          disabled={isLocked}
          required
        />

        {!isLocked && (
          <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
            <button
              type="button"
              disabled={isSaving}
              onClick={() => handleSaveOrSubmit(false)}
              className="px-5 py-3 rounded-xl bg-surface-dim border border-outline hover:border-primary/40 text-on-surface text-xs font-black uppercase tracking-wider flex items-center gap-2 transition-all cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>Save Draft</span>
            </button>
            <button
              type="button"
              disabled={isSaving}
              onClick={() => handleSaveOrSubmit(true)}
              className="px-6 py-3 rounded-xl kinetic-gradient text-white text-xs font-black uppercase tracking-wider flex items-center gap-2 shadow-premium hover:brightness-110 active:scale-95 transition-all cursor-pointer"
            >
              <Send className="w-4 h-4" />
              <span>{isSaving ? 'Submitting...' : `Submit for ${isHd ? 'HD' : 'RF'} Supervisor Review`}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
