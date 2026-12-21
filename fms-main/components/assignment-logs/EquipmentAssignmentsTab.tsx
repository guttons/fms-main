import React, { useMemo, useState } from 'react';
import { LayoutGrid, List, Plus, Pencil, Trash2, Search, CheckCircle2 } from 'lucide-react';
import { Equipment, StaffMember } from '../../types';
import {
  AssignmentShift,
  EquipmentAssignmentRecord,
  formatDateDDMMM,
  formatDayShort,
  formatShortStaffName,
  resolveStaff,
  sortEquipmentIds,
} from '../../services/assignmentLogsService';
import { StaffNameTooltip } from './StaffNameTooltip';

interface EquipmentAssignmentsTabProps {
  mode: 'DAILY' | 'DIESEL';
  records: EquipmentAssignmentRecord[];
  equipment: Equipment[];
  staff: StaffMember[];
  canEdit: boolean;
  onAdd: () => void;
  onEdit: (record: EquipmentAssignmentRecord) => void;
  onDelete: (record: EquipmentAssignmentRecord) => void;
  onSelectStaffId: (staffIdOrRaw: string) => void;
}

export const EquipmentAssignmentsTab: React.FC<EquipmentAssignmentsTabProps> = ({
  mode,
  records,
  equipment,
  staff,
  canEdit,
  onAdd,
  onEdit,
  onDelete,
  onSelectStaffId,
}) => {
  const [viewMode, setViewMode] = useState<'MATRIX' | 'DETAILED'>('MATRIX');
  const [activeOnly, setActiveOnly] = useState(true);
  const [eqFilter, setEqFilter] = useState('ALL');
  const [shiftFilter, setShiftFilter] = useState<'ALL' | AssignmentShift>('ALL');
  const [search, setSearch] = useState('');

  const allEquipIds = useMemo(() => {
    const ids = new Set<string>();
    equipment.forEach((e) => ids.add(e.id));
    records.forEach((r) => ids.add(r.equipmentId));
    return sortEquipmentIds(Array.from(ids));
  }, [equipment, records]);

  const activeEquipIds = useMemo(
    () => sortEquipmentIds(records.map((r) => r.equipmentId)),
    [records]
  );

  const matrixColumns = activeOnly && activeEquipIds.length > 0 ? activeEquipIds : allEquipIds;

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records.filter((r) => {
      if (eqFilter !== 'ALL' && r.equipmentId !== eqFilter) return false;
      if (shiftFilter !== 'ALL' && r.shift !== shiftFilter) return false;
      if (!q) return true;
      const op1 = resolveStaff(r.op1Id, staff);
      const op2 = resolveStaff(r.op2Id, staff);
      return (
        r.date.includes(q) ||
        r.equipmentId.toLowerCase().includes(q) ||
        (op1?.name || r.op1Id).toLowerCase().includes(q) ||
        (op1?.employeeId || '').toLowerCase().includes(q) ||
        (op2?.name || r.op2Id).toLowerCase().includes(q) ||
        (op2?.employeeId || '').toLowerCase().includes(q)
      );
    });
  }, [records, eqFilter, shiftFilter, search, staff]);

  // Matrix grouped by Date -> eqId -> records[]
  const matrixRows = useMemo(() => {
    const map = new Map<string, Map<string, EquipmentAssignmentRecord[]>>();
    for (const r of filteredRecords) {
      let row = map.get(r.date);
      if (!row) {
        row = new Map();
        map.set(r.date, row);
      }
      const list = row.get(r.equipmentId) || [];
      list.push(r);
      row.set(r.equipmentId, list);
    }
    return Array.from(map.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([date, cells]) => ({ date, day: formatDayShort(date), cells }));
  }, [filteredRecords]);

  const headerColorForUnit = (eqId: string) => {
    const u = eqId.toUpperCase();
    if (u.startsWith('HD')) return 'bg-surface-dim text-on-surface border-b border-outline';
    if (mode === 'DIESEL') return 'bg-amber-500/15 text-amber-300 border-b border-amber-500/30';
    return 'bg-primary/10 text-primary border-b border-primary/25';
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-outline bg-surface-dim/60 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('MATRIX')}
              className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest flex items-center gap-1.5 cursor-pointer transition-all ${
                viewMode === 'MATRIX' ? 'kinetic-gradient text-white shadow-sm' : 'text-on-surface-dim hover:text-on-surface'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" /> Matrix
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

          {viewMode === 'MATRIX' ? (
            <button
              type="button"
              onClick={() => setActiveOnly((v) => !v)}
              className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider border cursor-pointer transition-all ${
                activeOnly
                  ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                  : 'bg-surface-dim/50 text-on-surface-dim border-outline'
              }`}
            >
              {activeOnly ? `Active Units (${matrixColumns.length})` : `All Fleet (${matrixColumns.length})`}
            </button>
          ) : (
            <>
              <select
                value={eqFilter}
                onChange={(e) => setEqFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl bg-surface-dim border border-outline text-[11px] font-bold text-on-surface focus:outline-none focus:border-primary"
              >
                <option value="ALL">All Units</option>
                {allEquipIds.map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
              </select>
              <select
                value={shiftFilter}
                onChange={(e) => setShiftFilter(e.target.value as any)}
                className="px-2.5 py-1.5 rounded-xl bg-surface-dim border border-outline text-[11px] font-bold text-on-surface focus:outline-none focus:border-primary"
              >
                <option value="ALL">All Shifts</option>
                <option value="Morning">Morning</option>
                <option value="Evening">Evening</option>
                <option value="Night">Night</option>
              </select>
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 sm:w-56">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-dim opacity-60" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter unit, staff, date..."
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
          {viewMode === 'MATRIX' ? (
            <table className="w-full border-collapse text-center">
              <thead>
                <tr>
                  <th className="sticky left-0 z-20 bg-surface-dim text-on-surface-dim text-[10px] font-black uppercase tracking-widest px-2.5 sm:px-3 py-2.5 border-r border-b border-outline whitespace-nowrap min-w-[74px] sm:min-w-[82px]">
                    Date
                  </th>
                  <th className="sticky left-[74px] sm:left-[82px] z-20 bg-surface-dim text-on-surface-dim text-[10px] font-black uppercase tracking-widest px-2 py-2.5 border-r-2 border-b border-outline whitespace-nowrap">
                    Day
                  </th>
                  {matrixColumns.map((eqId) => (
                    <th
                      key={eqId}
                      className={`px-3 py-2.5 text-[10px] font-black uppercase tracking-wider border-r border-outline/30 whitespace-nowrap ${headerColorForUnit(eqId)}`}
                    >
                      {eqId}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-outline/30 text-xs">
                {matrixRows.length === 0 ? (
                  <tr>
                    <td colSpan={matrixColumns.length + 2} className="py-14 text-center text-on-surface-dim opacity-60">
                      No {mode === 'DAILY' ? 'daily check' : 'diesel'} assignments found in selected date range.
                    </td>
                  </tr>
                ) : (
                  matrixRows.map((row) => (
                    <tr key={row.date} className="hover:bg-primary/5 transition-colors">
                      <td className="sticky left-0 z-10 bg-surface font-mono font-bold text-on-surface px-2.5 sm:px-3 py-2 border-r border-outline/30 whitespace-nowrap min-w-[74px] sm:min-w-[82px]">
                        {formatDateDDMMM(row.date, true)}
                      </td>
                      <td className="sticky left-[74px] sm:left-[82px] z-10 bg-surface font-bold text-on-surface-dim px-2 py-2 border-r-2 border-outline/50 uppercase text-[10px] whitespace-nowrap">
                        {row.day}
                      </td>
                      {matrixColumns.map((eqId) => {
                        const cellRecs = row.cells.get(eqId) || [];
                        return (
                          <td
                            key={eqId}
                            className="px-2 py-1.5 border-r border-outline/20 align-middle whitespace-nowrap"
                          >
                            {cellRecs.length === 0 ? (
                              <span className="text-on-surface-dim/20 text-[10px]">—</span>
                            ) : (
                              <div className="flex flex-col gap-0.5 items-center">
                                {cellRecs.map((rec) => {
                                  const op1 = resolveStaff(rec.op1Id, staff);
                                  const op2 = resolveStaff(rec.op2Id, staff);
                                  return (
                                    <div key={rec.id} className="flex flex-col items-center leading-tight">
                                      {rec.op1Id && (
                                        <StaffNameTooltip
                                          staff={op1}
                                          fallback={rec.op1Id}
                                          meta={`${rec.shift} • ${rec.equipmentId}`}
                                          onClick={() => onSelectStaffId(op1?.id || rec.op1Id)}
                                          className="text-[10.5px] font-bold text-on-surface hover:text-primary cursor-pointer flex items-center gap-1"
                                        >
                                          {rec.completed && (
                                            <CheckCircle2 className="w-2.5 h-2.5 text-emerald-400 shrink-0" />
                                          )}
                                          {formatShortStaffName(op1, rec.op1Id)}
                                        </StaffNameTooltip>
                                      )}
                                      {rec.op2Id && (
                                        <StaffNameTooltip
                                          staff={op2}
                                          fallback={rec.op2Id}
                                          meta={`${rec.shift} • ${rec.equipmentId}`}
                                          onClick={() => onSelectStaffId(op2?.id || rec.op2Id)}
                                          className="text-[10px] font-semibold text-on-surface-dim hover:text-primary cursor-pointer"
                                        >
                                          {formatShortStaffName(op2, rec.op2Id)}
                                        </StaffNameTooltip>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full border-collapse text-left">
              <thead className="bg-surface-dim border-b border-outline/60 sticky top-0 z-10">
                <tr className="text-[10px] font-black uppercase tracking-widest text-on-surface-dim">
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-3">Day</th>
                  <th className="py-3 px-3">Shift</th>
                  <th className="py-3 px-3">Equipment</th>
                  <th className="py-3 px-3">Operator</th>
                  <th className="py-3 px-3">Officer</th>
                  {mode === 'DAILY' && <th className="py-3 px-3">Status</th>}
                  {canEdit && <th className="py-3 px-4 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-outline/30 text-xs">
                {filteredRecords.length === 0 ? (
                  <tr>
                    <td
                      colSpan={(canEdit ? 7 : 6) + (mode === 'DAILY' ? 1 : 0)}
                      className="py-14 text-center text-on-surface-dim opacity-60"
                    >
                      No records match your filter.
                    </td>
                  </tr>
                ) : (
                  filteredRecords.map((r) => {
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
                          <span className="px-2.5 py-0.5 rounded-lg bg-primary/15 text-primary border border-primary/25 font-mono font-black text-[11px]">
                            {r.equipmentId}
                          </span>
                        </td>
                        <td className="py-2.5 px-3">
                          {r.op1Id ? (
                            <StaffNameTooltip
                              staff={op1}
                              fallback={r.op1Id}
                              meta={`${r.shift} • ${r.equipmentId}`}
                              onClick={() => onSelectStaffId(op1?.id || r.op1Id)}
                              className="text-left hover:text-primary cursor-pointer"
                            >
                              <div className="font-bold text-on-surface">{formatShortStaffName(op1, r.op1Id)}</div>
                              {op1?.employeeId && op1.employeeId !== '-' && (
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
                              meta={`${r.shift} • ${r.equipmentId}`}
                              onClick={() => onSelectStaffId(op2?.id || r.op2Id)}
                              className="text-left hover:text-primary cursor-pointer"
                            >
                              <div className="font-bold text-on-surface">{formatShortStaffName(op2, r.op2Id)}</div>
                              {op2?.employeeId && op2.employeeId !== '-' && (
                                <div className="text-[10px] font-mono text-on-surface-dim">{op2.employeeId}</div>
                              )}
                            </StaffNameTooltip>
                          ) : (
                            <span className="text-on-surface-dim/40">—</span>
                          )}
                        </td>
                        {mode === 'DAILY' && (
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            {r.completed ? (
                              <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-black uppercase">
                                Completed
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-md bg-surface-dim text-on-surface-dim border border-outline/60 text-[10px] font-black uppercase">
                                Assigned
                              </span>
                            )}
                          </td>
                        )}
                        {canEdit && (
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => onEdit(r)}
                                className="p-1.5 rounded-lg border border-outline hover:border-primary/50 hover:text-primary text-on-surface-dim cursor-pointer"
                                title="Edit"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onDelete(r)}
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
