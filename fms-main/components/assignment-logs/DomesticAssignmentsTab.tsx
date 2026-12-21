import React, { useMemo, useState } from 'react';
import { LayoutGrid, List, Plus, Pencil, Trash2, Search } from 'lucide-react';
import { StaffMember } from '../../types';
import {
  AssignmentShift,
  DomesticAssignmentRecord,
  formatDateDDMMM,
  formatDayShort,
  formatShortStaffName,
  resolveStaff,
} from '../../services/assignmentLogsService';
import { StaffNameTooltip } from './StaffNameTooltip';

interface DomesticAssignmentsTabProps {
  records: DomesticAssignmentRecord[];
  staff: StaffMember[];
  canEdit: boolean;
  onAdd: () => void;
  onEdit: (record: DomesticAssignmentRecord) => void;
  onDelete: (record: DomesticAssignmentRecord) => void;
  onSelectStaffId: (staffIdOrRaw: string) => void;
}

export const DomesticAssignmentsTab: React.FC<DomesticAssignmentsTabProps> = ({
  records,
  staff,
  canEdit,
  onAdd,
  onEdit,
  onDelete,
  onSelectStaffId,
}) => {
  const [viewMode, setViewMode] = useState<'MATRIX' | 'DETAILED'>('MATRIX');
  const [shiftFilter, setShiftFilter] = useState<'ALL' | AssignmentShift>('ALL');
  const [search, setSearch] = useState('');

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records.filter((r) => {
      if (shiftFilter !== 'ALL' && r.shift !== shiftFilter) return false;
      if (!q) return true;
      const op1 = resolveStaff(r.op1Id, staff);
      const op2 = resolveStaff(r.op2Id, staff);
      return (
        r.date.includes(q) ||
        r.day.toLowerCase().includes(q) ||
        r.teamName.toLowerCase().includes(q) ||
        (op1?.name || r.op1Id).toLowerCase().includes(q) ||
        (op1?.employeeId || '').toLowerCase().includes(q) ||
        (op2?.name || r.op2Id).toLowerCase().includes(q) ||
        (op2?.employeeId || '').toLowerCase().includes(q)
      );
    });
  }, [records, shiftFilter, search, staff]);

  // Build Date × Shift × Team matrix
  const matrixRows = useMemo(() => {
    const byDate = new Map<
      string,
      {
        date: string;
        day: string;
        Morning: (DomesticAssignmentRecord | undefined)[];
        Evening: (DomesticAssignmentRecord | undefined)[];
        Night: (DomesticAssignmentRecord | undefined)[];
      }
    >();

    const teamSlotIndex = (name: string) => {
      const m = name.match(/(\d+)/);
      const idx = m ? parseInt(m[1], 10) - 1 : 0;
      return Math.max(0, Math.min(2, idx));
    };

    for (const r of filteredRecords) {
      let row = byDate.get(r.date);
      if (!row) {
        row = {
          date: r.date,
          day: formatDayShort(r.date),
          Morning: [undefined, undefined, undefined],
          Evening: [undefined, undefined, undefined],
          Night: [undefined, undefined],
        };
        byDate.set(r.date, row);
      }
      const slot = teamSlotIndex(r.teamName);
      if (r.shift === 'Night') {
        row.Night[Math.min(1, slot)] = r;
      } else if (r.shift === 'Evening') {
        row.Evening[slot] = r;
      } else {
        row.Morning[slot] = r;
      }
    }

    return Array.from(byDate.values()).sort((a, b) => b.date.localeCompare(a.date));
  }, [filteredRecords]);

  const renderStaffCell = (staffId: string | undefined, rec?: DomesticAssignmentRecord) => {
    if (!staffId) {
      return <span className="text-on-surface-dim/25 text-[10px]">—</span>;
    }
    const member = resolveStaff(staffId, staff);
    const short = formatShortStaffName(member, staffId);
    const meta = rec ? `${rec.shift} • ${rec.teamName}` : undefined;
    return (
      <StaffNameTooltip
        staff={member}
        fallback={staffId}
        meta={meta}
        onClick={() => onSelectStaffId(member?.id || staffId)}
        className="text-[11px] font-bold text-on-surface hover:text-primary transition-colors truncate max-w-[125px] block mx-auto cursor-pointer"
      >
        {short}
      </StaffNameTooltip>
    );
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

          {viewMode === 'DETAILED' && (
            <div className="flex items-center gap-1">
              {(['ALL', 'Morning', 'Evening', 'Night'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setShiftFilter(s)}
                  className={`px-2.5 py-1.5 rounded-xl text-[10px] font-black uppercase border cursor-pointer transition-all ${
                    shiftFilter === s
                      ? 'bg-primary/15 text-primary border-primary/40'
                      : 'bg-surface-dim/40 text-on-surface-dim border-outline hover:text-on-surface'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 sm:w-56">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-dim opacity-60" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter staff, team, date..."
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

      {/* View Content */}
      <div className="rounded-2xl border border-outline overflow-hidden bg-surface">
        <div className="overflow-x-auto custom-scrollbar">
          {viewMode === 'MATRIX' ? (
            <table className="w-full border-collapse text-center">
              <thead>
                <tr>
                  <th
                    rowSpan={3}
                    className="sticky left-0 z-20 bg-surface-dim text-on-surface-dim text-[10px] font-black uppercase tracking-widest px-2.5 sm:px-3 py-2 border-r border-b border-outline whitespace-nowrap min-w-[74px] sm:min-w-[82px]"
                  >
                    Date
                  </th>
                  <th
                    rowSpan={3}
                    className="sticky left-[74px] sm:left-[82px] z-20 bg-surface-dim text-on-surface-dim text-[10px] font-black uppercase tracking-widest px-2 py-2 border-r-2 border-b border-outline whitespace-nowrap"
                  >
                    Day
                  </th>
                  <th
                    colSpan={6}
                    className="bg-amber-500/15 text-amber-300 border-b border-amber-500/30 border-r-2 border-outline/60 text-[10.5px] font-black uppercase tracking-[0.2em] py-1.5"
                  >
                    Morning Shift
                  </th>
                  <th
                    colSpan={6}
                    className="bg-sky-500/15 text-sky-300 border-b border-sky-500/30 border-r-2 border-outline/60 text-[10.5px] font-black uppercase tracking-[0.2em] py-1.5"
                  >
                    Evening Shift
                  </th>
                  <th
                    colSpan={4}
                    className="bg-rose-500/15 text-rose-300 border-b border-rose-500/30 text-[10.5px] font-black uppercase tracking-[0.2em] py-1.5"
                  >
                    Night Shift
                  </th>
                </tr>
                <tr className="text-[9.5px] font-black uppercase tracking-wider bg-surface-dim/80 border-b border-outline/40">
                  {['Team 1', 'Team 2', 'Team 3'].map((t, i) => (
                    <th
                      key={`mt-${t}`}
                      colSpan={2}
                      className={`py-1.5 px-2 text-amber-300/90 whitespace-nowrap ${
                        i === 2 ? 'border-r-2 border-outline/60' : 'border-r border-outline/30'
                      }`}
                    >
                      {t}
                    </th>
                  ))}
                  {['Team 1', 'Team 2', 'Team 3'].map((t, i) => (
                    <th
                      key={`et-${t}`}
                      colSpan={2}
                      className={`py-1.5 px-2 text-sky-300/90 whitespace-nowrap ${
                        i === 2 ? 'border-r-2 border-outline/60' : 'border-r border-outline/30'
                      }`}
                    >
                      {t}
                    </th>
                  ))}
                  {['Team 1', 'Team 2'].map((t, i) => (
                    <th
                      key={`nt-${t}`}
                      colSpan={2}
                      className={`py-1.5 px-2 text-rose-300/90 whitespace-nowrap ${
                        i === 0 ? 'border-r border-outline/30' : ''
                      }`}
                    >
                      {t}
                    </th>
                  ))}
                </tr>
                <tr className="text-[8.5px] font-black uppercase tracking-wider text-on-surface-dim bg-surface-dim/50 border-b border-outline">
                  {[0, 1, 2].map((i) => (
                    <React.Fragment key={`ms-${i}`}>
                      <th className="py-1.5 px-2 whitespace-nowrap border-r border-outline/20">OP</th>
                      <th className={`py-1.5 px-2 whitespace-nowrap ${i === 2 ? 'border-r-2 border-outline/60' : 'border-r border-outline/30'}`}>OFF</th>
                    </React.Fragment>
                  ))}
                  {[0, 1, 2].map((i) => (
                    <React.Fragment key={`es-${i}`}>
                      <th className="py-1.5 px-2 whitespace-nowrap border-r border-outline/20">OP</th>
                      <th className={`py-1.5 px-2 whitespace-nowrap ${i === 2 ? 'border-r-2 border-outline/60' : 'border-r border-outline/30'}`}>OFF</th>
                    </React.Fragment>
                  ))}
                  {[0, 1].map((i) => (
                    <React.Fragment key={`ns-${i}`}>
                      <th className="py-1.5 px-2 whitespace-nowrap border-r border-outline/20">OP</th>
                      <th className={`py-1.5 px-2 whitespace-nowrap ${i === 0 ? 'border-r border-outline/30' : ''}`}>OFF</th>
                    </React.Fragment>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-outline/30 text-xs">
                {matrixRows.length === 0 ? (
                  <tr>
                    <td colSpan={18} className="py-14 text-center text-on-surface-dim opacity-60">
                      No domestic assignments found in selected date range.
                    </td>
                  </tr>
                ) : (
                  matrixRows.map((row) => (
                    <tr key={row.date} className="hover:bg-primary/5 transition-colors">
                      <td className="sticky left-0 z-10 bg-surface font-mono font-bold text-on-surface px-2.5 sm:px-3 py-2 border-r border-outline/30 whitespace-nowrap min-w-[74px] sm:min-w-[82px]">
                        {formatDateDDMMM(row.date, true)}
                      </td>
                      <td className="sticky left-[74px] sm:left-[82px] z-10 bg-surface font-bold text-on-surface-dim px-2 py-2 border-r-2 border-outline/50 whitespace-nowrap uppercase text-[10px]">
                        {row.day}
                      </td>
                      {[0, 1, 2].map((idx) => {
                        const rec = row.Morning[idx];
                        return (
                          <React.Fragment key={`m-${idx}`}>
                            <td className="px-2 py-2 border-r border-outline/20 whitespace-nowrap">
                              {renderStaffCell(rec?.op1Id, rec)}
                            </td>
                            <td className={`px-2 py-2 whitespace-nowrap ${idx === 2 ? 'border-r-2 border-outline/50' : 'border-r border-outline/20'}`}>
                              {renderStaffCell(rec?.op2Id, rec)}
                            </td>
                          </React.Fragment>
                        );
                      })}
                      {[0, 1, 2].map((idx) => {
                        const rec = row.Evening[idx];
                        return (
                          <React.Fragment key={`e-${idx}`}>
                            <td className="px-2 py-2 border-r border-outline/20 whitespace-nowrap">
                              {renderStaffCell(rec?.op1Id, rec)}
                            </td>
                            <td className={`px-2 py-2 whitespace-nowrap ${idx === 2 ? 'border-r-2 border-outline/50' : 'border-r border-outline/20'}`}>
                              {renderStaffCell(rec?.op2Id, rec)}
                            </td>
                          </React.Fragment>
                        );
                      })}
                      {[0, 1].map((idx) => {
                        const rec = row.Night[idx];
                        return (
                          <React.Fragment key={`n-${idx}`}>
                            <td className="px-2 py-2 border-r border-outline/20 whitespace-nowrap">
                              {renderStaffCell(rec?.op1Id, rec)}
                            </td>
                            <td className={`px-2 py-2 whitespace-nowrap ${idx === 0 ? 'border-r border-outline/30' : ''}`}>
                              {renderStaffCell(rec?.op2Id, rec)}
                            </td>
                          </React.Fragment>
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
                  <th className="py-3 px-3">Team</th>
                  <th className="py-3 px-3">Operator</th>
                  <th className="py-3 px-3">Officer</th>
                  {canEdit && <th className="py-3 px-4 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-outline/30 text-xs">
                {filteredRecords.length === 0 ? (
                  <tr>
                    <td colSpan={canEdit ? 7 : 6} className="py-14 text-center text-on-surface-dim opacity-60">
                      No domestic assignments match your filter.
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
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase ${
                              r.shift === 'Morning'
                                ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                                : r.shift === 'Evening'
                                ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                                : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                            }`}
                          >
                            {r.shift}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-bold text-on-surface">{r.teamName}</td>
                        <td className="py-2.5 px-3">
                          {r.op1Id ? (
                            <StaffNameTooltip
                              staff={op1}
                              fallback={r.op1Id}
                              meta={`${r.shift} • ${r.teamName}`}
                              onClick={() => onSelectStaffId(op1?.id || r.op1Id)}
                              className="text-left hover:text-primary transition-colors cursor-pointer"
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
                              meta={`${r.shift} • ${r.teamName}`}
                              onClick={() => onSelectStaffId(op2?.id || r.op2Id)}
                              className="text-left hover:text-primary transition-colors cursor-pointer"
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
                        {canEdit && (
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => onEdit(r)}
                                className="p-1.5 rounded-lg border border-outline hover:border-primary/50 hover:text-primary text-on-surface-dim transition-colors cursor-pointer"
                                title="Edit Entry"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onDelete(r)}
                                className="p-1.5 rounded-lg border border-outline hover:border-error/50 hover:text-error text-on-surface-dim transition-colors cursor-pointer"
                                title="Delete Entry"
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
