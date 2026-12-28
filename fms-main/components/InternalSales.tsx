import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeftRight,
  Fuel,
  Droplet,
  Flame,
  Plus,
  Search,
  Download,
  RefreshCw,
  Calendar,
  Lock,
  CheckCircle,
  AlertTriangle,
  FileText,
  Printer,
  Share2,
  Pencil,
  Trash2,
  X,
  ShieldCheck,
  Building2,
  Truck,
  User as UserIcon,
  Save,
  Loader2,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import {
  EquipmentType,
  InternalFuelSale,
  InternalFuelType,
  InternalSaleMethod,
  InternalSaleService,
  InternalSaleSourceStation,
  User,
  UserRole,
} from '../types';
import { useOperationalData } from '../context/OperationalDataContext';
import { useNotification } from '../context/NotificationContext';
import { useSlidingPill } from '../hooks/useSlidingPill';
import {
  MACL_DEPARTMENTS,
  QUICK_MACL_DEPARTMENTS,
  normalizeMaclDepartment,
} from '../constants/maclDepartments';
import {
  INTERNAL_SALES_UPDATED_EVENT,
  canCreateInternalSale,
  canEditInternalSale,
  createInternalSale,
  deleteInternalSale,
  fetchInternalSales,
  formatFuelTypeLabel,
  getAllowedInternalFuelTypes,
  internalSaleToFlightLog,
  updateInternalSale,
} from '../services/internalSalesService';
import { checkDuplicateTicketAcrossJetA1 } from '../services/ticketValidation';
import { openPrintInvoice, shareInvoice } from '../services/invoicePdfService';
import { serverTimeService } from '../services/serverTimeService';

interface InternalSalesProps {
  user?: User | null;
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatDisplayDate(rawDate?: string): string {
  if (!rawDate) return '-';
  const match = String(rawDate).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const day = match[3];
    const m = parseInt(match[2], 10) - 1;
    const yr = match[1].slice(-2);
    return `${day}-${MONTHS_SHORT[m] || 'Jan'}-${yr}`;
  }
  return rawDate;
}

function getDisplayTicket(ticket?: string): string {
  if (!ticket || ticket === '-') return '-';
  return ticket.replace(/^MLE-/i, '');
}

const FUEL_META: Record<
  InternalFuelType,
  { label: string; badgeClass: string; icon: React.ElementType; allowedHint: string }
> = {
  JET_A1: {
    label: 'Jet A-1',
    badgeClass: 'bg-sky-500/15 text-sky-400 border-sky-500/30',
    icon: Fuel,
    allowedHint: 'ITP Managers & Admin',
  },
  DIESEL: {
    label: 'Diesel',
    badgeClass: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
    icon: Droplet,
    allowedHint: 'Depot Operators & Admin',
  },
  PETROL: {
    label: 'Petrol',
    badgeClass: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
    icon: Flame,
    allowedHint: 'Depot Operators & Admin',
  },
};

export const InternalSales: React.FC<InternalSalesProps> = ({ user }) => {
  const {
    staff = [],
    equipment = [],
    tanks = [],
    flightLogs = [],
    fillingStationLogs = [],
    updateTankLevel,
    updateEquipment,
    addFlightLogEntry,
    isTicketAutoEnabled,
    previewNextTicketNumber,
    generateTicketNumber,
  } = useOperationalData();
  const { notify } = useNotification();

  const allowedFuelTypes = useMemo(
    () => getAllowedInternalFuelTypes(user?.role),
    [user?.role]
  );
  const canLogAny = allowedFuelTypes.length > 0;

  const isAutoJetA1 = isTicketAutoEnabled('JET_A1');
  const isAutoMgo = isTicketAutoEnabled('MGO');
  const isAutoPaper = isTicketAutoEnabled('PAPER_OFFLINE');

  // ── Ledger state ────────────────────────────────────────────────────────────
  const [sales, setSales] = useState<InternalFuelSale[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [filterFuel, setFilterFuel] = useState<'ALL' | InternalFuelType>('ALL');
  const [filterDept, setFilterDept] = useState<string>('ALL');
  const [filterStartDate, setFilterStartDate] = useState<string>('');
  const [filterEndDate, setFilterEndDate] = useState<string>('');
  const [searchTerm, setSearchTerm] = useState<string>('');

  const filterPill = useSlidingPill(filterFuel, [sales.length]);

  // ── Entry form state ────────────────────────────────────────────────────────
  const [showForm, setShowForm] = useState<boolean>(canLogAny);
  const [fuelType, setFuelType] = useState<InternalFuelType>(() => allowedFuelTypes[0] || 'JET_A1');
  const [isPaperMode, setIsPaperMode] = useState<boolean>(false);
  const [ticketInput, setTicketInput] = useState<string>('');
  const [operationalDate, setOperationalDate] = useState<string>(() => serverTimeService.getServerDate());
  const [departmentSelect, setDepartmentSelect] = useState<string>('');
  const [customDepartment, setCustomDepartment] = useState<string>('');
  const [sourceStation, setSourceStation] = useState<InternalSaleSourceStation>(() =>
    allowedFuelTypes[0] === 'JET_A1' ? 'ITP' : 'LFS'
  );
  const [eqSelect, setEqSelect] = useState<string>('');
  const [customEq, setCustomEq] = useState<string>('');
  const [eqOpSelect, setEqOpSelect] = useState<string>('');
  const [customEqOp, setCustomEqOp] = useState<string>('');
  const [method, setMethod] = useState<InternalSaleMethod>('CREDIT');
  const [service, setService] = useState<InternalSaleService>('DOM');
  const [volume, setVolume] = useState<string>('');
  const [officer, setOfficer] = useState<string>(() => user?.name || '');
  const [remarks, setRemarks] = useState<string>('');
  const [deductInventory, setDeductInventory] = useState<boolean>(true);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [lastSavedSale, setLastSavedSale] = useState<InternalFuelSale | null>(null);

  // ── Edit & delete modal state ───────────────────────────────────────────────
  const [editingSale, setEditingSale] = useState<InternalFuelSale | null>(null);
  const [editForm, setEditForm] = useState({
    deliveryNumber: '',
    operationalDate: '',
    department: '',
    sourceStation: 'ITP' as InternalSaleSourceStation,
    equipmentId: '',
    method: 'CREDIT' as InternalSaleMethod,
    service: 'DOM' as InternalSaleService,
    volume: '',
    eqOperator: '',
    officer: '',
    remarks: '',
  });
  const [savingEdit, setSavingEdit] = useState<boolean>(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<InternalFuelSale | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);

  // Sync default fuel type & officer when user changes
  useEffect(() => {
    if (allowedFuelTypes.length > 0 && !allowedFuelTypes.includes(fuelType)) {
      const next = allowedFuelTypes[0];
      setFuelType(next);
      setSourceStation(next === 'JET_A1' ? 'ITP' : 'LFS');
    }
    setShowForm(allowedFuelTypes.length > 0);
  }, [allowedFuelTypes.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (user?.name && !officer) {
      setOfficer(user.name);
    }
  }, [user?.name, officer]);

  // Reset EQ & station appropriately on fuel type change
  const handleSelectFuelType = (ft: InternalFuelType) => {
    if (!canCreateInternalSale(user?.role, ft)) return;
    setFuelType(ft);
    setFormError(null);
    setEqSelect('');
    setCustomEq('');
    if (ft === 'JET_A1') {
      setSourceStation('ITP');
    } else if (sourceStation === 'ITP') {
      setSourceStation('LFS');
    }
  };

  // Load internal sales ledger
  const loadSales = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchInternalSales({
        startDate: filterStartDate || undefined,
        endDate: filterEndDate || undefined,
        contextFlightLogs: flightLogs,
        contextFillingLogs: fillingStationLogs,
      });
      setSales(data);
    } catch (err) {
      console.error('[InternalSales] Failed to load ledger:', err);
      notify('Could not refresh internal fuel sales ledger.', 'error');
    } finally {
      setLoading(false);
    }
  }, [filterStartDate, filterEndDate, flightLogs, fillingStationLogs, notify]);

  useEffect(() => {
    loadSales();
  }, [loadSales]);

  useEffect(() => {
    const onUpdated = () => loadSales();
    window.addEventListener(INTERNAL_SALES_UPDATED_EVENT, onUpdated);
    return () => window.removeEventListener(INTERNAL_SALES_UPDATED_EVENT, onUpdated);
  }, [loadSales]);

  // Lock body scroll when modal open
  useEffect(() => {
    if (editingSale || pendingDelete) {
      document.documentElement.classList.add('modal-open');
    } else {
      document.documentElement.classList.remove('modal-open');
    }
    return () => {
      document.documentElement.classList.remove('modal-open');
    };
  }, [editingSale, pendingDelete]);

  // ── Option Lists ────────────────────────────────────────────────────────────
  const officerOptions = useMemo(() => {
    const active = (staff || []).filter(s => s && s.status === 'active');
    const pool = active.length > 0 ? active : staff || [];
    const targetRoles =
      fuelType === 'JET_A1'
        ? [UserRole.ITP_MANAGER, UserRole.ITP_OFFICER, UserRole.ITP_SUPERVISOR, UserRole.ADMIN]
        : [UserRole.DEPOT_OPERATOR, UserRole.DEPOT_MANAGER, UserRole.ADMIN];
    const filtered = pool.filter(s => targetRoles.includes(s.role));
    const names = Array.from(
      new Set([
        ...(filtered.length > 0 ? filtered : pool).map(s => s.name),
        ...(user?.name ? [user.name] : []),
      ])
    ).filter(Boolean);
    return names.sort((a, b) => a.localeCompare(b));
  }, [staff, fuelType, user?.name]);

  const eqOperatorOptions = useMemo(() => {
    const active = (staff || []).filter(s => s && s.status === 'active');
    const pool = active.length > 0 ? active : staff || [];
    const targetRoles =
      fuelType === 'JET_A1'
        ? [UserRole.ITP_OPERATOR, UserRole.ITP_HD_OPERATOR, UserRole.ITP_SUPERVISOR, UserRole.ITP_OFFICER]
        : [UserRole.DEPOT_OPERATOR, UserRole.DEPOT_MANAGER];
    const filtered = pool.filter(s => targetRoles.includes(s.role));
    return Array.from(new Set((filtered.length > 0 ? filtered : pool).map(s => s.name)))
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));
  }, [staff, fuelType]);

  const equipmentOptions = useMemo(() => {
    const list = equipment || [];
    if (fuelType === 'JET_A1') {
      return list.filter(
        e => e.type === EquipmentType.REFUELLER || e.type === EquipmentType.HYDRANT_DISPENSER
      );
    }
    return list.filter(e => e.type === EquipmentType.DIESEL_TRUCK);
  }, [equipment, fuelType]);

  const selectedRefuellerObj = useMemo(() => {
    if (fuelType !== 'JET_A1' || !eqSelect || eqSelect === '__CUSTOM__') return null;
    const eq = (equipment || []).find(e => e.id === eqSelect);
    return eq && eq.type === EquipmentType.REFUELLER ? eq : null;
  }, [equipment, fuelType, eqSelect]);

  const matchingGroundTank = useMemo(() => {
    if (fuelType === 'JET_A1') return null;
    const grade = fuelType === 'DIESEL' ? 'diesel' : 'petrol';
    if (sourceStation === 'LFS' || sourceStation === 'AFS') {
      const targetId = `${sourceStation.toLowerCase()}-${grade}`;
      return (tanks || []).find(t => t && t.id === targetId) || null;
    }
    // DEPOT / Fuel Farm fallback
    const fallbackId = fuelType === 'DIESEL' ? 'tk201' : 'tk301';
    return (tanks || []).find(t => t && t.id === fallbackId) || null;
  }, [tanks, fuelType, sourceStation]);

  // ── Ticket Formatting Helpers ───────────────────────────────────────────────
  const activeAutoEnabled = useMemo(() => {
    if (isPaperMode) return isAutoPaper;
    return fuelType === 'JET_A1' ? isAutoJetA1 : isAutoMgo;
  }, [isPaperMode, fuelType, isAutoJetA1, isAutoMgo, isAutoPaper]);

  const getTicketPrefix = useCallback(() => {
    if (fuelType === 'JET_A1') {
      return isPaperMode ? 'MLE-P-' : 'MLE-';
    }
    if (sourceStation === 'AFS') return isPaperMode ? 'MPD-P-' : 'MPD-';
    return isPaperMode ? 'LMPD-P-' : 'LMPD-';
  }, [fuelType, sourceStation, isPaperMode]);

  const formatTicketValue = useCallback(
    (raw: string): string => {
      const clean = raw.trim().toUpperCase();
      if (!clean) return '';
      if (/^(MLE-|LMPD-|MPD-)/i.test(clean)) return clean;
      return `${getTicketPrefix()}${clean}`;
    },
    [getTicketPrefix]
  );

  const previewTicket = useMemo(() => {
    if (ticketInput.trim()) return formatTicketValue(ticketInput);
    if (isPaperMode && isAutoPaper) {
      const next = previewNextTicketNumber('PAPER_OFFLINE');
      if (fuelType === 'JET_A1') return next;
      const num = next.replace(/^(?:MLE-[DP]?-|LMPD-P?-|MPD-P?-)/i, '');
      return `${getTicketPrefix()}${num}`;
    }
    if (!isPaperMode && fuelType === 'JET_A1' && isAutoJetA1) {
      return previewNextTicketNumber('JET_A1');
    }
    if (!isPaperMode && fuelType !== 'JET_A1' && isAutoMgo) {
      const next = previewNextTicketNumber('MGO');
      const num = next.replace(/^(?:MLE-[DP]?-|LMPD-P?-|MPD-P?-)/i, '');
      return `${getTicketPrefix()}${num}`;
    }
    return 'AUTO-ASSIGNED';
  }, [
    ticketInput,
    isPaperMode,
    isAutoPaper,
    isAutoJetA1,
    isAutoMgo,
    fuelType,
    formatTicketValue,
    previewNextTicketNumber,
    getTicketPrefix,
  ]);

  // ── Submit New Internal Sale ────────────────────────────────────────────────
  const resolvedDepartment =
    departmentSelect === '__CUSTOM__' ? customDepartment : departmentSelect;
  const resolvedEq = eqSelect === '__CUSTOM__' ? customEq : eqSelect;
  const resolvedEqOp = eqOpSelect === '__CUSTOM__' ? customEqOp : eqOpSelect;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!canCreateInternalSale(user?.role, fuelType)) {
      setFormError('Your role is not authorized to enter internal sales for this fuel type.');
      return;
    }

    const dept = normalizeMaclDepartment(resolvedDepartment);
    if (!dept) {
      setFormError('Please select or enter a MACL department.');
      return;
    }

    const parsedVol = parseFloat(volume.replace(/,/g, '')) || 0;
    if (parsedVol <= 0) {
      setFormError('Please enter a valid volume greater than 0 liters.');
      return;
    }

    const finalOfficer = officer.trim().toUpperCase();
    if (!finalOfficer) {
      setFormError('Please select the officer.');
      return;
    }

    let finalTicket = ticketInput.trim() ? formatTicketValue(ticketInput) : '';
    if (!finalTicket && activeAutoEnabled) {
      const category = isPaperMode ? 'PAPER_OFFLINE' : fuelType === 'JET_A1' ? 'JET_A1' : 'MGO';
      const gen = await generateTicketNumber(category, finalOfficer);
      if (gen.success && gen.ticketNumber) {
        if (fuelType === 'JET_A1') {
          finalTicket = gen.ticketNumber;
        } else {
          const num = gen.ticketNumber.replace(/^(?:MLE-[DP]?-|LMPD-P?-|MPD-P?-)/i, '');
          finalTicket = `${getTicketPrefix()}${num}`;
        }
      }
    }

    if (!finalTicket) {
      setFormError('Please enter a delivery / ticket number.');
      return;
    }

    // Duplicate ticket check
    if (fuelType === 'JET_A1') {
      const dupCheck = await checkDuplicateTicketAcrossJetA1(finalTicket, undefined, flightLogs);
      if (dupCheck.isDuplicate) {
        setFormError(dupCheck.message || `Ticket ${finalTicket} already exists in operations logs.`);
        return;
      }
    } else {
      const canon = finalTicket.replace(/\s+/g, '').toUpperCase();
      const dupGround =
        sales.some(s => s.deliveryNumber.replace(/\s+/g, '').toUpperCase() === canon) ||
        (fillingStationLogs || []).some(
          l =>
            l &&
            l.deliveryNumber &&
            l.deliveryNumber.replace(/\s+/g, '').toUpperCase() === canon
        );
      if (dupGround) {
        setFormError(`Ticket / Invoice ${finalTicket} already exists. Please use a unique number.`);
        return;
      }
    }

    setSubmitting(true);
    try {
      const { sale, flightLog } = await createInternalSale(
        {
          deliveryNumber: finalTicket,
          operationalDate,
          customerName: 'MACL',
          department: dept,
          fuelType,
          sourceStation: fuelType === 'JET_A1' ? 'ITP' : sourceStation,
          equipmentId: resolvedEq.trim().toUpperCase() || '-',
          method,
          service,
          volume: parsedVol,
          eqOperator: resolvedEqOp.trim().toUpperCase() || '-',
          officer: finalOfficer,
          remarks: remarks.trim() || undefined,
        },
        user
      );

      // Optional inventory deduction
      if (deductInventory) {
        try {
          if (fuelType === 'JET_A1' && selectedRefuellerObj && (selectedRefuellerObj.currentVolume || 0) > 0) {
            const newVol = Math.max(0, (selectedRefuellerObj.currentVolume || 0) - parsedVol);
            await updateEquipment(selectedRefuellerObj.id, { currentVolume: newVol });
          } else if (fuelType !== 'JET_A1' && matchingGroundTank) {
            const newLevel = Math.max(0, matchingGroundTank.currentLevel - parsedVol);
            await updateTankLevel(matchingGroundTank.id, newLevel);
          }
        } catch (invErr) {
          console.warn('[InternalSales] Inventory deduction warning:', invErr);
        }
      }

      if (addFlightLogEntry) {
        addFlightLogEntry(flightLog);
      }

      setSales(prev => [sale, ...prev.filter(s => s.id !== sale.id)]);
      setLastSavedSale(sale);
      setTicketInput('');
      setVolume('');
      setRemarks('');
      setEqSelect('');
      setCustomEq('');
      setEqOpSelect('');
      setCustomEqOp('');
      notify(
        `Internal ${formatFuelTypeLabel(fuelType)} sale ${sale.deliveryNumber} logged for ${dept} (${parsedVol.toLocaleString()} L).`,
        'success'
      );
    } catch (err: any) {
      const msg = err?.message || 'Failed to log internal fuel sale.';
      setFormError(msg);
      notify(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  // ── Filtered Ledger & KPIs ──────────────────────────────────────────────────
  const allDepartments = useMemo(() => {
    const set = new Set<string>(MACL_DEPARTMENTS);
    sales.forEach(s => {
      if (s.department && s.department !== '-') set.add(s.department);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [sales]);

  const filteredSales = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return sales.filter(s => {
      if (filterFuel !== 'ALL' && s.fuelType !== filterFuel) return false;
      if (filterDept !== 'ALL' && s.department.toUpperCase() !== filterDept.toUpperCase()) return false;
      if (filterStartDate && s.operationalDate < filterStartDate) return false;
      if (filterEndDate && s.operationalDate > filterEndDate) return false;
      if (q) {
        const hay = [
          s.deliveryNumber,
          s.operationalDate,
          formatDisplayDate(s.operationalDate),
          s.customerName,
          s.department,
          s.fuelType,
          formatFuelTypeLabel(s.fuelType),
          s.equipmentId,
          s.method,
          s.service,
          s.eqOperator,
          s.officer,
          s.remarks,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [sales, filterFuel, filterDept, filterStartDate, filterEndDate, searchTerm]);

  const kpis = useMemo(() => {
    const init = {
      totalVol: 0,
      totalCount: 0,
      jetVol: 0,
      jetCount: 0,
      dieselVol: 0,
      dieselCount: 0,
      petrolVol: 0,
      petrolCount: 0,
    };
    for (const s of filteredSales) {
      const v = Number(s.volume) || 0;
      init.totalVol += v;
      init.totalCount += 1;
      if (s.fuelType === 'JET_A1') {
        init.jetVol += v;
        init.jetCount += 1;
      } else if (s.fuelType === 'DIESEL') {
        init.dieselVol += v;
        init.dieselCount += 1;
      } else if (s.fuelType === 'PETROL') {
        init.petrolVol += v;
        init.petrolCount += 1;
      }
    }
    return init;
  }, [filteredSales]);

  // ── Export CSV ──────────────────────────────────────────────────────────────
  const handleExportCsv = () => {
    try {
      const headers = [
        'DELIVERY',
        'DATE',
        'FUEL',
        'CUSTOMER NAME',
        'DEPARTMENT',
        'EQ',
        'METHOD',
        'SERVICE',
        'VOLUME',
        'EQ OPERATOR',
        'OFFICER',
        'STATION',
        'REMARKS',
      ];
      const rows = filteredSales.map(s => [
        getDisplayTicket(s.deliveryNumber),
        formatDisplayDate(s.operationalDate),
        formatFuelTypeLabel(s.fuelType),
        s.customerName || 'MACL',
        s.department,
        s.equipmentId || '-',
        s.method,
        s.service,
        s.volume,
        s.eqOperator || '-',
        s.officer,
        s.sourceStation || '-',
        s.remarks || '',
      ]);
      const escape = (v: string | number) => {
        const str = String(v ?? '');
        return str.includes(',') || str.includes('"') || str.includes('\n')
          ? `"${str.replace(/"/g, '""')}"`
          : str;
      };
      const csv = [headers.join(','), ...rows.map(r => r.map(escape).join(','))].join('\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `MACL_INTERNAL_FUEL_SALES_${serverTimeService.getServerDate()}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      notify('Internal fuel sales CSV exported.', 'success');
    } catch {
      notify('Failed to export CSV.', 'error');
    }
  };

  // ── Edit / Delete Handlers ──────────────────────────────────────────────────
  const openEditModal = (sale: InternalFuelSale) => {
    setEditingSale(sale);
    setEditError(null);
    setEditForm({
      deliveryNumber: sale.deliveryNumber || '',
      operationalDate: sale.operationalDate || serverTimeService.getServerDate(),
      department: sale.department || '',
      sourceStation: sale.sourceStation || (sale.fuelType === 'JET_A1' ? 'ITP' : 'LFS'),
      equipmentId: sale.equipmentId && sale.equipmentId !== '-' ? sale.equipmentId : '',
      method: sale.method || 'CREDIT',
      service: sale.service || 'DOM',
      volume: String(sale.volume || ''),
      eqOperator: sale.eqOperator && sale.eqOperator !== '-' ? sale.eqOperator : '',
      officer: sale.officer || '',
      remarks: sale.remarks || '',
    });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSale) return;
    setEditError(null);
    const parsedVol = parseFloat(editForm.volume.replace(/,/g, '')) || 0;
    if (parsedVol <= 0) {
      setEditError('Volume must be greater than 0 liters.');
      return;
    }
    if (!editForm.department.trim()) {
      setEditError('Department is required.');
      return;
    }
    if (!editForm.officer.trim()) {
      setEditError('Officer is required.');
      return;
    }
    setSavingEdit(true);
    try {
      const updated = await updateInternalSale(
        editingSale,
        {
          deliveryNumber: editForm.deliveryNumber.trim().toUpperCase(),
          operationalDate: editForm.operationalDate,
          department: editForm.department,
          sourceStation: editForm.sourceStation,
          equipmentId: editForm.equipmentId.trim().toUpperCase() || '-',
          method: editForm.method,
          service: editForm.service,
          volume: parsedVol,
          eqOperator: editForm.eqOperator.trim().toUpperCase() || '-',
          officer: editForm.officer.trim().toUpperCase(),
          remarks: editForm.remarks.trim() || undefined,
        },
        user
      );
      setSales(prev => prev.map(s => (s.id === editingSale.id ? updated : s)));
      setEditingSale(null);
      notify(`Updated internal sale ${updated.deliveryNumber}.`, 'success');
    } catch (err: any) {
      setEditError(err?.message || 'Failed to update record.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await deleteInternalSale(pendingDelete, user);
      setSales(prev => prev.filter(s => s.id !== pendingDelete.id));
      notify(`Deleted internal sale ${pendingDelete.deliveryNumber}.`, 'success');
      setPendingDelete(null);
    } catch (err: any) {
      notify(err?.message || 'Failed to delete internal sale.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  // Role badge description
  const roleBadge = useMemo(() => {
    switch (user?.role) {
      case UserRole.ADMIN:
        return { text: 'All Fuels Enabled (Admin)', cls: 'bg-primary/15 text-primary border-primary/30' };
      case UserRole.ITP_MANAGER:
        return { text: 'Jet A-1 Entry Enabled (ITP Manager)', cls: 'bg-sky-500/15 text-sky-400 border-sky-500/30' };
      case UserRole.DEPOT_OPERATOR:
      case UserRole.DEPOT_MANAGER:
        return { text: 'Diesel & Petrol Entry Enabled (Depot)', cls: 'bg-amber-500/15 text-amber-400 border-amber-500/30' };
      default:
        return { text: 'Read-Only Ledger', cls: 'bg-surface-dim text-on-surface-dim border-outline' };
    }
  }, [user?.role]);

  return (
    <div className="p-3 sm:p-6 lg:p-8 space-y-6 lg:space-y-8">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-outline pb-5 sm:pb-6">
        <div className="flex items-center gap-3 sm:gap-4 min-w-0">
          <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl sm:rounded-2xl kinetic-gradient text-white shadow-premium flex items-center justify-center shrink-0">
            <ArrowLeftRight className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl lg:text-3xl font-[900] text-on-surface tracking-tighter uppercase leading-tight mb-1">
              INTERNAL <span className="font-medium italic text-primary">FUEL SALES</span>
            </h1>
            <div className="flex flex-wrap items-center gap-2 lg:gap-3">
              <span className="text-[10px] font-black text-on-surface-dim opacity-60 uppercase tracking-[0.2em] font-mono">
                MACL Departmental Transfers
              </span>
              <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider border ${roleBadge.cls}`}>
                <ShieldCheck className="w-3 h-3" />
                {roleBadge.text}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {canLogAny && (
            <button
              type="button"
              onClick={() => setShowForm(v => !v)}
              className="px-4 py-2.5 rounded-xl kinetic-gradient text-white text-[11px] font-black uppercase tracking-wider shadow-premium hover:brightness-110 active:scale-95 transition-all flex items-center gap-2 cursor-pointer"
            >
              {showForm ? <ChevronUp className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
              {showForm ? 'Hide Entry Form' : 'New Internal Sale'}
            </button>
          )}
          <button
            type="button"
            onClick={loadSales}
            disabled={loading}
            className="p-2.5 rounded-xl bg-surface-dim border border-outline text-on-surface-dim hover:text-primary hover:border-primary/40 transition-all cursor-pointer disabled:opacity-50"
            title="Refresh Ledger"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="px-4 py-2.5 rounded-xl bg-surface-dim border border-outline text-on-surface hover:border-primary/40 hover:text-primary text-[11px] font-black uppercase tracking-wider transition-all flex items-center gap-2 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            Export CSV
          </button>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="card-premium p-4 sm:p-5">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] font-black uppercase tracking-widest text-on-surface-dim opacity-60">Total Internal</span>
            <ArrowLeftRight className="w-4 h-4 text-primary opacity-70" />
          </div>
          <div className="text-xl sm:text-2xl font-mono font-black text-on-surface">
            {kpis.totalVol.toLocaleString()} <span className="text-xs font-bold opacity-50">L</span>
          </div>
          <div className="text-[10px] font-bold text-on-surface-dim opacity-60 mt-1">
            {kpis.totalCount} {kpis.totalCount === 1 ? 'delivery' : 'deliveries'}
          </div>
        </div>

        <div className="card-premium p-4 sm:p-5">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] font-black uppercase tracking-widest text-sky-400">Jet A-1</span>
            <Fuel className="w-4 h-4 text-sky-400 opacity-80" />
          </div>
          <div className="text-xl sm:text-2xl font-mono font-black text-on-surface">
            {kpis.jetVol.toLocaleString()} <span className="text-xs font-bold opacity-50">L</span>
          </div>
          <div className="text-[10px] font-bold text-on-surface-dim opacity-60 mt-1">
            {kpis.jetCount} {kpis.jetCount === 1 ? 'entry' : 'entries'} • ITP Managers
          </div>
        </div>

        <div className="card-premium p-4 sm:p-5">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] font-black uppercase tracking-widest text-amber-400">Diesel</span>
            <Droplet className="w-4 h-4 text-amber-400 opacity-80" />
          </div>
          <div className="text-xl sm:text-2xl font-mono font-black text-on-surface">
            {kpis.dieselVol.toLocaleString()} <span className="text-xs font-bold opacity-50">L</span>
          </div>
          <div className="text-[10px] font-bold text-on-surface-dim opacity-60 mt-1">
            {kpis.dieselCount} {kpis.dieselCount === 1 ? 'entry' : 'entries'} • Depot Ops
          </div>
        </div>

        <div className="card-premium p-4 sm:p-5">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] font-black uppercase tracking-widest text-emerald-400">Petrol</span>
            <Flame className="w-4 h-4 text-emerald-400 opacity-80" />
          </div>
          <div className="text-xl sm:text-2xl font-mono font-black text-on-surface">
            {kpis.petrolVol.toLocaleString()} <span className="text-xs font-bold opacity-50">L</span>
          </div>
          <div className="text-[10px] font-bold text-on-surface-dim opacity-60 mt-1">
            {kpis.petrolCount} {kpis.petrolCount === 1 ? 'entry' : 'entries'} • Depot Ops
          </div>
        </div>
      </div>

      {/* Last Saved Confirmation Banner */}
      {lastSavedSale && (
        <div className="card-premium p-4 sm:p-5 border-emerald-500/40 bg-emerald-500/5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 animate-in fade-in slide-in-from-top-2">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
              <CheckCircle className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs font-black uppercase tracking-wider text-emerald-400">
                Internal Sale Synchronized
              </div>
              <div className="text-xs text-on-surface font-semibold mt-0.5">
                <span className="font-mono font-black text-error">{getDisplayTicket(lastSavedSale.deliveryNumber)}</span>
                {' • '}
                <span>{formatFuelTypeLabel(lastSavedSale.fuelType)}</span>
                {' • '}
                <span className="font-black">{lastSavedSale.volume.toLocaleString()} L</span>
                {' → '}
                <span className="uppercase">{lastSavedSale.department}</span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => openPrintInvoice(internalSaleToFlightLog(lastSavedSale), user || undefined)}
              className="px-3.5 py-2 rounded-xl bg-primary/10 hover:bg-primary/20 text-primary border border-primary/25 text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Voucher
            </button>
            <button
              type="button"
              onClick={() => shareInvoice(internalSaleToFlightLog(lastSavedSale), user || undefined)}
              className="px-3.5 py-2 rounded-xl bg-primary/10 hover:bg-primary/20 text-primary border border-primary/25 text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5" />
              Share PDF
            </button>
            <button
              type="button"
              onClick={() => setLastSavedSale(null)}
              className="p-2 rounded-lg text-on-surface-dim hover:text-on-surface cursor-pointer"
              title="Dismiss"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Entry Form */}
      {canLogAny && showForm && (
        <form onSubmit={handleSubmit} className="card-premium p-4 sm:p-6 lg:p-8 space-y-6 animate-in fade-in duration-300">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-outline/60 pb-4">
            <div>
              <h2 className="text-base sm:text-lg font-[900] uppercase tracking-tight text-on-surface">
                Log Internal Fuel Sale
              </h2>
              <p className="text-[10px] font-bold text-on-surface-dim opacity-60 uppercase tracking-widest mt-0.5">
                Flight, Reg, Type & timing fields are omitted automatically as <span className="font-mono">-</span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIsPaperMode(v => !v)}
              className={`px-3 py-2 rounded-xl border text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer self-start sm:self-auto ${
                isPaperMode
                  ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
                  : 'bg-surface-dim text-on-surface-dim border-outline hover:text-primary hover:border-primary/40'
              }`}
              title="Toggle Paper / Offline Ticket Series"
            >
              <FileText className="w-3.5 h-3.5" />
              {isPaperMode ? 'Paper / Offline Mode ON' : 'Paper / Offline Ticket'}
            </button>
          </div>

          {/* Fuel Type Selector (Role-gated) */}
          <div>
            <label className="block text-[10px] font-black text-on-surface-dim uppercase tracking-[0.2em] opacity-60 mb-2.5">
              Fuel Type *
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {(['JET_A1', 'DIESEL', 'PETROL'] as InternalFuelType[]).map(ft => {
                const meta = FUEL_META[ft];
                const Icon = meta.icon;
                const allowed = canCreateInternalSale(user?.role, ft);
                const selected = fuelType === ft;
                return (
                  <button
                    key={ft}
                    type="button"
                    disabled={!allowed}
                    onClick={() => handleSelectFuelType(ft)}
                    className={`p-3.5 rounded-2xl border flex items-center justify-between transition-all text-left ${
                      selected
                        ? 'kinetic-gradient text-white border-transparent shadow-premium'
                        : allowed
                        ? 'bg-surface-dim border-outline text-on-surface hover:border-primary/50 cursor-pointer'
                        : 'bg-surface-dim/40 border-outline/50 text-on-surface-dim opacity-45 cursor-not-allowed'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${selected ? 'bg-white/20' : 'bg-surface border border-outline/50'}`}>
                        <Icon className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-xs font-black uppercase tracking-wider">{meta.label}</div>
                        <div className={`text-[9px] font-bold uppercase tracking-wider ${selected ? 'text-white/80' : 'opacity-60'}`}>
                          {allowed ? meta.allowedHint : `Locked (${meta.allowedHint})`}
                        </div>
                      </div>
                    </div>
                    {!allowed && <Lock className="w-4 h-4 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Core Required Fields */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Delivery / Ticket Number */}
            <div className="sm:col-span-2">
              <div className="flex items-center justify-between mb-2">
                <label className="text-[10px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">
                  Delivery / Ticket Number *
                </label>
                {activeAutoEnabled && (
                  <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                    Auto: {previewTicket}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 bg-surface-dim border border-outline rounded-xl px-3.5 py-2.5 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15">
                <span className="font-mono font-black text-xs text-on-surface-dim opacity-50 shrink-0">
                  {getTicketPrefix()}
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={isPaperMode ? 8 : 6}
                  required={!activeAutoEnabled}
                  value={ticketInput}
                  onChange={e => {
                    const val = e.target.value.replace(/\D/g, '').slice(0, isPaperMode ? 8 : 6);
                    setTicketInput(val);
                    if (formError) setFormError(null);
                  }}
                  placeholder={activeAutoEnabled ? 'Leave blank for auto' : '339873'}
                  className="w-full bg-transparent font-mono font-black text-base text-error outline-none placeholder:text-error/30"
                />
              </div>
            </div>

            {/* Operational Date */}
            <div>
              <label className="block text-[10px] font-black text-on-surface-dim uppercase tracking-widest opacity-60 mb-2">
                Date *
              </label>
              <div className="relative">
                <Calendar className="w-4 h-4 text-primary opacity-50 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="date"
                  required
                  value={operationalDate}
                  onChange={e => setOperationalDate(e.target.value)}
                  onClick={e => {
                    try {
                      if ('showPicker' in HTMLInputElement.prototype) {
                        (e.target as HTMLInputElement).showPicker();
                      }
                    } catch {}
                  }}
                  className="w-full pl-10 pr-3 py-3 bg-surface-dim border border-outline rounded-xl text-xs font-black text-on-surface focus:border-primary outline-none cursor-pointer"
                />
              </div>
            </div>

            {/* Customer Name (Fixed MACL) */}
            <div>
              <label className="block text-[10px] font-black text-on-surface-dim uppercase tracking-widest opacity-60 mb-2">
                Customer Name
              </label>
              <div className="flex items-center gap-2 px-3.5 py-3 bg-surface-dim/50 border border-outline rounded-xl text-xs font-black text-primary">
                <Building2 className="w-4 h-4 opacity-70 shrink-0" />
                <span>MACL</span>
                <Lock className="w-3 h-3 ml-auto opacity-40" />
              </div>
            </div>
          </div>

          {/* Department Quick-Picks + Select */}
          <div className="space-y-2.5">
            <label className="block text-[10px] font-black text-on-surface-dim uppercase tracking-widest opacity-60">
              MACL Department * <span className="font-normal opacity-70">(shown as Operator Name in Jet A-1 archive)</span>
            </label>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_MACL_DEPARTMENTS.map(dept => {
                const active = departmentSelect === dept;
                return (
                  <button
                    key={dept}
                    type="button"
                    onClick={() => {
                      setDepartmentSelect(dept);
                      setCustomDepartment('');
                      if (formError) setFormError(null);
                    }}
                    className={`px-2.5 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider border transition-all cursor-pointer ${
                      active
                        ? 'bg-primary text-white border-primary shadow-sm'
                        : 'bg-surface-dim text-on-surface-dim border-outline hover:border-primary/40 hover:text-primary'
                    }`}
                  >
                    {dept}
                  </button>
                );
              })}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <select
                required={departmentSelect !== '__CUSTOM__'}
                value={departmentSelect}
                onChange={e => {
                  setDepartmentSelect(e.target.value);
                  if (e.target.value !== '__CUSTOM__') setCustomDepartment('');
                }}
                className="w-full px-4 py-3 bg-surface-dim border border-outline rounded-xl text-xs font-bold text-on-surface uppercase focus:border-primary outline-none cursor-pointer"
              >
                <option value="">Select MACL department...</option>
                {MACL_DEPARTMENTS.map(d => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
                <option value="__CUSTOM__">OTHER / CUSTOM DEPARTMENT...</option>
              </select>
              {departmentSelect === '__CUSTOM__' && (
                <input
                  type="text"
                  required
                  value={customDepartment}
                  onChange={e => setCustomDepartment(e.target.value.toUpperCase())}
                  placeholder="Enter department name..."
                  className="w-full px-4 py-3 bg-surface-dim border border-primary/50 rounded-xl text-xs font-bold text-on-surface uppercase focus:border-primary outline-none"
                />
              )}
            </div>
          </div>

          {/* Volume, Method, Service, Officer */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-[10px] font-black text-on-surface-dim uppercase tracking-widest opacity-60 mb-2">
                Volume (Liters) *
              </label>
              <div className="relative">
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={volume}
                  onChange={e => {
                    const val = e.target.value.replace(/,/g, '');
                    if (val === '' || /^\d*\.?\d*$/.test(val)) {
                      setVolume(val);
                      if (formError) setFormError(null);
                    }
                  }}
                  placeholder="0"
                  className="w-full px-4 pr-10 py-3 bg-surface-dim border border-outline rounded-xl font-mono font-black text-base text-primary focus:border-primary outline-none"
                />
                <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[10px] font-black text-on-surface-dim opacity-40">
                  L
                </span>
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-black text-on-surface-dim uppercase tracking-widest opacity-60 mb-2">
                Method *
              </label>
              <select
                value={method}
                onChange={e => setMethod(e.target.value as InternalSaleMethod)}
                className="w-full px-4 py-3 bg-surface-dim border border-outline rounded-xl text-xs font-black uppercase text-on-surface focus:border-primary outline-none cursor-pointer"
              >
                <option value="CREDIT">CREDIT</option>
                <option value="INTERNAL">INTERNAL</option>
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-black text-on-surface-dim uppercase tracking-widest opacity-60 mb-2">
                Service *
              </label>
              <select
                value={service}
                onChange={e => setService(e.target.value as InternalSaleService)}
                className="w-full px-4 py-3 bg-surface-dim border border-outline rounded-xl text-xs font-black uppercase text-on-surface focus:border-primary outline-none cursor-pointer"
              >
                <option value="DOM">DOM</option>
                <option value="INTERNAL">INTERNAL</option>
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-black text-on-surface-dim uppercase tracking-widest opacity-60 mb-2">
                Officer *
              </label>
              <div className="relative">
                <UserIcon className="w-4 h-4 text-primary opacity-40 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <select
                  required
                  value={officer}
                  onChange={e => setOfficer(e.target.value)}
                  className="w-full pl-10 pr-3 py-3 bg-surface-dim border border-outline rounded-xl text-xs font-bold uppercase text-on-surface focus:border-primary outline-none cursor-pointer"
                >
                  <option value="">Select officer...</option>
                  {officerOptions.map(name => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Optional Fields Section */}
          <div className="rounded-2xl border border-dashed border-outline bg-surface-dim/30 p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-black uppercase tracking-[0.2em] text-on-surface-dim opacity-70">
                Optional — Leave blank if not required (stored as <span className="font-mono">-</span>)
              </span>
            </div>

            <div className={`grid grid-cols-1 sm:grid-cols-2 ${fuelType !== 'JET_A1' ? 'lg:grid-cols-4' : 'lg:grid-cols-3'} gap-4`}>
              {/* Source Station (Diesel / Petrol only) */}
              {fuelType !== 'JET_A1' && (
                <div>
                  <label className="block text-[10px] font-black text-on-surface-dim uppercase tracking-widest opacity-60 mb-2">
                    Source Station
                  </label>
                  <select
                    value={sourceStation}
                    onChange={e => setSourceStation(e.target.value as InternalSaleSourceStation)}
                    className="w-full px-3.5 py-2.5 bg-surface border border-outline rounded-xl text-xs font-bold uppercase text-on-surface focus:border-primary outline-none cursor-pointer"
                  >
                    <option value="LFS">LFS (Landside)</option>
                    <option value="AFS">AFS (Airside)</option>
                    <option value="DEPOT">DEPOT (Fuel Farm)</option>
                  </select>
                </div>
              )}

              {/* Equipment (EQ) */}
              <div>
                <label className="block text-[10px] font-black text-on-surface-dim uppercase tracking-widest opacity-60 mb-2">
                  Equipment (EQ) <span className="opacity-60 font-normal">— Optional</span>
                </label>
                <div className="relative">
                  <Truck className="w-4 h-4 text-primary opacity-40 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <select
                    value={eqSelect}
                    onChange={e => {
                      setEqSelect(e.target.value);
                      if (e.target.value !== '__CUSTOM__') setCustomEq('');
                    }}
                    className="w-full pl-9 pr-3 py-2.5 bg-surface border border-outline rounded-xl text-xs font-bold uppercase text-on-surface focus:border-primary outline-none cursor-pointer"
                  >
                    <option value="">Not Required ( - )</option>
                    {equipmentOptions.map(eq => (
                      <option key={eq.id} value={eq.id}>
                        {eq.id}
                        {eq.type === EquipmentType.REFUELLER
                          ? ` (${(eq.currentVolume || 0).toLocaleString()} L)`
                          : ''}
                      </option>
                    ))}
                    <option value="__CUSTOM__">Custom ID / Vehicle...</option>
                  </select>
                </div>
                {eqSelect === '__CUSTOM__' && (
                  <input
                    type="text"
                    value={customEq}
                    onChange={e => setCustomEq(e.target.value.toUpperCase())}
                    placeholder="e.g. RF-12 or G-1042"
                    className="mt-2 w-full px-3 py-2 bg-surface border border-primary/50 rounded-lg text-xs font-bold uppercase text-on-surface focus:border-primary outline-none"
                  />
                )}
              </div>

              {/* EQ Operator */}
              <div>
                <label className="block text-[10px] font-black text-on-surface-dim uppercase tracking-widest opacity-60 mb-2">
                  EQ Operator <span className="opacity-60 font-normal">— Optional</span>
                </label>
                <select
                  value={eqOpSelect}
                  onChange={e => {
                    setEqOpSelect(e.target.value);
                    if (e.target.value !== '__CUSTOM__') setCustomEqOp('');
                  }}
                  className="w-full px-3.5 py-2.5 bg-surface border border-outline rounded-xl text-xs font-bold uppercase text-on-surface focus:border-primary outline-none cursor-pointer"
                >
                  <option value="">Not Required ( - )</option>
                  {eqOperatorOptions.map(name => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                  <option value="__CUSTOM__">Custom Operator Name...</option>
                </select>
                {eqOpSelect === '__CUSTOM__' && (
                  <input
                    type="text"
                    value={customEqOp}
                    onChange={e => setCustomEqOp(e.target.value.toUpperCase())}
                    placeholder="e.g. ISMAIL ALI"
                    className="mt-2 w-full px-3 py-2 bg-surface border border-primary/50 rounded-lg text-xs font-bold uppercase text-on-surface focus:border-primary outline-none"
                  />
                )}
              </div>

              {/* Remarks */}
              <div>
                <label className="block text-[10px] font-black text-on-surface-dim uppercase tracking-widest opacity-60 mb-2">
                  Remarks <span className="opacity-60 font-normal">— Optional</span>
                </label>
                <input
                  type="text"
                  value={remarks}
                  onChange={e => setRemarks(e.target.value)}
                  placeholder="Optional note or ref..."
                  className="w-full px-3.5 py-2.5 bg-surface border border-outline rounded-xl text-xs font-semibold text-on-surface focus:border-primary outline-none"
                />
              </div>
            </div>

            {/* Optional Inventory Deduction Insight */}
            {((fuelType === 'JET_A1' && selectedRefuellerObj && (selectedRefuellerObj.currentVolume || 0) > 0) ||
              (fuelType !== 'JET_A1' && matchingGroundTank)) && (
              <label className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-primary/5 border border-primary/20 cursor-pointer">
                <div className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={deductInventory}
                    onChange={e => setDeductInventory(e.target.checked)}
                    className="w-4 h-4 accent-primary rounded cursor-pointer"
                  />
                  <span className="text-[11px] font-bold text-on-surface">
                    Deduct volume from{' '}
                    <span className="text-primary font-black">
                      {fuelType === 'JET_A1' ? selectedRefuellerObj?.id : matchingGroundTank?.name}
                    </span>
                  </span>
                </div>
                <span className="font-mono text-[11px] font-black text-primary">
                  {(fuelType === 'JET_A1'
                    ? selectedRefuellerObj?.currentVolume || 0
                    : matchingGroundTank?.currentLevel || 0
                  ).toLocaleString()}{' '}
                  L available
                </span>
              </label>
            )}
          </div>

          {formError && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-error/10 border border-error/30 text-error text-xs font-bold">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-end gap-3 pt-2">
            <button
              type="submit"
              disabled={submitting}
              className="w-full sm:w-auto px-8 py-3.5 rounded-2xl kinetic-gradient text-white text-xs font-black uppercase tracking-[0.2em] shadow-premium hover:brightness-110 active:scale-95 transition-all flex items-center justify-center gap-2 disabled:opacity-40 cursor-pointer"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Saving Sale...
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  Log Internal Sale
                </>
              )}
            </button>
          </div>
        </form>
      )}

      {/* Filter Bar for Ledger */}
      <div className="space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          {/* Fuel Type Pill Tabs */}
          <div
            ref={filterPill.containerRef}
            className="bg-surface-dim p-1 rounded-xl border border-outline relative inline-flex items-center gap-0.5 w-full sm:w-auto overflow-x-auto no-scrollbar"
          >
            <div
              className="absolute top-1 bottom-1 rounded-lg kinetic-gradient-no-glow transition-all duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)] shadow-premium pointer-events-none"
              style={{ left: filterPill.style.left, width: filterPill.style.width, opacity: filterPill.style.opacity }}
            />
            {[
              { id: 'ALL' as const, label: 'All Fuels' },
              { id: 'JET_A1' as const, label: 'Jet A-1' },
              { id: 'DIESEL' as const, label: 'Diesel' },
              { id: 'PETROL' as const, label: 'Petrol' },
            ].map(tab => (
              <button
                key={tab.id}
                ref={filterPill.setItemRef(tab.id)}
                type="button"
                onClick={() => setFilterFuel(tab.id)}
                className={`px-4 py-2 rounded-lg text-[11px] font-black uppercase tracking-wider relative z-10 whitespace-nowrap transition-colors cursor-pointer ${
                  filterFuel === tab.id ? 'text-white' : 'text-on-surface-dim hover:text-on-surface'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Search, Department & Dates */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px] sm:w-64">
              <Search className="w-4 h-4 text-primary opacity-50 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                placeholder="Search ticket, dept, EQ, officer..."
                className="w-full pl-10 pr-3 py-2.5 bg-surface-dim border border-outline rounded-xl text-xs font-semibold text-on-surface focus:border-primary outline-none"
              />
            </div>
            <select
              value={filterDept}
              onChange={e => setFilterDept(e.target.value)}
              className="px-3 py-2.5 bg-surface-dim border border-outline rounded-xl text-xs font-bold uppercase text-on-surface focus:border-primary outline-none cursor-pointer"
            >
              <option value="ALL">All Departments</option>
              {allDepartments.map(d => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
            <input
              type="date"
              value={filterStartDate}
              onChange={e => setFilterStartDate(e.target.value)}
              className="px-3 py-2.5 bg-surface-dim border border-outline rounded-xl text-xs font-bold text-on-surface focus:border-primary outline-none"
              title="Start Date"
            />
            <input
              type="date"
              value={filterEndDate}
              onChange={e => setFilterEndDate(e.target.value)}
              className="px-3 py-2.5 bg-surface-dim border border-outline rounded-xl text-xs font-bold text-on-surface focus:border-primary outline-none"
              title="End Date"
            />
            {(filterStartDate || filterEndDate || filterDept !== 'ALL' || searchTerm) && (
              <button
                type="button"
                onClick={() => {
                  setFilterStartDate('');
                  setFilterEndDate('');
                  setFilterDept('ALL');
                  setSearchTerm('');
                }}
                className="px-3 py-2.5 rounded-xl bg-error/10 text-error text-[10px] font-black uppercase tracking-wider hover:bg-error/20 cursor-pointer flex items-center gap-1"
              >
                <X className="w-3.5 h-3.5" />
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Ledger Table */}
        <div className="card-premium overflow-hidden">
          {loading ? (
            <div className="p-20 flex flex-col items-center justify-center gap-3 text-on-surface-dim">
              <Loader2 className="w-7 h-7 animate-spin text-primary" />
              <span className="text-[11px] font-black uppercase tracking-widest opacity-60">
                Loading internal fuel sales...
              </span>
            </div>
          ) : (
            <div className="overflow-x-auto custom-scrollbar">
              <table className="w-full border-collapse">
                <thead>
                  <tr className="bg-surface-dim/60 border-b border-outline text-[10px] lg:text-[11px] font-black uppercase tracking-wider text-on-surface-dim whitespace-nowrap">
                    <th className="px-4 py-3.5 text-left">Delivery</th>
                    <th className="px-4 py-3.5 text-left">Date</th>
                    <th className="px-4 py-3.5 text-left">Fuel</th>
                    <th className="px-4 py-3.5 text-left">Customer Name</th>
                    <th className="px-4 py-3.5 text-left">Department</th>
                    <th className="px-4 py-3.5 text-left">EQ</th>
                    <th className="px-4 py-3.5 text-left">Method</th>
                    <th className="px-4 py-3.5 text-left">Service</th>
                    <th className="px-4 py-3.5 text-right">Volume</th>
                    <th className="px-4 py-3.5 text-left">EQ Operator</th>
                    <th className="px-4 py-3.5 text-left">Officer</th>
                    <th className="px-4 py-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline/40 text-xs">
                  {filteredSales.length === 0 ? (
                    <tr>
                      <td colSpan={12} className="px-6 py-16 text-center text-on-surface-dim opacity-60 font-bold uppercase tracking-wider">
                        No MACL internal fuel sales found.
                      </td>
                    </tr>
                  ) : (
                    filteredSales.map(sale => {
                      const fMeta = FUEL_META[sale.fuelType];
                      const editable = canEditInternalSale(user?.role, sale.fuelType);
                      return (
                        <tr key={sale.id} className="hover:bg-primary/[0.03] transition-colors whitespace-nowrap">
                          <td className="px-4 py-3.5 font-mono font-black text-error text-sm">
                            {getDisplayTicket(sale.deliveryNumber)}
                          </td>
                          <td className="px-4 py-3.5 font-mono font-bold text-on-surface-dim">
                            {formatDisplayDate(sale.operationalDate)}
                          </td>
                          <td className="px-4 py-3.5">
                            <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-black uppercase border ${fMeta.badgeClass}`}>
                              {fMeta.label}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 font-black text-on-surface uppercase">
                            {sale.customerName || 'MACL'}
                          </td>
                          <td className="px-4 py-3.5 font-bold text-primary uppercase">
                            {sale.department}
                          </td>
                          <td className="px-4 py-3.5 font-mono font-bold text-on-surface">
                            {sale.equipmentId || '-'}
                          </td>
                          <td className="px-4 py-3.5 font-black text-on-surface-dim uppercase">
                            {sale.method}
                          </td>
                          <td className="px-4 py-3.5">
                            <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-surface-dim border border-outline text-[10px] font-black uppercase text-on-surface">
                              {sale.service}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 text-right font-mono font-black text-on-surface text-sm">
                            {Number(sale.volume || 0).toLocaleString()}
                          </td>
                          <td className="px-4 py-3.5 font-semibold text-on-surface uppercase">
                            {sale.eqOperator || '-'}
                          </td>
                          <td className="px-4 py-3.5 font-bold text-on-surface uppercase">
                            {sale.officer}
                          </td>
                          <td className="px-4 py-3.5 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => openPrintInvoice(internalSaleToFlightLog(sale), user || undefined)}
                                className="p-1.5 rounded-lg bg-primary/10 hover:bg-primary/20 text-primary border border-primary/20 transition-all cursor-pointer"
                                title="Print Delivery Voucher"
                              >
                                <FileText className="w-3.5 h-3.5" />
                              </button>
                              {editable && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditModal(sale)}
                                    className="p-1.5 rounded-lg bg-primary/10 hover:bg-primary/20 text-primary border border-primary/20 transition-all cursor-pointer"
                                    title="Edit Internal Sale"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setPendingDelete(sale)}
                                    className="p-1.5 rounded-lg bg-error/10 hover:bg-error/20 text-error border border-error/20 transition-all cursor-pointer"
                                    title="Delete Internal Sale"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Edit Modal */}
      {editingSale &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="fixed inset-0 z-[9999] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
            <form
              onSubmit={handleSaveEdit}
              className="bg-surface rounded-3xl border border-outline shadow-premium w-full max-w-xl p-6 space-y-5 my-auto max-h-[90dvh] overflow-y-auto"
            >
              <div className="flex items-center justify-between border-b border-outline/40 pb-3">
                <div>
                  <span className="text-[10px] font-black uppercase tracking-widest text-primary">
                    {formatFuelTypeLabel(editingSale.fuelType)} • MACL Internal
                  </span>
                  <h3 className="text-lg font-[900] uppercase text-on-surface">
                    Edit Internal Sale
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingSale(null)}
                  className="p-2 rounded-xl hover:bg-surface-dim text-on-surface-dim cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] font-black uppercase text-on-surface-dim opacity-60 mb-1.5">
                    Delivery / Ticket #
                  </label>
                  <input
                    type="text"
                    required
                    value={editForm.deliveryNumber}
                    onChange={e => setEditForm(f => ({ ...f, deliveryNumber: e.target.value.toUpperCase() }))}
                    className="w-full px-3.5 py-2.5 bg-surface-dim border border-outline rounded-xl font-mono font-black text-error text-sm outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black uppercase text-on-surface-dim opacity-60 mb-1.5">
                    Date
                  </label>
                  <input
                    type="date"
                    required
                    value={editForm.operationalDate}
                    onChange={e => setEditForm(f => ({ ...f, operationalDate: e.target.value }))}
                    className="w-full px-3.5 py-2.5 bg-surface-dim border border-outline rounded-xl text-xs font-bold text-on-surface outline-none focus:border-primary"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-black uppercase text-on-surface-dim opacity-60 mb-1.5">
                    Department
                  </label>
                  <input
                    type="text"
                    required
                    value={editForm.department}
                    onChange={e => setEditForm(f => ({ ...f, department: e.target.value.toUpperCase() }))}
                    list="macl-dept-edit-list"
                    className="w-full px-3.5 py-2.5 bg-surface-dim border border-outline rounded-xl text-xs font-bold uppercase text-on-surface outline-none focus:border-primary"
                  />
                  <datalist id="macl-dept-edit-list">
                    {MACL_DEPARTMENTS.map(d => (
                      <option key={d} value={d} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block text-[10px] font-black uppercase text-on-surface-dim opacity-60 mb-1.5">
                    Volume (L)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={editForm.volume}
                    onChange={e => {
                      const val = e.target.value.replace(/,/g, '');
                      if (val === '' || /^\d*\.?\d*$/.test(val)) {
                        setEditForm(f => ({ ...f, volume: val }));
                      }
                    }}
                    className="w-full px-3.5 py-2.5 bg-surface-dim border border-outline rounded-xl font-mono font-black text-primary text-sm outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black uppercase text-on-surface-dim opacity-60 mb-1.5">
                    EQ (Optional)
                  </label>
                  <input
                    type="text"
                    value={editForm.equipmentId}
                    onChange={e => setEditForm(f => ({ ...f, equipmentId: e.target.value.toUpperCase() }))}
                    placeholder="-"
                    className="w-full px-3.5 py-2.5 bg-surface-dim border border-outline rounded-xl font-mono font-bold text-xs uppercase text-on-surface outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black uppercase text-on-surface-dim opacity-60 mb-1.5">
                    Method
                  </label>
                  <select
                    value={editForm.method}
                    onChange={e => setEditForm(f => ({ ...f, method: e.target.value as InternalSaleMethod }))}
                    className="w-full px-3.5 py-2.5 bg-surface-dim border border-outline rounded-xl text-xs font-bold uppercase text-on-surface outline-none focus:border-primary"
                  >
                    <option value="CREDIT">CREDIT</option>
                    <option value="INTERNAL">INTERNAL</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-black uppercase text-on-surface-dim opacity-60 mb-1.5">
                    Service
                  </label>
                  <select
                    value={editForm.service}
                    onChange={e => setEditForm(f => ({ ...f, service: e.target.value as InternalSaleService }))}
                    className="w-full px-3.5 py-2.5 bg-surface-dim border border-outline rounded-xl text-xs font-bold uppercase text-on-surface outline-none focus:border-primary"
                  >
                    <option value="DOM">DOM</option>
                    <option value="INTERNAL">INTERNAL</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-black uppercase text-on-surface-dim opacity-60 mb-1.5">
                    EQ Operator (Optional)
                  </label>
                  <input
                    type="text"
                    value={editForm.eqOperator}
                    onChange={e => setEditForm(f => ({ ...f, eqOperator: e.target.value.toUpperCase() }))}
                    placeholder="-"
                    className="w-full px-3.5 py-2.5 bg-surface-dim border border-outline rounded-xl text-xs font-bold uppercase text-on-surface outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-black uppercase text-on-surface-dim opacity-60 mb-1.5">
                    Officer
                  </label>
                  <input
                    type="text"
                    required
                    value={editForm.officer}
                    onChange={e => setEditForm(f => ({ ...f, officer: e.target.value.toUpperCase() }))}
                    className="w-full px-3.5 py-2.5 bg-surface-dim border border-outline rounded-xl text-xs font-bold uppercase text-on-surface outline-none focus:border-primary"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-black uppercase text-on-surface-dim opacity-60 mb-1.5">
                    Remarks (Optional)
                  </label>
                  <input
                    type="text"
                    value={editForm.remarks}
                    onChange={e => setEditForm(f => ({ ...f, remarks: e.target.value }))}
                    className="w-full px-3.5 py-2.5 bg-surface-dim border border-outline rounded-xl text-xs text-on-surface outline-none focus:border-primary"
                  />
                </div>
              </div>

              {editError && (
                <div className="p-3 rounded-xl bg-error/10 border border-error/30 text-error text-xs font-bold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{editError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-outline/40">
                <button
                  type="button"
                  onClick={() => setEditingSale(null)}
                  className="px-4 py-2.5 rounded-xl border border-outline text-xs font-black uppercase tracking-wider text-on-surface-dim hover:bg-surface-dim cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-6 py-2.5 rounded-xl kinetic-gradient text-white text-xs font-black uppercase tracking-wider shadow-premium flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {savingEdit ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  Save Changes
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}

      {/* Delete Confirmation Modal */}
      {pendingDelete &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="fixed inset-0 z-[9999] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-surface rounded-3xl border border-outline shadow-premium w-full max-w-md p-6 space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-error/15 text-error flex items-center justify-center shrink-0">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-[900] uppercase text-on-surface">Delete Internal Sale?</h3>
                  <p className="text-xs text-on-surface-dim">
                    {getDisplayTicket(pendingDelete.deliveryNumber)} • {pendingDelete.department} •{' '}
                    {pendingDelete.volume.toLocaleString()} L
                  </p>
                </div>
              </div>
              <p className="text-xs text-on-surface-dim leading-relaxed">
                This will remove the record from the Internal Fuel Sales ledger and soft-delete the linked log entry.
              </p>
              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setPendingDelete(null)}
                  className="px-4 py-2.5 rounded-xl border border-outline text-xs font-black uppercase tracking-wider text-on-surface-dim hover:bg-surface-dim cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={handleConfirmDelete}
                  className="px-5 py-2.5 rounded-xl bg-error text-white text-xs font-black uppercase tracking-wider hover:brightness-110 flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {deleting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                  Delete
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
