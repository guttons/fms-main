import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  TableProperties,
  RefreshCw,
  Download,
  FileSpreadsheet,
  Users,
  Plane,
  Truck,
  Fuel,
  Droplet,
  Package,
  ClipboardList,
  Calendar,
  ShieldCheck,
  Eye,
  Loader2,
} from 'lucide-react';
import { FlightLog, StaffMember, User } from '../../types';
import { useOperationalData } from '../../context/OperationalDataContext';
import { useNotification } from '../../context/NotificationContext';
import { supabaseService } from '../../services/supabaseService';
import {
  AssignmentDataset,
  DomesticAssignmentRecord,
  EquipmentAssignmentRecord,
  InchargeRefuelingRecord,
  JetTransferRecord,
  StaffRotationSummary,
  StockAssignmentRecord,
  buildStaffRotationMatrix,
  deleteDomesticEntry,
  deleteEquipmentEntry,
  deleteJetTransferEntry,
  deleteStockEntry,
  fetchAssignmentDataset,
  fetchInchargeRefuelingLogs,
  formatDateDDMMM,
  formatShortDesignation,
  getDutyInchargeDirectory,
  getLocalIsoDate,
  resolveStaff,
  saveDomesticEntry,
  saveEquipmentEntry,
  saveJetTransferEntry,
  saveStockEntry,
} from '../../services/assignmentLogsService';
import { StaffRotationMatrixTab } from './StaffRotationMatrixTab';
import { DomesticAssignmentsTab } from './DomesticAssignmentsTab';
import { EquipmentAssignmentsTab } from './EquipmentAssignmentsTab';
import { JetStockAssignmentsTab } from './JetStockAssignmentsTab';
import { InchargeRefuelingLogTab } from './InchargeRefuelingLogTab';
import { StaffAssignmentDetailModal } from './StaffAssignmentDetailModal';
import { AssignmentEditModal, AssignmentEditPayload } from './AssignmentEditModal';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';

type HubTab =
  | 'ROTATION'
  | 'DOMESTIC'
  | 'DAILY'
  | 'DIESEL'
  | 'JET'
  | 'STOCK'
  | 'INCHARGE_LOG';

interface AssignmentLogsHubProps {
  user: User;
  canEdit: boolean;
}

export const AssignmentLogsHub: React.FC<AssignmentLogsHubProps> = ({ canEdit }) => {
  const { notify } = useNotification();
  const {
    equipment,
    flightLogs,
    updateFlightLog,
    addFlightLogEntry,
    deleteFlightLogEntry,
    staff: contextStaff,
  } = useOperationalData();

  const [activeTab, setActiveTab] = useState<HubTab>('ROTATION');
  const [startDate, setStartDate] = useState(() => getLocalIsoDate(-30));
  const [endDate, setEndDate] = useState(() => getLocalIsoDate(0));
  const [staffList, setStaffList] = useState<StaffMember[]>(contextStaff || []);
  const [dataset, setDataset] = useState<AssignmentDataset>({
    domestic: [],
    daily: [],
    diesel: [],
    jetTransfer: [],
    stock: [],
    rawBriefingCount: 0,
  });
  const [inchargeRecords, setInchargeRecords] = useState<InchargeRefuelingRecord[]>([]);
  const [loading, setLoading] = useState(false);

  // Modals
  const [selectedStaff, setSelectedStaff] = useState<StaffRotationSummary | null>(null);
  const [editInitial, setEditInitial] = useState<AssignmentEditPayload | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{
    title: string;
    detail: string;
    onConfirm: () => Promise<void>;
  } | null>(null);

  const dutyManagerRcs = useMemo(() => {
    const dir = getDutyInchargeDirectory(staffList);
    return new Set(dir.map((m) => (m.employeeId || '').trim().toUpperCase()).filter(Boolean));
  }, [staffList]);

  // Keep staff synced with context or load directly if empty
  useEffect(() => {
    if (contextStaff && contextStaff.length > 0) {
      setStaffList(contextStaff);
    } else {
      supabaseService
        .getStaff()
        .then((list) => {
          if (Array.isArray(list)) setStaffList(list);
        })
        .catch(() => {});
    }
  }, [contextStaff]);

  const loadData = useCallback(async () => {
    if (!startDate || !endDate) return;
    setLoading(true);
    try {
      const [ds, logs] = await Promise.all([
        fetchAssignmentDataset(startDate, endDate),
        fetchInchargeRefuelingLogs(startDate, endDate, staffList, flightLogs),
      ]);
      setDataset(ds);
      setInchargeRecords(logs);
    } catch (err) {
      console.error('[AssignmentLogsHub] Failed loading data:', err);
      notify('Failed to load assignment tables.', 'error');
    } finally {
      setLoading(false);
    }
  }, [startDate, endDate, staffList, flightLogs, notify]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const rotationRows = useMemo(
    () => buildStaffRotationMatrix(dataset, staffList),
    [dataset, staffList]
  );

  const handleSelectStaffId = useCallback(
    (staffIdOrRaw: string) => {
      const found =
        rotationRows.find((r) => r.staffId === staffIdOrRaw) ||
        rotationRows.find((r) => r.name.toLowerCase() === staffIdOrRaw.toLowerCase());
      if (found) {
        setSelectedStaff(found);
      } else {
        const m = resolveStaff(staffIdOrRaw, staffList);
        setSelectedStaff({
          staffId: m?.id || staffIdOrRaw,
          rcNo: m?.employeeId || '-',
          name: m?.name || staffIdOrRaw,
          role: m?.role || 'STAFF',
          designation: formatShortDesignation(m),
          counts: { dom: 0, stock: 0, daily: 0, diesel: 0, jet: 0, total: 0 },
          events: [],
        });
      }
    },
    [rotationRows, staffList]
  );

  // Date preset helpers
  const applyPreset = (preset: 'THIS_MONTH' | '30D' | '90D' | 'YTD') => {
    const today = new Date();
    const fmt = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const end = fmt(today);
    if (preset === 'THIS_MONTH') {
      setStartDate(fmt(new Date(today.getFullYear(), today.getMonth(), 1)));
      setEndDate(end);
    } else if (preset === '30D') {
      setStartDate(getLocalIsoDate(-30));
      setEndDate(end);
    } else if (preset === '90D') {
      setStartDate(getLocalIsoDate(-90));
      setEndDate(end);
    } else {
      setStartDate(`${today.getFullYear()}-01-01`);
      setEndDate(end);
    }
  };

  // Admin Save/Delete handlers for assignment tabs
  const handleSaveAssignment = async (payload: AssignmentEditPayload) => {
    try {
      if (payload.category === 'DOM') {
        await saveDomesticEntry(
          payload.date,
          payload.shift,
          payload.teamName || 'Team 1',
          payload.op1Id || '',
          payload.op2Id || '',
          payload.teamId
        );
      } else if (payload.category === 'DAILY' || payload.category === 'DIESEL') {
        await saveEquipmentEntry(
          payload.date,
          payload.shift,
          payload.category,
          payload.equipmentId || '',
          payload.op1Id || '',
          payload.op2Id || ''
        );
      } else if (payload.category === 'JET') {
        await saveJetTransferEntry(
          payload.date,
          payload.shift,
          payload.op1Id || '',
          payload.op2Id || '',
          payload.enabled !== false
        );
      } else if (payload.category === 'STOCK') {
        await saveStockEntry(payload.date, payload.shift, payload.staffId || '');
      }
      notify('Assignment entry saved.', 'success');
      await loadData();
    } catch (err) {
      console.error(err);
      notify('Failed to save assignment entry.', 'error');
    }
  };

  const handleDeleteDomestic = (rec: DomesticAssignmentRecord) => {
    setPendingDelete({
      title: 'Delete Domestic Assignment',
      detail: `${rec.teamName} • ${rec.shift} Shift • ${formatDateDDMMM(rec.date, true)}`,
      onConfirm: async () => {
        try {
          await deleteDomesticEntry(rec.date, rec.shift, rec.teamId, rec.teamName);
          notify('Domestic assignment removed.', 'success');
          setPendingDelete(null);
          await loadData();
        } catch {
          notify('Failed to delete assignment.', 'error');
        }
      },
    });
  };

  const handleDeleteEquipment = (rec: EquipmentAssignmentRecord) => {
    setPendingDelete({
      title: `Delete ${rec.shiftType === 'DAILY' ? 'Daily Check' : 'Diesel'} Assignment`,
      detail: `${rec.equipmentId} • ${rec.shift} Shift • ${formatDateDDMMM(rec.date, true)}`,
      onConfirm: async () => {
        try {
          await deleteEquipmentEntry(rec.date, rec.shift, rec.shiftType, rec.equipmentId);
          notify('Equipment assignment removed.', 'success');
          setPendingDelete(null);
          await loadData();
        } catch {
          notify('Failed to delete assignment.', 'error');
        }
      },
    });
  };

  const handleDeleteJet = (rec: JetTransferRecord) => {
    setPendingDelete({
      title: 'Delete Jet Transfer Assignment',
      detail: `Jet Transfer • ${rec.shift} Shift • ${formatDateDDMMM(rec.date, true)}`,
      onConfirm: async () => {
        try {
          await deleteJetTransferEntry(rec.date, rec.shift);
          notify('Jet Transfer assignment cleared.', 'success');
          setPendingDelete(null);
          await loadData();
        } catch {
          notify('Failed to delete Jet Transfer assignment.', 'error');
        }
      },
    });
  };

  const handleDeleteStock = (rec: StockAssignmentRecord) => {
    setPendingDelete({
      title: 'Delete Stock Assignment',
      detail: `Stock Check • ${rec.shift} Shift • ${formatDateDDMMM(rec.date, true)}`,
      onConfirm: async () => {
        try {
          await deleteStockEntry(rec.date, rec.shift);
          notify('Stock assignment cleared.', 'success');
          setPendingDelete(null);
          await loadData();
        } catch {
          notify('Failed to delete Stock assignment.', 'error');
        }
      },
    });
  };

  // Admin handlers for Duty Manager Refuellings Log
  const handleCreateInchargeLog = async (logData: Omit<FlightLog, 'id'>) => {
    try {
      const created = await supabaseService.createFlightLog(logData);
      addFlightLogEntry(created);
      notify('Refuelling record added.', 'success');
      await loadData();
    } catch {
      notify('Failed to create refuelling record.', 'error');
    }
  };

  const handleUpdateInchargeLog = async (id: string, updates: Partial<FlightLog>) => {
    try {
      await updateFlightLog(id, updates);
      notify('Refuelling record updated.', 'success');
      await loadData();
    } catch {
      notify('Failed to update refuelling record.', 'error');
    }
  };

  const handleDeleteInchargeLog = (rec: InchargeRefuelingRecord) => {
    setPendingDelete({
      title: 'Delete Refuelling Log',
      detail: `${rec.flightNumber} • ${rec.managerName} • ${formatDateDDMMM(rec.date, true)}`,
      onConfirm: async () => {
        try {
          await supabaseService.deleteFlightLog(rec.id, rec.flightNumber, rec.log.deliveryNumber);
          deleteFlightLogEntry(rec.id, rec.flightNumber, rec.log.deliveryNumber, rec.date);
          notify('Refuelling record deleted.', 'success');
          setPendingDelete(null);
          await loadData();
        } catch {
          notify('Failed to delete refuelling record.', 'error');
        }
      },
    });
  };

  // ── Excel Export Helpers ──────────────────────────────────────────────────
  const buildSheetData = (tab: HubTab): Record<string, any>[] => {
    const sName = (id: string) => resolveStaff(id, staffList)?.name || id || '';
    const sRc = (id: string) => resolveStaff(id, staffList)?.employeeId || '';

    switch (tab) {
      case 'ROTATION':
        return rotationRows.map((r) => ({
          'RC NO': r.rcNo,
          NAME: r.name,
          DESIGNATION: r.designation,
          DOM: r.lastDom ? formatDateDDMMM(r.lastDom, true) : '',
          STOCK: r.lastStock ? formatDateDDMMM(r.lastStock, true) : '',
          DAILY: r.lastDaily ? formatDateDDMMM(r.lastDaily, true) : '',
          DIESEL: r.lastDiesel ? formatDateDDMMM(r.lastDiesel, true) : '',
          'JET TRANSFER': r.lastJet ? formatDateDDMMM(r.lastJet, true) : '',
          'TOTAL ASSIGNMENTS': r.counts.total,
        }));
      case 'DOMESTIC':
        return dataset.domestic.map((r) => ({
          DATE: formatDateDDMMM(r.date, true),
          DAY: r.day,
          SHIFT: r.shift,
          TEAM: r.teamName,
          'OPERATOR RC': sRc(r.op1Id),
          OPERATOR: sName(r.op1Id),
          'OFFICER RC': sRc(r.op2Id),
          OFFICER: sName(r.op2Id),
        }));
      case 'DAILY':
        return dataset.daily.map((r) => ({
          DATE: formatDateDDMMM(r.date, true),
          DAY: r.day,
          SHIFT: r.shift,
          EQUIPMENT: r.equipmentId,
          'OPERATOR RC': sRc(r.op1Id),
          OPERATOR: sName(r.op1Id),
          'OFFICER RC': sRc(r.op2Id),
          OFFICER: sName(r.op2Id),
          STATUS: r.completed ? 'COMPLETED' : 'ASSIGNED',
        }));
      case 'DIESEL':
        return dataset.diesel.map((r) => ({
          DATE: formatDateDDMMM(r.date, true),
          DAY: r.day,
          SHIFT: r.shift,
          EQUIPMENT: r.equipmentId,
          'OPERATOR RC': sRc(r.op1Id),
          OPERATOR: sName(r.op1Id),
          'OFFICER RC': sRc(r.op2Id),
          OFFICER: sName(r.op2Id),
        }));
      case 'JET':
        return dataset.jetTransfer.map((r) => ({
          DATE: formatDateDDMMM(r.date, true),
          DAY: r.day,
          SHIFT: r.shift,
          'JET OPERATOR RC': sRc(r.op1Id),
          'JET OPERATOR': sName(r.op1Id),
          'JET OFFICER RC': sRc(r.op2Id),
          'JET OFFICER': sName(r.op2Id),
          ACTIVE: r.enabled ? 'YES' : 'NO',
        }));
      case 'STOCK':
        return dataset.stock.map((r) => ({
          DATE: formatDateDDMMM(r.date, true),
          DAY: r.day,
          SHIFT: r.shift,
          'RC NO': sRc(r.staffId),
          STAFF: sName(r.staffId),
        }));
      case 'INCHARGE_LOG':
        return inchargeRecords.map((r) => ({
          DATE: formatDateDDMMM(r.date, true),
          DAY: r.day,
          'RC NO': r.rcNo,
          NAME: r.managerName,
          AIRLINE: r.airline,
          FLIGHT: r.flightNumber,
          TYPE: r.aircraftType,
          EQUIP: r.equipment,
          'OPERATOR NAME': r.operatorName,
          STAND: r.stand,
          QUANTITY: r.quantity,
          REMARKS: r.remarks,
        }));
    }
  };

  const xlsxLib = XLSX as unknown as {
    utils: {
      book_new: () => any;
      json_to_sheet: (data: Record<string, any>[]) => any;
      book_append_sheet: (wb: any, ws: any, name: string) => void;
    };
    writeFile: (wb: any, filename: string) => void;
  };

  const handleExportCurrentTab = () => {
    try {
      const data = buildSheetData(activeTab);
      const wb = xlsxLib.utils.book_new();
      const ws = xlsxLib.utils.json_to_sheet(data);
      xlsxLib.utils.book_append_sheet(wb, ws, activeTab.slice(0, 31));
      xlsxLib.writeFile(wb, `MACL_${activeTab}_${startDate}_to_${endDate}.xlsx`);
      notify('Excel sheet exported.', 'success');
    } catch (err) {
      console.error(err);
      notify('Excel export failed.', 'error');
    }
  };

  const handleExportFullWorkbook = () => {
    try {
      const wb = xlsxLib.utils.book_new();
      const tabs: { id: HubTab; name: string }[] = [
        { id: 'ROTATION', name: 'Rotation Matrix' },
        { id: 'DOMESTIC', name: 'Domestic' },
        { id: 'DAILY', name: 'Daily Checks' },
        { id: 'DIESEL', name: 'Diesel' },
        { id: 'JET', name: 'Jet Transfer' },
        { id: 'STOCK', name: 'Stock' },
        { id: 'INCHARGE_LOG', name: 'Duty Manager Refuellings' },
      ];
      for (const t of tabs) {
        const ws = xlsxLib.utils.json_to_sheet(buildSheetData(t.id));
        xlsxLib.utils.book_append_sheet(wb, ws, t.name);
      }
      xlsxLib.writeFile(wb, `MACL_Assignments_And_Logs_${startDate}_to_${endDate}.xlsx`);
      notify('Full 7-sheet Excel workbook exported.', 'success');
    } catch (err) {
      console.error(err);
      notify('Full workbook export failed.', 'error');
    }
  };

  const tabs: { id: HubTab; label: string; icon: React.ElementType; count: number }[] = [
    { id: 'ROTATION', label: 'Rotation Matrix', icon: Users, count: rotationRows.length },
    { id: 'DOMESTIC', label: 'Domestic', icon: Plane, count: dataset.domestic.length },
    { id: 'DAILY', label: 'Daily Checks', icon: Truck, count: dataset.daily.length },
    { id: 'DIESEL', label: 'Diesel', icon: Fuel, count: dataset.diesel.length },
    { id: 'JET', label: 'Jet Transfer', icon: Droplet, count: dataset.jetTransfer.length },
    { id: 'STOCK', label: 'Stock', icon: Package, count: dataset.stock.length },
    { id: 'INCHARGE_LOG', label: 'Duty Manager Refuellings', icon: ClipboardList, count: inchargeRecords.length },
  ];

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-[1600px] mx-auto space-y-6 animate-in fade-in duration-300">
      {/* Header Card */}
      <div className="card-premium p-5 sm:p-7 space-y-5">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="p-3.5 rounded-2xl bg-primary/15 border border-primary/25 text-primary shrink-0">
              <TableProperties className="w-7 h-7" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <span className="text-[10px] font-black uppercase tracking-[0.25em] text-primary">
                  Into-Plane Operations Archive
                </span>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider border ${
                    canEdit
                      ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                      : 'bg-sky-500/10 text-sky-300 border-sky-500/30'
                  }`}
                >
                  {canEdit ? <ShieldCheck className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                  {canEdit ? 'Admin • View & Edit' : 'ITP Manager • Read-Only View'}
                </span>
              </div>
              <h1 className="text-xl sm:text-2xl font-[900] text-on-surface tracking-tight uppercase">
                Assignments & Duty Manager Refuellings
              </h1>
              <p className="text-xs text-on-surface-dim opacity-75 mt-0.5">
                Unified rotation overview, separate date matrices for Domestic, Daily, Diesel, Jet Transfer & Stock, plus Duty Manager refuellings log.
              </p>
            </div>
          </div>

          {/* Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={loadData}
              disabled={loading}
              className="px-3.5 py-2.5 rounded-xl bg-surface-dim border border-outline hover:border-primary/40 text-xs font-black uppercase tracking-wider text-on-surface flex items-center gap-2 cursor-pointer"
            >
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin text-primary" /> : <RefreshCw className="w-3.5 h-3.5 text-primary" />}
              Refresh
            </button>
            <button
              type="button"
              onClick={handleExportCurrentTab}
              className="px-3.5 py-2.5 rounded-xl bg-primary/10 border border-primary/30 hover:bg-primary/20 text-primary text-xs font-black uppercase tracking-wider flex items-center gap-2 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Export Tab
            </button>
            <button
              type="button"
              onClick={handleExportFullWorkbook}
              className="px-3.5 py-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/35 hover:bg-emerald-500/25 text-emerald-300 text-xs font-black uppercase tracking-wider flex items-center gap-2 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" /> Full Workbook (.xlsx)
            </button>
          </div>
        </div>

        {/* Date Range Bar */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-4 border-t border-outline/40">
          <div className="flex flex-wrap items-center gap-2">
            <Calendar className="w-4 h-4 text-primary shrink-0" />
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="px-3 py-1.5 rounded-xl bg-surface-dim border border-outline text-xs font-bold text-on-surface focus:outline-none focus:border-primary"
            />
            <span className="text-[10px] font-black text-on-surface-dim uppercase">to</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="px-3 py-1.5 rounded-xl bg-surface-dim border border-outline text-xs font-bold text-on-surface focus:outline-none focus:border-primary"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'THIS_MONTH', label: 'This Month' },
                { id: '30D', label: 'Last 30 Days' },
                { id: '90D', label: 'Last 90 Days' },
                { id: 'YTD', label: 'Full Year' },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p.id)}
                className="px-3 py-1.5 rounded-xl bg-surface-dim/60 border border-outline hover:border-primary/40 text-[10px] font-black uppercase tracking-wider text-on-surface-dim hover:text-primary transition-colors cursor-pointer"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Tab Navigation */}
      <div className="flex gap-2 overflow-x-auto pb-1 custom-scrollbar">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`shrink-0 px-4 py-2.5 rounded-2xl border text-xs font-black uppercase tracking-wider flex items-center gap-2 whitespace-nowrap transition-all cursor-pointer ${
                active
                  ? 'kinetic-gradient text-white border-transparent shadow-premium'
                  : 'bg-surface border-outline text-on-surface-dim hover:border-primary/40 hover:text-on-surface'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="whitespace-nowrap">{tab.label}</span>
              <span
                className={`px-1.5 py-0.5 rounded-full text-[9px] font-black leading-none shrink-0 ${
                  active ? 'bg-white/25 text-white' : 'bg-surface-dim text-on-surface-dim'
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Active Tab Panel */}
      <div className="card-premium p-4 sm:p-6">
        {activeTab === 'ROTATION' && (
          <StaffRotationMatrixTab
            rows={rotationRows}
            dutyManagerRcs={dutyManagerRcs}
            onSelectStaff={(summary) => setSelectedStaff(summary)}
          />
        )}

        {activeTab === 'DOMESTIC' && (
          <DomesticAssignmentsTab
            records={dataset.domestic}
            staff={staffList}
            canEdit={canEdit}
            onAdd={() => {
              setEditInitial({ category: 'DOM', date: getLocalIsoDate(0), shift: 'Morning', teamName: 'Team 1' });
              setEditOpen(true);
            }}
            onEdit={(rec) => {
              setEditInitial({
                category: 'DOM',
                date: rec.date,
                shift: rec.shift,
                teamId: rec.teamId,
                teamName: rec.teamName,
                op1Id: rec.op1Id,
                op2Id: rec.op2Id,
              });
              setEditOpen(true);
            }}
            onDelete={handleDeleteDomestic}
            onSelectStaffId={handleSelectStaffId}
          />
        )}

        {(activeTab === 'DAILY' || activeTab === 'DIESEL') && (
          <EquipmentAssignmentsTab
            mode={activeTab}
            records={activeTab === 'DAILY' ? dataset.daily : dataset.diesel}
            equipment={equipment}
            staff={staffList}
            canEdit={canEdit}
            onAdd={() => {
              setEditInitial({ category: activeTab, date: getLocalIsoDate(0), shift: 'Morning' });
              setEditOpen(true);
            }}
            onEdit={(rec) => {
              setEditInitial({
                category: activeTab,
                date: rec.date,
                shift: rec.shift,
                equipmentId: rec.equipmentId,
                op1Id: rec.op1Id,
                op2Id: rec.op2Id,
              });
              setEditOpen(true);
            }}
            onDelete={handleDeleteEquipment}
            onSelectStaffId={handleSelectStaffId}
          />
        )}

        {(activeTab === 'JET' || activeTab === 'STOCK') && (
          <JetStockAssignmentsTab
            mode={activeTab}
            jetRecords={dataset.jetTransfer}
            stockRecords={dataset.stock}
            staff={staffList}
            canEdit={canEdit}
            onAdd={() => {
              setEditInitial({
                category: activeTab,
                date: getLocalIsoDate(0),
                shift: 'Morning',
                enabled: true,
              });
              setEditOpen(true);
            }}
            onEditJet={(rec) => {
              setEditInitial({
                category: 'JET',
                date: rec.date,
                shift: rec.shift,
                op1Id: rec.op1Id,
                op2Id: rec.op2Id,
                enabled: rec.enabled,
              });
              setEditOpen(true);
            }}
            onDeleteJet={handleDeleteJet}
            onEditStock={(rec) => {
              setEditInitial({
                category: 'STOCK',
                date: rec.date,
                shift: rec.shift,
                staffId: rec.staffId,
              });
              setEditOpen(true);
            }}
            onDeleteStock={handleDeleteStock}
            onSelectStaffId={handleSelectStaffId}
          />
        )}

        {activeTab === 'INCHARGE_LOG' && (
          <InchargeRefuelingLogTab
            records={inchargeRecords}
            staff={staffList}
            equipment={equipment}
            canEdit={canEdit}
            onCreateLog={handleCreateInchargeLog}
            onUpdateLog={handleUpdateInchargeLog}
            onDeleteLog={handleDeleteInchargeLog}
          />
        )}
      </div>

      {/* Modals */}
      <StaffAssignmentDetailModal
        staffSummary={selectedStaff}
        onClose={() => setSelectedStaff(null)}
      />

      <AssignmentEditModal
        isOpen={editOpen}
        initial={editInitial}
        equipment={equipment}
        staff={staffList}
        onClose={() => setEditOpen(false)}
        onSave={handleSaveAssignment}
      />

      <ConfirmDeleteModal
        isOpen={Boolean(pendingDelete)}
        title={pendingDelete?.title || 'Confirm Delete'}
        detail={pendingDelete?.detail || ''}
        onCancel={() => setPendingDelete(null)}
        onConfirm={async () => {
          if (pendingDelete) await pendingDelete.onConfirm();
        }}
      />
    </div>
  );
};
