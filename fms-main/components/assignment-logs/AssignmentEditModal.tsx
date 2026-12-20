import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Save, Loader2 } from 'lucide-react';
import { Equipment, StaffMember } from '../../types';
import {
  ASSIGNMENT_SHIFTS,
  AssignmentCategory,
  AssignmentShift,
  getLocalIsoDate,
  sortEquipmentIds,
} from '../../services/assignmentLogsService';

export interface AssignmentEditPayload {
  category: AssignmentCategory;
  date: string;
  shift: AssignmentShift;
  teamId?: string;
  teamName?: string;
  equipmentId?: string;
  op1Id?: string;
  op2Id?: string;
  staffId?: string;
  enabled?: boolean;
}

interface AssignmentEditModalProps {
  isOpen: boolean;
  initial: AssignmentEditPayload | null;
  equipment: Equipment[];
  staff: StaffMember[];
  onClose: () => void;
  onSave: (payload: AssignmentEditPayload) => Promise<void>;
}

const CATEGORY_TITLE: Record<AssignmentCategory, string> = {
  DOM: 'Domestic Team Assignment',
  DAILY: 'Daily Equipment Check Assignment',
  DIESEL: 'Diesel Assignment',
  JET: 'Jet Transfer Assignment',
  STOCK: 'Stock Check Assignment',
};

export const AssignmentEditModal: React.FC<AssignmentEditModalProps> = ({
  isOpen,
  initial,
  equipment,
  staff,
  onClose,
  onSave,
}) => {
  const [date, setDate] = useState(getLocalIsoDate(0));
  const [shift, setShift] = useState<AssignmentShift>('Morning');
  const [teamName, setTeamName] = useState('Team 1');
  const [equipmentId, setEquipmentId] = useState('');
  const [op1Id, setOp1Id] = useState('');
  const [op2Id, setOp2Id] = useState('');
  const [staffId, setStaffId] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [saving, setSaving] = useState(false);

  const sortedEquipIds = useMemo(
    () => sortEquipmentIds(equipment.map((e) => e.id)),
    [equipment]
  );

  const sortedStaff = useMemo(() => {
    return [...staff]
      .filter((s) => s.status !== 'inactive')
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [staff]);

  useEffect(() => {
    if (!isOpen || !initial) return;
    setDate(initial.date || getLocalIsoDate(0));
    setShift(initial.shift || 'Morning');
    setTeamName(initial.teamName || 'Team 1');
    setEquipmentId(initial.equipmentId || sortedEquipIds[0] || 'RF-02');
    setOp1Id(initial.op1Id || '');
    setOp2Id(initial.op2Id || '');
    setStaffId(initial.staffId || '');
    setEnabled(initial.enabled !== false);
  }, [isOpen, initial, sortedEquipIds]);

  if (!isOpen || !initial) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!date) return;
    setSaving(true);
    try {
      await onSave({
        category: initial.category,
        date,
        shift,
        teamId: initial.teamId,
        teamName,
        equipmentId,
        op1Id,
        op2Id,
        staffId,
        enabled,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-surface border border-outline rounded-3xl shadow-premium overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-5 border-b border-outline/60 flex items-center justify-between bg-surface-dim/50">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.2em] text-primary">
              Admin Edit
            </p>
            <h3 className="text-base font-black text-on-surface uppercase tracking-tight">
              {CATEGORY_TITLE[initial.category]}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl border border-outline hover:bg-surface-dim text-on-surface-dim cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[10px] font-black uppercase tracking-widest text-on-surface-dim mb-1.5">
                Date
              </label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
                className="w-full px-3 py-2.5 rounded-xl bg-surface-dim border border-outline text-xs font-bold text-on-surface focus:outline-none focus:border-primary"
              />
            </div>
            <div>
              <label className="block text-[10px] font-black uppercase tracking-widest text-on-surface-dim mb-1.5">
                Shift
              </label>
              <select
                value={shift}
                onChange={(e) => setShift(e.target.value as AssignmentShift)}
                className="w-full px-3 py-2.5 rounded-xl bg-surface-dim border border-outline text-xs font-bold text-on-surface focus:outline-none focus:border-primary"
              >
                {ASSIGNMENT_SHIFTS.map((s) => (
                  <option key={s} value={s}>
                    {s} Shift
                  </option>
                ))}
              </select>
            </div>
          </div>

          {initial.category === 'DOM' && (
            <div>
              <label className="block text-[10px] font-black uppercase tracking-widest text-on-surface-dim mb-1.5">
                Domestic Team
              </label>
              <select
                value={teamName}
                onChange={(e) => setTeamName(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-surface-dim border border-outline text-xs font-bold text-on-surface focus:outline-none focus:border-primary"
              >
                <option value="Team 1">Team 1</option>
                <option value="Team 2">Team 2</option>
                <option value="Team 3">Team 3</option>
              </select>
            </div>
          )}

          {(initial.category === 'DAILY' || initial.category === 'DIESEL') && (
            <div>
              <label className="block text-[10px] font-black uppercase tracking-widest text-on-surface-dim mb-1.5">
                Equipment Unit
              </label>
              <select
                value={equipmentId}
                onChange={(e) => setEquipmentId(e.target.value)}
                required
                className="w-full px-3 py-2.5 rounded-xl bg-surface-dim border border-outline text-xs font-bold text-on-surface focus:outline-none focus:border-primary"
              >
                {sortedEquipIds.map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
              </select>
            </div>
          )}

          {initial.category === 'STOCK' ? (
            <div>
              <label className="block text-[10px] font-black uppercase tracking-widest text-on-surface-dim mb-1.5">
                Assigned Staff
              </label>
              <select
                value={staffId}
                onChange={(e) => setStaffId(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-surface-dim border border-outline text-xs font-bold text-on-surface focus:outline-none focus:border-primary"
              >
                <option value="">-- Unassigned --</option>
                {sortedStaff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.employeeId}) — {s.role.replace('ITP_', '')}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] font-black uppercase tracking-widest text-on-surface-dim mb-1.5">
                  {initial.category === 'JET' ? 'Jet Operator' : 'Operator (Op 1)'}
                </label>
                <select
                  value={op1Id}
                  onChange={(e) => setOp1Id(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-surface-dim border border-outline text-xs font-bold text-on-surface focus:outline-none focus:border-primary"
                >
                  <option value="">-- None --</option>
                  {sortedStaff.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.employeeId})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-black uppercase tracking-widest text-on-surface-dim mb-1.5">
                  {initial.category === 'JET' ? 'Jet Officer' : 'Officer (Op 2)'}
                </label>
                <select
                  value={op2Id}
                  onChange={(e) => setOp2Id(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-surface-dim border border-outline text-xs font-bold text-on-surface focus:outline-none focus:border-primary"
                >
                  <option value="">-- None --</option>
                  {sortedStaff.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.employeeId})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {initial.category === 'JET' && (
            <label className="flex items-center gap-2.5 pt-1 cursor-pointer">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="w-4 h-4 rounded accent-primary"
              />
              <span className="text-xs font-bold text-on-surface">
                Mark Jet Transfer active for this shift
              </span>
            </label>
          )}

          <div className="pt-3 flex items-center justify-end gap-2 border-t border-outline/40">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-outline text-xs font-black uppercase tracking-wider text-on-surface-dim hover:text-on-surface cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 rounded-xl kinetic-gradient hover:brightness-110 text-white text-xs font-black uppercase tracking-wider flex items-center gap-2 disabled:opacity-60 cursor-pointer shadow-sm"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              Save Entry
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
};
