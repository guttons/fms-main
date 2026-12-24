import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Search,
  Plus,
  Pencil,
  Trash2,
  X,
  Save,
  Loader2,
  Table,
  LayoutGrid,
  Fuel,
  UserCheck,
} from 'lucide-react';
import { Equipment, FlightLog, StaffMember } from '../../types';
import {
  InchargeRefuelingRecord,
  formatDateDDMMM,
  getDutyInchargeDirectory,
  getLocalIsoDate,
  sortEquipmentIds,
} from '../../services/assignmentLogsService';

interface InchargeRefuelingLogTabProps {
  records: InchargeRefuelingRecord[];
  staff: StaffMember[];
  equipment: Equipment[];
  canEdit: boolean;
  onCreateLog: (log: Omit<FlightLog, 'id'>) => Promise<void>;
  onUpdateLog: (id: string, updates: Partial<FlightLog>) => Promise<void>;
  onDeleteLog: (rec: InchargeRefuelingRecord) => void | Promise<void>;
}

interface LogFormState {
  id?: string;
  date: string;
  managerId: string;
  airline: string;
  flightNumber: string;
  aircraftType: string;
  aircraftReg: string;
  equipment: string;
  operatorName: string;
  stand: string;
  quantity: string;
  remarks: string;
}

export const InchargeRefuelingLogTab: React.FC<InchargeRefuelingLogTabProps> = ({
  records,
  staff,
  equipment,
  canEdit,
  onCreateLog,
  onUpdateLog,
  onDeleteLog,
}) => {
  const [selectedManagerId, setSelectedManagerId] = useState<string>('ALL');
  const [eqFilter, setEqFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<'SHEET' | 'CARDS'>('SHEET');
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<LogFormState>({
    date: getLocalIsoDate(0),
    managerId: '',
    airline: '',
    flightNumber: '',
    aircraftType: '',
    aircraftReg: '',
    equipment: 'RF-16',
    operatorName: '',
    stand: '',
    quantity: '',
    remarks: '',
  });

  const managers = useMemo(() => getDutyInchargeDirectory(staff), [staff]);

  const equipOptions = useMemo(() => {
    const ids = new Set<string>();
    equipment.forEach((e) => ids.add(e.id));
    records.forEach((r) => {
      if (r.equipment && r.equipment !== '-') ids.add(r.equipment);
    });
    return sortEquipmentIds(Array.from(ids));
  }, [equipment, records]);

  // Per-manager KPI summary cards
  const managerStats = useMemo(() => {
    const map = new Map<
      string,
      { id: string; rcNo: string; name: string; count: number; volume: number }
    >();
    for (const r of records) {
      const prev = map.get(r.managerId) || {
        id: r.managerId,
        rcNo: r.rcNo,
        name: r.managerName,
        count: 0,
        volume: 0,
      };
      prev.count += 1;
      prev.volume += r.quantity;
      map.set(r.managerId, prev);
    }
    return Array.from(map.values()).sort((a, b) => b.volume - a.volume);
  }, [records]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records.filter((r) => {
      if (selectedManagerId !== 'ALL' && r.managerId !== selectedManagerId) return false;
      if (eqFilter !== 'ALL' && r.equipment !== eqFilter) return false;
      if (!q) return true;
      return (
        r.date.includes(q) ||
        r.rcNo.toLowerCase().includes(q) ||
        r.managerName.toLowerCase().includes(q) ||
        r.airline.toLowerCase().includes(q) ||
        r.flightNumber.toLowerCase().includes(q) ||
        r.aircraftType.toLowerCase().includes(q) ||
        r.equipment.toLowerCase().includes(q) ||
        r.operatorName.toLowerCase().includes(q) ||
        r.stand.toLowerCase().includes(q) ||
        r.remarks.toLowerCase().includes(q)
      );
    });
  }, [records, selectedManagerId, eqFilter, search]);

  const totalVolume = useMemo(
    () => filtered.reduce((acc, r) => acc + (Number.isFinite(r.quantity) ? r.quantity : 0), 0),
    [filtered]
  );

  const openAddModal = () => {
    setForm({
      date: getLocalIsoDate(0),
      managerId: managers[0]?.id || '',
      airline: '',
      flightNumber: '',
      aircraftType: '',
      aircraftReg: '',
      equipment: equipOptions[0] || 'RF-16',
      operatorName: '',
      stand: '',
      quantity: '',
      remarks: '',
    });
    setModalOpen(true);
  };

  const openEditModal = (rec: InchargeRefuelingRecord) => {
    setForm({
      id: rec.id,
      date: rec.date,
      managerId: rec.managerId,
      airline: rec.airline === '-' ? '' : rec.airline,
      flightNumber: rec.flightNumber === '-' ? '' : rec.flightNumber,
      aircraftType: rec.aircraftType === '-' ? '' : rec.aircraftType,
      aircraftReg: rec.log.aircraftReg || '',
      equipment: rec.equipment === '-' ? equipOptions[0] || 'RF-16' : rec.equipment,
      operatorName: rec.operatorName === '-' ? '' : rec.operatorName,
      stand: rec.stand === '-' ? '' : rec.stand,
      quantity: String(rec.quantity || 0),
      remarks: rec.remarks || '',
    });
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const mgr = managers.find((m) => m.id === form.managerId);
    const vol = parseFloat(form.quantity) || 0;
    setSaving(true);
    try {
      if (form.id) {
        await onUpdateLog(form.id, {
          operationalDate: form.date,
          officer: mgr?.id || form.managerId,
          airline: form.airline.trim().toUpperCase(),
          flightNumber: form.flightNumber.trim().toUpperCase(),
          aircraftType: form.aircraftType.trim().toUpperCase(),
          aircraftReg: form.aircraftReg.trim().toUpperCase() || undefined,
          vehicleId: form.equipment.trim().toUpperCase(),
          tacticalOperator: form.operatorName.trim().toUpperCase() || undefined,
          operatorName: form.operatorName.trim().toUpperCase() || undefined,
          stand: form.stand.trim().toUpperCase(),
          volume: vol,
          remarks: form.remarks.trim(),
        });
      } else {
        await onCreateLog({
          operationalDate: form.date,
          flightNumber: form.flightNumber.trim().toUpperCase(),
          airline: form.airline.trim().toUpperCase(),
          aircraftType: form.aircraftType.trim().toUpperCase() || '-',
          aircraftReg: form.aircraftReg.trim().toUpperCase() || '-',
          stand: form.stand.trim().toUpperCase() || '-',
          operatorId: mgr?.id || form.managerId,
          officer: mgr?.id || form.managerId,
          operatorName: form.operatorName.trim().toUpperCase() || mgr?.name || undefined,
          tacticalOperator: form.operatorName.trim().toUpperCase() || undefined,
          vehicleId: form.equipment.trim().toUpperCase() || '-',
          status: 'COMPLETED',
          logType: 'FLIGHT',
          volume: vol,
          panelCheck: true,
          walkAroundCheck: true,
          appearanceCheck: true,
          waterCheck: true,
          remarks: form.remarks.trim(),
          timestampStart: `${form.date}T00:00:00Z`,
          timestampFinalEnd: `${form.date}T00:00:00Z`,
        });
      }
      setModalOpen(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Manager KPI Strip (compact inline cards, zero awkward stacking) */}
      <div className="flex items-stretch gap-2.5 overflow-x-auto pb-1 custom-scrollbar">
        <button
          type="button"
          onClick={() => setSelectedManagerId('ALL')}
          className={`shrink-0 px-3.5 py-2.5 rounded-xl border flex items-center gap-3 whitespace-nowrap transition-all cursor-pointer ${
            selectedManagerId === 'ALL'
              ? 'bg-primary/15 border-primary/50 text-on-surface shadow-sm'
              : 'bg-surface-dim/60 border-outline text-on-surface-dim hover:border-primary/30'
          }`}
        >
          <div className="p-2 rounded-lg bg-primary/15 text-primary shrink-0">
            <Fuel className="w-3.5 h-3.5" />
          </div>
          <div className="text-left">
            <div className="text-[10px] font-black uppercase tracking-wider text-on-surface">
              All Duty Managers
            </div>
            <div className="text-[10px] font-mono text-on-surface-dim flex items-center gap-2 mt-0.5">
              <span>{records.length} flights</span>
              <span>•</span>
              <span className="tone-text-emerald font-bold">
                {records.reduce((s, r) => s + r.quantity, 0).toLocaleString()} L
              </span>
            </div>
          </div>
        </button>

        {managerStats.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => setSelectedManagerId(m.id === selectedManagerId ? 'ALL' : m.id)}
            className={`shrink-0 px-3.5 py-2.5 rounded-xl border flex items-center gap-3 whitespace-nowrap transition-all cursor-pointer ${
              selectedManagerId === m.id
                ? 'bg-primary/15 border-primary/50 text-on-surface shadow-sm'
                : 'bg-surface-dim/60 border-outline text-on-surface-dim hover:border-primary/30'
            }`}
          >
            <div className="p-2 rounded-lg bg-surface border border-outline/60 text-primary shrink-0">
              <UserCheck className="w-3.5 h-3.5" />
            </div>
            <div className="text-left">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-black text-on-surface">{m.name}</span>
                <span className="text-[9px] font-black font-mono text-primary bg-primary/10 px-1.5 py-0.5 rounded">
                  {m.rcNo}
                </span>
              </div>
              <div className="text-[10px] font-mono text-on-surface-dim flex items-center gap-2 mt-0.5">
                <span>{m.count} flights</span>
                <span>•</span>
                <span className="tone-text-emerald font-bold">{m.volume.toLocaleString()} L</span>
              </div>
            </div>
          </button>
        ))}
      </div>

      {/* Filter Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-outline bg-surface-dim/60 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('SHEET')}
              className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest flex items-center gap-1.5 cursor-pointer ${
                viewMode === 'SHEET' ? 'kinetic-gradient text-white shadow-sm' : 'text-on-surface-dim hover:text-on-surface'
              }`}
            >
              <Table className="w-3.5 h-3.5" /> Sheet
            </button>
            <button
              type="button"
              onClick={() => setViewMode('CARDS')}
              className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest flex items-center gap-1.5 cursor-pointer ${
                viewMode === 'CARDS' ? 'kinetic-gradient text-white shadow-sm' : 'text-on-surface-dim hover:text-on-surface'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" /> Cards
            </button>
          </div>

          <select
            value={selectedManagerId}
            onChange={(e) => setSelectedManagerId(e.target.value)}
            className="px-2.5 py-1.5 rounded-xl bg-surface-dim border border-outline text-[11px] font-bold text-on-surface focus:outline-none focus:border-primary"
          >
            <option value="ALL">All Duty Managers</option>
            {managers.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} ({m.employeeId})
              </option>
            ))}
          </select>

          <select
            value={eqFilter}
            onChange={(e) => setEqFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-xl bg-surface-dim border border-outline text-[11px] font-bold text-on-surface focus:outline-none focus:border-primary"
          >
            <option value="ALL">All Equip</option>
            {equipOptions.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-dim opacity-60" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search flight, airline, stand..."
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-surface-dim border border-outline text-xs text-on-surface focus:outline-none focus:border-primary"
            />
          </div>
          {canEdit && (
            <button
              type="button"
              onClick={openAddModal}
              className="px-3.5 py-2 rounded-xl kinetic-gradient hover:brightness-110 text-white text-[10px] font-black uppercase tracking-widest flex items-center gap-1.5 shrink-0 cursor-pointer shadow-sm"
            >
              <Plus className="w-3.5 h-3.5" /> Add Record
            </button>
          )}
        </div>
      </div>

      {/* Content */}
      {viewMode === 'SHEET' ? (
        <div className="rounded-2xl border border-outline overflow-hidden bg-surface">
          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full border-collapse text-left">
              <thead className="bg-surface-dim/70 border-b border-outline sticky top-0 z-10">
                <tr className="text-[10px] font-black uppercase tracking-widest text-on-surface-dim whitespace-nowrap">
                  <th className="py-3 px-3">Date</th>
                  <th className="py-3 px-2">Day</th>
                  <th className="py-3 px-3">RC No</th>
                  <th className="py-3 px-3">Name</th>
                  <th className="py-3 px-3">Airline</th>
                  <th className="py-3 px-3">Flight</th>
                  <th className="py-3 px-2">Type</th>
                  <th className="py-3 px-2">Equip</th>
                  <th className="py-3 px-3">Operator Name</th>
                  <th className="py-3 px-2">Stand</th>
                  <th className="py-3 px-3 text-right">Quantity</th>
                  <th className="py-3 px-3">Remarks</th>
                  {canEdit && <th className="py-3 px-3 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-outline/30 text-[11.5px]">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={canEdit ? 13 : 12} className="py-14 text-center text-on-surface-dim opacity-60">
                      No Duty Manager refuelling logs found for this period.
                    </td>
                  </tr>
                ) : (
                  filtered.map((r) => (
                    <tr key={r.id} className="hover:bg-primary/5 transition-colors">
                      <td className="py-2 px-3 font-mono font-bold text-on-surface whitespace-nowrap">
                        {formatDateDDMMM(r.date, true)}
                      </td>
                      <td className="py-2 px-2 text-on-surface-dim font-bold whitespace-nowrap">{r.day}</td>
                      <td className="py-2 px-3 font-mono font-black text-primary whitespace-nowrap">{r.rcNo}</td>
                      <td className="py-2 px-3 font-bold text-on-surface whitespace-nowrap">{r.managerName}</td>
                      <td className="py-2 px-3 text-on-surface whitespace-nowrap max-w-[180px] truncate" title={r.airline}>
                        {r.airline}
                      </td>
                      <td className="py-2 px-3 font-black text-on-surface whitespace-nowrap">{r.flightNumber}</td>
                      <td className="py-2 px-2 font-mono text-on-surface-dim whitespace-nowrap">{r.aircraftType}</td>
                      <td className="py-2 px-2 font-mono font-bold tone-text-sky whitespace-nowrap">{r.equipment}</td>
                      <td className="py-2 px-3 text-on-surface-dim whitespace-nowrap">{r.operatorName}</td>
                      <td className="py-2 px-2 font-bold text-on-surface whitespace-nowrap">{r.stand}</td>
                      <td className="py-2 px-3 font-mono font-black tone-text-emerald text-right whitespace-nowrap">
                        {r.quantity.toLocaleString()}
                      </td>
                      <td className="py-2 px-3 text-on-surface-dim max-w-[200px] truncate" title={r.remarks}>
                        {r.remarks || ''}
                      </td>
                      {canEdit && (
                        <td className="py-2 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditModal(r)}
                              className="p-1.5 rounded-lg border border-outline hover:border-primary/50 hover:text-primary text-on-surface-dim cursor-pointer"
                              title="Edit Log"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteLog(r)}
                              className="p-1.5 rounded-lg border border-outline hover:border-error/50 hover:text-error text-on-surface-dim cursor-pointer"
                              title="Delete Log"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
              {filtered.length > 0 && (
                <tfoot className="bg-surface-dim border-t-2 border-outline/60 font-black text-xs">
                  <tr>
                    <td colSpan={10} className="py-3 px-4 uppercase tracking-widest text-on-surface-dim">
                      Total ({filtered.length} flights)
                    </td>
                    <td className="py-3 px-3 text-right font-mono tone-text-emerald whitespace-nowrap">
                      {totalVolume.toLocaleString()} L
                    </td>
                    <td colSpan={canEdit ? 2 : 1} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {filtered.length === 0 ? (
            <div className="col-span-full py-14 text-center text-on-surface-dim opacity-60 rounded-2xl border border-outline bg-surface">
              No records match your filters.
            </div>
          ) : (
            filtered.map((r) => (
              <div
                key={r.id}
                className="rounded-2xl border border-outline bg-surface p-4 space-y-2.5 hover:border-primary/40 transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[10px] font-black text-primary">{r.rcNo}</span>
                      <span className="text-[10px] text-on-surface-dim font-bold">
                        {formatDateDDMMM(r.date, true)} ({r.day})
                      </span>
                    </div>
                    <div className="text-sm font-black text-on-surface">{r.managerName}</div>
                  </div>
                  <div className="text-right">
                    <div className="text-sm font-black font-mono tone-text-emerald">
                      {r.quantity.toLocaleString()} L
                    </div>
                    <div className="text-[10px] font-mono tone-text-sky font-bold">{r.equipment}</div>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 text-[11px] pt-2 border-t border-outline/30">
                  <div>
                    <span className="text-on-surface-dim text-[9px] uppercase font-black block">Flight</span>
                    <span className="font-black text-on-surface">{r.flightNumber}</span>{' '}
                    <span className="text-on-surface-dim">({r.aircraftType})</span>
                  </div>
                  <div>
                    <span className="text-on-surface-dim text-[9px] uppercase font-black block">Stand</span>
                    <span className="font-bold text-on-surface">{r.stand}</span>
                  </div>
                  <div className="truncate">
                    <span className="text-on-surface-dim text-[9px] uppercase font-black block">Airline</span>
                    <span className="text-on-surface">{r.airline}</span>
                  </div>
                  <div className="truncate">
                    <span className="text-on-surface-dim text-[9px] uppercase font-black block">Operator</span>
                    <span className="text-on-surface">{r.operatorName}</span>
                  </div>
                </div>
                {r.remarks && (
                  <p className="text-[11px] text-on-surface-dim italic border-t border-outline/20 pt-2">
                    {r.remarks}
                  </p>
                )}
                {canEdit && (
                  <div className="flex justify-end gap-1.5 pt-2 border-t border-outline/30">
                    <button
                      type="button"
                      onClick={() => openEditModal(r)}
                      className="px-2.5 py-1 rounded-lg border border-outline hover:border-primary/50 hover:text-primary text-[10px] font-black uppercase flex items-center gap-1 cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" /> Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteLog(r)}
                      className="px-2.5 py-1 rounded-lg border border-outline hover:border-error/50 hover:text-error text-[10px] font-black uppercase flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" /> Delete
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* Admin Add/Edit Modal */}
      {modalOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setModalOpen(false)}
          >
            <div
              className="w-full max-w-xl bg-surface border border-outline rounded-3xl shadow-premium overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-5 border-b border-outline/60 flex items-center justify-between bg-surface-dim/50">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-[0.2em] text-primary">
                    Duty Manager Refuellings
                  </p>
                  <h3 className="text-base font-black text-on-surface uppercase">
                    {form.id ? 'Edit Refuelling Record' : 'Add Manual Refuelling Record'}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="p-2 rounded-xl border border-outline text-on-surface-dim hover:text-on-surface cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <form onSubmit={handleSubmit} className="p-5 space-y-3.5">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-black uppercase tracking-widest text-on-surface-dim mb-1">
                      Date
                    </label>
                    <input
                      type="date"
                      value={form.date}
                      onChange={(e) => setForm({ ...form, date: e.target.value })}
                      required
                      className="w-full px-3 py-2 rounded-xl bg-surface-dim border border-outline text-xs font-bold text-on-surface focus:outline-none focus:border-primary"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-black uppercase tracking-widest text-on-surface-dim mb-1">
                      Duty Manager
                    </label>
                  <select
                    value={form.managerId}
                    onChange={(e) => setForm({ ...form, managerId: e.target.value })}
                    required
                    className="w-full px-3 py-2 rounded-xl bg-surface-dim border border-outline text-xs font-bold text-on-surface focus:outline-none focus:border-primary"
                  >
                    <option value="">-- Select Manager --</option>
                    {managers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.employeeId})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[10px] font-black uppercase tracking-widest text-on-surface-dim mb-1">
                    Airline
                  </label>
                  <input
                    type="text"
                    value={form.airline}
                    onChange={(e) => setForm({ ...form, airline: e.target.value })}
                    placeholder="e.g. ETIHAD AIRWAYS"
                    required
                    className="w-full px-3 py-2 rounded-xl bg-surface-dim border border-outline text-xs text-on-surface focus:outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black uppercase tracking-widest text-on-surface-dim mb-1">
                    Flight No
                  </label>
                  <input
                    type="text"
                    value={form.flightNumber}
                    onChange={(e) => setForm({ ...form, flightNumber: e.target.value })}
                    placeholder="e.g. EY 379"
                    required
                    className="w-full px-3 py-2 rounded-xl bg-surface-dim border border-outline text-xs font-bold text-on-surface focus:outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black uppercase tracking-widest text-on-surface-dim mb-1">
                    A/C Type
                  </label>
                  <input
                    type="text"
                    value={form.aircraftType}
                    onChange={(e) => setForm({ ...form, aircraftType: e.target.value })}
                    placeholder="e.g. B787"
                    className="w-full px-3 py-2 rounded-xl bg-surface-dim border border-outline text-xs text-on-surface focus:outline-none focus:border-primary"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[10px] font-black uppercase tracking-widest text-on-surface-dim mb-1">
                    Equipment
                  </label>
                  <select
                    value={form.equipment}
                    onChange={(e) => setForm({ ...form, equipment: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-surface-dim border border-outline text-xs font-bold text-on-surface focus:outline-none focus:border-primary"
                  >
                    {equipOptions.map((eq) => (
                      <option key={eq} value={eq}>
                        {eq}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-black uppercase tracking-widest text-on-surface-dim mb-1">
                    Stand
                  </label>
                  <input
                    type="text"
                    value={form.stand}
                    onChange={(e) => setForm({ ...form, stand: e.target.value })}
                    placeholder="e.g. ST6"
                    className="w-full px-3 py-2 rounded-xl bg-surface-dim border border-outline text-xs text-on-surface focus:outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black uppercase tracking-widest text-on-surface-dim mb-1">
                    Quantity (L)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={form.quantity}
                    onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                    required
                    className="w-full px-3 py-2 rounded-xl bg-surface-dim border border-outline text-xs font-mono font-bold text-on-surface focus:outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black uppercase tracking-widest text-on-surface-dim mb-1">
                    Operator Name
                  </label>
                  <input
                    type="text"
                    value={form.operatorName}
                    onChange={(e) => setForm({ ...form, operatorName: e.target.value })}
                    placeholder="Optional"
                    className="w-full px-3 py-2 rounded-xl bg-surface-dim border border-outline text-xs text-on-surface focus:outline-none focus:border-primary"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-black uppercase tracking-widest text-on-surface-dim mb-1">
                  Remarks
                </label>
                <input
                  type="text"
                  value={form.remarks}
                  onChange={(e) => setForm({ ...form, remarks: e.target.value })}
                  placeholder="Optional notes..."
                  className="w-full px-3 py-2 rounded-xl bg-surface-dim border border-outline text-xs text-on-surface focus:outline-none focus:border-primary"
                />
              </div>

              <div className="pt-3 flex items-center justify-end gap-2 border-t border-outline/40">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-outline text-xs font-black uppercase text-on-surface-dim hover:text-on-surface cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-xl kinetic-gradient hover:brightness-110 text-white text-xs font-black uppercase flex items-center gap-2 disabled:opacity-60 cursor-pointer shadow-sm"
                >
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  {form.id ? 'Save Changes' : 'Add Record'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};
