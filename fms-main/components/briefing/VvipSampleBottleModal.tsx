import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  FlaskConical,
  X,
  RefreshCw,
  Hash,
  UserCheck,
  Plane,
  Shield,
  Crown,
  Plus,
  Search,
  CheckCircle2,
  Trash2,
  AlertTriangle,
  Loader2,
  ClipboardList,
} from 'lucide-react';
import {
  ShiftName,
  StaffMember,
  VvipBottleStatus,
  VvipBriefingEntry,
  VvipSampleBottleRecord,
} from '../../types';
import {
  getNextBottleNumber,
  isVvipBottlesTableUnavailable,
  vvipBottleService,
} from '../../services/vvipBottleService';
import { serverTimeService } from '../../services/serverTimeService';

interface VvipSampleBottleModalProps {
  isOpen: boolean;
  operationalDate: string;
  shift: ShiftName;
  user?: any;
  activeStaff: StaffMember[];
  shiftInCharges: string[];
  vvipFlights: VvipBriefingEntry[];
  allShiftFlightNumbers: string[];
  bottles: VvipSampleBottleRecord[];
  prefill?: { flightNumber?: string; vvipDetails?: string; fuelCheckTime?: string } | null;
  canEdit: boolean;
  onClose: () => void;
  onBottlesChanged: (records: VvipSampleBottleRecord[]) => void;
  notify: (message: string, type?: 'success' | 'error' | 'warning' | 'info') => void;
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const GIVEN_TO_PRESETS = ['MNDF', 'Airline', 'Flight Crew'];

const VVIP_DETAILS_PRESETS = [
  'PRESIDENT OF MALDIVES',
  'VICE PRESIDENT OF MALDIVES',
  'SPEAKER OF THE PARLIAMENT OF MALDIVES',
];

const STATUS_STYLES: Record<VvipBottleStatus, string> = {
  ISSUED: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/35',
  RETURNED: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/35',
  RETAINED: 'bg-amber-500/15 text-amber-400 border-amber-500/35',
  DISPOSED: 'bg-slate-500/15 text-slate-300 border-slate-500/35',
};

function formatDateDisplay(dateStr: string): string {
  const m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return dateStr;
  return `${m[3]} ${MONTHS_SHORT[parseInt(m[2], 10) - 1] || m[2]} ${m[1]}`;
}

function formatMvt(iso?: string): string {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    if (!isNaN(d.getTime())) {
      const p = serverTimeService.getMaldivesParts(d.getTime());
      return `${String(p.day).padStart(2, '0')}-${MONTHS_SHORT[p.month - 1]} ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
    }
  } catch { /* ignore */ }
  return iso;
}

export const VvipSampleBottleModal: React.FC<VvipSampleBottleModalProps> = ({
  isOpen,
  operationalDate,
  shift,
  user,
  activeStaff,
  shiftInCharges,
  vvipFlights,
  allShiftFlightNumbers,
  bottles,
  prefill,
  canEdit,
  onClose,
  onBottlesChanged,
  notify,
}) => {
  const [bottleNumber, setBottleNumber] = useState('');
  const [givenTo, setGivenTo] = useState('');
  const [flightNumber, setFlightNumber] = useState('');
  const [dutyInchargeName, setDutyInchargeName] = useState('');
  const [vvipDetails, setVvipDetails] = useState('');
  const [showVvipDetailsMenu, setShowVvipDetailsMenu] = useState(false);
  const [status, setStatus] = useState<VvipBottleStatus>('ISSUED');
  const [isSaving, setIsSaving] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [scope, setScope] = useState<'SHIFT' | 'TODAY' | 'ALL'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | VvipBottleStatus>('ALL');
  const [search, setSearch] = useState('');

  const defaultInchargeName = useMemo(() => {
    const firstIcId = (shiftInCharges || []).find(Boolean);
    const icStaff = firstIcId ? activeStaff.find((s) => s.id === firstIcId) : null;
    return icStaff?.name || user?.name || '';
  }, [shiftInCharges, activeStaff, user?.name]);

  const inchargeSuggestions = useMemo(() => {
    const set = new Set<string>();
    (shiftInCharges || []).forEach((id) => {
      const s = activeStaff.find((st) => st.id === id);
      if (s?.name) set.add(s.name);
    });
    activeStaff.forEach((s) => {
      if (String(s.role).toUpperCase() === 'ITP_MANAGER' && s.name) {
        set.add(s.name);
      }
    });
    if (user?.name) set.add(user.name);
    return Array.from(set).sort();
  }, [shiftInCharges, activeStaff, user?.name]);

  const flightSuggestions = useMemo(() => {
    const set = new Set<string>();
    (vvipFlights || []).forEach((v) => {
      if (v.flightNumber) set.add(v.flightNumber);
    });
    (allShiftFlightNumbers || []).forEach((fn) => {
      if (fn) set.add(fn);
    });
    return Array.from(set);
  }, [vvipFlights, allShiftFlightNumbers]);

  useEffect(() => {
    if (!isOpen) return;
    setBottleNumber(getNextBottleNumber(bottles, operationalDate));
    setDutyInchargeName(defaultInchargeName);
    setFlightNumber(prefill?.flightNumber || '');
    setVvipDetails(prefill?.vvipDetails || '');
    setGivenTo('');
    setStatus('ISSUED');
    setSearch('');
  }, [isOpen, prefill, operationalDate, defaultInchargeName, bottles.length]);

  if (!isOpen) return null;

  const handleFlightInput = (val: string) => {
    setFlightNumber(val.toUpperCase());
    const norm = val.replace(/\s+/g, '').toUpperCase();
    const match = (vvipFlights || []).find(
      (v) => v.flightNumber.replace(/\s+/g, '').toUpperCase() === norm
    );
    if (match && !vvipDetails.trim()) {
      setVvipDetails(match.vvipDetails);
    }
  };

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      const latest = await vvipBottleService.getBottles(30);
      onBottlesChanged(latest);
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bottleNumber.trim() || !givenTo.trim() || !flightNumber.trim() || !dutyInchargeName.trim() || !vvipDetails.trim()) {
      notify('Please fill all required VVIP sample bottle fields.', 'warning');
      return;
    }

    setIsSaving(true);
    try {
      const nowIso = serverTimeService.getServerIso();
      const matchedIc = activeStaff.find(
        (s) => s.name.toLowerCase().trim() === dutyInchargeName.toLowerCase().trim()
      );
      const normFn = flightNumber.replace(/\s+/g, '').toUpperCase();
      const matchedVvip = (vvipFlights || []).find(
        (v) => v.flightNumber.replace(/\s+/g, '').toUpperCase() === normFn
      );

      const newRecord: VvipSampleBottleRecord = {
        id: `vvip-btl-${serverTimeService.getServerEpochMs()}-${Math.random().toString(36).slice(2, 6)}`,
        operationalDate,
        shift,
        bottleNumber: bottleNumber.trim(),
        flightNumber: flightNumber.trim().toUpperCase(),
        vvipDetails: vvipDetails.trim(),
        givenTo: givenTo.trim(),
        dutyInchargeId: matchedIc?.id,
        dutyInchargeName: dutyInchargeName.trim(),
        fuelCheckTime: matchedVvip?.fuelCheckTime || prefill?.fuelCheckTime,
        status,
        issuedAt: nowIso,
        returnedAt: status === 'RETURNED' ? nowIso : undefined,
        returnedBy: status === 'RETURNED' ? user?.name : undefined,
        createdById: user?.id,
        createdByName: user?.name,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const res = await vvipBottleService.saveBottle(newRecord);
      const updated = [res.record, ...bottles.filter((b) => b.id !== res.record.id)];
      onBottlesChanged(updated);
      setBottleNumber(getNextBottleNumber(updated, operationalDate));
      setGivenTo('');
      setFlightNumber('');
      setVvipDetails('');
      setStatus('ISSUED');

      notify(
        res.savedToDb
          ? `VVIP Sample Bottle #${res.record.bottleNumber} logged to database.`
          : `VVIP Sample Bottle #${res.record.bottleNumber} saved locally (run VVIP SQL migration to sync to DB).`,
        res.savedToDb ? 'success' : 'warning'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleStatusChange = async (id: string, nextStatus: VvipBottleStatus) => {
    const updated = await vvipBottleService.updateBottleStatus(id, nextStatus, user?.name);
    if (updated) {
      onBottlesChanged(bottles.map((b) => (b.id === id ? updated : b)));
      notify(`Bottle #${updated.bottleNumber} marked ${nextStatus}.`, 'success');
    }
  };

  const handleDelete = async (rec: VvipSampleBottleRecord) => {
    await vvipBottleService.deleteBottle(rec.id);
    onBottlesChanged(bottles.filter((b) => b.id !== rec.id));
    notify(`Bottle #${rec.bottleNumber} removed.`, 'info');
  };

  const filtered = bottles.filter((rec) => {
    if (scope === 'SHIFT' && (rec.operationalDate !== operationalDate || rec.shift !== shift)) return false;
    if (scope === 'TODAY' && rec.operationalDate !== operationalDate) return false;
    if (statusFilter !== 'ALL' && rec.status !== statusFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        rec.bottleNumber.toLowerCase().includes(q) ||
        rec.flightNumber.toLowerCase().includes(q) ||
        rec.vvipDetails.toLowerCase().includes(q) ||
        rec.givenTo.toLowerCase().includes(q) ||
        rec.dutyInchargeName.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const issuedCount = bottles.filter((b) => b.status === 'ISSUED').length;

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-5">
      <div
        className="absolute inset-0 bg-surface-lowest/75 backdrop-blur-md"
        onClick={onClose}
      />
      <div className="card-premium w-full max-w-4xl max-h-[92dvh] flex flex-col relative z-10 border border-outline shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 sm:px-6 py-4 bg-gradient-to-r from-[#002046] to-[#0f172a] border-b border-outline shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-purple-500/20 text-purple-300 border border-purple-400/30">
              <FlaskConical className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-black text-white tracking-wide flex items-center gap-2">
                <span>VVIP Sample Bottle Monitoring</span>
                {issuedCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-indigo-500/30 text-indigo-200 border border-indigo-400/40">
                    {issuedCount} ISSUED
                  </span>
                )}
              </h2>
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-sky-300/80 mt-0.5">
                {shift.toUpperCase()} SHIFT • {formatDateDisplay(operationalDate)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={isRefreshing}
              className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
              title="Refresh records"
            >
              <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5 custom-scrollbar">
          {isVvipBottlesTableUnavailable() && (
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-[10.5px]">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
              <span>
                Run <code className="font-mono text-amber-200">migrations/20261220_vvip_sample_bottles.sql</code> in Supabase SQL Editor to sync records across all devices. Saved locally meanwhile.
              </span>
            </div>
          )}

          {/* Entry Form */}
          {canEdit && (
            <form
              onSubmit={handleSaveEntry}
              className="rounded-2xl bg-surface-dim border border-outline p-4 sm:p-5 space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-on-surface-dim mb-1.5">
                    <Hash className="w-3.5 h-3.5 text-purple-400" />
                    <span>Bottle Number <span className="text-error">*</span></span>
                  </label>
                  <input
                    type="text"
                    value={bottleNumber}
                    onChange={(e) => setBottleNumber(e.target.value)}
                    placeholder="e.g. 01"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-outline text-xs font-bold text-on-surface outline-none focus:border-purple-400"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-on-surface-dim">
                      <UserCheck className="w-3.5 h-3.5 text-purple-400" />
                      <span>Given To <span className="text-error">*</span></span>
                    </label>
                    <div className="flex items-center gap-1">
                      {GIVEN_TO_PRESETS.map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setGivenTo(p)}
                          className="px-1.5 py-0.5 rounded bg-surface hover:bg-purple-500/20 border border-outline text-[8px] font-black uppercase text-on-surface-dim hover:text-vvip cursor-pointer transition-colors"
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  </div>
                  <input
                    type="text"
                    value={givenTo}
                    onChange={(e) => setGivenTo(e.target.value)}
                    placeholder="MNDF, Airline, or recipient"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-outline text-xs font-bold text-on-surface outline-none focus:border-purple-400"
                  />
                </div>

                <div>
                  <label className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-on-surface-dim mb-1.5">
                    <Plane className="w-3.5 h-3.5 text-purple-400" />
                    <span>VVIP Flight No. <span className="text-error">*</span></span>
                  </label>
                  <input
                    type="text"
                    list="vvip-flight-suggestions"
                    value={flightNumber}
                    onChange={(e) => handleFlightInput(e.target.value)}
                    placeholder="Select or type Flight No."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-outline text-xs font-bold text-on-surface uppercase outline-none focus:border-purple-400"
                  />
                  <datalist id="vvip-flight-suggestions">
                    {flightSuggestions.map((fn) => (
                      <option key={fn} value={fn} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-on-surface-dim mb-1.5">
                    <Shield className="w-3.5 h-3.5 text-purple-400" />
                    <span>Duty Incharge <span className="text-error">*</span></span>
                  </label>
                  <input
                    type="text"
                    list="vvip-incharge-suggestions"
                    value={dutyInchargeName}
                    onChange={(e) => setDutyInchargeName(e.target.value)}
                    placeholder="Duty Incharge name"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-outline text-xs font-bold text-on-surface outline-none focus:border-purple-400"
                  />
                  <datalist id="vvip-incharge-suggestions">
                    {inchargeSuggestions.map((name) => (
                      <option key={name} value={name} />
                    ))}
                  </datalist>
                </div>

                <div className="sm:col-span-2 relative">
                  <label className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-on-surface-dim mb-1.5">
                    <Crown className="w-3.5 h-3.5 text-amber-400" />
                    <span>VVIP Details <span className="text-error">*</span></span>
                  </label>
                  <input
                    type="text"
                    value={vvipDetails}
                    onFocus={() => setShowVvipDetailsMenu(true)}
                    onBlur={() => setTimeout(() => setShowVvipDetailsMenu(false), 150)}
                    onChange={(e) => {
                      setVvipDetails(e.target.value);
                      setShowVvipDetailsMenu(true);
                    }}
                    placeholder="VIP / Delegation / Dignitary details & remarks"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-outline text-xs font-semibold text-on-surface outline-none focus:border-purple-400"
                  />
                  {showVvipDetailsMenu && (() => {
                    const q = vvipDetails.trim().toUpperCase();
                    const matches = q
                      ? VVIP_DETAILS_PRESETS.filter((p) => p.includes(q))
                      : VVIP_DETAILS_PRESETS;
                    if (matches.length === 0) return null;
                    return (
                      <div className="absolute left-0 right-0 mt-1 z-30 rounded-xl bg-surface border border-purple-500/35 shadow-2xl overflow-hidden py-1">
                        {matches.map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              setVvipDetails(preset);
                              setShowVvipDetailsMenu(false);
                            }}
                            className="w-full text-left px-3.5 py-2 text-[11px] font-black uppercase tracking-wider text-on-surface hover:bg-purple-500/15 hover:text-vvip transition-colors cursor-pointer"
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
                    );
                  })()}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-2.5">
                  <span className="text-[10px] font-black uppercase tracking-wider text-on-surface-dim">Status:</span>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as VvipBottleStatus)}
                    className="px-3 py-2 rounded-xl bg-surface border border-outline text-xs font-black uppercase text-on-surface outline-none focus:border-purple-400 cursor-pointer"
                  >
                    <option value="ISSUED" className="bg-surface text-on-surface">ISSUED</option>
                    <option value="RETURNED" className="bg-surface text-on-surface">RETURNED</option>
                    <option value="DISPOSED" className="bg-surface text-on-surface">DISPOSED</option>
                  </select>
                </div>

                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-xs font-black uppercase tracking-wider flex items-center gap-2 shadow-sm cursor-pointer"
                >
                  {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                  <span>Save Entry</span>
                </button>
              </div>
            </form>
          )}

          {/* Monitoring Sheet Toolbar */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <ClipboardList className="w-4 h-4 text-on-surface-dim" />
                <h3 className="text-xs font-black uppercase tracking-[0.18em] text-on-surface">
                  Monitoring Sheet
                </h3>
                <span className="px-2 py-0.5 rounded-full text-[9.5px] font-black bg-[#002046] text-sky-300 border border-sky-500/30">
                  {filtered.length}
                </span>
              </div>

              <div className="relative flex-1 sm:max-w-xs">
                <Search className="w-3.5 h-3.5 text-on-surface-dim opacity-50 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search bottle, flight, VIP, staff..."
                  className="w-full pl-9 pr-3 py-1.5 rounded-full bg-surface-dim border border-outline text-xs font-semibold text-on-surface outline-none focus:border-purple-400"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 bg-surface-dim p-1 rounded-xl border border-outline">
                {(['ALL', 'ISSUED', 'RETURNED', 'DISPOSED'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setStatusFilter(s)}
                    className={`px-2.5 py-1 rounded-lg text-[9px] font-black uppercase tracking-wider cursor-pointer transition-all ${
                      statusFilter === s
                        ? 'bg-purple-600 text-white'
                        : 'text-on-surface-dim hover:text-on-surface'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 bg-surface-dim p-1 rounded-xl border border-outline">
                {(
                  [
                    { id: 'SHIFT', label: 'This Shift' },
                    { id: 'TODAY', label: 'Today' },
                    { id: 'ALL', label: 'All (30d)' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setScope(t.id)}
                    className={`px-2.5 py-1 rounded-lg text-[9px] font-black uppercase tracking-wider cursor-pointer transition-all ${
                      scope === t.id
                        ? 'bg-primary/20 text-primary border border-primary/30'
                        : 'text-on-surface-dim hover:text-on-surface'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Records List */}
            {filtered.length === 0 ? (
              <div className="py-10 text-center rounded-2xl border border-dashed border-outline text-xs font-bold text-on-surface-dim opacity-60">
                No VVIP sample bottle records found for this filter.
              </div>
            ) : (
              <div className="space-y-2.5">
                {filtered.map((rec) => (
                  <div
                    key={rec.id}
                    className="rounded-2xl bg-surface-dim border border-outline hover:border-purple-500/40 p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-all"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-11 h-11 rounded-xl badge-vvip flex flex-col items-center justify-center shrink-0">
                        <span className="text-[7.5px] font-black uppercase opacity-70">BTL</span>
                        <span className="text-sm font-black leading-none">{rec.bottleNumber}</span>
                      </div>

                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-black text-on-surface">{rec.flightNumber}</span>
                          <span className={`px-2 py-0.5 rounded-full text-[8.5px] font-black uppercase tracking-wider border ${STATUS_STYLES[rec.status]}`}>
                            {rec.status}
                          </span>
                          <span className="text-[9.5px] font-bold text-on-surface-dim opacity-60">
                            {rec.shift} • {formatMvt(rec.issuedAt)}
                          </span>
                        </div>
                        <div className="text-xs font-semibold text-on-surface-dim truncate">
                          {rec.vvipDetails}
                        </div>
                        <div className="text-[10px] font-bold text-on-surface-dim opacity-65 flex flex-wrap gap-x-3 gap-y-0.5">
                          <span>Given To: <strong className="text-on-surface">{rec.givenTo}</strong></span>
                          <span>• Incharge: <strong className="text-on-surface">{rec.dutyInchargeName}</strong></span>
                          {rec.returnedAt && (
                            <span className="text-emerald-400">
                              • Returned {formatMvt(rec.returnedAt)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {canEdit && (
                      <div className="flex items-center gap-2 shrink-0 justify-end">
                        {rec.status === 'ISSUED' && (
                          <button
                            type="button"
                            onClick={() => handleStatusChange(rec.id, 'RETURNED')}
                            className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[9.5px] font-black uppercase tracking-wider flex items-center gap-1 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Mark Returned</span>
                          </button>
                        )}
                        <select
                          value={rec.status}
                          onChange={(e) => handleStatusChange(rec.id, e.target.value as VvipBottleStatus)}
                          className="px-2 py-1.5 rounded-xl bg-surface border border-outline text-[9.5px] font-black uppercase text-on-surface outline-none cursor-pointer"
                        >
                          <option value="ISSUED" className="bg-surface text-on-surface">ISSUED</option>
                          <option value="RETURNED" className="bg-surface text-on-surface">RETURNED</option>
                          <option value="DISPOSED" className="bg-surface text-on-surface">DISPOSED</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => handleDelete(rec)}
                          className="p-1.5 rounded-lg text-error hover:bg-error/10 transition-colors cursor-pointer"
                          title="Delete entry"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
