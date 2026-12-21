import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Briefcase,
  Eye,
  Search,
  ShieldCheck,
  Truck,
  UserCheck,
  Users,
  Van,
} from 'lucide-react';
import { UserRole } from '../../types';
import { useSlidingPill } from '../../hooks/useSlidingPill';
import { haptic } from '../../utils/haptics';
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
  const [mobileTooltipRole, setMobileTooltipRole] = useState<RoleFilter | null>(null);
  const mobileTipTimerRef = useRef<number | null>(null);
  const rolePill = useSlidingPill(roleFilter);

  useEffect(() => {
    return () => {
      if (mobileTipTimerRef.current !== null) {
        window.clearTimeout(mobileTipTimerRef.current);
      }
    };
  }, []);

  const roleFilters: { id: RoleFilter; label: string; icon: React.ElementType }[] = [
    { id: 'ALL', label: 'All ITP', icon: Users },
    { id: 'OFFICER', label: 'Officers', icon: UserCheck },
    { id: 'OPERATOR', label: 'RF Operators', icon: Truck },
    { id: 'HD', label: 'HD Operators', icon: Van },
    { id: 'SUPERVISOR', label: 'Supervisors', icon: ShieldCheck },
    { id: 'DUTY_MANAGER', label: 'Duty Managers', icon: Briefcase },
  ];

  const roleCounts = useMemo(() => {
    const counts: Record<RoleFilter, number> = {
      ALL: rows.length,
      OFFICER: 0,
      OPERATOR: 0,
      HD: 0,
      SUPERVISOR: 0,
      DUTY_MANAGER: 0,
    };
    for (const r of rows) {
      if (r.role === UserRole.ITP_OFFICER) counts.OFFICER += 1;
      if (r.role === UserRole.ITP_OPERATOR) counts.OPERATOR += 1;
      if (r.role === UserRole.ITP_HD_OPERATOR) counts.HD += 1;
      if (r.role === UserRole.ITP_SUPERVISOR) counts.SUPERVISOR += 1;
      const rcNorm = (r.rcNo || '').trim().toUpperCase();
      if (r.role === UserRole.ITP_MANAGER || (rcNorm && dutyManagerRcs.has(rcNorm))) {
        counts.DUTY_MANAGER += 1;
      }
    }
    return counts;
  }, [rows, dutyManagerRcs]);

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
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div
          ref={rolePill.containerRef}
          role="radiogroup"
          aria-label="Filter ITP staff by role"
          className="relative bg-surface-dim p-1 rounded-xl border border-outline shadow-inner grid grid-cols-6 md:inline-flex md:items-center gap-1 w-full md:w-auto"
        >
          <div
            className="absolute top-1 bottom-1 rounded-lg kinetic-gradient-no-glow transition-all duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)] shadow-premium pointer-events-none will-change-transform"
            style={{
              left: rolePill.style.left,
              width: rolePill.style.width,
              opacity: rolePill.style.opacity,
            }}
          />
          {roleFilters.map((f, idx) => {
            const Icon = f.icon;
            const active = roleFilter === f.id;
            const showMobileTip = mobileTooltipRole === f.id;
            const isFirst = idx === 0;
            const isLast = idx === roleFilters.length - 1;
            const bubblePos = isFirst ? 'left-0' : isLast ? 'right-0' : '';
            const arrowPos = isFirst
              ? 'left-4'
              : isLast
              ? 'right-4'
              : 'left-1/2 -translate-x-1/2';

            return (
              <button
                key={f.id}
                ref={rolePill.setItemRef(f.id)}
                type="button"
                role="radio"
                aria-checked={active}
                title={f.label}
                aria-label={`${f.label} (${roleCounts[f.id]})`}
                onClick={() => {
                  haptic('TAP');
                  setRoleFilter(f.id);
                  setMobileTooltipRole(f.id);
                  if (mobileTipTimerRef.current !== null) {
                    window.clearTimeout(mobileTipTimerRef.current);
                  }
                  mobileTipTimerRef.current = window.setTimeout(() => {
                    setMobileTooltipRole((prev) => (prev === f.id ? null : prev));
                  }, 1500);
                }}
                className={`relative z-10 flex items-center justify-center md:justify-start gap-1.5 px-1.5 md:px-3.5 py-2 rounded-lg text-[10px] font-black uppercase tracking-widest transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  active
                    ? 'text-white'
                    : 'text-on-surface-dim hover:text-on-surface'
                }`}
              >
                {showMobileTip && (
                  <div
                    className={`md:hidden absolute bottom-full mb-3 ${bubblePos} bg-surface-container border border-outline px-2.5 py-1.5 rounded-xl text-[9px] font-black text-on-surface uppercase tracking-widest shadow-premium z-50 whitespace-nowrap animate-in fade-in slide-in-from-bottom-1 duration-200 pointer-events-none flex items-center gap-1.5`}
                  >
                    <span>{f.label}</span>
                    <span className="px-1.5 py-0.5 rounded-full bg-primary/15 text-primary text-[8px] leading-none">
                      {roleCounts[f.id]}
                    </span>
                    <div className={`absolute top-full ${arrowPos} w-0 h-0 border-x-4 border-x-transparent border-t-4 border-t-surface-container`} />
                    <div className={`absolute top-full ${arrowPos} w-0 h-0 border-x-4 border-x-transparent border-t-4 border-t-outline -z-10 mt-[1px]`} />
                  </div>
                )}
                <Icon className="w-4 h-4 md:w-3.5 md:h-3.5 shrink-0" />
                <span className="hidden md:inline whitespace-nowrap">{f.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 xl:w-64">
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
