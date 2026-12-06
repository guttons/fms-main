import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  FileText,
  Info,
  Languages,
  Lock,
  Pencil,
  Save,
  Send,
  ShieldAlert,
  Trash2,
  Unlock,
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
  assignedEquipmentIds?: string[];
  isAdmin?: boolean;
  canEditForm?: boolean;
  readOnlyReason?: string;
  onSaveCheck: (check: QcEquipmentCheck, isSubmit: boolean) => Promise<void>;
  onDeleteCheck?: (check: QcEquipmentCheck) => Promise<void>;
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
  assignedEquipmentIds = [],
  isAdmin = false,
  canEditForm = true,
  readOnlyReason,
  onSaveCheck,
  onDeleteCheck,
  notify,
}) => {
  const isHd = category === 'HD';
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

  const langPrefKey = `fms_qc_lang_pref_${user.id || 'default'}`;
  const getSavedLangPref = (): 'en' | 'dv' => {
    try {
      const saved = localStorage.getItem(langPrefKey);
      if (saved === 'dv' || saved === 'en') return saved;
    } catch {}
    return 'en';
  };

  const [languageMode, setLanguageMode] = useState<QcLanguageMode>(() => {
    if (isHd) return 'en';
    return getSavedLangPref();
  });

  const handleSelectLanguage = (mode: 'en' | 'dv') => {
    haptic('TAP');
    setLanguageMode(mode);
    try {
      localStorage.setItem(langPrefKey, mode);
    } catch {}
  };
  const [items, setItems] = useState<QcEquipmentCheckItem[]>(() =>
    existingCheck?.items && existingCheck.items.length > 0
      ? existingCheck.items
      : selectedEquipmentId
      ? buildInitialQcItems(selectedEquipmentId)
      : []
  );

  const currentStaffRecord = useMemo(
    () => staffList.find((s) => s.id === user.id || s.name.toLowerCase() === user.name.toLowerCase()),
    [staffList, user.id, user.name]
  );

  const [signerName, setSignerName] = useState(existingCheck?.checkedByName || user.name || '');
  const [signerRc, setSignerRc] = useState(existingCheck?.checkedByRc || currentStaffRecord?.employeeId || '');
  const [signerDesignation, setSignerDesignation] = useState(
    existingCheck?.checkedByDesignation || user.designation || currentStaffRecord?.designation || (isHd ? 'HD Operator' : 'Operator, Refueller')
  );
  const [signatureDataUrl, setSignatureDataUrl] = useState<string | null>(
    existingCheck?.checkedBySignature || null
  );
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [adminEditUnlocked, setAdminEditUnlocked] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [criticalTipKey, setCriticalTipKey] = useState<string | null>(null);

  // Sync form state whenever vehicle, date, or remote record updates
  useEffect(() => {
    setAdminEditUnlocked(false);
    setConfirmDelete(false);
    setLanguageMode(isHd ? 'en' : getSavedLangPref());
    if (!selectedEquipmentId) {
      setItems([]);
      return;
    }
    if (existingCheck && existingCheck.equipmentId.toUpperCase() === selectedEquipmentId.toUpperCase()) {
      setItems(existingCheck.items?.length ? existingCheck.items : buildInitialQcItems(selectedEquipmentId));
      setSignerName(existingCheck.checkedByName || user.name || '');
      setSignerRc(existingCheck.checkedByRc || currentStaffRecord?.employeeId || '');
      setSignerDesignation(
        existingCheck.checkedByDesignation || user.designation || currentStaffRecord?.designation || (isHd ? 'HD Operator' : 'Operator, Refueller')
      );
      setSignatureDataUrl(existingCheck.checkedBySignature || null);
    } else {
      setItems(buildInitialQcItems(selectedEquipmentId));
      setSignerName(user.name || '');
      setSignerRc(currentStaffRecord?.employeeId || '');
      setSignerDesignation(user.designation || currentStaffRecord?.designation || (isHd ? 'HD Operator' : 'Operator, Refueller'));
      setSignatureDataUrl(null);
    }
  }, [existingCheck?.id, existingCheck?.updatedAt, selectedEquipmentId, isHd, user.id]);

  const isApprovedLocked = existingCheck?.status === 'APPROVED' && !(isAdmin && adminEditUnlocked);
  const isLocked = !canEditForm || isApprovedLocked;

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
      prev.map((it) => {
        if (it.key !== key) return it;
        const currentRemark = (it.remark || '').trim();
        const isAutoRemark = !currentRemark || currentRemark.startsWith('Tested:');
        const nextRemark =
          value === 'Other (see remarks)'
            ? isAutoRemark
              ? ''
              : it.remark
            : isAutoRemark
            ? value
              ? `Tested: ${value}`
              : ''
            : it.remark;
        return {
          ...it,
          meta: { ...it.meta, interlockTested: value },
          remark: nextRemark,
        };
      })
    );
  };

  const buildPayload = (isSubmit: boolean, preserveStatus = false): QcEquipmentCheck => {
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
      status: preserveStatus && existingCheck?.status
        ? existingCheck.status
        : isSubmit
        ? 'SUBMITTED'
        : existingCheck?.status === 'REJECTED'
        ? 'DRAFT'
        : existingCheck?.status || 'DRAFT',
      assignedOperatorId: assignedOperatorId || existingCheck?.assignedOperatorId || user.id,
      assignedOperatorName: assignedStaff?.name || existingCheck?.assignedOperatorName || user.name,
      checkedById: existingCheck?.checkedById || user.id,
      checkedByName: signerName.trim() || user.name,
      checkedByRc: signerRc.trim() || currentStaffRecord?.employeeId || '',
      checkedByDesignation: signerDesignation.trim() || currentStaffRecord?.designation || (isHd ? 'HD Operator' : 'Operator, Refueller'),
      checkedBySignature: signatureDataUrl || undefined,
      checkedAt: isSubmit ? (existingCheck?.checkedAt || serverTimeService.getServerIso()) : existingCheck?.checkedAt,
    };
  };

  const handleSaveOrSubmit = async (isSubmit: boolean, preserveStatus = false) => {
    if (isLocked || !hasSelection) return;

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
      const payload = buildPayload(isSubmit, preserveStatus);
      await onSaveCheck(payload, isSubmit && !preserveStatus);
      if (preserveStatus) {
        setAdminEditUnlocked(false);
        notify(`${payload.equipmentId} OM-001 record updated by Admin.`, 'success');
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!existingCheck || !onDeleteCheck) return;
    setIsDeleting(true);
    try {
      await onDeleteCheck(existingCheck);
      setConfirmDelete(false);
      setAdminEditUnlocked(false);
    } finally {
      setIsDeleting(false);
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
    const showEn = isHd || languageMode === 'en';
    const showDv = !isHd && languageMode === 'dv' && Boolean(item.labelDv);

    return (
      <div
        key={item.key}
        className={`p-3.5 sm:p-4 rounded-2xl border transition-all ${
          item.status === 'DEFECTIVE'
            ? 'bg-error/5 border-error/40 shadow-sm'
            : item.status === 'OK'
            ? 'bg-surface-dim/60 border-success/20'
            : 'bg-surface-dim/40 border-outline/60 hover:border-outline'
        }`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Item Label — RTL aligned cleanly when Dhivehi is active */}
          <div
            dir={showDv ? 'rtl' : 'ltr'}
            className="flex items-start gap-3 flex-1 min-w-0"
          >
            <span
              className={`w-7 h-7 rounded-xl text-[11px] font-black flex items-center justify-center shrink-0 border mt-0.5 ${
                item.status === 'OK'
                  ? 'bg-success/15 text-success border-success/30'
                  : item.status === 'DEFECTIVE'
                  ? 'bg-error/15 text-error border-error/30'
                  : 'bg-surface-lowest text-on-surface-dim border-outline'
              }`}
            >
              {item.srNo}
            </span>
            <div className={`flex-1 min-w-0 space-y-1.5 ${showDv ? 'text-right' : 'text-left'}`}>
              {showEn && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs sm:text-[13px] font-extrabold text-on-surface leading-snug">
                    {item.labelEn}
                  </span>
                </div>
              )}

              {showDv && (
                <div className="space-y-1">
                  <div className="font-faruma text-lg sm:text-lg text-on-surface leading-[1.95]">
                    {item.labelDv}
                  </div>
                  {item.actionDv && (
                    <div className="font-faruma text-sm text-primary font-medium leading-relaxed">
                      {item.actionDv}
                    </div>
                  )}
                </div>
              )}

              {showEn && (
                <div className="flex flex-wrap items-center gap-2 text-[10px] font-bold text-on-surface-dim opacity-70">
                  <span className="uppercase tracking-wider">Action: {item.actionEn}</span>
                </div>
              )}
            </div>
          </div>

          {/* Bottom Row on Mobile / Right Side on Desktop: Safety Critical icon+tooltip (bottom-left) + OK / DEFECT / N/A */}
          <div className="flex items-center justify-between lg:justify-end gap-2 shrink-0 w-full lg:w-auto pt-1 lg:pt-0">
            <div className="relative">
              {item.critical && (
                <>
                  <button
                    type="button"
                    title="Safety Critical"
                    aria-label="Safety Critical"
                    onClick={() => {
                      haptic('TAP');
                      setCriticalTipKey((prev) => (prev === item.key ? null : item.key));
                      window.setTimeout(() => {
                        setCriticalTipKey((prev) => (prev === item.key ? null : prev));
                      }, 1800);
                    }}
                    className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 sm:py-1 rounded-lg bg-amber-500/15 text-amber-400 border border-amber-500/30 hover:bg-amber-500/25 transition-all cursor-pointer"
                  >
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline text-[8.5px] font-black uppercase tracking-wider whitespace-nowrap">
                      Safety Critical
                    </span>
                  </button>
                  {criticalTipKey === item.key && (
                    <div className="sm:hidden absolute bottom-full mb-3 left-0 bg-surface-container border border-outline px-2.5 py-1.5 rounded-xl text-[9px] font-black text-amber-400 uppercase tracking-widest shadow-premium z-50 whitespace-nowrap animate-in fade-in slide-in-from-bottom-1 duration-200 pointer-events-none">
                      Safety Critical
                      <div className="absolute top-full left-3 w-0 h-0 border-x-4 border-x-transparent border-t-4 border-t-surface-container" />
                      <div className="absolute top-full left-3 w-0 h-0 border-x-4 border-x-transparent border-t-4 border-t-outline -z-10 mt-[1px]" />
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={isLocked}
                onClick={() => setItemStatus(item.key, 'OK')}
                className={`min-h-[36px] px-3 sm:px-3.5 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider border transition-all flex items-center gap-1 cursor-pointer active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed ${
                  item.status === 'OK'
                    ? 'bg-emerald-600 text-white border-emerald-400/50 shadow-sm'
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
                className={`min-h-[36px] px-3 sm:px-3.5 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider border transition-all flex items-center gap-1 cursor-pointer active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed ${
                  item.status === 'DEFECTIVE'
                    ? 'bg-rose-600 text-white border-rose-400/50 shadow-sm'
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
                className={`min-h-[36px] px-2.5 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider border transition-all cursor-pointer active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed ${
                  item.status === 'NA'
                    ? 'bg-slate-600 text-white border-slate-500'
                    : 'bg-surface-lowest text-on-surface-dim border-outline hover:text-on-surface'
                }`}
              >
                N/A
              </button>
            </div>
          </div>
        </div>

        {/* Special Widgets: Warning Lights / Bonding Reels / Random Interlock */}
        {item.meta?.warningLights && (
          <div className="mt-3 pt-2.5 border-t border-outline/30 space-y-2">
            <span className="block text-[9px] font-black uppercase tracking-wider text-on-surface-dim opacity-60">
              Verify Indicator Lights:
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {Object.entries(item.meta.warningLights).map(([label, checked]) => (
                <button
                  key={label}
                  type="button"
                  disabled={isLocked}
                  onClick={() => toggleMetaCheckbox(item.key, 'warningLights', label)}
                  className={`px-3 py-2 rounded-xl text-[10.5px] font-black border flex items-center gap-2 transition-all cursor-pointer disabled:opacity-60 ${
                    checked
                      ? 'bg-primary/15 text-primary border-primary/40'
                      : 'bg-surface-lowest text-on-surface-dim border-outline hover:border-primary/30'
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded flex items-center justify-center border text-[10px] shrink-0 ${
                      checked ? 'bg-primary text-white border-primary' : 'border-outline'
                    }`}
                  >
                    {checked ? '✓' : ''}
                  </span>
                  <span className="truncate">{label}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {item.meta?.bondingReels && Object.keys(item.meta.bondingReels).length > 0 && (
          <div className="mt-3 pt-2.5 border-t border-outline/30 space-y-2">
            <span className="block text-[9px] font-black uppercase tracking-wider text-on-surface-dim opacity-60">
              Bonding Cable Reels ({selectedEquipmentId}):
            </span>
            <div className="flex flex-wrap gap-2">
              {Object.entries(item.meta.bondingReels).map(([reel, checked]) => (
                <button
                  key={reel}
                  type="button"
                  disabled={isLocked}
                  onClick={() => toggleMetaCheckbox(item.key, 'bondingReels', reel)}
                  className={`px-3 py-2 rounded-xl text-[10.5px] font-black border flex items-center gap-2 transition-all cursor-pointer disabled:opacity-60 ${
                    checked
                      ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
                      : 'bg-surface-lowest text-on-surface-dim border-outline hover:border-emerald-500/30'
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded flex items-center justify-center border text-[10px] shrink-0 ${
                      checked ? 'bg-emerald-500 text-white border-emerald-500' : 'border-outline'
                    }`}
                  >
                    {checked ? '✓' : ''}
                  </span>
                  <span>{reel}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {item.key.includes('random_interlock') && (
          <div className="mt-3 pt-2.5 border-t border-outline/30 space-y-2">
            <label className="block text-[9px] font-black uppercase tracking-wider text-primary">
              JIG Mandatory — Random Interlock Point Tested:
            </label>
            <select
              disabled={isLocked}
              value={item.meta?.interlockTested || ''}
              onChange={(e) => {
                haptic('TAP');
                setInterlockTested(item.key, e.target.value);
              }}
              className="w-full sm:max-w-md bg-surface-lowest border border-outline rounded-xl px-3.5 py-2.5 text-xs font-bold text-on-surface outline-none focus:border-primary cursor-pointer disabled:opacity-60"
            >
              <option value="" className="bg-surface-dim text-on-surface-dim">
                -- Select Interlock Point Tested --
              </option>
              {interlockPresets.map((preset) => (
                <option key={preset} value={preset} className="bg-surface-dim text-on-surface">
                  {preset}
                </option>
              ))}
              <option value="Other (see remarks)" className="bg-surface-dim text-on-surface">
                Other (specify in remarks)
              </option>
            </select>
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

  const isDvOnly = !isHd && languageMode === 'dv';

  return (
    <div className="space-y-6">
      {/* Top Bar: Unified Equipment Picker + EQ Status on Left; 2-Option Language Toggle on Far Right */}
      <div className="card-premium p-4 sm:p-6 space-y-4 border border-outline">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
          {/* Left Side: Equipment Dropdown + Equipment Status (only when selected) */}
          <div className="flex flex-wrap items-end gap-2.5 sm:gap-3">
            <div className="min-w-[155px] sm:min-w-[190px]">
              <label className="block text-[9px] font-black uppercase tracking-[0.2em] text-on-surface-dim opacity-60 mb-1 truncate">
                Select Equipment (RF / HD)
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
                    <optgroup label="Refuellers (RF)">
                      {rfOptions.map((v) => (
                        <option key={v.id} value={v.id} className="bg-surface-dim text-on-surface">
                          {v.id} — {v.status}{assignedSet.has(v.id.toUpperCase()) ? ' ★' : ''}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {hdOptions.length > 0 && (
                    <optgroup label="Hydrant Dispensers (HD)">
                      {hdOptions.map((v) => (
                        <option key={v.id} value={v.id} className="bg-surface-dim text-on-surface">
                          {v.id} — {v.status}{assignedSet.has(v.id.toUpperCase()) ? ' ★' : ''}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
                <div className="w-full bg-surface-dim border border-outline peer-focus:border-primary rounded-xl px-3.5 py-2 text-xs sm:text-sm font-black text-on-surface flex items-center justify-between gap-2 pointer-events-none transition-colors">
                  <span className={selectedEquipmentId ? 'text-on-surface' : 'text-on-surface-dim'}>
                    {selectedEquipmentId || '-- Select Equipment --'}
                  </span>
                  <ChevronDown className="w-4 h-4 text-on-surface-dim shrink-0" />
                </div>
              </div>
            </div>

            {/* Equipment Status & QC Status right next to dropdown (only when selected) */}
            {hasSelection && selectedVehicle && (
              <span
                className={`px-3 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider border ${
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

            {hasSelection && existingCheck && (
              <span
                className={`px-3 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider border ${
                  existingCheck.status === 'APPROVED'
                    ? 'bg-success/15 text-success border-success/30'
                    : existingCheck.status === 'SUBMITTED'
                    ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                    : existingCheck.status === 'REJECTED'
                    ? 'bg-error/15 text-error border-error/30'
                    : 'bg-surface-dim text-on-surface-dim border-outline'
                }`}
              >
                QC: {existingCheck.status}
              </span>
            )}
          </div>

          {/* Right Side: PDF + Admin Controls + Far-Right Language Toggle (EN / ދިވެހި with icon) */}
          <div className="flex flex-wrap items-center justify-between lg:justify-end gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {hasSelection && (
                <span className="px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider bg-primary/10 text-primary border border-primary/20">
                  OM-001 • {isHd ? 'HD' : 'RF'}
                </span>
              )}

              {hasSelection && (
                <button
                  type="button"
                  onClick={() => handleExportPdf()}
                  className="px-3 py-1.5 rounded-xl bg-primary/10 text-primary border border-primary/30 hover:bg-sky-600 hover:text-white hover:border-transparent text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>PDF</span>
                </button>
              )}

              {hasSelection && isAdmin && existingCheck && (
                <>
                  {existingCheck.status === 'APPROVED' && !adminEditUnlocked ? (
                    <button
                      type="button"
                      onClick={() => {
                        haptic('TAP');
                        setAdminEditUnlocked(true);
                        notify('Admin Edit Mode unlocked. Make your edits and click "Save Admin Changes".', 'info');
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

                  {onDeleteCheck && (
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

            {/* Far-right 2-option Language Selector (RF only) */}
            {!isHd && (
              <div className="flex items-center bg-surface-dim p-1 rounded-xl border border-outline shrink-0 ml-auto lg:ml-1">
                <Languages className="w-3.5 h-3.5 text-primary mx-1.5 shrink-0" />
                {(
                  [
                    { id: 'en', label: 'English' },
                    { id: 'dv', label: 'ދިވެހި' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleSelectLanguage(opt.id)}
                    className={`px-3 py-1.5 rounded-lg text-[10px] font-black transition-all cursor-pointer whitespace-nowrap ${
                      opt.id === 'dv' ? 'font-faruma text-sm leading-none py-1' : ''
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
          </div>
        </div>

        {/* Read-Only Notice for Non-Assigned Normal ITP Staff */}
        {hasSelection && !canEditForm && (
          <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center gap-2.5 text-xs font-bold text-amber-400">
            <Lock className="w-4 h-4 shrink-0" />
            <span>
              {readOnlyReason || `Read-Only: Only the assigned ${isHd ? 'HD Operator' : 'RF Operator'} for ${selectedEquipmentId} can edit this check.`}
            </span>
          </div>
        )}

        {/* Admin Delete Confirmation Banner */}
        {confirmDelete && existingCheck && isAdmin && (
          <div className="p-4 rounded-2xl bg-error/10 border border-error/40 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs font-bold text-error">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                Permanently delete OM-001 QC record for <strong>{existingCheck.equipmentId}</strong> ({existingCheck.operationalDate})?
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

        {/* Admin Edit Unlocked Notice */}
        {isAdmin && adminEditUnlocked && existingCheck && (
          <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/35 flex items-center gap-2.5 text-xs font-bold text-amber-400">
            <Unlock className="w-4 h-4 shrink-0" />
            <span>Admin Edit Override active on certified record ({existingCheck.equipmentId}). Save below to update.</span>
          </div>
        )}

        {/* Rejected Review Feedback Banner */}
        {hasSelection && existingCheck?.status === 'REJECTED' && (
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
        {hasSelection && isApprovedLocked && (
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

        {/* Progress Bar (only when equipment is selected) */}
        {hasSelection && (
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
                  stats.defectCount > 0 ? 'bg-amber-500' : stats.pct === 100 ? 'bg-emerald-600' : 'bg-primary'
                }`}
                style={{ width: `${stats.pct}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Prompt to select equipment when none is selected */}
      {!hasSelection ? (
        <div className="card-premium p-10 text-center border border-dashed border-outline space-y-2">
          <ClipboardCheck className="w-10 h-10 text-primary/40 mx-auto" />
          <div className="text-sm font-black uppercase tracking-wider text-on-surface">
            Select an Equipment (RF or HD) above
          </div>
          <p className="text-xs text-on-surface-dim opacity-70 max-w-md mx-auto">
            The daily OM-001 inspection form automatically adapts to the selected Refueller or Hydrant Dispenser.
          </p>
        </div>
      ) : (
        <>
          {/* SECTION (A) AUTOMOTIVE */}
          <div className="card-premium p-4 sm:p-6 space-y-4 border border-outline">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-outline/50 pb-3">
              <div dir={isDvOnly ? 'rtl' : 'ltr'} className="flex items-center gap-3 min-w-0">
                <div className="p-2.5 rounded-xl bg-primary/10 text-primary border border-primary/20 shrink-0">
                  <Wrench className="w-4 h-4" />
                </div>
                <div className={`min-w-0 ${isDvOnly ? 'text-right' : 'text-left'}`}>
                  <h3 className={`font-[900] tracking-wider text-on-surface ${isDvOnly ? 'font-faruma text-lg leading-relaxed' : 'text-sm uppercase'}`}>
                    {isDvOnly ? (
                      <>
                        (A) އޮޓޮމޯޓިވް ޗެކް — <span dir="ltr">{selectedEquipmentId}</span>
                      </>
                    ) : (
                      `(A) Automotive Inspection — ${selectedEquipmentId}`
                    )}
                  </h3>
                  <p dir="ltr" className={`text-[10px] font-bold uppercase tracking-widest text-on-surface-dim opacity-60 ${isDvOnly ? 'text-right' : ''}`}>
                    {autoItems.length} Mechanical, Fluid &amp; Chassis Points
                  </p>
                </div>
              </div>
              {!isLocked && (
                <button
                  type="button"
                  onClick={() => markSectionAllOk('A')}
                  className="w-full sm:w-auto justify-center px-3.5 py-2 sm:py-1.5 rounded-xl bg-emerald-600 hover:brightness-110 text-white border border-emerald-400/40 text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 shadow-sm transition-all active:scale-95 cursor-pointer shrink-0 whitespace-nowrap"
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
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-outline/50 pb-3">
              <div dir={isDvOnly ? 'rtl' : 'ltr'} className="flex items-center gap-3 min-w-0">
                <div className="p-2.5 rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/20 shrink-0">
                  <ClipboardCheck className="w-4 h-4" />
                </div>
                <div className={`min-w-0 ${isDvOnly ? 'text-right' : 'text-left'}`}>
                  <h3 className={`font-[900] tracking-wider text-on-surface ${isDvOnly ? 'font-faruma text-lg leading-relaxed' : 'text-sm uppercase'}`}>
                    {isDvOnly ? (
                      <>
                        (B) ރީފިއުލިންގ އަދި ސޭފްޓީ — <span dir="ltr">{selectedEquipmentId}</span>
                      </>
                    ) : (
                      `(B) Refueling & Aviation Safety Systems — ${selectedEquipmentId}`
                    )}
                  </h3>
                  <p dir="ltr" className={`text-[10px] font-bold uppercase tracking-widest text-on-surface-dim opacity-60 ${isDvOnly ? 'text-right' : ''}`}>
                    {refuelItems.length} Interlocks, Seals, Deadman, Bonding &amp; Emergency Points
                  </p>
                </div>
              </div>
              {!isLocked && (
                <button
                  type="button"
                  onClick={() => markSectionAllOk('B')}
                  className="w-full sm:w-auto justify-center px-3.5 py-2 sm:py-1.5 rounded-xl bg-emerald-600 hover:brightness-110 text-white border border-emerald-400/40 text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 shadow-sm transition-all active:scale-95 cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  <span>Mark Section B OK</span>
                </button>
              )}
            </div>

            <div className="space-y-2.5">{refuelItems.map(renderChecklistRow)}</div>
          </div>

          {/* Mandatory Safety Notes — strictly respects Dhivehi / English selection */}
          <div className="p-4 sm:p-5 rounded-2xl bg-surface-dim/70 border border-outline space-y-2.5">
            <div className={`flex items-center gap-2 text-primary ${isDvOnly ? 'justify-end' : ''}`}>
              {!isDvOnly && <Info className="w-3.5 h-3.5 shrink-0" />}
              {isDvOnly ? (
                <span className="font-faruma text-base font-bold">މުހިންމު އިރުޝާދުތައް (OM-001)</span>
              ) : (
                <span className="text-[10px] font-black uppercase tracking-widest">
                  Mandatory Safety Notes (OM-001)
                </span>
              )}
              {isDvOnly && <Info className="w-3.5 h-3.5 shrink-0" />}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {notes.map((n, idx) => (
                <div key={idx} className="p-3.5 rounded-xl bg-surface-lowest border border-outline/60 space-y-1">
                  {(isHd || languageMode === 'en') && (
                    <div className="text-[11px] font-semibold text-on-surface">{n.en}</div>
                  )}
                  {!isHd && languageMode === 'dv' && (
                    <div className="font-faruma text-base sm:text-base text-on-surface leading-[1.95]">
                      {n.dv}
                    </div>
                  )}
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
                {isAdmin && adminEditUnlocked && existingCheck ? (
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
                      <span className="hidden sm:inline">{isSaving ? 'Submitting...' : `Submit for ${isHd ? 'HD' : 'RF'} Supervisor Review`}</span>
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
