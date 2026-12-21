import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  TableProperties,
  RefreshCw,
  Download,
  FileSpreadsheet,
  Users,
  Home,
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
import { useSlidingPill } from '../../hooks/useSlidingPill';
import { haptic } from '../../utils/haptics';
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
  const [mobileTooltipTab, setMobileTooltipTab] = useState<HubTab | null>(null);
  const mobileTipTimerRef = useRef<number | null>(null);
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

  const tabPill = useSlidingPill(activeTab, [
    rotationRows.length,
    dataset.domestic.length,
    dataset.daily.length,
    dataset.diesel.length,
    dataset.jetTransfer.length,
    dataset.stock.length,
    inchargeRecords.length,
  ]);

  useEffect(() => {
    return () => {
      if (mobileTipTimerRef.current !== null) {
        window.clearTimeout(mobileTipTimerRef.current);
      }
    };
  }, []);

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
    { id: 'DOMESTIC', label: 'Domestic', icon: Home, count: dataset.domestic.length },
    { id: 'DAILY', label: 'Daily Checks', icon: Truck, count: dataset.daily.length },
    { id: 'DIESEL', label: 'Diesel', icon: Fuel, count: dataset.diesel.length },
    { id: 'JET', label: 'Jet Transfer', icon: Droplet, count: dataset.jetTransfer.length },
    { id: 'STOCK', label: 'Stock', icon: Package, count: dataset.stock.length },
    { id: 'INCHARGE_LOG', label: 'Duty Manager Refuellings', icon: ClipboardList, count: inchargeRecords.length },
  ];

  const activeTabMeta = tabs.find((t) => t.id === activeTab) || tabs[0];
  const ActiveTabIcon = activeTabMeta.icon;

  return (
    <div className="p-3 sm:p-6 lg:p-8 pb-24 lg:pb-8 w-full space-y-4 sm:space-y-6 animate-in fade-in duration-300">
      {/* Header Section */}
      <div className="space-y-4 sm:space-y-5 border-b border-outline pb-5 sm:pb-6">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3.5 sm:gap-4">
          <div className="flex items-start gap-3 sm:gap-4 min-w-0">
            <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl sm:rounded-2xl kinetic-gradient text-white shadow-premium flex items-center justify-center shrink-0">
              <TableProperties className="w-5 h-5 sm:w-6 sm:h-6" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 mb-1">
                <span className="text-[9px] sm:text-[10px] font-black uppercase tracking-[0.2em] sm:tracking-[0.25em] text-primary truncate">
                  Into-Plane Operations Archive
                </span>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[8.5px] sm:text-[9px] font-black uppercase tracking-wider border whitespace-nowrap ${
                    canEdit
                      ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/30'
                      : 'bg-sky-500/10 text-sky-500 border-sky-500/30'
                  }`}
                >
                  {canEdit ? <ShieldCheck className="w-3 h-3 shrink-0" /> : <Eye className="w-3 h-3 shrink-0" />}
                  {canEdit ? 'Admin • Edit' : 'Manager • View'}
                </span>
              </div>
              <h1 className="text-xl sm:text-2xl lg:text-3xl font-[900] text-on-surface tracking-tighter uppercase leading-tight">
                Assignments & <span className="font-medium italic text-primary">Duty Manager Refuellings</span>
              </h1>
              <p className="hidden sm:block text-xs text-on-surface-dim opacity-75 mt-0.5">
                Unified rotation overview, separate date matrices for Domestic, Daily, Diesel, Jet Transfer & Stock, plus Duty Manager refuellings log.
              </p>
            </div>
          </div>

          {/* Actions — single crisp row on both mobile and desktop */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={loadData}
              disabled={loading}
              title="Refresh assignments & logs"
              className="h-10 px-3 sm:px-3.5 rounded-xl bg-surface-dim border border-outline hover:border-primary/40 text-xs font-black uppercase tracking-wider text-on-surface flex items-center justify-center gap-2 cursor-pointer shrink-0"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin text-primary" /> : <RefreshCw className="w-4 h-4 text-primary" />}
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <button
              type="button"
              onClick={handleExportCurrentTab}
              title="Export current tab (.xlsx)"
              className="h-10 flex-1 sm:flex-none px-3 sm:px-3.5 rounded-xl bg-primary/10 border border-primary/30 hover:bg-primary/20 text-primary text-[11px] sm:text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>Export</span>
            </button>
            <button
              type="button"
              onClick={handleExportFullWorkbook}
              title="Export all 7 sheets to Excel (.xlsx)"
              className="h-10 flex-1 sm:flex-none px-3 sm:px-3.5 rounded-xl bg-emerald-500/15 border border-emerald-500/35 hover:bg-emerald-500/25 text-emerald-500 text-[11px] sm:text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
              <span>Excel All</span>
            </button>
          </div>
        </div>

        {/* Date Range Bar */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 sm:gap-3 pt-1">
          <div className="grid grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)] sm:flex items-center gap-1.5 sm:gap-2">
            <Calendar className="w-4 h-4 text-primary shrink-0" />
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full min-w-0 sm:w-auto px-2 sm:px-3 py-1.5 rounded-xl bg-surface-dim border border-outline text-[11px] sm:text-xs font-bold text-on-surface focus:outline-none focus:border-primary"
            />
            <span className="text-[9px] sm:text-[10px] font-black text-on-surface-dim uppercase text-center">to</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full min-w-0 sm:w-auto px-2 sm:px-3 py-1.5 rounded-xl bg-surface-dim border border-outline text-[11px] sm:text-xs font-bold text-on-surface focus:outline-none focus:border-primary"
            />
          </div>

          <div className="grid grid-cols-4 sm:flex items-center gap-1.5">
            {(
              [
                { id: 'THIS_MONTH', label: 'This Month', short: 'Month' },
                { id: '30D', label: 'Last 30 Days', short: '30D' },
                { id: '90D', label: 'Last 90 Days', short: '90D' },
                { id: 'YTD', label: 'Full Year', short: 'Year' },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p.id)}
                className="px-2 sm:px-3 py-1.5 rounded-xl bg-surface-dim/60 border border-outline hover:border-primary/40 text-[9.5px] sm:text-[10px] font-black uppercase tracking-wider text-on-surface-dim hover:text-primary transition-colors cursor-pointer whitespace-nowrap text-center"
              >
                <span className="hidden sm:inline">{p.label}</span>
                <span className="sm:hidden">{p.short}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Tab Navigation — Squircle segmented radio bar with spring-animated sliding pill */}
      <div
        ref={tabPill.containerRef}
        role="tablist"
        aria-label="Assignments and Logs Sections"
        className="relative bg-surface-dim p-1 rounded-xl border border-outline shadow-inner grid grid-cols-7 lg:inline-flex lg:items-center gap-1 w-full lg:w-auto"
      >
        <div
          className="absolute top-1 bottom-1 rounded-lg kinetic-gradient-no-glow transition-all duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)] shadow-premium pointer-events-none will-change-transform"
          style={{
            left: tabPill.style.left,
            width: tabPill.style.width,
            opacity: tabPill.style.opacity,
          }}
        />
        {tabs.map((tab, idx) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          const showMobileTip = mobileTooltipTab === tab.id;
          const isFirst = idx === 0;
          const isLast = idx === tabs.length - 1;
          const bubblePos = isFirst ? 'left-0' : isLast ? 'right-0' : '';
          const arrowPos = isFirst
            ? 'left-4'
            : isLast
            ? 'right-4'
            : 'left-1/2 -translate-x-1/2';

          return (
            <button
              key={tab.id}
              ref={tabPill.setItemRef(tab.id)}
              type="button"
              role="tab"
              aria-selected={active}
              title={tab.label}
              aria-label={`${tab.label} (${tab.count})`}
              onClick={() => {
                haptic('TAP');
                setActiveTab(tab.id);
                setMobileTooltipTab(tab.id);
                if (mobileTipTimerRef.current !== null) {
                  window.clearTimeout(mobileTipTimerRef.current);
                }
                mobileTipTimerRef.current = window.setTimeout(() => {
                  setMobileTooltipTab((prev) => (prev === tab.id ? null : prev));
                }, 1500);
              }}
              className={`relative z-10 flex items-center justify-center lg:justify-start gap-2 px-1.5 lg:px-4 py-2.5 rounded-lg text-[10.5px] font-black uppercase tracking-wider whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                active
                  ? 'text-white'
                  : 'text-on-surface-dim hover:text-on-surface'
              }`}
            >
              {showMobileTip && (
                <div
                  className={`lg:hidden absolute bottom-full mb-3 ${bubblePos} bg-surface-container border border-outline px-2.5 py-1.5 rounded-xl text-[9px] font-black text-on-surface uppercase tracking-widest shadow-premium z-50 whitespace-nowrap animate-in fade-in slide-in-from-bottom-1 duration-200 pointer-events-none flex items-center gap-1.5`}
                >
                  <span>{tab.label}</span>
                  <span className="px-1.5 py-0.5 rounded-full bg-primary/15 text-primary text-[8px] leading-none">
                    {tab.count}
                  </span>
                  <div className={`absolute top-full ${arrowPos} w-0 h-0 border-x-4 border-x-transparent border-t-4 border-t-surface-container`} />
                  <div className={`absolute top-full ${arrowPos} w-0 h-0 border-x-4 border-x-transparent border-t-4 border-t-outline -z-10 mt-[1px]`} />
                </div>
              )}
              <Icon className="w-4 h-4 lg:w-3.5 lg:h-3.5 shrink-0" />
              <span className="hidden lg:inline whitespace-nowrap">{tab.label}</span>
              {tab.count > 0 && (
                <span
                  className={`hidden lg:inline px-1.5 py-0.5 rounded-full text-[9px] font-black leading-none shrink-0 ${
                    active ? 'bg-white/25 text-white' : 'bg-surface text-on-surface-dim border border-outline/60'
                  }`}
                >
                  {tab.count}
                </span>
              )}
              {tab.count > 0 && (
                <span
                  className={`lg:hidden absolute -top-1 -right-0.5 min-w-[16px] h-[16px] px-1 rounded-full text-[8.5px] font-black leading-none flex items-center justify-center border ${
                    active
                      ? 'bg-surface text-primary border-primary/50 shadow-sm'
                      : 'bg-surface-container text-primary border-primary/40 shadow-xs'
                  }`}
                >
                  {tab.count > 99 ? '99+' : tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Active Tab Panel */}
      <div className="card-premium p-3.5 sm:p-6 space-y-3 sm:space-y-0">
        {/* Mobile/tablet active section indicator */}
        <div className="lg:hidden flex items-center justify-between gap-2 pb-2.5 border-b border-outline/40">
          <div className="flex items-center gap-2 min-w-0">
            <ActiveTabIcon className="w-4 h-4 text-primary shrink-0" />
            <span className="text-[11px] font-black uppercase tracking-wider text-on-surface truncate">
              {activeTabMeta.label}
            </span>
          </div>
          <span className="px-2 py-0.5 rounded-full bg-primary/15 text-primary border border-primary/25 text-[9px] font-black shrink-0">
            {activeTabMeta.count}
          </span>
        </div>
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
