import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Forward,
  X,
  Check,
  AlertTriangle,
  Clock,
  Plane,
  Activity,
  Zap,
  ArrowRight,
  Loader2,
  CheckSquare,
  Square,
} from 'lucide-react';
import {
  CarriedForwardFlight,
  CarryForwardReason,
  ShiftName,
} from '../../types';
import {
  formatShiftBadge,
  getNextShiftTarget,
  getPreviousShiftSource,
} from '../../services/briefingHandoverService';
import { serverTimeService } from '../../services/serverTimeService';

export interface CarryCandidateFlight {
  id: string;
  flightNumber: string;
  category: 'intl' | 'domestic' | 'adhoc';
  aircraftReg?: string;
  aircraftType?: string;
  stand?: string;
  route?: string;
  destination?: string;
  sta?: string;
  eta?: string;
  std?: string;
  date?: string;
  status?: string;
  assignedTo?: string;
  assignedOfficer?: string;
  assignedTeam?: string;
  vehicleId?: string;
  equipmentUsage?: 'HYDRANT' | 'REFUELLER';
  co?: string;
  operatorName?: string;
  isDomestic?: boolean;
  isAdhoc?: boolean;
}

interface CarryForwardFlightsModalProps {
  isOpen: boolean;
  mode: 'PUSH_NEXT' | 'PULL_PREV';
  currentDate: string;
  currentShift: ShiftName;
  candidates: CarryCandidateFlight[];
  existingCarried: CarriedForwardFlight[];
  preselectedFlightId?: string | null;
  user?: any;
  onClose: () => void;
  onConfirm: (flights: CarriedForwardFlight[]) => Promise<void>;
}

const REASONS: Array<{ id: CarryForwardReason; label: string; color: string }> = [
  { id: 'DELAYED', label: 'Delayed', color: 'bg-red-500/15 text-red-400 border-red-500/35' },
  { id: 'IN_PROGRESS', label: 'Ongoing / In Progress', color: 'bg-orange-500/15 text-orange-400 border-orange-500/35' },
  { id: 'INCOMPLETE', label: 'Incomplete / Pending', color: 'bg-amber-500/15 text-amber-400 border-amber-500/35' },
  { id: 'TECHNICAL_HOLD', label: 'Technical / Hold', color: 'bg-purple-500/15 text-purple-400 border-purple-500/35' },
  { id: 'OTHER', label: 'Other', color: 'bg-slate-500/15 text-slate-300 border-slate-500/35' },
];

function inferDefaultReason(status?: string): CarryForwardReason {
  const s = String(status || '').toUpperCase();
  if (s.includes('DELAY')) return 'DELAYED';
  if (s.includes('IN_PROGRESS') || s.includes('IN PROGRESS') || s.includes('FUEL')) return 'IN_PROGRESS';
  if (s.includes('HOLD') || s.includes('TECH') || s.includes('AOG')) return 'TECHNICAL_HOLD';
  return 'INCOMPLETE';
}

function isPriorityFlight(status?: string): boolean {
  const s = String(status || '').toUpperCase();
  return s.includes('DELAY') || s.includes('IN_PROGRESS') || s.includes('IN PROGRESS');
}

interface DraftConfig {
  reason: CarryForwardReason;
  revisedStd: string;
  handoverNote: string;
}

export const CarryForwardFlightsModal: React.FC<CarryForwardFlightsModalProps> = ({
  isOpen,
  mode,
  currentDate,
  currentShift,
  candidates,
  existingCarried,
  preselectedFlightId,
  user,
  onClose,
  onConfirm,
}) => {
  const sourceShiftObj = useMemo(
    () =>
      mode === 'PUSH_NEXT'
        ? { date: currentDate, shift: currentShift }
        : getPreviousShiftSource(currentDate, currentShift),
    [mode, currentDate, currentShift]
  );

  const targetShiftObj = useMemo(
    () =>
      mode === 'PUSH_NEXT'
        ? getNextShiftTarget(currentDate, currentShift)
        : { date: currentDate, shift: currentShift },
    [mode, currentDate, currentShift]
  );

  const existingByFn = useMemo(() => {
    const map = new Map<string, CarriedForwardFlight>();
    (existingCarried || []).forEach((cf) => {
      map.set((cf.flightNumber || '').replace(/\s+/g, '').toUpperCase(), cf);
    });
    return map;
  }, [existingCarried]);

  const sortedCandidates = useMemo(() => {
    return [...(candidates || [])]
      .filter((f) => {
        const st = String(f.status || '').toUpperCase().replace(/_/g, ' ');
        if (
          st.includes('COMPLETED') ||
          st.includes('DONE') ||
          st.includes('DEPART') ||
          st.includes('CANCEL') ||
          st.includes('CNL')
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (preselectedFlightId) {
          const ap = a.id === preselectedFlightId ? 0 : 1;
          const bp = b.id === preselectedFlightId ? 0 : 1;
          if (ap !== bp) return ap - bp;
        }
        const pa = isPriorityFlight(a.status) ? 0 : 1;
        const pb = isPriorityFlight(b.status) ? 0 : 1;
        if (pa !== pb) return pa - pb;
        return (a.std || '').localeCompare(b.std || '');
      });
  }, [candidates, preselectedFlightId]);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [configs, setConfigs] = useState<Record<string, DraftConfig>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | 'intl' | 'domestic' | 'adhoc'>('ALL');
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const initSelected = new Set<string>();
    const initConfigs: Record<string, DraftConfig> = {};

    sortedCandidates.forEach((f) => {
      const fnKey = (f.flightNumber || '').replace(/\s+/g, '').toUpperCase();
      const prev = existingByFn.get(fnKey);
      initConfigs[f.id] = {
        reason: prev?.reason || inferDefaultReason(f.status),
        revisedStd: prev?.revisedStd || '',
        handoverNote: prev?.handoverNote || '',
      };
      if (preselectedFlightId && f.id === preselectedFlightId) {
        initSelected.add(f.id);
      } else if (!preselectedFlightId && isPriorityFlight(f.status) && !prev) {
        initSelected.add(f.id);
      }
    });

    setSelectedIds(initSelected);
    setConfigs(initConfigs);
    setSearchQuery('');
    setCategoryFilter('ALL');
  }, [isOpen, preselectedFlightId, sortedCandidates, existingByFn]);

  if (!isOpen) return null;

  const intlCount = sortedCandidates.filter((f) => f.category === 'intl').length;
  const domCount = sortedCandidates.filter((f) => f.category === 'domestic').length;
  const adhocCount = sortedCandidates.filter((f) => f.category === 'adhoc').length;

  const filtered = sortedCandidates.filter((f) => {
    if (categoryFilter !== 'ALL' && f.category !== categoryFilter) return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      (f.flightNumber || '').toLowerCase().includes(q) ||
      (f.aircraftReg || '').toLowerCase().includes(q) ||
      (f.destination || f.route || '').toLowerCase().includes(q) ||
      (f.status || '').toLowerCase().includes(q)
    );
  });

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllDelayedAndOngoing = () => {
    const next = new Set<string>();
    filtered.forEach((f) => {
      if (isPriorityFlight(f.status)) next.add(f.id);
    });
    setSelectedIds(next);
  };

  const selectAllVisible = () => {
    const next = new Set(selectedIds);
    filtered.forEach((f) => next.add(f.id));
    setSelectedIds(next);
  };

  const updateConfig = (id: string, patch: Partial<DraftConfig>) => {
    setConfigs((prev) => ({
      ...prev,
      [id]: {
        ...(prev[id] || { reason: 'INCOMPLETE', revisedStd: '', handoverNote: '' }),
        ...patch,
      },
    }));
  };

  const handleSubmit = async () => {
    if (selectedIds.size === 0) return;
    setIsSaving(true);
    try {
      const nowIso = serverTimeService.getServerIso();
      const chosen: CarriedForwardFlight[] = sortedCandidates
        .filter((f) => selectedIds.has(f.id))
        .map((f) => {
          const cfg = configs[f.id] || {
            reason: inferDefaultReason(f.status),
            revisedStd: '',
            handoverNote: '',
          };
          const cleanFn = (f.flightNumber || '').replace(/\s+/g, '').toUpperCase();
          return {
            id: `cf-${sourceShiftObj.date}-${sourceShiftObj.shift}-${cleanFn}`,
            flightId: f.id,
            flightNumber: f.flightNumber,
            category: f.category,
            aircraftReg: f.aircraftReg,
            aircraftType: f.aircraftType,
            stand: f.stand,
            route: f.route,
            destination: f.destination,
            sta: f.sta,
            eta: f.eta,
            std: f.std,
            revisedStd: cfg.revisedStd.trim() || undefined,
            originalDate: (f.date ? f.date.split('T')[0] : sourceShiftObj.date) || sourceShiftObj.date,
            sourceDate: sourceShiftObj.date,
            sourceShift: sourceShiftObj.shift,
            targetDate: targetShiftObj.date,
            targetShift: targetShiftObj.shift,
            statusAtHandover: f.status || 'PENDING',
            reason: cfg.reason,
            handoverNote: cfg.handoverNote.trim() || undefined,
            assignedTo: f.assignedTo,
            assignedOfficer: f.assignedOfficer,
            assignedTeam: f.assignedTeam,
            vehicleId: f.vehicleId,
            equipmentUsage: f.equipmentUsage,
            co: f.co,
            operatorName: f.operatorName,
            isDomestic: f.category === 'domestic' || f.isDomestic,
            isAdhoc: f.category === 'adhoc' || f.isAdhoc,
            carriedById: user?.id || 'system',
            carriedByName: user?.name || 'Duty In-Charge',
            carriedAt: nowIso,
          };
        });

      await onConfirm(chosen);
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-5">
      <div
        className="absolute inset-0 bg-surface-lowest/75 backdrop-blur-md"
        onClick={() => !isSaving && onClose()}
      />
      <div className="card-premium p-5 sm:p-7 max-w-3xl w-full max-h-[90dvh] flex flex-col relative z-10 border border-outline shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-3 border-b border-outline pb-4 shrink-0">
          <div className="flex items-center gap-3.5">
            <div className="p-3 rounded-2xl bg-amber-500/15 text-amber-400 border border-amber-500/30">
              <Forward className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-black uppercase tracking-wider text-on-surface">
                {mode === 'PUSH_NEXT'
                  ? 'Carry Forward Flights to Next Shift'
                  : 'Pull Unfinished Flights from Previous Shift'}
              </h2>
              <div className="flex items-center gap-2 mt-1 text-[10px] font-black uppercase tracking-wider">
                <span className="px-2 py-0.5 rounded bg-surface-dim border border-outline text-on-surface-dim">
                  {formatShiftBadge(sourceShiftObj.date, sourceShiftObj.shift)}
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-amber-400" />
                <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-amber-400">
                  {formatShiftBadge(targetShiftObj.date, targetShiftObj.shift)}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            className="p-2 rounded-lg hover:bg-surface-container border border-outline/60 text-on-surface-dim cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'ALL', label: 'All', count: sortedCandidates.length },
                { id: 'intl', label: 'INT', count: intlCount },
                { id: 'domestic', label: 'DOM', count: domCount },
                ...(adhocCount > 0 ? [{ id: 'adhoc' as const, label: 'AD-HOC', count: adhocCount }] : []),
              ] as const
            ).map((pill) => {
              const active = categoryFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setCategoryFilter(pill.id)}
                  className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 border transition-all cursor-pointer ${
                    active
                      ? 'kinetic-gradient text-white border-transparent shadow-sm'
                      : 'bg-surface-dim text-on-surface-dim border-outline hover:border-primary/40 hover:text-on-surface'
                  }`}
                >
                  <span>{pill.label}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[8.5px] font-black leading-none ${
                      active ? 'bg-white/25 text-white' : 'bg-surface text-on-surface-dim'
                    }`}
                  >
                    {pill.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter by flight number, reg, route, or status..."
              className="flex-1 min-w-[200px] px-3.5 py-2 rounded-xl bg-surface-dim border border-outline text-xs font-semibold text-on-surface outline-none focus:border-primary"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={selectAllDelayedAndOngoing}
                className="px-3 py-2 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-amber-400 text-[9.5px] font-black uppercase tracking-wider cursor-pointer"
              >
                Delayed &amp; Ongoing
              </button>
              <button
                type="button"
                onClick={selectAllVisible}
                className="px-3 py-2 rounded-xl bg-surface-dim hover:bg-surface-container border border-outline text-on-surface-dim text-[9.5px] font-black uppercase tracking-wider cursor-pointer"
              >
                Select All
              </button>
              {selectedIds.size > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="px-3 py-2 rounded-xl bg-surface-dim hover:bg-rose-500/10 border border-outline text-on-surface-dim hover:text-rose-400 text-[9.5px] font-black uppercase tracking-wider cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto pr-1 space-y-2.5 custom-scrollbar">
          {filtered.length === 0 ? (
            <div className="py-12 text-center border border-dashed border-outline rounded-2xl text-xs font-bold text-on-surface-dim opacity-55">
              No pending, delayed, or ongoing flights available in {sourceShiftObj.shift} Shift ({sourceShiftObj.date}).
            </div>
          ) : (
            filtered.map((flight) => {
              const isSelected = selectedIds.has(flight.id);
              const fnKey = (flight.flightNumber || '').replace(/\s+/g, '').toUpperCase();
              const alreadyCarried = existingByFn.has(fnKey);
              const cfg = configs[flight.id] || {
                reason: inferDefaultReason(flight.status),
                revisedStd: '',
                handoverNote: '',
              };
              const isDelayedOrOngoing = isPriorityFlight(flight.status);

              return (
                <div
                  key={flight.id}
                  className={`rounded-2xl border p-3.5 sm:p-4 transition-all ${
                    isSelected
                      ? 'bg-amber-500/5 border-amber-500/45 shadow-sm'
                      : 'bg-surface-dim border-outline hover:border-outline-active'
                  }`}
                >
                  <div
                    onClick={() => toggleSelect(flight.id)}
                    className="flex items-center justify-between gap-3 cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className={isSelected ? 'text-amber-400' : 'text-on-surface-dim opacity-50'}>
                        {isSelected ? <CheckSquare className="w-5 h-5" /> : <Square className="w-5 h-5" />}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-black text-on-surface tracking-tight">
                            {flight.flightNumber}
                          </span>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[8.5px] font-black uppercase bg-surface border border-outline text-on-surface-dim">
                            {flight.category === 'intl' ? (
                              <Plane className="w-2.5 h-2.5" />
                            ) : flight.category === 'domestic' ? (
                              <Activity className="w-2.5 h-2.5" />
                            ) : (
                              <Zap className="w-2.5 h-2.5" />
                            )}
                            {flight.category.toUpperCase()}
                          </span>
                          {alreadyCarried && (
                            <span className="px-2 py-0.5 rounded-full text-[8.5px] font-black uppercase bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                              Already Carried
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] font-bold text-on-surface-dim opacity-65 mt-0.5 flex flex-wrap items-center gap-x-2">
                          <span>STD: {flight.std || '--:--'}</span>
                          {flight.eta && flight.eta !== flight.sta && <span>• ETA: {flight.eta}</span>}
                          {flight.aircraftReg && <span>• {flight.aircraftReg}</span>}
                          {(flight.route || flight.destination) && (
                            <span>• {flight.route || flight.destination}</span>
                          )}
                        </div>
                      </div>
                    </div>

                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[9px] font-black uppercase tracking-wider border shrink-0 ${
                        isDelayedOrOngoing
                          ? 'bg-red-500/15 text-red-400 border-red-500/35'
                          : 'bg-sky-500/10 text-sky-400 border-sky-500/30'
                      }`}
                    >
                      {isDelayedOrOngoing ? (
                        <AlertTriangle className="w-3 h-3" />
                      ) : (
                        <Clock className="w-3 h-3" />
                      )}
                      {String(flight.status || 'PENDING').replace(/_/g, ' ')}
                    </span>
                  </div>

                  {isSelected && (
                    <div className="mt-3.5 pt-3.5 border-t border-outline/50 space-y-3 animate-in fade-in duration-150">
                      <div>
                        <label className="block text-[8.5px] font-black uppercase tracking-[0.2em] text-on-surface-dim opacity-60 mb-1.5">
                          Carry-Forward Reason
                        </label>
                        <div className="flex flex-wrap gap-1.5">
                          {REASONS.map((r) => (
                            <button
                              key={r.id}
                              type="button"
                              onClick={() => updateConfig(flight.id, { reason: r.id })}
                              className={`px-2.5 py-1 rounded-lg text-[9.5px] font-black uppercase tracking-wider border transition-all cursor-pointer ${
                                cfg.reason === r.id
                                  ? r.color + ' ring-1 ring-current'
                                  : 'bg-surface border-outline text-on-surface-dim opacity-65 hover:opacity-100'
                              }`}
                            >
                              {r.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div>
                          <label className="block text-[8.5px] font-black uppercase tracking-[0.2em] text-on-surface-dim opacity-60 mb-1">
                            Revised ETD (Optional)
                          </label>
                          <input
                            type="text"
                            value={cfg.revisedStd}
                            onChange={(e) => updateConfig(flight.id, { revisedStd: e.target.value })}
                            placeholder="e.g. 16:45"
                            className="w-full px-3 py-2 rounded-xl bg-surface border border-outline text-xs font-bold text-on-surface outline-none focus:border-amber-400"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[8.5px] font-black uppercase tracking-[0.2em] text-on-surface-dim opacity-60 mb-1">
                            Handover Note for Incoming Shift
                          </label>
                          <input
                            type="text"
                            value={cfg.handoverNote}
                            onChange={(e) => updateConfig(flight.id, { handoverNote: e.target.value })}
                            placeholder="e.g., Delayed inbound, refueling pending final fuel figure..."
                            className="w-full px-3 py-2 rounded-xl bg-surface border border-outline text-xs font-semibold text-on-surface outline-none focus:border-amber-400"
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-outline shrink-0">
          <span className="text-[10px] font-black uppercase tracking-wider text-on-surface-dim">
            {selectedIds.size} flight{selectedIds.size === 1 ? '' : 's'} selected for handover to{' '}
            <span className="text-amber-400">
              {formatShiftBadge(targetShiftObj.date, targetShiftObj.shift)}
            </span>
          </span>
          <div className="flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={isSaving}
              onClick={onClose}
              className="px-5 py-2.5 rounded-xl border border-outline text-[10px] font-black uppercase tracking-wider text-on-surface-dim hover:bg-surface-dim cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isSaving || selectedIds.size === 0}
              onClick={handleSubmit}
              className="px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-[10px] font-black uppercase tracking-wider flex items-center gap-2 cursor-pointer shadow-sm"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Transferring...</span>
                </>
              ) : (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>
                    Carry Forward ({selectedIds.size}) to {targetShiftObj.shift}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
