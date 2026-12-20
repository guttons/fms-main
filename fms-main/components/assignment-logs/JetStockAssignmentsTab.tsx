import React, { useMemo, useState } from 'react';
import { LayoutGrid, List, Plus, Pencil, Trash2, Search, Droplet, Package } from 'lucide-react';
import { StaffMember } from '../../types';
import {
  JetTransferRecord,
  StockAssignmentRecord,
  formatDateDDMMM,
  formatShortDesignation,
  formatShortStaffName,
  resolveStaff,
} from '../../services/assignmentLogsService';
import { StaffNameTooltip } from './StaffNameTooltip';

interface JetStockAssignmentsTabProps {
  mode: 'JET' | 'STOCK';
  jetRecords: JetTransferRecord[];
  stockRecords: StockAssignmentRecord[];
  staff: StaffMember[];
  canEdit: boolean;
  onAdd: () => void;
  onEditJet: (rec: JetTransferRecord) => void;
  onDeleteJet: (rec: JetTransferRecord) => void;
  onEditStock: (rec: StockAssignmentRecord) => void;
  onDeleteStock: (rec: StockAssignmentRecord) => void;
  onSelectStaffId: (staffIdOrRaw: string) => void;
}

export const JetStockAssignmentsTab: React.FC<JetStockAssignmentsTabProps> = ({
  mode,
  jetRecords,
  stockRecords,
  staff,
  canEdit,
  onAdd,
  onEditJet,
  onDeleteJet,
  onEditStock,
  onDeleteStock,
  onSelectStaffId,
}) => {
  const [viewMode, setViewMode] = useState<'SHEET' | 'DETAILED'>('SHEET');
  const [search, setSearch] = useState('');

  const filteredJet = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return jetRecords;
    return jetRecords.filter((r) => {
      const op1 = resolveStaff(r.op1Id, staff);
      const op2 = resolveStaff(r.op2Id, staff);
      return (
        r.date.includes(q) ||
        r.day.toLowerCase().includes(q) ||
        (op1?.name || r.op1Id).toLowerCase().includes(q) ||
        (op2?.name || r.op2Id).toLowerCase().includes(q)
      );
    });
  }, [jetRecords, search, staff]);

  const filteredStock = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return stockRecords;
    return stockRecords.filter((r) => {
      const s = resolveStaff(r.staffId, staff);
      return (
        r.date.includes(q) ||
        r.day.toLowerCase().includes(q) ||
        (s?.name || r.staffId).toLowerCase().includes(q) ||
        (s?.employeeId || '').toLowerCase().includes(q)
      );
    });
  }, [stockRecords, search, staff]);

  // Top assigned counts strip
  const topCounts = useMemo(() => {
    const map = new Map<string, { id: string; name: string; count: number }>();
    const bump = (rawId: string) => {
      if (!rawId) return;
      const m = resolveStaff(rawId, staff);
      const key = m?.id || rawId;
      const prev = map.get(key) || { id: key, name: formatShortStaffName(m, rawId), count: 0 };
      prev.count += 1;
      map.set(key, prev);
    };
    if (mode === 'JET') {
      jetRecords.forEach((r) => {
        bump(r.op1Id);
        bump(r.op2Id);
      });
    } else {
      stockRecords.forEach((r) => bump(r.staffId));
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count).slice(0, 6);
  }, [mode, jetRecords, stockRecords, staff]);

  const totalCount = mode === 'JET' ? jetRecords.length : stockRecords.length;

  return (
    <div className="space-y-4">
      {/* Top summary strip (single-row inline pills, never stacked) */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 custom-scrollbar">
        <div
          className={`shrink-0 px-3.5 py-2 rounded-xl border flex items-center gap-2.5 whitespace-nowrap ${
            mode === 'JET'
              ? 'bg-purple-500/10 border-purple-500/30 text-purple-300'
              : 'bg-sky-500/10 border-sky-500/30 text-sky-300'
          }`}
        >
          {mode === 'JET' ? <Droplet className="w-3.5 h-3.5 shrink-0" /> : <Package className="w-3.5 h-3.5 shrink-0" />}
          <span className="text-[10px] font-black uppercase tracking-widest">
            {mode === 'JET' ? 'Jet Transfers' : 'Stock Checks'}
          </span>
          <span className="px-2 py-0.5 rounded-full bg-surface text-on-surface border border-outline/60 text-[10px] font-black leading-none">
            {totalCount}
          </span>
        </div>

        {topCounts.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelectStaffId(item.id)}
            className="shrink-0 px-3 py-2 rounded-xl bg-surface-dim/80 border border-outline hover:border-primary/40 inline-flex items-center gap-2 whitespace-nowrap transition-colors cursor-pointer"
          >
            <span className="text-[10px] font-black text-on-surface uppercase">{item.name}</span>
            <span className="text-[9.5px] text-primary font-mono font-black">{item.count}×</span>
          </button>
        ))}
      </div>

      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-outline bg-surface-dim/60 p-0.5 w-fit">
          <button
            type="button"
            onClick={() => setViewMode('SHEET')}
            className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest flex items-center gap-1.5 cursor-pointer transition-all ${
              viewMode === 'SHEET' ? 'kinetic-gradient text-white shadow-sm' : 'text-on-surface-dim hover:text-on-surface'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" /> Sheet View
          </button>
          <button
            type="button"
            onClick={() => setViewMode('DETAILED')}
            className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest flex items-center gap-1.5 cursor-pointer transition-all ${
              viewMode === 'DETAILED' ? 'kinetic-gradient text-white shadow-sm' : 'text-on-surface-dim hover:text-on-surface'
            }`}
          >
            <List className="w-3.5 h-3.5" /> Detailed
          </button>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 sm:w-56">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-dim opacity-60" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter staff or date..."
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-surface-dim border border-outline text-xs text-on-surface focus:outline-none focus:border-primary"
            />
          </div>
          {canEdit && (
            <button
              type="button"
              onClick={onAdd}
              className="px-3.5 py-2 rounded-xl kinetic-gradient hover:brightness-110 text-white text-[10px] font-black uppercase tracking-widest flex items-center gap-1.5 shrink-0 cursor-pointer shadow-sm"
            >
              <Plus className="w-3.5 h-3.5" /> Add
            </button>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="rounded-2xl border border-outline overflow-hidden bg-surface">
        <div className="overflow-x-auto custom-scrollbar">
          {mode === 'JET' ? (
            <table className="w-full border-collapse text-left">
              <thead className="bg-surface-dim/70 border-b border-outline sticky top-0 z-10">
                <tr className="text-[10px] font-black uppercase tracking-widest text-on-surface-dim">
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-3">Day</th>
                  <th className="py-3 px-3">Shift</th>
                  <th className="py-3 px-3">Jet Operator</th>
                  <th className="py-3 px-3">Jet Officer</th>
                  {viewMode === 'DETAILED' && <th className="py-3 px-3">Status</th>}
                  {canEdit && <th className="py-3 px-4 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-outline/30 text-xs">
                {filteredJet.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-14 text-center text-on-surface-dim opacity-60">
                      No jet transfer assignments in selected date range.
                    </td>
                  </tr>
                ) : (
                  filteredJet.map((r) => {
                    const op1 = resolveStaff(r.op1Id, staff);
                    const op2 = resolveStaff(r.op2Id, staff);
                    return (
                      <tr key={r.id} className="hover:bg-primary/5 transition-colors">
                        <td className="py-2.5 px-4 font-mono font-bold text-on-surface whitespace-nowrap">
                          {formatDateDDMMM(r.date, true)}
                        </td>
                        <td className="py-2.5 px-3 text-on-surface-dim font-bold">{r.day}</td>
                        <td className="py-2.5 px-3">
                          <span className="px-2 py-0.5 rounded-md bg-surface-dim border border-outline/60 text-[10px] font-black uppercase text-on-surface-dim">
                            {r.shift}
                          </span>
                        </td>
                        <td className="py-2.5 px-3">
                          {r.op1Id ? (
                            <StaffNameTooltip
                              staff={op1}
                              fallback={r.op1Id}
                              meta={`${r.shift} • Jet Transfer`}
                              onClick={() => onSelectStaffId(op1?.id || r.op1Id)}
                              className="text-left hover:text-primary cursor-pointer"
                            >
                              <div className="font-bold text-on-surface">
                                {formatShortStaffName(op1, r.op1Id)}
                              </div>
                              {viewMode === 'DETAILED' && op1?.employeeId && op1.employeeId !== '-' && (
                                <div className="text-[10px] font-mono text-on-surface-dim">{op1.employeeId}</div>
                              )}
                            </StaffNameTooltip>
                          ) : (
                            <span className="text-on-surface-dim/40">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          {r.op2Id ? (
                            <StaffNameTooltip
                              staff={op2}
                              fallback={r.op2Id}
                              meta={`${r.shift} • Jet Transfer`}
                              onClick={() => onSelectStaffId(op2?.id || r.op2Id)}
                              className="text-left hover:text-primary cursor-pointer"
                            >
                              <div className="font-bold text-on-surface">
                                {formatShortStaffName(op2, r.op2Id)}
                              </div>
                              {viewMode === 'DETAILED' && op2?.employeeId && op2.employeeId !== '-' && (
                                <div className="text-[10px] font-mono text-on-surface-dim">{op2.employeeId}</div>
                              )}
                            </StaffNameTooltip>
                          ) : (
                            <span className="text-on-surface-dim/40">—</span>
                          )}
                        </td>
                        {viewMode === 'DETAILED' && (
                          <td className="py-2.5 px-3">
                            <span className="px-2 py-0.5 rounded-md bg-purple-500/15 text-purple-300 border border-purple-500/30 text-[10px] font-black uppercase">
                              {r.enabled ? 'Active' : 'Inactive'}
                            </span>
                          </td>
                        )}
                        {canEdit && (
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => onEditJet(r)}
                                className="p-1.5 rounded-lg border border-outline hover:border-primary/50 hover:text-primary text-on-surface-dim cursor-pointer"
                                title="Edit"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteJet(r)}
                                className="p-1.5 rounded-lg border border-outline hover:border-error/50 hover:text-error text-on-surface-dim cursor-pointer"
                                title="Delete"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full border-collapse text-left">
              <thead className="bg-surface-dim/70 border-b border-outline sticky top-0 z-10">
                <tr className="text-[10px] font-black uppercase tracking-widest text-on-surface-dim">
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-3">Day</th>
                  <th className="py-3 px-3">Shift</th>
                  <th className="py-3 px-3">Assigned Staff</th>
                  {viewMode === 'DETAILED' && <th className="py-3 px-3">RC No</th>}
                  {viewMode === 'DETAILED' && <th className="py-3 px-3">Designation</th>}
                  {canEdit && <th className="py-3 px-4 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-outline/30 text-xs">
                {filteredStock.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-14 text-center text-on-surface-dim opacity-60">
                      No stock assignments in selected date range.
                    </td>
                  </tr>
                ) : (
                  filteredStock.map((r) => {
                    const s = resolveStaff(r.staffId, staff);
                    return (
                      <tr key={r.id} className="hover:bg-primary/5 transition-colors">
                        <td className="py-2.5 px-4 font-mono font-bold text-on-surface whitespace-nowrap">
                          {formatDateDDMMM(r.date, true)}
                        </td>
                        <td className="py-2.5 px-3 text-on-surface-dim font-bold">{r.day}</td>
                        <td className="py-2.5 px-3">
                          <span className="px-2 py-0.5 rounded-md bg-surface-dim border border-outline/60 text-[10px] font-black uppercase text-on-surface-dim">
                            {r.shift}
                          </span>
                        </td>
                        <td className="py-2.5 px-3">
                          <StaffNameTooltip
                            staff={s}
                            fallback={r.staffId}
                            meta={`${r.shift} • Stock Check`}
                            onClick={() => onSelectStaffId(s?.id || r.staffId)}
                            className="font-bold text-on-surface hover:text-primary cursor-pointer"
                          >
                            {formatShortStaffName(s, r.staffId)}
                          </StaffNameTooltip>
                        </td>
                        {viewMode === 'DETAILED' && (
                          <td className="py-2.5 px-3 font-mono text-primary font-bold">{s?.employeeId || '—'}</td>
                        )}
                        {viewMode === 'DETAILED' && (
                          <td className="py-2.5 px-3 text-on-surface-dim text-[10.5px] font-bold">
                            {formatShortDesignation(s)}
                          </td>
                        )}
                        {canEdit && (
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => onEditStock(r)}
                                className="p-1.5 rounded-lg border border-outline hover:border-primary/50 hover:text-primary text-on-surface-dim cursor-pointer"
                                title="Edit"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteStock(r)}
                                className="p-1.5 rounded-lg border border-outline hover:border-error/50 hover:text-error text-on-surface-dim cursor-pointer"
                                title="Delete"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};
