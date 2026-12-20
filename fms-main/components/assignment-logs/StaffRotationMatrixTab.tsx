import React, { useMemo, useState } from 'react';
import { ArrowUpDown, Eye, Search } from 'lucide-react';
import { UserRole } from '../../types';
import {
  StaffRotationSummary,
  daysAgoFromToday,
  formatDateDDMMM,
} from '../../services/assignmentLogsService';

interface StaffRotationMatrixTabProps {
  rows: StaffRotationSummary[];
  dutyManagerRcs: Set<string>;
  onSelectStaff: (summary: StaffRotationSummary) => void;
}

type RoleFilter = 'ALL' | 'OFFICER' | 'OPERATOR' | 'HD' | 'SUPERVISOR' | 'DUTY_MANAGER';
type SortField = 'name' | 'rcNo' | 'lastDom' | 'lastStock' | 'lastDaily' | 'lastDiesel' | 'lastJet' | 'total';

export const StaffRotationMatrixTab: React.FC<StaffRotationMatrixTabProps> = ({
  rows,
  dutyManagerRcs,
  onSelectStaff,
}) => {
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('ALL');
  const [search, setSearch] = useState('');
  const [sortField, setSortField] = useState<SortField>('name');
  const [sortAsc, setSortAsc] = useState(true);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortAsc(!sortAsc);
    } else {
      setSortField(field);
      // For dates, ascending puts oldest / never-assigned first ("most overdue"!)
      setSortAsc(field !== 'total');
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = rows.filter((r) => {
      if (roleFilter === 'OFFICER' && r.role !== UserRole.ITP_OFFICER) return false;
      if (roleFilter === 'OPERATOR' && r.role !== UserRole.ITP_OPERATOR) return false;
      if (roleFilter === 'HD' && r.role !== UserRole.ITP_HD_OPERATOR) return false;
      if (roleFilter === 'SUPERVISOR' && r.role !== UserRole.ITP_SUPERVISOR) return false;
      if (roleFilter === 'DUTY_MANAGER') {
        const rcNorm = (r.rcNo || '').trim().toUpperCase();
        const isDm = r.role === UserRole.ITP_MANAGER || (rcNorm && dutyManagerRcs.has(rcNorm));
        if (!isDm) return false;
      }
      if (q) {
        return (
          r.name.toLowerCase().includes(q) ||
          r.rcNo.toLowerCase().includes(q) ||
          r.designation.toLowerCase().includes(q) ||
          r.role.toLowerCase().includes(q)
        );
      }
      return true;
    });

    list.sort((a, b) => {
      let cmp = 0;
      if (sortField === 'name') cmp = a.name.localeCompare(b.name);
      else if (sortField === 'rcNo') cmp = a.rcNo.localeCompare(b.rcNo);
      else if (sortField === 'total') cmp = a.counts.total - b.counts.total;
      else {
        const av = a[sortField] || '0000-00-00';
        const bv = b[sortField] || '0000-00-00';
        cmp = av.localeCompare(bv);
      }
      return sortAsc ? cmp : -cmp;
    });

    return list;
  }, [rows, roleFilter, dutyManagerRcs, search, sortField, sortAsc]);

  const renderDateCell = (dateStr?: string, count = 0) => {
    if (!dateStr) {
      return <span className="text-[11px] text-on-surface-dim/40 font-mono">—</span>;
    }
    const ago = daysAgoFromToday(dateStr);
    const isOverdue = ago !== null && ago >= 14;
    return (
      <div className="inline-flex flex-col items-center leading-tight">
        <span className={`text-[11px] font-bold font-mono ${isOverdue ? 'text-amber-300' : 'text-on-surface'}`}>
          {formatDateDDMMM(dateStr)}
        </span>
        <span
          className={`text-[9px] font-black px-1.5 py-0 rounded mt-0.5 ${
            isOverdue
              ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
              : 'text-on-surface-dim opacity-70'
          }`}
        >
          {ago === 0 ? 'TODAY' : `${ago}d`} • {count}×
        </span>
      </div>
    );
  };

  const SortHeader: React.FC<{ field: SortField; label: string; align?: 'left' | 'center' }> = ({
    field,
    label,
    align = 'center',
  }) => {
    const active = sortField === field;
    return (
      <th
        onClick={() => toggleSort(field)}
        className={`py-3 px-3 text-[10px] font-black uppercase tracking-widest cursor-pointer select-none whitespace-nowrap transition-colors hover:text-primary ${
          active ? 'text-primary' : 'text-on-surface-dim'
        } ${align === 'left' ? 'text-left' : 'text-center'}`}
        title={`Sort by ${label}${active ? (sortAsc ? ' (oldest/A-Z)' : ' (newest/Z-A)') : ''}`}
      >
        <span className={`inline-flex items-center gap-1 ${align === 'left' ? '' : 'justify-center'}`}>
          {label}
          <ArrowUpDown className={`w-3 h-3 ${active ? 'opacity-100' : 'opacity-40'}`} />
        </span>
      </th>
    );
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'ALL', label: 'All ITP' },
              { id: 'OFFICER', label: 'Officers' },
              { id: 'OPERATOR', label: 'RF Operators' },
              { id: 'HD', label: 'HD Operators' },
              { id: 'SUPERVISOR', label: 'Supervisors' },
              { id: 'DUTY_MANAGER', label: 'Duty Managers' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setRoleFilter(f.id)}
              className={`px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all border cursor-pointer whitespace-nowrap ${
                roleFilter === f.id
                  ? 'kinetic-gradient text-white border-transparent shadow-sm'
                  : 'bg-surface-dim/60 text-on-surface-dim border-outline hover:border-primary/40 hover:text-on-surface'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-dim opacity-60" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search RC No or Name..."
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-surface-dim border border-outline text-xs text-on-surface placeholder:text-on-surface-dim/50 focus:outline-none focus:border-primary"
            />
          </div>
        </div>
      </div>

      {/* Matrix Table */}
      <div className="rounded-2xl border border-outline overflow-hidden bg-surface">
        <div className="overflow-x-auto custom-scrollbar">
          <table className="w-full border-collapse">
            <thead className="bg-surface-dim/70 border-b border-outline sticky top-0 z-10">
              <tr>
                <SortHeader field="rcNo" label="RC No" align="left" />
                <SortHeader field="name" label="Name" align="left" />
                <th className="py-3 px-3 text-[10px] font-black uppercase tracking-widest text-on-surface-dim text-left whitespace-nowrap">
                  Designation
                </th>
                <SortHeader field="lastDom" label="DOM" />
                <SortHeader field="lastStock" label="Stock" />
                <SortHeader field="lastDaily" label="Daily" />
                <SortHeader field="lastDiesel" label="Diesel" />
                <SortHeader field="lastJet" label="Jet Transfer" />
                <SortHeader field="total" label="Total" />
                <th className="py-3 px-3 text-[10px] font-black uppercase tracking-widest text-on-surface-dim text-center whitespace-nowrap">
                  Detail
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline/30 text-xs">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-14 text-center text-on-surface-dim opacity-60">
                    No matching staff members found.
                  </td>
                </tr>
              ) : (
                filtered.map((row) => (
                  <tr
                    key={row.staffId}
                    onClick={() => onSelectStaff(row)}
                    className="hover:bg-primary/10 transition-colors cursor-pointer group"
                  >
                    <td className="py-2.5 px-3 font-mono font-black text-primary whitespace-nowrap bg-primary/5 border-r border-outline/20">
                      {row.rcNo}
                    </td>
                    <td className="py-2.5 px-3 font-black text-on-surface whitespace-nowrap uppercase tracking-tight">
                      {row.name}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded-md bg-surface-dim border border-outline/60 text-[10px] font-bold text-on-surface-dim">
                        {row.designation}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                      {renderDateCell(row.lastDom, row.counts.dom)}
                    </td>
                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                      {renderDateCell(row.lastStock, row.counts.stock)}
                    </td>
                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                      {renderDateCell(row.lastDaily, row.counts.daily)}
                    </td>
                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                      {renderDateCell(row.lastDiesel, row.counts.diesel)}
                    </td>
                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                      {renderDateCell(row.lastJet, row.counts.jet)}
                    </td>
                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded-lg bg-primary/15 text-primary border border-primary/25 font-black text-[11px]">
                        {row.counts.total}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectStaff(row);
                        }}
                        className="p-1.5 rounded-lg bg-surface-dim border border-outline text-on-surface-dim group-hover:text-primary group-hover:border-primary/40 transition-colors cursor-pointer"
                        title="View Detailed Assignment History"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
