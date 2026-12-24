import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Calendar, UserCheck, Shield, Truck, Droplet, Fuel, Package, Home } from 'lucide-react';
import {
  AssignmentCategory,
  StaffRotationSummary,
  formatDateDDMMM,
} from '../../services/assignmentLogsService';

interface StaffAssignmentDetailModalProps {
  staffSummary: StaffRotationSummary | null;
  onClose: () => void;
}

const CATEGORY_META: Record<
  AssignmentCategory,
  { label: string; badgeClass: string; icon: React.ElementType }
> = {
  DOM: {
    label: 'Domestic',
    badgeClass: 'tone-sky border',
    icon: Home,
  },
  DAILY: {
    label: 'Daily Check',
    badgeClass: 'tone-emerald border',
    icon: Truck,
  },
  DIESEL: {
    label: 'Diesel',
    badgeClass: 'tone-amber border',
    icon: Fuel,
  },
  JET: {
    label: 'Jet Transfer',
    badgeClass: 'tone-purple border',
    icon: Droplet,
  },
  STOCK: {
    label: 'Stock Check',
    badgeClass: 'tone-cyan border',
    icon: Package,
  },
};

export const StaffAssignmentDetailModal: React.FC<StaffAssignmentDetailModalProps> = ({
  staffSummary,
  onClose,
}) => {
  const [filterCat, setFilterCat] = useState<'ALL' | AssignmentCategory>('ALL');

  const filteredEvents = useMemo(() => {
    if (!staffSummary) return [];
    if (filterCat === 'ALL') return staffSummary.events;
    return staffSummary.events.filter((e) => e.category === filterCat);
  }, [staffSummary, filterCat]);

  if (!staffSummary) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[88vh] bg-surface border border-outline rounded-3xl shadow-premium flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-5 sm:p-6 border-b border-outline/60 flex items-start justify-between gap-4 bg-surface-dim/50">
          <div className="flex items-start gap-4 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-primary/15 border border-primary/30 flex items-center justify-center shrink-0">
              <UserCheck className="w-6 h-6 text-primary" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <span className="px-2.5 py-0.5 rounded-lg bg-primary/15 text-primary border border-primary/30 text-[10px] font-black font-mono tracking-wider">
                  {staffSummary.rcNo}
                </span>
                <span className="px-2.5 py-0.5 rounded-lg bg-surface border border-outline text-[10px] font-black uppercase tracking-wider text-on-surface-dim flex items-center gap-1">
                  <Shield className="w-3 h-3" />
                  {staffSummary.designation || staffSummary.role.replace(/_/g, ' ')}
                </span>
              </div>
              <h2 className="text-lg sm:text-xl font-black text-on-surface tracking-tight truncate">
                {staffSummary.name}
              </h2>
              <p className="text-[11px] text-on-surface-dim opacity-70">
                Complete assignment rotation history in selected date range
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl border border-outline hover:bg-surface-dim text-on-surface-dim hover:text-on-surface transition-colors cursor-pointer"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Summary Stat Pills */}
        <div className="px-5 sm:px-6 py-4 grid grid-cols-3 sm:grid-cols-6 gap-2.5 border-b border-outline/40 bg-surface-dim/20">
          {[
            { label: 'DOM', value: staffSummary.counts.dom, last: staffSummary.lastDom, cls: 'tone-sky' },
            { label: 'DAILY', value: staffSummary.counts.daily, last: staffSummary.lastDaily, cls: 'tone-emerald' },
            { label: 'DIESEL', value: staffSummary.counts.diesel, last: staffSummary.lastDiesel, cls: 'tone-amber' },
            { label: 'JET', value: staffSummary.counts.jet, last: staffSummary.lastJet, cls: 'tone-purple' },
            { label: 'STOCK', value: staffSummary.counts.stock, last: staffSummary.lastStock, cls: 'tone-cyan' },
            { label: 'TOTAL', value: staffSummary.counts.total, last: undefined, cls: 'text-primary border-primary/30 bg-primary/10' },
          ].map((stat) => (
            <div key={stat.label} className={`rounded-xl border px-3 py-2 text-center ${stat.cls}`}>
              <div className="text-[9px] font-black uppercase tracking-widest opacity-80">{stat.label}</div>
              <div className="text-lg font-black leading-tight mt-0.5">{stat.value}</div>
              {stat.label !== 'TOTAL' && (
                <div className="text-[9px] opacity-75 font-mono truncate">
                  {stat.last ? formatDateDDMMM(stat.last) : '—'}
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Category Filter Bar */}
        <div className="px-5 sm:px-6 py-3 flex flex-wrap items-center gap-2 border-b border-outline/40">
          {(['ALL', 'DOM', 'DAILY', 'DIESEL', 'JET', 'STOCK'] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setFilterCat(cat)}
              className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all cursor-pointer border whitespace-nowrap ${
                filterCat === cat
                  ? 'kinetic-gradient text-white border-transparent shadow-sm'
                  : 'bg-surface-dim/50 text-on-surface-dim border-outline hover:border-primary/40 hover:text-on-surface'
              }`}
            >
              {cat === 'ALL' ? `All (${staffSummary.events.length})` : `${CATEGORY_META[cat].label}`}
            </button>
          ))}
        </div>

        {/* Chronological Table */}
        <div className="flex-1 overflow-y-auto custom-scrollbar">
          {filteredEvents.length === 0 ? (
            <div className="py-16 text-center text-on-surface-dim opacity-60">
              <Calendar className="w-8 h-8 mx-auto mb-2 opacity-50" />
              <p className="text-xs font-black uppercase tracking-widest">No assignments found for this filter</p>
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 bg-surface-dim z-10 border-b border-outline/60">
                <tr className="text-[10px] font-black uppercase tracking-widest text-on-surface-dim">
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-3">Day</th>
                  <th className="py-3 px-3">Shift</th>
                  <th className="py-3 px-3">Task</th>
                  <th className="py-3 px-3">Unit / Team</th>
                  <th className="py-3 px-3">Slot</th>
                  <th className="py-3 px-4">Partner</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline/30 text-xs">
                {filteredEvents.map((ev) => {
                  const meta = CATEGORY_META[ev.category];
                  const Icon = meta.icon;
                  return (
                    <tr key={ev.id} className="hover:bg-primary/5 transition-colors">
                      <td className="py-2.5 px-4 font-mono font-bold text-on-surface whitespace-nowrap">
                        {formatDateDDMMM(ev.date, true)}
                      </td>
                      <td className="py-2.5 px-3 font-bold text-on-surface-dim whitespace-nowrap">{ev.day}</td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase ${
                            ev.shift === 'Morning'
                              ? 'tone-amber border'
                              : ev.shift === 'Evening'
                              ? 'tone-sky border'
                              : 'tone-indigo border'
                          }`}
                        >
                          {ev.shift}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-black uppercase ${meta.badgeClass}`}>
                          <Icon className="w-3 h-3" />
                          {meta.label}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-bold text-on-surface whitespace-nowrap">{ev.detail}</td>
                      <td className="py-2.5 px-3 text-on-surface-dim whitespace-nowrap">{ev.roleSlot || '—'}</td>
                      <td className="py-2.5 px-4 text-on-surface whitespace-nowrap">{ev.partnerName || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
